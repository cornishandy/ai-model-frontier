// Priors subscription-token-price adapter (read-only, zero dependencies, Node 22+).
// Decodes https://mypriors.com/api/snapshot?view=core&packed=2 into dated, source-linked
// first-party price ratios normalized against each observation's matching blended API list price.
// Delegates canonical plan identity to scripts/subscription-sellers.mjs's identifyPlan().
// Never derives weekly quotas/pools and never substitutes fetch date for evidence date.

import { identifyPlan as sharedIdentifyPlan } from './subscription-sellers.mjs';

export const PRIORS_SNAPSHOT_URL = 'https://mypriors.com/api/snapshot?view=core&packed=2';
export const PRIORS_PLAN_PRICES_URL = 'https://mypriors.com/api/plan-prices';
export const PRIORS_SOURCE_URL = 'https://mypriors.com';

const USER_AGENT = 'ai-model-frontier/1.0 (+https://github.com/cornishandy/ai-model-frontier)';
const ALLOWED_LABS = Object.freeze(['openai', 'anthropic', 'google', 'xai']);
const ALLOWED_LAB_SET = new Set(ALLOWED_LABS);
const VALID_CONFIDENCES = new Set(['high', 'medium', 'low', 'preliminary']);
const CONFIDENCE_RANK = { high: 4, medium: 3, low: 2, preliminary: 1 };

const MIN_PRICE_RATIO = 1e-6;
const MAX_PRICE_RATIO = 5;
const MAX_OWN_PRICE_RATIO = 10;
const MAX_FEE_USD = 100000;
const MAX_USD_PER_MTOK = 10000;
const MIX_SUM_TOL = 1e-6;
const RATIO_MATCH_TOL = 1e-4;
const FEE_MATCH_TOL = 0.01;

const SAFE_ID_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const EFFORT_SUFFIX_RE = /-(?:minimal|low|medium|high|xhigh|max|persistent|non-reasoning|reasoning|adaptive)$/i;
const LEGACY_SUFFIX_RE = /\s*,\s*legacy$/i;
const US_REGION_PAREN_RE = /\s*\((?:u\.?s\.?a?\.?|united\s+states)\)\s*$/i;
const OPENAI_PRICE_PAREN_RE = /\(\$(\d+)\)/g;

const DISALLOWED_QUALIFIER_RE = /[()[\]]|\b(?:free|student|trial|assumed|same\s+as|api|credits?|payg|reseller|off-peak|peak|mixed)\b/i;

const SELLER_PATTERNS = {
  openai: /^(?:chatgpt|openai|codex)\s+[a-z0-9$][a-z0-9 $+.-]*$/i,
  anthropic: /^(?:claude|anthropic)\s+[a-z0-9][a-z0-9 +.-]*$/i,
  google: /^(?:google\s+(?:ai|one\s+ai)|gemini\s+(?:ai|advanced))\s+[a-z0-9][a-z0-9 +.-]*$/i,
  xai: /^(?:supergrok(?:\s+[a-z0-9][a-z0-9 +.-]*)?|xai\s+[a-z0-9][a-z0-9 +.-]*|(?:the\s+)?x(?:\s+subscription)?(?:\s*[-–—:]\s*|\s+)(?:basic|plus|premium\+?|super|ultra|pro|max|heavy|[a-z0-9]+)(?:\s+[a-z0-9 +.-]*)?)$/i,
};

function isPlainObject(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

function isSafeId(s) {
  return typeof s === 'string' && SAFE_ID_RE.test(s) && !Object.hasOwn(Object.prototype, s);
}

function isFiniteNumber(x) {
  return typeof x === 'number' && Number.isFinite(x);
}

function normalizeModelLab(rawLab) {
  if (typeof rawLab !== 'string') return null;
  const s = rawLab.trim().toLowerCase();
  if (!s) return null;
  if (s === 'spacexai' || s === 'x.ai') return 'xai';
  return s;
}

export function isCalendarDay(s) {
  if (typeof s !== 'string' || !DAY_RE.test(s)) return false;
  const ms = Date.parse(s + 'T00:00:00.000Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(s);
}

function isValidDatePart(s) {
  return isCalendarDay(s) || (typeof s === 'string' && MONTH_RE.test(s));
}

export function isValidDataDate(s) {
  if (typeof s !== 'string' || !s) return false;
  const parts = s.split('~');
  if (parts.length !== 1 && parts.length !== 2) return false;
  if (!parts.every(isValidDatePart)) return false;
  if (parts.length === 2 && parts[0] > parts[1]) return false;
  return true;
}

function endDateOf(s) {
  return String(s || '').split('~').at(-1) || '';
}

function comparableEndDate(s) {
  const e = endDateOf(s);
  return MONTH_RE.test(e) ? `${e}-00` : e;
}

function safeHttpUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function roundRatio(n) {
  if (!isFiniteNumber(n)) return NaN;
  return Number(n.toFixed(8));
}

function roundFee(n) {
  if (!isFiniteNumber(n)) return NaN;
  const cents = Math.round(n * 100) / 100;
  return Math.abs(n - cents) < 1e-6 ? cents : Number(n.toFixed(4));
}

function sanitizeNote(text, maxLen = 400) {
  if (typeof text !== 'string') return null;
  const cleaned = text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen - 1).trimEnd() + '…' : cleaned;
}

function parsePlanDisplayDecorations(rawName) {
  if (typeof rawName !== 'string') return { normalizedRaw: '', cleanForSeller: '', legacy: false };
  const normalizedRaw = rawName.trim().replace(/\s+/g, ' ');
  const legacy = LEGACY_SUFFIX_RE.test(normalizedRaw);
  let cleanForSeller = legacy ? normalizedRaw.replace(LEGACY_SUFFIX_RE, '').trim() : normalizedRaw;
  cleanForSeller = cleanForSeller.replace(US_REGION_PAREN_RE, '').trim();
  cleanForSeller = cleanForSeller.replace(OPENAI_PRICE_PAREN_RE, '$1').trim();
  return { normalizedRaw, cleanForSeller, legacy };
}

/**
 * Determine first-party seller lab solely from the plan name (never from the model vendor).
 * Returns one of 'openai' | 'anthropic' | 'google' | 'xai', or null for resellers/ambiguous names.
 */
export function inferSellerLab(rawName) {
  const { cleanForSeller } = parsePlanDisplayDecorations(rawName);
  if (!cleanForSeller || DISALLOWED_QUALIFIER_RE.test(cleanForSeller)) return null;
  const matches = [];
  for (const lab of ALLOWED_LABS) {
    if (SELLER_PATTERNS[lab].test(cleanForSeller)) matches.push(lab);
  }
  return matches.length === 1 ? matches[0] : null;
}

/**
 * Validate a workload token mix object and normalize its weights.
 */
export function validateMix(mix) {
  if (!isPlainObject(mix)) return null;
  const allowed = new Set(['cache', 'cached', 'input', 'cacheWrite', 'write5m', 'output']);
  for (const [k, v] of Object.entries(mix)) {
    if (!allowed.has(k)) {
      if (v !== 0 && v != null) return null;
      continue;
    }
    if (!isFiniteNumber(v) || v < 0 || v > 1) return null;
  }
  if (mix.cache !== undefined && mix.cached !== undefined && Math.abs(mix.cache - mix.cached) > 1e-9) {
    return null;
  }
  if (mix.cacheWrite !== undefined && mix.write5m !== undefined && Math.abs(mix.cacheWrite - mix.write5m) > 1e-9) {
    return null;
  }
  const cached = mix.cache ?? mix.cached ?? 0;
  const input = mix.input ?? 0;
  const cacheWrite = mix.cacheWrite ?? mix.write5m ?? 0;
  const output = mix.output ?? 0;
  const sum = cached + input + cacheWrite + output;
  if (!Number.isFinite(sum) || Math.abs(sum - 1) > MIX_SUM_TOL) return null;
  return { cached, input, cacheWrite, output };
}

/**
 * Compute blended list USD/Mtok for a validated workload mix and token price object.
 */
export function blendListPrice(listPrice, mix) {
  const m = validateMix(mix);
  if (!m || !isPlainObject(listPrice)) return null;

  const input = listPrice.input ?? listPrice.price1mInputTokens;
  const output = listPrice.output ?? listPrice.price1mOutputTokens;
  const cached = listPrice.cached ?? listPrice.cacheHitPrice;
  const rawWrite = listPrice.cacheWrite ?? listPrice.write5m ?? listPrice.cacheWritePrice;

  if (!isFiniteNumber(input) || input <= 0 || input > MAX_USD_PER_MTOK) return null;
  if (!isFiniteNumber(output) || output <= 0 || output > MAX_USD_PER_MTOK) return null;

  let cachedPrice = 0;
  if (m.cached > 0) {
    if (!isFiniteNumber(cached) || cached < 0 || cached > input * 1.0001) return null;
    cachedPrice = cached;
  } else if (cached != null) {
    if (!isFiniteNumber(cached) || cached < 0 || cached > MAX_USD_PER_MTOK) return null;
    cachedPrice = cached;
  }

  let writePrice = 0;
  if (m.cacheWrite > 0) {
    if (rawWrite != null) {
      if (!isFiniteNumber(rawWrite) || rawWrite < 0 || rawWrite > MAX_USD_PER_MTOK) return null;
      writePrice = rawWrite;
    } else {
      // Standard 5-minute cache write multiplier (1.25x input), matching build-allowances.mjs and Priors.
      writePrice = input * 1.25;
    }
  }

  const blended = m.cached * cachedPrice + m.input * input + m.cacheWrite * writePrice + m.output * output;
  if (!isFiniteNumber(blended) || blended <= 0 || blended > MAX_USD_PER_MTOK) return null;
  return blended;
}

/**
 * Decode sparse delta-encoded columns from a Priors packed=2 snapshot payload.
 */
export function decodePackedColumns(packed) {
  if (!isPlainObject(packed)) throw new Error('Invalid Priors snapshot: missing packed object');
  const { benchmarks, variants, urls, b, v, u, value, columns } = packed;
  if (
    !Array.isArray(benchmarks) ||
    !Array.isArray(variants) ||
    !Array.isArray(urls) ||
    !Array.isArray(b) ||
    !Array.isArray(v) ||
    !Array.isArray(u) ||
    !Array.isArray(value)
  ) {
    throw new Error('Invalid Priors packed payload: missing required arrays');
  }
  const n = b.length;
  if (n === 0) throw new Error('Invalid Priors packed payload: empty observations');
  if (v.length !== n || u.length !== n || value.length !== n) {
    throw new Error('Invalid Priors packed payload: parallel array length mismatch');
  }
  if (!isPlainObject(columns) || !isPlainObject(columns.details)) {
    throw new Error('Invalid Priors packed payload: missing columns.details');
  }

  const decoded = Object.create(null);
  for (const [colName, col] of Object.entries(columns)) {
    if (!isPlainObject(col) || !Array.isArray(col.at) || !Array.isArray(col.values)) {
      throw new Error(`Invalid Priors sparse column: ${colName}`);
    }
    if (col.at.length !== col.values.length) {
      throw new Error(`Invalid Priors sparse column length mismatch: ${colName}`);
    }
    const hasPool = col.pool !== undefined;
    if (hasPool && !Array.isArray(col.pool)) {
      throw new Error(`Invalid Priors sparse column pool: ${colName}`);
    }

    const map = new Map();
    let idx = 0;
    for (let j = 0; j < col.at.length; j++) {
      const delta = col.at[j];
      if (!Number.isInteger(delta) || (j === 0 ? delta < 0 : delta <= 0)) {
        throw new Error(`Invalid Priors sparse column delta in ${colName} at ${j}`);
      }
      idx += delta;
      if (idx < 0 || idx >= n) {
        throw new Error(`Out-of-bounds index ${idx} in Priors sparse column ${colName}`);
      }
      const rawVal = col.values[j];
      if (hasPool) {
        if (!Number.isInteger(rawVal) || rawVal < 0 || rawVal >= col.pool.length) {
          throw new Error(`Invalid pool index in Priors sparse column ${colName} at ${j}`);
        }
        map.set(idx, col.pool[rawVal]);
      } else {
        map.set(idx, rawVal);
      }
    }
    decoded[colName] = map;
  }
  return decoded;
}

function normalizeFamilySlug(raw) {
  return String(raw || '').toLowerCase().replace(/\./g, '-').replace(/[^a-z0-9-]/g, '');
}

function resolveFamily(modelId, variantsForModel) {
  const naive = normalizeFamilySlug(modelId);
  const aaBases = new Set();
  for (const variant of variantsForModel || []) {
    const sm = variant?.sourceModel;
    if (typeof sm?.url === 'string' && sm.url.includes('artificialanalysis.ai') && typeof sm.slug === 'string') {
      const base = normalizeFamilySlug(sm.slug.replace(EFFORT_SUFFIX_RE, ''));
      if (isSafeId(base)) aaBases.add(base);
    }
  }
  if (aaBases.size === 0) return isSafeId(naive) ? naive : null;
  if (isSafeId(naive) && aaBases.has(naive)) return naive;
  if (aaBases.size === 1) return [...aaBases][0];
  return null;
}

function resolveVariantListPrice(variantsForModel) {
  const candidates = new Map();
  for (const variant of variantsForModel || []) {
    const sm = variant?.sourceModel;
    if (typeof sm?.url !== 'string' || !sm.url.includes('artificialanalysis.ai')) continue;
    const md = sm.metadata;
    if (!isPlainObject(md)) continue;
    const input = md.price1mInputTokens;
    const output = md.price1mOutputTokens;
    const cached = md.cacheHitPrice;
    const cacheWrite = md.cacheWritePrice;
    if (!isFiniteNumber(input) || !isFiniteNumber(output) || !isFiniteNumber(cached)) continue;
    const lp = {
      cached,
      input,
      output,
      ...(isFiniteNumber(cacheWrite) ? { cacheWrite } : {}),
    };
    candidates.set(JSON.stringify(lp), lp);
  }
  if (candidates.size !== 1) return null;
  return [...candidates.values()][0];
}

function extractPreliminary(prelim) {
  if (!isPlainObject(prelim)) return null;
  const label = sanitizeNote(prelim.label, 120);
  const short = sanitizeNote(prelim.short, 300);
  const note = sanitizeNote(prelim.note, 400);
  const credit = sanitizeNote(prelim.credit, 160);
  const source = safeHttpUrl(prelim.source);
  const samples = Number.isInteger(prelim.samples) && prelim.samples > 0 ? prelim.samples : null;
  const isExtrapolated = /\bextrapolat/i.test(label || '') || /\bextrapolat/i.test(short || '');
  const isPromotion = /\bpromot/i.test(label || '');
  return {
    meta: {
      ...(label ? { label } : {}),
      ...(short ? { short } : {}),
      ...(credit ? { credit } : {}),
      ...(source ? { source } : {}),
      ...(samples != null ? { samples } : {}),
    },
    note: short || note || label || null,
    sourceUrl: source,
    extrapolated: isExtrapolated,
    promotion: isPromotion,
  };
}

function parseScopedReadings(readings) {
  if (!Array.isArray(readings) || readings.length === 0) return null;
  let shared = null;
  let own = null;
  for (const r of readings) {
    if (!isPlainObject(r) || typeof r.id !== 'string' || !isFiniteNumber(r.ratio)) return { invalid: true };
    const id = r.id.trim().toLowerCase();
    const entry = {
      ratio: r.ratio,
      name: sanitizeNote(r.name, 80),
      note: sanitizeNote(r.note, 300),
    };
    if (id === 'shared') {
      if (shared) return { invalid: true };
      shared = entry;
    } else if (id === 'own') {
      if (own) return { invalid: true };
      own = entry;
    }
  }
  if (!shared && !own) return { invalid: true };
  return { invalid: false, shared, own };
}

function validateIdentifiedPlan(identified, expectedSellerLab) {
  if (!isPlainObject(identified)) return null;
  const { id, name, short, lab } = identified;
  if (!isSafeId(id)) return null;
  if (!ALLOWED_LAB_SET.has(lab)) return null;
  if (lab !== expectedSellerLab) return null;
  if (typeof name !== 'string' || !name.trim()) return null;
  const cleanShort = typeof short === 'string' && short.trim() ? short.trim() : name.trim();
  return { id, name: name.trim(), short: cleanShort, lab };
}

function identifyFirstPartyPlan(rawPlanName, sourcePlanId, identifyPlanFn) {
  const { normalizedRaw, legacy } = parsePlanDisplayDecorations(rawPlanName);
  const sellerLab = inferSellerLab(normalizedRaw);
  if (!sellerLab) return null;

  // Probe all allowed labs independently to ensure the mapping is unique and matches sellerLab.
  const matches = [];
  for (const candidateLab of ALLOWED_LABS) {
    const identified = identifyPlanFn(normalizedRaw, candidateLab, sourcePlanId);
    const validated = validateIdentifiedPlan(identified, candidateLab);
    if (validated) matches.push(validated);
  }
  if (matches.length !== 1 || matches[0].lab !== sellerLab) return null;
  return { ...matches[0], legacy, rawName: normalizedRaw };
}

function pickSourceUrl(candidates) {
  for (const raw of candidates) {
    const valid = safeHttpUrl(raw);
    if (valid) return valid;
  }
  return PRIORS_SOURCE_URL;
}

function rowNumericEquivalent(a, b) {
  if (Math.abs(a.priceRatio - b.priceRatio) > 1e-8) return false;
  if (Math.abs(a.observedFee - b.observedFee) > FEE_MATCH_TOL) return false;
  if ((a.ownPriceRatio == null) !== (b.ownPriceRatio == null)) return false;
  if (a.ownPriceRatio != null && Math.abs(a.ownPriceRatio - b.ownPriceRatio) > 1e-8) return false;
  return true;
}

function buildRowNote({ basis, confidence, prelimInfo, halfCap, readingsInfo, legacy, listOnly, listPriceSource }) {
  const parts = [];
  if (prelimInfo?.note) {
    parts.push(prelimInfo.note);
  } else if (readingsInfo?.shared?.note) {
    parts.push(readingsInfo.shared.note);
  } else if (basis === 'usd_per_mtok_over_blended_list') {
    parts.push(
      `Normalized from Priors subscription token price (${confidence} confidence` +
      `${listPriceSource === 'snapshot_variant' ? ', snapshot AA list rates' : ''}).`
    );
  } else {
    parts.push(`Scoped ratio from Priors (${confidence} confidence).`);
  }
  if (halfCap && !/half/i.test(parts[0])) parts.push('Subject to 50% weekly sub-cap (own-only ratio preserved separately).');
  if (legacy) parts.push('Legacy plan tier.');
  if (listOnly) parts.push('List-only entry in source.');
  return sanitizeNote(parts.join(' '), 400);
}

/**
 * Parse a Priors /api/snapshot?view=core&packed=2 JSON payload into a validated subscription slice.
 * Optional `planPrices` (/api/plan-prices) supplements missing first-party rows (e.g. unified-pool
 * models wrapped under a free API tier, or assumed/median-estimated rows) with exact AA slug mapping.
 */
export function parsePriorsSnapshot(payload, { identifyPlan = sharedIdentifyPlan, planPrices = null } = {}) {
  if (typeof identifyPlan !== 'function') {
    throw new TypeError('identifyPlan must be a function');
  }
  if (!isPlainObject(payload) || !isPlainObject(payload.snapshot)) {
    throw new Error('Invalid Priors snapshot: missing snapshot object');
  }

  const snapshot = payload.snapshot;
  if (!Array.isArray(snapshot.models) || !snapshot.models.length) {
    throw new Error('Invalid Priors snapshot: missing models array');
  }
  if (!Array.isArray(snapshot.variants) || !snapshot.variants.length) {
    throw new Error('Invalid Priors snapshot: missing variants array');
  }
  if (!Array.isArray(snapshot.benchmarks)) {
    throw new Error('Invalid Priors snapshot: missing benchmarks array');
  }

  const packed = snapshot.packed;
  const colMaps = decodePackedColumns(packed);

  const subBenchIdx = packed.benchmarks.indexOf('subscription-token-price');
  if (subBenchIdx === -1) {
    throw new Error('Invalid Priors snapshot: missing subscription-token-price benchmark');
  }

  const benchmarkMeta = snapshot.benchmarks.find((b) => b?.id === 'subscription-token-price') || null;
  const benchmarkUrl = safeHttpUrl(benchmarkMeta?.url);

  const modelsById = new Map();
  for (const m of snapshot.models) {
    if (isPlainObject(m) && typeof m.id === 'string' && m.id) modelsById.set(m.id, m);
  }

  const variantsById = new Map();
  const variantsByModel = new Map();
  for (const v of snapshot.variants) {
    if (!isPlainObject(v) || typeof v.id !== 'string' || !v.id) continue;
    variantsById.set(v.id, v);
    if (typeof v.modelId === 'string' && v.modelId) {
      let list = variantsByModel.get(v.modelId);
      if (!list) {
        list = [];
        variantsByModel.set(v.modelId, list);
      }
      list.push(v);
    }
  }

  const rowsByKey = new Map(); // key -> { row, planInfo, sourceUrl }
  const conflictedKeys = new Set();
  const modelDatesById = new Map(); // modelId -> latest valid evidence dataDate from snapshot

  const recordModelDate = (modelId, d) => {
    if (!modelId || !isValidDataDate(d)) return;
    const prev = modelDatesById.get(modelId);
    if (!prev || comparableEndDate(d) > comparableEndDate(prev)) modelDatesById.set(modelId, d);
  };

  const registerRowCandidate = (key, candidate, planInfo, sourceUrl) => {
    if (conflictedKeys.has(key)) return;
    const prevEntry = rowsByKey.get(key);
    if (prevEntry) {
      const prev = prevEntry.row;
      const prevDate = comparableEndDate(prev.dataDate);
      const nextDate = comparableEndDate(candidate.dataDate);
      if (nextDate < prevDate) return;
      if (nextDate === prevDate) {
        if (rowNumericEquivalent(prev, candidate)) {
          if ((CONFIDENCE_RANK[candidate.confidence] || 0) <= (CONFIDENCE_RANK[prev.confidence] || 0)) return;
        } else {
          const prevRank = CONFIDENCE_RANK[prev.confidence] || 0;
          const nextRank = CONFIDENCE_RANK[candidate.confidence] || 0;
          if (nextRank < prevRank) return;
          if (nextRank === prevRank) {
            // Same date, same confidence, conflicting values: reject ambiguous conflict rather than guessing.
            rowsByKey.delete(key);
            conflictedKeys.add(key);
            return;
          }
        }
      }
    }
    rowsByKey.set(key, { row: candidate, planInfo, sourceUrl });
  };

  for (let i = 0; i < packed.b.length; i++) {
    if (packed.b[i] !== subBenchIdx) continue;

    const vIdx = packed.v[i];
    if (!Number.isInteger(vIdx) || vIdx < 0 || vIdx >= packed.variants.length) {
      throw new Error(`Invalid variant index ${vIdx} at Priors observation ${i}`);
    }
    const uIdx = packed.u[i];
    if (uIdx != null && uIdx !== -1 && (!Number.isInteger(uIdx) || uIdx < 0 || uIdx >= packed.urls.length)) {
      throw new Error(`Invalid url index ${uIdx} at Priors observation ${i}`);
    }

    const variantId = packed.variants[vIdx];
    const variantObj = variantsById.get(variantId) || null;
    const modelId = variantObj?.modelId || (typeof variantId === 'string' ? variantId.split('@')[0] : '');
    if (!modelId) continue;

    const modelObj = modelsById.get(modelId) || null;
    const modelLab = normalizeModelLab(modelObj?.labId);
    const modelVariants = variantsByModel.get(modelId) || (variantObj ? [variantObj] : []);
    const family = resolveFamily(modelId, modelVariants);
    if (!family || !isSafeId(family)) continue;

    const rawDetails = colMaps.details.get(i);
    if (!isPlainObject(rawDetails)) continue;

    const obsUrl = Number.isInteger(uIdx) && uIdx >= 0 ? safeHttpUrl(packed.urls[uIdx]) : null;
    const obsNote = colMaps.note?.get(i);

    // Free-tier wrapper: never emit free API tiers; inspect nested paid block if present.
    let scoped = rawDetails;
    let fromFreeWrapper = false;
    if (rawDetails.free === true) {
      if (!isPlainObject(rawDetails.paid)) continue;
      scoped = rawDetails.paid;
      fromFreeWrapper = true;
    }

    if (isValidDataDate(scoped.dataDate)) recordModelDate(modelId, scoped.dataDate);

    // Reject assumed / sameAs proxies in the direct packed loop (handled via planPrices supplement if present).
    if (scoped.sameAs || scoped.confidence === 'assumed' || scoped.free === true) continue;

    // Observation evidence date is required; fetch/snapshot date is never substituted.
    const dataDate = scoped.dataDate;
    if (!isValidDataDate(dataDate)) continue;

    const headlinePlanName = typeof scoped.plan === 'string' ? scoped.plan.trim() : '';
    const listOnly = scoped.listOnly === true || rawDetails.listOnly === true;
    const parsedReadings = Array.isArray(scoped.readings) && scoped.readings.length > 0
      ? parseScopedReadings(scoped.readings)
      : null;
    if (parsedReadings?.invalid) continue;

    const hasPlansArray = Array.isArray(scoped.plans) && scoped.plans.length > 0;

    if (hasPlansArray) {
      const normalizedMix = validateMix(scoped.mix);
      if (!normalizedMix) continue;

      let listPriceObj = null;
      let listPriceSource = null;
      if (isPlainObject(scoped.listPrice)) {
        listPriceObj = scoped.listPrice;
        listPriceSource = 'observation';
      } else {
        const variantLp = resolveVariantListPrice(modelVariants);
        if (variantLp) {
          listPriceObj = variantLp;
          listPriceSource = 'snapshot_variant';
        }
      }
      const blendedList = listPriceObj ? blendListPrice(listPriceObj, normalizedMix) : null;
      if (!blendedList) continue;

      // Resolve all first-party entries within this observation to detect intra-observation ambiguities.
      const obsEntriesByPlanId = new Map();
      const ambiguousPlanIds = new Set();

      for (const pe of scoped.plans) {
        if (!isPlainObject(pe) || typeof pe.plan !== 'string') continue;
        if (pe.free === true || pe.sameAs) continue;

        const planInfo = identifyFirstPartyPlan(pe.plan, pe.planId, identifyPlan);
        if (!planInfo) continue;
        // Reject cross-lab model hosting (a model from lab A on lab B's plan).
        if (modelLab && modelLab !== planInfo.lab) continue;

        const fee = isFiniteNumber(pe.feeUsd) ? roundFee(pe.feeUsd) : NaN;
        if (!isFiniteNumber(fee) || fee <= 0 || fee > MAX_FEE_USD) continue;

        const usdPerMtok = pe.usdPerMtok;
        if (!isFiniteNumber(usdPerMtok) || usdPerMtok <= 0 || usdPerMtok > MAX_USD_PER_MTOK) continue;

        const confidence = pe.confidence;
        if (typeof confidence !== 'string' || !VALID_CONFIDENCES.has(confidence)) continue;

        const rawRatio = usdPerMtok / blendedList;
        if (!isFiniteNumber(rawRatio) || rawRatio < MIN_PRICE_RATIO || rawRatio > MAX_PRICE_RATIO) continue;
        const priceRatio = roundRatio(rawRatio);
        if (!isFiniteNumber(priceRatio) || priceRatio < MIN_PRICE_RATIO || priceRatio > MAX_PRICE_RATIO) continue;

        const isHeadline = headlinePlanName !== '' && pe.plan.trim() === headlinePlanName;
        const halfCap = pe.halfCap === true;
        let ownPriceRatio = null;
        let ownPriceRatioSource = null;
        let attachedReadings = null;

        // Attach explicit scoped readings ONLY to the exact named headline plan they belong to.
        if (parsedReadings && isHeadline) {
          if (!parsedReadings.shared) continue;
          if (Math.abs(parsedReadings.shared.ratio - rawRatio) / rawRatio > RATIO_MATCH_TOL) continue;
          if (parsedReadings.own) {
            if (
              parsedReadings.own.ratio < parsedReadings.shared.ratio - 1e-9 ||
              parsedReadings.own.ratio > MAX_OWN_PRICE_RATIO
            ) continue;
            ownPriceRatio = roundRatio(parsedReadings.own.ratio);
            ownPriceRatioSource = 'explicit_reading';
          }
          attachedReadings = {
            shared: {
              ratio: roundRatio(parsedReadings.shared.ratio),
              ...(parsedReadings.shared.name ? { name: parsedReadings.shared.name } : {}),
              ...(parsedReadings.shared.note ? { note: parsedReadings.shared.note } : {}),
            },
            ...(parsedReadings.own ? {
              own: {
                ratio: ownPriceRatio,
                ...(parsedReadings.own.name ? { name: parsedReadings.own.name } : {}),
                ...(parsedReadings.own.note ? { note: parsedReadings.own.note } : {}),
              },
            } : {}),
          };
        } else if (halfCap) {
          const ownRaw = rawRatio * 2;
          if (!isFiniteNumber(ownRaw) || ownRaw > MAX_OWN_PRICE_RATIO) continue;
          ownPriceRatio = roundRatio(ownRaw);
          ownPriceRatioSource = 'halfCap';
        }

        const rawPrelim = isPlainObject(pe.preliminary)
          ? pe.preliminary
          : (isHeadline && isPlainObject(scoped.preliminary) ? scoped.preliminary : null);
        const prelimInfo = extractPreliminary(rawPrelim);

        const sourceUrl = pickSourceUrl([
          prelimInfo?.sourceUrl,
          isHeadline ? safeHttpUrl(scoped.preliminary?.source) : null,
          scoped.source,
          fromFreeWrapper ? null : obsUrl,
          benchmarkUrl,
        ]);

        const flags = {
          preliminary: confidence === 'preliminary' || (!!prelimInfo && !prelimInfo.promotion),
          extrapolated: !!prelimInfo?.extrapolated,
          promotion: !!prelimInfo?.promotion,
          halfCap,
          legacy: planInfo.legacy,
          listOnly,
          hasExplicitReadings: !!attachedReadings,
        };

        const note = buildRowNote({
          basis: 'usd_per_mtok_over_blended_list',
          confidence,
          prelimInfo,
          halfCap,
          readingsInfo: parsedReadings && isHeadline ? parsedReadings : null,
          legacy: planInfo.legacy,
          listOnly,
          listPriceSource,
        });

        const row = {
          planId: planInfo.id,
          lab: planInfo.lab,
          family,
          priceRatio,
          observedFee: fee,
          ...(ownPriceRatio != null ? { ownPriceRatio } : {}),
          confidence,
          dataDate,
          flags,
          evidence: {
            source: 'priors',
            mirrorUrl: PRIORS_SOURCE_URL,
            sourceUrl,
            note,
            modelId,
            ...(modelLab ? { modelLab } : {}),
            planName: planInfo.rawName,
            basis: 'usd_per_mtok_over_blended_list',
            mix: normalizedMix,
            blendedListUsdPerMtok: Number(blendedList.toPrecision(10)),
            usdPerMtok,
            listPriceSource,
            ...(ownPriceRatioSource ? { ownPriceRatioSource } : {}),
            ...(attachedReadings ? { readings: attachedReadings } : {}),
            ...(prelimInfo ? { preliminary: prelimInfo.meta } : {}),
            ...(typeof obsNote === 'string' && sanitizeNote(obsNote) ? { sourceNote: sanitizeNote(obsNote) } : {}),
          },
        };

        if (ambiguousPlanIds.has(planInfo.id)) continue;
        const priorInObs = obsEntriesByPlanId.get(planInfo.id);
        if (priorInObs) {
          if (!rowNumericEquivalent(priorInObs.row, row)) {
            obsEntriesByPlanId.delete(planInfo.id);
            ambiguousPlanIds.add(planInfo.id);
          }
          continue;
        }
        obsEntriesByPlanId.set(planInfo.id, { row, planInfo, sourceUrl });
      }

      for (const { row, planInfo, sourceUrl } of obsEntriesByPlanId.values()) {
        const key = `${row.planId}::${row.family}`;
        registerRowCandidate(key, row, planInfo, sourceUrl);
      }
      continue;
    }

    // Explicit scoped ratio / readings observation (e.g., Claude Fable 5.2 on Claude Ultra).
    if (!headlinePlanName) continue;
    const planInfo = identifyFirstPartyPlan(headlinePlanName, scoped.planId, identifyPlan);
    if (!planInfo) continue;
    if (modelLab && modelLab !== planInfo.lab) continue;

    const fee = isFiniteNumber(scoped.feeUsd) ? roundFee(scoped.feeUsd) : NaN;
    if (!isFiniteNumber(fee) || fee <= 0 || fee > MAX_FEE_USD) continue;

    const confidence = scoped.confidence;
    if (typeof confidence !== 'string' || !VALID_CONFIDENCES.has(confidence)) continue;

    let rawSharedRatio = null;
    let rawOwnRatio = null;
    let ownPriceRatioSource = null;
    let attachedReadings = null;

    if (parsedReadings) {
      // Never substitute an own-only reading as a shared ratio or silently halve it.
      if (!parsedReadings.shared) continue;
      rawSharedRatio = parsedReadings.shared.ratio;
      if (isFiniteNumber(scoped.ratio) && Math.abs(scoped.ratio - rawSharedRatio) > 1e-6) continue;
      if (parsedReadings.own) {
        if (
          parsedReadings.own.ratio < rawSharedRatio - 1e-9 ||
          parsedReadings.own.ratio > MAX_OWN_PRICE_RATIO
        ) continue;
        rawOwnRatio = parsedReadings.own.ratio;
        ownPriceRatioSource = 'explicit_reading';
      }
    } else if (isFiniteNumber(scoped.ratio) && scoped.ratio > 0) {
      rawSharedRatio = scoped.ratio;
      if (scoped.halfCap === true) {
        rawOwnRatio = rawSharedRatio * 2;
        ownPriceRatioSource = 'halfCap';
      }
    } else {
      continue;
    }

    if (!isFiniteNumber(rawSharedRatio) || rawSharedRatio < MIN_PRICE_RATIO || rawSharedRatio > MAX_PRICE_RATIO) continue;
    const priceRatio = roundRatio(rawSharedRatio);
    if (!isFiniteNumber(priceRatio) || priceRatio < MIN_PRICE_RATIO || priceRatio > MAX_PRICE_RATIO) continue;

    let ownPriceRatio = null;
    if (rawOwnRatio != null) {
      if (!isFiniteNumber(rawOwnRatio) || rawOwnRatio < rawSharedRatio - 1e-9 || rawOwnRatio > MAX_OWN_PRICE_RATIO) continue;
      ownPriceRatio = roundRatio(rawOwnRatio);
    }

    if (parsedReadings) {
      attachedReadings = {
        shared: {
          ratio: priceRatio,
          ...(parsedReadings.shared.name ? { name: parsedReadings.shared.name } : {}),
          ...(parsedReadings.shared.note ? { note: parsedReadings.shared.note } : {}),
        },
        ...(parsedReadings.own ? {
          own: {
            ratio: ownPriceRatio,
            ...(parsedReadings.own.name ? { name: parsedReadings.own.name } : {}),
            ...(parsedReadings.own.note ? { note: parsedReadings.own.note } : {}),
          },
        } : {}),
      };
    }

    const prelimInfo = extractPreliminary(scoped.preliminary);
    const sourceUrl = pickSourceUrl([
      prelimInfo?.sourceUrl,
      scoped.source,
      fromFreeWrapper ? null : obsUrl,
      benchmarkUrl,
    ]);

    const halfCap = scoped.halfCap === true;
    const flags = {
      preliminary: confidence === 'preliminary' || (!!prelimInfo && !prelimInfo.promotion),
      extrapolated: !!prelimInfo?.extrapolated,
      promotion: !!prelimInfo?.promotion,
      halfCap,
      legacy: planInfo.legacy,
      listOnly,
      hasExplicitReadings: !!attachedReadings,
    };

    const note = buildRowNote({
      basis: 'explicit_scoped_ratio',
      confidence,
      prelimInfo,
      halfCap,
      readingsInfo: parsedReadings,
      legacy: planInfo.legacy,
      listOnly,
      listPriceSource: null,
    });

    const row = {
      planId: planInfo.id,
      lab: planInfo.lab,
      family,
      priceRatio,
      observedFee: fee,
      ...(ownPriceRatio != null ? { ownPriceRatio } : {}),
      confidence,
      dataDate,
      flags,
      evidence: {
        source: 'priors',
        mirrorUrl: PRIORS_SOURCE_URL,
        sourceUrl,
        note,
        modelId,
        ...(modelLab ? { modelLab } : {}),
        planName: planInfo.rawName,
        basis: 'explicit_scoped_ratio',
        ...(ownPriceRatioSource ? { ownPriceRatioSource } : {}),
        ...(attachedReadings ? { readings: attachedReadings } : {}),
        ...(prelimInfo ? { preliminary: prelimInfo.meta } : {}),
        ...(typeof obsNote === 'string' && sanitizeNote(obsNote) ? { sourceNote: sanitizeNote(obsNote) } : {}),
      },
    };

    const key = `${row.planId}::${row.family}`;
    registerRowCandidate(key, row, planInfo, sourceUrl);
  }

  // Optional supplement from Priors /api/plan-prices: recovers first-party models whose packed row
  // is wrapped under a free API tier or uses sameAs/assumed/median estimates, using exact AA slugs.
  if (isPlainObject(planPrices) && Array.isArray(planPrices.models)) {
    const fallbackDate = isCalendarDay(planPrices.date) ? planPrices.date : null;
    for (const pm of planPrices.models) {
      if (!isPlainObject(pm) || typeof pm.id !== 'string' || !pm.id) continue;
      const modelLab = normalizeModelLab(pm.lab);
      if (!modelLab || !ALLOWED_LAB_SET.has(modelLab)) continue;
      if (!isPlainObject(pm.plans)) continue;

      let family = null;
      if (Array.isArray(pm.aa) && pm.aa.length) {
        const bases = new Set();
        for (const slug of pm.aa) {
          if (typeof slug !== 'string' || !slug.trim()) continue;
          const base = slug.trim().toLowerCase().replace(EFFORT_SUFFIX_RE, '');
          if (isSafeId(base)) bases.add(base);
        }
        if (bases.size === 1) family = [...bases][0];
      }
      if (!family) {
        const modelVariants = variantsByModel.get(pm.id) || [];
        family = resolveFamily(pm.id, modelVariants);
      }
      if (!family || !isSafeId(family)) continue;

      const dataDate = modelDatesById.get(pm.id) || fallbackDate;
      if (!isValidDataDate(dataDate)) continue;

      const parsedReadings = Array.isArray(pm.readings) && pm.readings.length > 0
        ? parseScopedReadings(pm.readings)
        : null;

      for (const [rawPlanName, pe] of Object.entries(pm.plans)) {
        if (!isPlainObject(pe)) continue;
        const fee = isFiniteNumber(pe.feeUsd) ? roundFee(pe.feeUsd) : NaN;
        if (!isFiniteNumber(fee) || fee <= 0 || fee > MAX_FEE_USD) continue;
        const rawRatio = pe.ratio;
        if (!isFiniteNumber(rawRatio) || rawRatio < MIN_PRICE_RATIO || rawRatio > MAX_PRICE_RATIO) continue;
        const priceRatio = roundRatio(rawRatio);

        const planInfo = identifyFirstPartyPlan(rawPlanName, null, identifyPlan);
        if (!planInfo || planInfo.lab !== modelLab) continue;

        const key = `${planInfo.id}::${family}`;
        if (rowsByKey.has(key) || conflictedKeys.has(key)) continue;

        const rawConf = typeof pe.confidence === 'string' ? pe.confidence.trim() : '';
        let confidence = null;
        let assumed = false;
        let medianEstimated = false;
        if (VALID_CONFIDENCES.has(rawConf)) {
          confidence = rawConf;
        } else if (rawConf === 'assumed') {
          confidence = 'low';
          assumed = true;
        } else if (/^estimated\b/i.test(rawConf)) {
          confidence = 'low';
          medianEstimated = true;
        } else {
          continue;
        }

        const prelimInfo = extractPreliminary(pe.preliminary);
        let ownPriceRatio = null;
        if (parsedReadings && !parsedReadings.invalid && parsedReadings.shared && parsedReadings.own) {
          if (Math.abs(parsedReadings.shared.ratio - rawRatio) / rawRatio <= RATIO_MATCH_TOL &&
              parsedReadings.own.ratio >= parsedReadings.shared.ratio - 1e-9 &&
              parsedReadings.own.ratio <= MAX_OWN_PRICE_RATIO) {
            ownPriceRatio = roundRatio(parsedReadings.own.ratio);
          }
        }

        const flags = {
          preliminary: confidence === 'preliminary' || (!!prelimInfo && !prelimInfo.promotion),
          extrapolated: !!prelimInfo?.extrapolated,
          promotion: !!prelimInfo?.promotion,
          halfCap: false,
          legacy: planInfo.legacy,
          listOnly: false,
          hasExplicitReadings: ownPriceRatio != null,
          ...(assumed ? { assumed: true } : {}),
          ...(medianEstimated ? { medianEstimated: true } : {}),
        };

        const note = sanitizeNote(
          assumed
            ? `Unified-pool parity on ${planInfo.name} (assumed from sibling model via Priors).`
            : medianEstimated
              ? `Priors plan-price ratio (${rawConf}).`
              : `Priors plan-price ratio (${confidence} confidence).`,
          400
        );

        const row = {
          planId: planInfo.id,
          lab: planInfo.lab,
          family,
          priceRatio,
          observedFee: fee,
          ...(ownPriceRatio != null ? { ownPriceRatio } : {}),
          confidence,
          dataDate,
          flags,
          evidence: {
            source: 'priors',
            mirrorUrl: PRIORS_SOURCE_URL,
            sourceUrl: PRIORS_PLAN_PRICES_URL,
            note,
            modelId: pm.id,
            modelLab,
            planName: planInfo.rawName,
            basis: 'plan_prices_ratio',
          },
        };
        registerRowCandidate(key, row, planInfo, PRIORS_PLAN_PRICES_URL);
      }
    }
  }

  // Finalize surviving rows and derive plan metadata strictly from surviving rows.
  const rows = {};
  const planMetaTracker = new Map();
  for (const key of [...rowsByKey.keys()].sort()) {
    const { row, planInfo, sourceUrl } = rowsByKey.get(key);
    rows[key] = row;

    const nextDate = comparableEndDate(row.dataDate);
    const existing = planMetaTracker.get(planInfo.id);
    if (!existing) {
      planMetaTracker.set(planInfo.id, {
        id: planInfo.id,
        name: planInfo.name,
        short: planInfo.short,
        lab: planInfo.lab,
        fee: row.observedFee,
        sourceUrl,
        dataDate: endDateOf(row.dataDate),
        bestDate: nextDate,
        feeConflict: false,
        allLegacy: !!planInfo.legacy,
      });
    } else {
      existing.allLegacy = existing.allLegacy && !!planInfo.legacy;
      if (nextDate > existing.bestDate) {
        existing.fee = row.observedFee;
        existing.sourceUrl = sourceUrl;
        existing.dataDate = endDateOf(row.dataDate);
        existing.bestDate = nextDate;
        existing.feeConflict = false;
      } else if (nextDate === existing.bestDate && existing.fee != null) {
        if (Math.abs(existing.fee - row.observedFee) > FEE_MATCH_TOL) {
          existing.fee = null;
          existing.feeConflict = true;
        }
      }
    }
  }

  if (Object.keys(rows).length === 0) {
    throw new Error('Priors snapshot yielded zero valid first-party pricing rows');
  }

  const plans = {};
  for (const planId of [...planMetaTracker.keys()].sort()) {
    const meta = planMetaTracker.get(planId);
    plans[planId] = {
      id: meta.id,
      name: meta.name,
      short: meta.short,
      lab: meta.lab,
      fee: meta.fee,
      sourceUrl: meta.sourceUrl,
      dataDate: meta.dataDate,
      source: 'priors',
      inferredFromMirror: true,
      ...(meta.allLegacy ? { legacy: true } : {}),
      ...(meta.feeConflict ? { feeConflict: true } : {}),
    };
  }

  // Top-level slice date is strictly the newest evidence date across emitted rows (never fetch date).
  let maxDay = null;
  let maxMonth = null;
  for (const row of Object.values(rows)) {
    const end = endDateOf(row.dataDate);
    if (isCalendarDay(end)) {
      if (!maxDay || end > maxDay) maxDay = end;
    } else if (MONTH_RE.test(end)) {
      if (!maxMonth || end > maxMonth) maxMonth = end;
    }
  }
  const date = maxDay || (maxMonth ? `${maxMonth}-01` : null);
  if (!isCalendarDay(date)) {
    throw new Error('Priors snapshot yielded no valid evidence date');
  }

  const slice = { date, plans, rows };
  validateOutputSlice(slice);
  return slice;
}

function validateOutputSlice(slice) {
  if (!isPlainObject(slice) || !isCalendarDay(slice.date) || !isPlainObject(slice.plans) || !isPlainObject(slice.rows)) {
    throw new Error('Priors adapter produced malformed slice');
  }
  if (!Object.keys(slice.plans).length || !Object.keys(slice.rows).length) {
    throw new Error('Priors adapter produced empty slice');
  }
  for (const [id, p] of Object.entries(slice.plans)) {
    if (
      !isSafeId(id) ||
      p?.id !== id ||
      !ALLOWED_LAB_SET.has(p.lab) ||
      typeof p.name !== 'string' ||
      !p.name.trim() ||
      (p.fee != null && (!isFiniteNumber(p.fee) || p.fee < 0 || p.fee > MAX_FEE_USD)) ||
      !safeHttpUrl(p.sourceUrl)
    ) {
      throw new Error(`Invalid Priors plan record: ${id}`);
    }
    if ('allowanceWk' in p || 'period' in p || 'weeks' in p || 'pool' in p) {
      throw new Error(`Weekly quota fields are forbidden on Priors plan: ${id}`);
    }
  }
  for (const [key, r] of Object.entries(slice.rows)) {
    if (
      !isSafeId(r.family) ||
      key !== `${r.planId}::${r.family}` ||
      slice.plans[r.planId]?.lab !== r.lab ||
      !isValidDataDate(r.dataDate) ||
      !isFiniteNumber(r.priceRatio) ||
      r.priceRatio < MIN_PRICE_RATIO ||
      r.priceRatio > MAX_PRICE_RATIO ||
      !isFiniteNumber(r.observedFee) ||
      r.observedFee <= 0 ||
      r.observedFee > MAX_FEE_USD ||
      (r.ownPriceRatio !== undefined && (
        !isFiniteNumber(r.ownPriceRatio) ||
        r.ownPriceRatio < r.priceRatio - 1e-9 ||
        r.ownPriceRatio > MAX_OWN_PRICE_RATIO
      )) ||
      !VALID_CONFIDENCES.has(r.confidence) ||
      !isPlainObject(r.evidence) ||
      !safeHttpUrl(r.evidence.sourceUrl)
    ) {
      throw new Error(`Invalid Priors observation record: ${key}`);
    }
    if ('allowanceWk' in r || 'period' in r || 'weeks' in r || 'pool' in r || 'tasksPerWeek' in r) {
      throw new Error(`Weekly quota fields are forbidden on Priors row: ${key}`);
    }
  }
}

const AA_MODEL_URL_RE = /^https:\/\/artificialanalysis\.ai\/models\/([a-z0-9][a-z0-9._-]*)\/?$/i;
const T3_EFFORT_MAP = Object.freeze({
  minimal: 'minimal',
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
  max: 'max',
  persistent: 'persistent',
  none: 'non-reasoning',
  'non-reasoning': 'non-reasoning',
  default: 'default',
  adaptive: 'default',
});

/**
 * Decode Priors' `t3-cost-per-turn` benchmark (real T3 Code average API cost per turn by model and effort)
 * from the same packed=2 snapshot already fetched for subscription ratios.
 * Returns null if the benchmark is absent or yields no valid rows.
 */
export function parsePriorsT3TurnCosts(payload, { planPrices = null } = {}) {
  const snapshot = isPlainObject(payload?.snapshot) ? payload.snapshot : payload;
  if (!isPlainObject(snapshot) || !isPlainObject(snapshot.packed)) return null;

  let columns;
  try {
    columns = decodePackedColumns(snapshot.packed);
  } catch {
    return null;
  }

  const { benchmarks, variants, urls, b, v, u, value } = snapshot.packed;
  const benchIdx = benchmarks.indexOf('t3-cost-per-turn');
  if (benchIdx < 0) return null;

  const benchMeta = Array.isArray(snapshot.benchmarks)
    ? snapshot.benchmarks.find((bm) => bm?.id === 't3-cost-per-turn')
    : null;
  const benchmarkUrl = safeHttpUrl(benchMeta?.url) || PRIORS_SOURCE_URL;

  const variantMeta = new Map();
  const variantsByModel = new Map();
  if (Array.isArray(snapshot.variants)) {
    for (const vr of snapshot.variants) {
      if (!isPlainObject(vr) || typeof vr.id !== 'string') continue;
      variantMeta.set(vr.id, vr);
      if (typeof vr.modelId === 'string') {
        let list = variantsByModel.get(vr.modelId);
        if (!list) { list = []; variantsByModel.set(vr.modelId, list); }
        list.push(vr);
      }
    }
  }

  const planPriceFamByModel = new Map();
  if (isPlainObject(planPrices) && Array.isArray(planPrices.models)) {
    for (const pm of planPrices.models) {
      if (!isPlainObject(pm) || typeof pm.id !== 'string') continue;
      if (Array.isArray(pm.aa) && pm.aa.length) {
        const bases = new Set();
        for (const slug of pm.aa) {
          if (typeof slug !== 'string' || !slug.trim()) continue;
          const base = normalizeFamilySlug(slug.trim().replace(EFFORT_SUFFIX_RE, ''));
          if (isSafeId(base)) bases.add(base);
        }
        if (bases.size === 1) planPriceFamByModel.set(pm.id, [...bases][0]);
      } else if (typeof pm.aaSlug === 'string' && isSafeId(pm.aaSlug)) {
        const base = normalizeFamilySlug(pm.aaSlug.replace(EFFORT_SUFFIX_RE, ''));
        if (isSafeId(base)) planPriceFamByModel.set(pm.id, base);
      }
    }
  }

  const bySlugEffort = Object.create(null);
  const byFamilyEffort = Object.create(null);
  let maxDate = null;
  let sourceUrl = benchmarkUrl;
  let rowCount = 0;

  const putBest = (map, key, next) => {
    const cur = map[key];
    if (!cur) { map[key] = next; return; }
    const nextDay = next.obsDay || '';
    const curDay = cur.obsDay || '';
    if (nextDay > curDay || (nextDay === curDay && (next.turns || 0) > (cur.turns || 0))) {
      map[key] = next;
    }
  };

  for (let i = 0; i < b.length; i++) {
    if (b[i] !== benchIdx) continue;
    const vid = variants[v[i]];
    const usd = value[i];
    if (typeof vid !== 'string' || !isFiniteNumber(usd) || !(usd > 0) || usd > 10000) continue;

    const det = columns.details?.get(i);
    if (isPlainObject(det) && det.priorsEstimate) continue;

    const atPos = vid.indexOf('@');
    const rawModel = atPos >= 0 ? vid.slice(0, atPos) : vid;
    const rawEff = (atPos >= 0 ? vid.slice(atPos + 1) : 'default').toLowerCase();
    const effort = T3_EFFORT_MAP[rawEff] || null;
    if (!effort) continue;

    const users = Number.isInteger(det?.users) && det.users > 0 ? det.users : null;
    const turns = Number.isInteger(det?.turns) && det.turns > 0 ? det.turns : null;
    const windowLabel = typeof det?.window === 'string' ? sanitizeNote(det.window, 40) : null;
    const obsAt = columns.observedAt?.get(i);
    const obsDay = typeof obsAt === 'string' && isCalendarDay(obsAt.slice(0, 10)) ? obsAt.slice(0, 10) : null;
    if (obsDay && (!maxDate || obsDay > maxDate)) maxDate = obsDay;
    const obsUrl = safeHttpUrl(urls[u[i]]);
    if (obsUrl && sourceUrl === benchmarkUrl) sourceUrl = obsUrl;

    const entry = {
      usd: Number(usd.toPrecision(6)),
      effort,
      ...(users != null ? { users } : {}),
      ...(turns != null ? { turns } : {}),
      ...(windowLabel ? { window: windowLabel } : {}),
      ...(obsDay ? { obsDay } : {}),
    };

    let recorded = false;
    const vr = variantMeta.get(vid);
    const sourceUrls = [
      vr?.sourceModel?.url,
      ...(Array.isArray(vr?.sourceModels) ? vr.sourceModels.map((sm) => sm?.url) : []),
    ].filter((x) => typeof x === 'string');
    for (const su of sourceUrls) {
      const match = AA_MODEL_URL_RE.exec(su.trim());
      if (match && isSafeId(match[1])) {
        // Key by slug AND effort so an unsuffixed AA URL on a low-effort observation never attaches to max/high.
        putBest(bySlugEffort, `${match[1]}::${effort}`, entry);
        recorded = true;
      }
    }

    const famCandidates = new Set();
    const ppFam = planPriceFamByModel.get(rawModel);
    if (ppFam) famCandidates.add(ppFam);
    const resolved = resolveFamily(rawModel, variantsByModel.get(rawModel) || []);
    if (resolved) famCandidates.add(resolved);
    const naive = normalizeFamilySlug(rawModel);
    if (isSafeId(naive)) famCandidates.add(naive);
    for (const fam of famCandidates) {
      putBest(byFamilyEffort, `${fam}::${effort}`, entry);
      recorded = true;
    }
    if (recorded) rowCount++;
  }

  if (rowCount === 0) return null;
  const benchUpdated = typeof benchMeta?.lastUpdated === 'string' && isCalendarDay(benchMeta.lastUpdated.slice(0, 10))
    ? benchMeta.lastUpdated.slice(0, 10)
    : null;
  const snapDate = typeof snapshot.date === 'string' && isCalendarDay(snapshot.date.slice(0, 10))
    ? snapshot.date.slice(0, 10)
    : null;
  const date = benchUpdated || maxDate || snapDate || null;
  return { date, sourceUrl: PRIORS_SOURCE_URL, telemetryUrl: sourceUrl, count: rowCount, bySlugEffort, byFamilyEffort };
}

/**
 * Attach public T3 Code cost-per-turn values onto AA model rows in place, carrying forward
 * from the previous live dataset if Priors was unavailable or returned an older benchmark date.
 */
export function attachT3TurnCosts(models, t3TurnCosts, previous = null) {
  if (!Array.isArray(models)) return null;
  const famCounts = new Map();
  for (const m of models) {
    if (m?.family) famCounts.set(m.family, (famCounts.get(m.family) || 0) + 1);
  }

  const prevDate = isCalendarDay(previous?.t3CostMeta?.date) ? previous.t3CostMeta.date : null;
  const nextDate = isCalendarDay(t3TurnCosts?.date) ? t3TurnCosts.date : null;
  const hasPrevModels = Array.isArray(previous?.models) && previous.models.some((pm) => isFiniteNumber(pm?.t3CostPerTurn) && pm.t3CostPerTurn > 0);
  // Refuse to roll back to an older (or undated) benchmark snapshot when a newer retained publication exists.
  const canUseIncoming = !!(t3TurnCosts && (t3TurnCosts.bySlugEffort || t3TurnCosts.byFamilyEffort))
    && !(prevDate && hasPrevModels && (!nextDate || nextDate < prevDate));

  let matched = 0;
  if (canUseIncoming) {
    const bySlugEffort = t3TurnCosts.bySlugEffort || {};
    const byFamEff = t3TurnCosts.byFamilyEffort || {};
    for (const m of models) {
      if (!m || !m.effort) continue;
      const slugHit = (m.slug && Object.hasOwn(bySlugEffort, `${m.slug}::${m.effort}`))
        ? bySlugEffort[`${m.slug}::${m.effort}`]
        : null;
      let famHit = (m.family && Object.hasOwn(byFamEff, `${m.family}::${m.effort}`))
        ? byFamEff[`${m.family}::${m.effort}`]
        : null;
      if (!famHit && m.family && famCounts.get(m.family) === 1 && m.effort === 'default' && Object.hasOwn(byFamEff, `${m.family}::default`)) {
        famHit = byFamEff[`${m.family}::default`];
      }
      // Prefer the newer observation date when both a direct slug match and a catalog family match exist (slug wins ties).
      let hit = slugHit;
      if (famHit && (!hit || ((famHit.obsDay || '') > (hit.obsDay || '')))) hit = famHit;
      if (hit && isFiniteNumber(hit.usd) && hit.usd > 0) {
        m.t3CostPerTurn = hit.usd;
        if (Number.isInteger(hit.users) && hit.users > 0) m.t3CostUsers = hit.users;
        if (Number.isInteger(hit.turns) && hit.turns > 0) m.t3CostTurns = hit.turns;
        matched++;
      }
    }
    if (matched > 0) {
      return {
        date: nextDate || null,
        sourceUrl: t3TurnCosts.sourceUrl || PRIORS_SOURCE_URL,
        matched,
        stale: false,
      };
    }
  }

  // Carry forward from the previous live publication on transient Priors outage or older snapshot.
  if (Array.isArray(previous?.models)) {
    const prevBySlugEff = new Map();
    const prevByFamEff = new Map();
    for (const pm of previous.models) {
      if (!pm || !pm.effort || !isFiniteNumber(pm.t3CostPerTurn) || !(pm.t3CostPerTurn > 0)) continue;
      if (pm.slug) prevBySlugEff.set(`${pm.slug}::${pm.effort}`, pm);
      if (pm.family) prevByFamEff.set(`${pm.family}::${pm.effort}`, pm);
    }
    for (const m of models) {
      if (!m || !m.effort) continue;
      const pm = (m.slug && prevBySlugEff.get(`${m.slug}::${m.effort}`)) || (m.family && prevByFamEff.get(`${m.family}::${m.effort}`)) || null;
      if (pm) {
        m.t3CostPerTurn = pm.t3CostPerTurn;
        if (Number.isInteger(pm.t3CostUsers) && pm.t3CostUsers > 0) m.t3CostUsers = pm.t3CostUsers;
        if (Number.isInteger(pm.t3CostTurns) && pm.t3CostTurns > 0) m.t3CostTurns = pm.t3CostTurns;
        matched++;
      }
    }
    if (matched > 0) {
      return {
        date: prevDate || null,
        sourceUrl: previous.t3CostMeta?.sourceUrl || PRIORS_SOURCE_URL,
        matched,
        stale: true,
      };
    }
  }
  return null;
}

/**
 * Fetch and parse Priors live packed subscription-token-price observations.
 */
export async function fetchPriors({
  fetcher = fetch,
  url = PRIORS_SNAPSHOT_URL,
  planPricesUrl = url === PRIORS_SNAPSHOT_URL ? PRIORS_PLAN_PRICES_URL : null,
  identifyPlan = sharedIdentifyPlan,
  onT3TurnCosts = null,
  timeoutMs = 15000,
} = {}) {
  if (typeof fetcher !== 'function') {
    throw new TypeError('fetcher must be a function');
  }
  const safeUrl = safeHttpUrl(url);
  if (!safeUrl) {
    throw new Error(`Invalid Priors snapshot URL: ${String(url)}`);
  }

  const res = await fetcher(safeUrl, {
    cache: 'no-store',
    headers: { accept: 'application/json', 'user-agent': USER_AGENT },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res || !res.ok) {
    throw new Error(`Priors snapshot request failed: HTTP ${res?.status ?? 'unknown'}`);
  }

  const text = await res.text();
  let payload;
  try {
    payload = JSON.parse(text);
  } catch (err) {
    throw new Error('Priors snapshot returned non-JSON payload', { cause: err });
  }

  let planPrices = null;
  const safePlanPricesUrl = planPricesUrl ? safeHttpUrl(planPricesUrl) : null;
  if (safePlanPricesUrl) {
    try {
      const ppRes = await fetcher(safePlanPricesUrl, {
        cache: 'no-store',
        headers: { accept: 'application/json', 'user-agent': USER_AGENT },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (ppRes && ppRes.ok) {
        const ppJson = JSON.parse(await ppRes.text());
        if (isPlainObject(ppJson) && Array.isArray(ppJson.models)) planPrices = ppJson;
      }
    } catch {
      // Optional supplement: never fail the Priors snapshot on a secondary endpoint error.
    }
  }

  const slice = parsePriorsSnapshot(payload, { identifyPlan, planPrices });
  if (typeof onT3TurnCosts === 'function') {
    try {
      onT3TurnCosts(parsePriorsT3TurnCosts(payload, { planPrices }));
    } catch {
      // Secondary telemetry must never fail subscription pricing refresh.
    }
  }
  return slice;
}
