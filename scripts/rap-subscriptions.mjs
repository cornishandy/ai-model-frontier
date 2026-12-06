// Immutable-revision Real API Pricing (RAP) evidence adapter for subscription allowances.
// Fetches derived/points.json, data/conventions.json, and optional data/subscription-quotas.json
// from the exact same GitHub commit SHA; delegates sole plan identity to scripts/subscription-sellers.mjs.
import {
  FAMILY_POOL,
  VERIFIED_CACHE_RATIOS,
  VALIDATED_RAW_ROWS,
  PROMO_EXPIRIES,
  SUB_CAPS,
  AUDITED_SCALED_TARGETS,
  rapModelToFamily,
} from './build-allowances.mjs';
import { identifyPlan as defaultIdentifyPlan } from './subscription-sellers.mjs';

export const RAP_REPO = 'Fei2411/real-api-pricing';
export const RAP_COMMIT_API = `https://api.github.com/repos/${RAP_REPO}/commits/main`;
export const RAP_COMMIT_ATOM = `https://github.com/Fei-Craft/real-api-pricing/commits/main.atom`;
export const RAP_COMMIT_ATOM_CANONICAL = `https://github.com/Fei2411/real-api-pricing/commits/main.atom`;

const UA = 'ai-model-frontier/1.0 (+https://github.com/cornishandy/ai-model-frontier)';
const FOUR_LABS = new Set(['openai', 'anthropic', 'google', 'xai']);
const SHA_RE = /^[0-9a-f]{7,40}$/i;
const FULL_SHA_RE = /^[0-9a-f]{40}$/i;
const SAFE_ID_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i;
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const YM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RANGE_RE = /^\d{4}-\d{2}(?:-\d{2})?(?:~\d{4}-\d{2}(?:-\d{2})?)?$/;

// Documented first-party weekly plans whose shared weekly pool / tier worth multipliers are verified by seller terms.
// Plan identity itself ALWAYS comes exclusively from identifyPlan() in scripts/subscription-sellers.mjs.
const KNOWN_WEEKLY_PLANS = new Set([
  'chatgpt_plus',
  'chatgpt_pro_10x',
  'chatgpt_pro_20x',
  'chatgpt_pro_500',
  'claude_pro',
  'claude_max_5x',
  'claude_max_20x',
  'claude_team',
  'google_ai_pro_us',
  'google_ai_ultra_5x_us',
  'google_ai_ultra_20x_us',
  'supergrok',
  'supergrok_lite',
  'supergrok_plus',
  'supergrok_heavy',
]);

const KNOWN_SHARED_WEEK_PLANS = new Set([
  'chatgpt_plus',
  'chatgpt_pro_10x',
  'chatgpt_pro_20x',
  'chatgpt_pro_500',
  'claude_pro',
  'claude_max_5x',
  'claude_max_20x',
  'claude_team',
  'supergrok',
  'supergrok_lite',
  'supergrok_plus',
  'supergrok_heavy',
]);

const OFFICIAL_WORTH_MULTS = {
  google_ai_pro_us: 1,
  google_ai_ultra_5x_us: 5,
  google_ai_ultra_20x_us: 20,
};

const OFFICIAL_HOSTS_BY_LAB = {
  openai: ['openai.com', 'chatgpt.com'],
  anthropic: ['anthropic.com', 'claude.ai', 'claude.com'],
  google: ['google.com', 'gemini.google', 'ai.google.dev', 'antigravity.google'],
  xai: ['x.ai', 'grok.com', 'x.com'],
};

const RESELLER_OR_OTHER_PLAN_RE = /(?:^|[\s_./-])(devin|droid|factory|cursor|command[_ ]?code|opencode|opendesign|ollama|kimi|glm|zhipu|minimax|stepfun|step[_ ]?plan|mimo|aliyun|qwen|deepseek|mistral|tencent|meituan|windsurf|trae|copilot|github|poe|openrouter|perplexity|amp|augment|zed|jetbrains|vertex|bedrock|azure|aws|amazon|meta|microsoft|together|fireworks|groq|cerebras|deepinfra|replicate|hugging\s*face|venice|kilo|cline|roo)(?:$|[\s_./-])/i;

const SELLER_NAMESPACE_PATTERNS = [
  ['openai', /^(?:chatgpt|openai|codex)(?:$|[\s_.-])/i],
  ['anthropic', /^(?:claude|anthropic)(?:$|[\s_.-])/i],
  ['google', /^(?:google|gemini)(?:$|[\s_.-])/i],
  ['xai', /^(?:supergrok|grok|xai|x[\s_-]?(?:basic|plus|premium\+?|super|ultra|pro|max|heavy))(?:$|[\s_.-])/i],
];

const RAP_DATE_POLICY_TAG_RE = /\s*\(\d{1,2}\/\d{1,2}\+\)$/;

const WEEKLY_EVIDENCE_RE = /(?:周额度|周窗|周池|周条|周剩余|周\$|4周|\/周|整周|平常周|健康周|每周|\bweekly\b|\/week|\bper\s*week\b|\b7[\s-]?day\b|\b7d\b)/i;
const UNKNOWN_POOL_RE = /(?:面板周额度未知|未知周额度|\bunknown[\s_-]*pool\b|\bunknown[\s_-]*reset\b|\bunverified[\s_-]*pool\b|\bunclassified[\s_-]*pool\b|\bno\s+weekly\s+(?:pool|quota|limit)\b)/i;
const PLACEHOLDER_NO_SAMPLE_RE = /(?:占位值|无实测样本|\bplaceholder\b|\bno\s+empirical\s+sample\b)/i;
const NON_WEEKLY_POOL_RE = /(?:独立月池|月池\s*=\s*周池\s*[×x]\s*5|[×x]\s*5\s*周|30天窗|\bmonthly[- ]only\b|\bno\s+weekly\s+reset\b|\bdaily[- ]only\b|\b5h[- ]only\b)/i;
const SHARED_WEEK_POOL_EVIDENCE_RE = /(?:共享周池|共享周条|共享周额度|\bshared[\s_-]*week(?:ly)?(?:\s+pool|\s+limit)?\b|Plus\s*[×x]\s*官方|Pro\s*[×x]\s*官方|面板周额度\$\d+)/i;
const SEPARATE_POOL_RE = /\b(?:separate|independent|dedicated)\s+(?:quota\s+)?pool\b|独立(?:周)?池/i;

const PRELIMINARY_PROBE_RE = /(?:\bpreliminary\b|\btiny[\s_-]*probe\b|\bprovisional\b|暂估|初步探针)/i;
const UNRESOLVED_CONFLICT_RE = /(?:\bunresolved\s+conflict\b|未解冲突|多源并列，未选定)/i;

const OFFICIAL_SCALING_RE = /(?:官方\s*\$?\d+[^\n;。]*倍率|官方\s*\d+\s*[×x]|官方\s*worth\s*倍率|三段\s*credits|面板周额度\$\d+|\bofficial\s+(?:tier\s+)?(?:multiplier|scaling|worth|credit))/i;
const ASSUMED_OR_PROXY_DERIVED_RE = /(?:标价比|混合价比|同订阅额度假设|假设同额度|\binferred\b|\bproxy\b|\bassumed\b|\blist[- ]price\s+ratio\b)/i;
const DERIVED_SOURCE_PREFIX_RE = /^(?:由同套餐|Plus\s*[×x]|Pro\s*[×x]|面板周额度\$|derived\b|scaled\b|inferred\b|extrapolated\b)/i;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function isSafeId(s) {
  return typeof s === 'string' && SAFE_ID_RE.test(s) && !Object.hasOwn(Object.prototype, s);
}

export function isCalendarDay(s) {
  if (typeof s !== 'string' || !YMD_RE.test(s)) return false;
  const ms = Date.parse(s);
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(s);
}

function isValidDatePart(part) {
  return isCalendarDay(part) || YM_RE.test(part);
}

export function isValidDateRange(s) {
  if (typeof s !== 'string' || !DATE_RANGE_RE.test(s)) return false;
  const parts = s.split('~');
  if (parts.length < 1 || parts.length > 2) return false;
  if (!parts.every(isValidDatePart)) return false;
  if (parts.length === 2 && parts[0] > parts[1]) return false;
  return true;
}

export function endDate(s) {
  return String(s || '').split('~').at(-1) || '';
}

export function normalizeRapFamily(rapModel) {
  return rapModelToFamily(rapModel);
}

export function rapRawUrl(revision, relPath) {
  return `https://raw.githubusercontent.com/${RAP_REPO}/${revision}/${relPath}`;
}

export function rapBlobUrl(revision, relPath) {
  return `https://github.com/${RAP_REPO}/blob/${revision}/${relPath}`;
}

function mapVendorToLab(vendor) {
  const s = String(vendor || '').trim().toLowerCase();
  if (!s) return null;
  if (s === 'openai') return 'openai';
  if (s === 'anthropic') return 'anthropic';
  if (s === 'google') return 'google';
  if (s === 'xai' || s === 'spacexai' || s === 'x.ai') return 'xai';
  return null;
}

function isOfficialLabUrl(rawUrl, lab) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    const allowed = OFFICIAL_HOSTS_BY_LAB[lab] || [];
    return allowed.some(dom => host === dom || host.endsWith('.' + dom));
  } catch {
    return false;
  }
}

function inferPlanSellerLab(rawPlanId, planName, quotaPlan) {
  // Match plan seller strictly independently of model vendor (p.vendor).
  if (quotaPlan?.provider) {
    const mapped = mapVendorToLab(quotaPlan.provider);
    if (mapped) return { lab: mapped, rejectedReseller: false };
    return { lab: null, rejectedReseller: true };
  }
  const idStr = String(rawPlanId || '').trim();
  const nameStr = String(planName || '').trim();
  if (RESELLER_OR_OTHER_PLAN_RE.test(idStr) || RESELLER_OR_OTHER_PLAN_RE.test(nameStr)) {
    return { lab: null, rejectedReseller: true };
  }
  let idLab = null;
  let nameLab = null;
  for (const [lab, re] of SELLER_NAMESPACE_PATTERNS) {
    if (!idLab && re.test(idStr)) idLab = lab;
    if (!nameLab && re.test(nameStr)) nameLab = lab;
  }
  if (idLab && nameLab && idLab !== nameLab) {
    return { lab: null, rejectedReseller: true };
  }
  return { lab: idLab || nameLab || null, rejectedReseller: false };
}

function normalizeMixEntry(name, raw) {
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid RAP workload mix ${name}: expected object`);
  }
  const cached = Number(raw.cache ?? raw.cached ?? 0);
  const input = Number(raw.input ?? 0);
  const write5m = Number(raw.cacheWrite ?? raw.write5m ?? 0);
  const output = Number(raw.output ?? 0);
  const parts = [cached, input, write5m, output];
  if (parts.some(n => !Number.isFinite(n) || n < 0)) {
    throw new Error(`Invalid RAP workload mix ${name}: negative or non-finite weight`);
  }
  const sum = cached + input + write5m + output;
  if (Math.abs(sum - 1) > 1e-4) {
    throw new Error(`Invalid RAP workload mix ${name}: weights sum to ${sum}, expected 1`);
  }
  return { cached, input, write5m, output };
}

export function parseConventionsMixes(conventions) {
  if (!isPlainObject(conventions)) {
    throw new Error('Corrupt RAP conventions.json: expected JSON object');
  }
  const date = conventions.updatedAt ?? conventions.updated_at;
  if (!isCalendarDay(date)) {
    throw new Error(`Corrupt RAP conventions.json: invalid updatedAt ${JSON.stringify(date)}`);
  }
  const monthWeeks = Number(conventions.monthWeeks);
  if (!Number.isFinite(monthWeeks) || monthWeeks <= 0) {
    throw new Error(`Corrupt RAP conventions.json: invalid monthWeeks ${JSON.stringify(conventions.monthWeeks)}`);
  }
  const usdPerCnyRaw = conventions.usdPerCny;
  const usdPerCny = usdPerCnyRaw == null ? null : Number(usdPerCnyRaw);
  if (usdPerCny !== null && (!Number.isFinite(usdPerCny) || usdPerCny <= 0)) {
    throw new Error(`Corrupt RAP conventions.json: invalid usdPerCny ${JSON.stringify(usdPerCnyRaw)}`);
  }

  const mixes = {};
  for (const [key, val] of Object.entries(conventions)) {
    const m = /^([a-z][a-zA-Z0-9_-]*)TokenMix$/.exec(key);
    if (m) {
      mixes[m[1]] = normalizeMixEntry(m[1], val);
    }
  }
  for (const containerKey of ['tokenMixes', 'workloads']) {
    if (isPlainObject(conventions[containerKey])) {
      for (const [name, val] of Object.entries(conventions[containerKey])) {
        if (!isSafeId(name)) throw new Error(`Invalid RAP workload mix name: ${name}`);
        mixes[name] = normalizeMixEntry(name, val);
      }
    }
  }
  if (!mixes.standard) {
    throw new Error('Corrupt RAP conventions.json: missing standardTokenMix');
  }
  return { date, monthWeeks, usdPerCny, mixes };
}

function normalizeListPrice(raw, usdPerCny) {
  if (!isPlainObject(raw)) return null;
  const currency = String(raw.currency || 'USD').toUpperCase();
  let rate = 1;
  if (currency === 'USD') {
    rate = 1;
  } else if (currency === 'CNY' && Number.isFinite(usdPerCny) && usdPerCny > 0) {
    rate = usdPerCny;
  } else {
    return null;
  }
  if (raw.input == null || raw.input === '' || raw.output == null || raw.output === '' || raw.cached == null || raw.cached === '') {
    return null;
  }
  const input = Number(raw.input) / rate;
  const cached = Number(raw.cached) / rate;
  const output = Number(raw.output) / rate;
  const write5m = raw.write5m != null && raw.write5m !== '' ? Number(raw.write5m) / rate : undefined;
  if (
    !Number.isFinite(input) || input <= 0 ||
    !Number.isFinite(output) || output <= 0 ||
    !Number.isFinite(cached) || cached < 0 ||
    (write5m !== undefined && (!Number.isFinite(write5m) || write5m < 0))
  ) {
    return null;
  }
  return write5m !== undefined ? { input, cached, output, write5m } : { input, cached, output };
}

function blendListPrice(lp, workload, mixes) {
  const mixKey = workload === 'measured' ? 'standard' : workload;
  const m = Object.hasOwn(mixes, mixKey) ? mixes[mixKey] : null;
  if (!m || !lp) return null;
  const write5m = lp.write5m != null ? lp.write5m : lp.input * 1.25;
  const val = m.cached * lp.cached + m.input * lp.input + (m.write5m || 0) * write5m + m.output * lp.output;
  return Number.isFinite(val) && val > 0 ? val : null;
}

function median(nums) {
  if (!nums.length) return null;
  const s = nums.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function normalizeExplicitPeriod(raw) {
  if (raw == null || raw === '') return null;
  const s = String(raw).trim().toLowerCase();
  if (['week', 'weekly', '7d', '7-day', '7_day'].includes(s)) return 'week';
  if (['month', 'monthly', '30d', '30-day', '30_day'].includes(s)) return 'month';
  if (['day', 'daily', '24h'].includes(s)) return 'day';
  if (['5h', '5-hour', 'hourly'].includes(s)) return '5h';
  if (['year', 'annual', 'yearly'].includes(s)) return 'year';
  return s;
}

function inferGooglePoolFromText(text) {
  const s = String(text || '');
  if (/\bgoogle_pro_pool\b/i.test(s) || /同池[^。\n]*(?:Neon|Carbon|Pro\s*pool)/i.test(s)) return 'google_pro_pool';
  if (/\bgoogle_fast_pool\b/i.test(s) || /同池[^。\n]*(?:Flash|Hydrogen|Fast\s*pool)/i.test(s)) return 'google_fast_pool';
  if (/\bgoogle_argon_pool\b/i.test(s) || /同池[^。\n]*(?:Argon)/i.test(s)) return 'google_argon_pool';
  return null;
}

function resolvePoolAndReset(p, { planId, family, lab, quotaPlan, monthWeeks }) {
  const sourceText = String(p.source || '');
  const noteText = String(p.note || '');
  const fromText = String(p.data_date_from || '');
  const combined = `${sourceText} ${noteText} ${fromText}`;

  if (p.unmetered === true) {
    return { rejected: true, reason: 'unmetered' };
  }
  if (PLACEHOLDER_NO_SAMPLE_RE.test(combined)) {
    return { rejected: true, reason: 'placeholder_no_sample' };
  }

  const explicitPeriod = normalizeExplicitPeriod(p.period ?? p.reset_period ?? p.reset_window);
  if (explicitPeriod && explicitPeriod !== 'week') {
    const rawPool = typeof (p.pool ?? p.quota_pool) === 'string' ? String(p.pool ?? p.quota_pool).trim() : null;
    const pool = rawPool && isSafeId(rawPool) && !['unknown', 'unknown_pool', 'unclassified_pool'].includes(rawPool)
      ? rawPool
      : null;
    return { weekly: false, period: explicitPeriod, pool, reason: `non_weekly_period:${explicitPeriod}` };
  }

  const rawPoolInput = p.pool ?? p.quota_pool;
  if (rawPoolInput != null && String(rawPoolInput).trim() !== '') {
    const cleaned = String(rawPoolInput).trim();
    if (['unknown', 'unknown_pool', 'unclassified_pool'].includes(cleaned.toLowerCase())) {
      return { weekly: false, period: null, pool: 'unknown_pool', reason: 'explicit_unknown_pool' };
    }
  }

  if (UNKNOWN_POOL_RE.test(combined)) {
    return { weekly: false, period: null, pool: 'unknown_pool', reason: 'unknown_pool_in_evidence' };
  }
  if (NON_WEEKLY_POOL_RE.test(combined)) {
    return { weekly: false, period: 'month', pool: null, reason: 'non_weekly_pool_in_evidence' };
  }

  if (quotaPlan?.billingCycle && !['monthly', 'weekly'].includes(String(quotaPlan.billingCycle).toLowerCase())) {
    return { weekly: false, period: null, pool: 'unknown_pool', reason: `incompatible_billing_cycle:${quotaPlan.billingCycle}` };
  }

  // Positive weekly reset verification
  const quotaHasWeekly = Boolean(
    quotaPlan &&
    (/weekly/i.test(String(quotaPlan.quotaBasis || '')) ||
      (Array.isArray(quotaPlan.models) && quotaPlan.models.some(m => Number(m?.weeklyYi) > 0)))
  );
  const hasWeeklyReset =
    explicitPeriod === 'week' ||
    WEEKLY_EVIDENCE_RE.test(combined) ||
    quotaHasWeekly ||
    KNOWN_WEEKLY_PLANS.has(planId);

  if (!hasWeeklyReset || !(monthWeeks > 0)) {
    return { weekly: false, period: null, pool: 'unknown_pool', reason: 'unverified_weekly_reset' };
  }

  // Resolve pool explicitly — NEVER default an unknown plan or unknown Google family to 'shared_week'.
  let pool = null;
  if (rawPoolInput != null && String(rawPoolInput).trim() !== '') {
    const cleaned = String(rawPoolInput).trim();
    if (!isSafeId(cleaned)) {
      return { weekly: false, period: null, pool: 'unknown_pool', reason: 'invalid_pool_id' };
    }
    pool = cleaned;
  } else if (Object.hasOwn(FAMILY_POOL, family)) {
    pool = FAMILY_POOL[family];
  } else if (lab === 'google') {
    pool = inferGooglePoolFromText(combined);
    if (!pool) {
      return { weekly: false, period: null, pool: 'unknown_pool', reason: 'unknown_google_family_pool' };
    }
  } else if (KNOWN_SHARED_WEEK_PLANS.has(planId) && !SEPARATE_POOL_RE.test(combined)) {
    pool = 'shared_week';
  } else if (SHARED_WEEK_POOL_EVIDENCE_RE.test(combined) && !SEPARATE_POOL_RE.test(combined)) {
    pool = 'shared_week';
  } else {
    return { weekly: false, period: null, pool: 'unknown_pool', reason: SEPARATE_POOL_RE.test(combined) ? 'separate_unnamed_pool' : 'unknown_plan_pool' };
  }

  return { weekly: true, period: 'week', weeks: monthWeeks, pool };
}

function classifyEvidence(p, { rawValidated }) {
  const sourceText = String(p.source || '');
  const noteText = String(p.note || '');
  const fromText = String(p.data_date_from || '');
  const combined = `${sourceText} ${noteText} ${fromText}`;

  const deltaPp = p.delta_pp ?? p.points_pp ?? p.sample_pp;
  const isTinyProbe = deltaPp != null && Number.isFinite(Number(deltaPp)) && Number(deltaPp) > 0 && Number(deltaPp) < 1;
  const isPreliminary = p.preliminary === true || p.is_preliminary === true || isTinyProbe || PRELIMINARY_PROBE_RE.test(combined);
  const hasConflict = p.conflict === true || p.unresolved_conflict === true || UNRESOLVED_CONFLICT_RE.test(combined);

  const kind = String(p.data_date_kind || '').trim().toLowerCase();
  const hasDerivedFrom = fromText.trim().length > 0;
  const isDerived =
    kind === 'derived' ||
    hasDerivedFrom ||
    (!kind && DERIVED_SOURCE_PREFIX_RE.test(sourceText.trim()));
  const isDirect = (kind === 'sample' || kind === 'official') && !hasDerivedFrom;

  if (hasConflict) {
    return {
      sourceClass: 'conflict',
      lane: 2,
      isDirect: false,
      isDerived,
      isPreliminary,
      hasConflict: true,
    };
  }

  const isInferredFlag = p.inferred === true || ASSUMED_OR_PROXY_DERIVED_RE.test(sourceText + ' ' + noteText);

  if (isDirect && !isInferredFlag) {
    if (p.confidence === 'low' || isPreliminary) {
      return {
        sourceClass: 'measured_low',
        lane: 2,
        isDirect: true,
        isDerived: false,
        isPreliminary,
        hasConflict: false,
      };
    }
    return {
      sourceClass: rawValidated ? 'measured_raw' : 'measured',
      lane: 1,
      isDirect: true,
      isDerived: false,
      isPreliminary: false,
      hasConflict: false,
    };
  }

  if (isDerived && !isInferredFlag) {
    const explicitOfficial = p.scaling_basis === 'official' || p.official_scaling === true;
    const isOfficialScaling =
      p.confidence !== 'low' &&
      !isPreliminary &&
      (explicitOfficial || OFFICIAL_SCALING_RE.test(combined));
    if (isOfficialScaling) {
      return {
        sourceClass: 'scaled',
        lane: 1,
        isDirect: false,
        isDerived: true,
        isPreliminary: false,
        hasConflict: false,
      };
    }
    return {
      sourceClass: 'inferred',
      lane: 2,
      isDirect: false,
      isDerived: true,
      isPreliminary,
      hasConflict: false,
    };
  }

  // Missing or unrecognized data_date_kind is never automatically promoted to 'measured'.
  return {
    sourceClass: 'inferred',
    lane: 2,
    isDirect: false,
    isDerived: false,
    isPreliminary,
    hasConflict: false,
  };
}

function candidateRank(c) {
  if (c.status === 'expired' || c.status === 'retired') return 5;
  if (c.sourceClass === 'conflict') return 0;
  if (!c.weekly) return 0;
  return { measured: 4, measured_raw: 4, scaled: 3, measured_low: 2, inferred: 1 }[c.sourceClass] || 0;
}

function confidenceRank(conf) {
  return { high: 3, medium: 2, low: 1 }[conf] || 0;
}

function resolveCandidateCompetition(existing, incoming) {
  // Never blend competing measurements. Direct credible readings outrank preliminary/scaled/inferred;
  // unresolved same-rank same-date conflicts are disclosed and excluded from the measured frontier.
  const rOld = candidateRank(existing);
  const rNew = candidateRank(incoming);
  if (rNew !== rOld) {
    const winner = rNew > rOld ? incoming : existing;
    const loser = rNew > rOld ? existing : incoming;
    return {
      ...winner,
      superseded: [
        ...(winner.superseded || []),
        {
          sourceId: loser.rawId,
          sourceClass: loser.sourceClass,
          dataDate: loser.dataDate,
          allowanceWk: loser.allowanceWk,
          confidence: loser.confidence,
        },
      ],
    };
  }

  if (existing.isPreliminary !== incoming.isPreliminary) {
    const winner = incoming.isPreliminary ? existing : incoming;
    const loser = incoming.isPreliminary ? incoming : existing;
    return {
      ...winner,
      superseded: [
        ...(winner.superseded || []),
        {
          sourceId: loser.rawId,
          sourceClass: loser.sourceClass,
          dataDate: loser.dataDate,
          allowanceWk: loser.allowanceWk,
          confidence: loser.confidence,
          reason: 'preliminary',
        },
      ],
    };
  }

  const dOld = endDate(existing.dataDate);
  const dNew = endDate(incoming.dataDate);
  if (dNew !== dOld) {
    const winner = dNew > dOld ? incoming : existing;
    const loser = dNew > dOld ? existing : incoming;
    return {
      ...winner,
      superseded: [
        ...(winner.superseded || []),
        {
          sourceId: loser.rawId,
          sourceClass: loser.sourceClass,
          dataDate: loser.dataDate,
          allowanceWk: loser.allowanceWk,
          confidence: loser.confidence,
        },
      ],
    };
  }

  const cOld = confidenceRank(existing.confidence);
  const cNew = confidenceRank(incoming.confidence);
  if (cNew !== cOld) {
    const winner = cNew > cOld ? incoming : existing;
    const loser = cNew > cOld ? existing : incoming;
    return {
      ...winner,
      superseded: [
        ...(winner.superseded || []),
        {
          sourceId: loser.rawId,
          sourceClass: loser.sourceClass,
          dataDate: loser.dataDate,
          allowanceWk: loser.allowanceWk,
          confidence: loser.confidence,
        },
      ],
    };
  }

  const poolDiffers = existing.pool !== incoming.pool;
  const valDiffers =
    Number.isFinite(existing.allowanceWk) &&
    Number.isFinite(incoming.allowanceWk) &&
    Math.abs(existing.allowanceWk - incoming.allowanceWk) / Math.max(existing.allowanceWk, incoming.allowanceWk) > 0.05;

  if (rNew >= 3 && (poolDiffers || valDiffers)) {
    return {
      ...incoming,
      weekly: false,
      allowanceWk: null,
      sourceClass: 'conflict',
      lane: 2,
      conflict: {
        reason: poolDiffers ? 'conflicting_pools' : 'conflicting_measurements',
        candidates: [
          { sourceId: existing.rawId, allowanceWk: existing.allowanceWk, pool: existing.pool, dataDate: existing.dataDate },
          { sourceId: incoming.rawId, allowanceWk: incoming.allowanceWk, pool: incoming.pool, dataDate: incoming.dataDate },
        ],
      },
    };
  }

  return existing;
}

function siblingAllowanceMultiplier(directRows, plans, donorPlanId, targetPlanId, donorWorkload, excludeFamily) {
  const donorPlan = plans[donorPlanId];
  const targetPlan = plans[targetPlanId];
  if (!donorPlan || !targetPlan || !(donorPlan.fee > 0) || !(targetPlan.fee > 0)) return null;

  const pByFam = new Map();
  const qByFam = new Map();
  for (const r of directRows) {
    if (!r.weekly || r.family === excludeFamily || r.confidence === 'low' || r.lane !== 1) continue;
    if (r.planId === targetPlanId) pByFam.set(r.family, r);
    if (r.planId === donorPlanId) qByFam.set(r.family, r);
  }
  const donorIsRaw = donorWorkload === 'measured';
  const eligible = [];
  for (const [sFam, rp] of pByFam) {
    const rq = qByFam.get(sFam);
    if (!rq || rp.workload !== rq.workload) continue;
    if ((rp.workload === 'measured') !== donorIsRaw) continue;
    eligible.push({ sFam, workload: rp.workload, shareRatio: rp.share / rq.share });
  }
  if (!eligible.length) return null;
  const exactWk = eligible.filter(s => s.workload === donorWorkload);
  const pool = exactWk.length ? exactWk : eligible;
  const shareRatioMed = median(pool.map(s => s.shareRatio));
  const allowanceMult = (targetPlan.fee / donorPlan.fee) / shareRatioMed;
  return {
    allowanceMult,
    shareRatio: shareRatioMed,
    siblings: pool.map(s => s.sFam).sort(),
  };
}

function buildRowNote(c) {
  if (c.sourceClass === 'conflict') {
    return 'Unresolved conflict between competing Real API Pricing readings; excluded from the measured frontier.';
  }
  if (!c.weekly) {
    return `Weekly quota withheld (${c.withholdReason || 'unverified pool or reset period'}); plan-price ratio only (Real API Pricing).`;
  }
  if (c.sourceClass === 'measured_raw') {
    return `Modeled from corroborated raw-token sample (${c.confidence} confidence, Real API Pricing).`;
  }
  if (c.sourceClass === 'measured') {
    return `Directly measured quota (${c.confidence} confidence, Real API Pricing).`;
  }
  if (c.sourceClass === 'measured_low') {
    return c.isPreliminary
      ? `Preliminary or small-sample reading (${c.confidence} confidence, Real API Pricing; excluded from measured frontier).`
      : `Directly measured quota (${c.confidence} confidence, Real API Pricing).`;
  }
  if (c.sourceClass === 'scaled') {
    return `Officially supported tier/credit scaling (${c.confidence} confidence, Real API Pricing).`;
  }
  return `Inferred or extrapolated from another model/tier (${c.confidence} confidence, Real API Pricing; excluded from measured frontier).`;
}

export function parseRapSnapshot({
  pointsData,
  conventions,
  quotasData = null,
  revision,
  models = [],
  identifyPlan = defaultIdentifyPlan,
} = {}) {
  if (typeof identifyPlan !== 'function') {
    throw new Error('identifyPlan function from scripts/subscription-sellers.mjs is required');
  }
  if (!SHA_RE.test(String(revision || ''))) {
    throw new Error(`Invalid immutable RAP revision: ${JSON.stringify(revision)}`);
  }
  if (!isPlainObject(pointsData) || !Array.isArray(pointsData.points) || !pointsData.points.length) {
    throw new Error('Corrupt RAP points.json: expected object with non-empty points array');
  }

  const parsedConv = parseConventionsMixes(conventions);
  const pointsDate = pointsData.generatedAt ?? pointsData.generated_at;
  if (!isCalendarDay(pointsDate)) {
    throw new Error(`Corrupt RAP points.json: invalid generatedAt ${JSON.stringify(pointsDate)}`);
  }
  if (pointsDate !== parsedConv.date) {
    throw new Error(`RAP revision mismatch: points.json generatedAt (${pointsDate}) !== conventions.json updatedAt (${parsedConv.date})`);
  }
  if (pointsData.mix != null) {
    if (!isPlainObject(pointsData.mix)) {
      throw new Error('Corrupt RAP points.json: invalid mix field');
    }
    const pmCached = Number(pointsData.mix.cache ?? pointsData.mix.cached ?? 0);
    const pmInput = Number(pointsData.mix.input ?? 0);
    const pmOutput = Number(pointsData.mix.output ?? 0);
    const std = parsedConv.mixes.standard;
    if (
      Math.abs(pmCached - std.cached) > 1e-4 ||
      Math.abs(pmInput - std.input) > 1e-4 ||
      Math.abs(pmOutput - std.output) > 1e-4
    ) {
      throw new Error('RAP revision mismatch: points.json standard mix disagrees with conventions.json standardTokenMix');
    }
  }

  if (quotasData !== null && (!isPlainObject(quotasData) || !Array.isArray(quotasData.plans))) {
    throw new Error('Corrupt RAP subscription-quotas.json: expected object with plans array');
  }

  const quotaByPlanId = new Map();
  for (const qp of quotasData?.plans || []) {
    if (qp?.planId) quotaByPlanId.set(String(qp.planId), qp);
  }

  // Index AA model list prices (non-deprecated preferred)
  const aaPrices = new Map();
  for (const m of Array.isArray(models) ? models : []) {
    if (!m?.family || !(m.priceInput > 0) || !(m.priceOutput > 0)) continue;
    const prev = aaPrices.get(m.family);
    const rawCached = m.priceCached ?? m.priceCacheRead ?? m.cachedInput ?? null;
    const hasCached = rawCached !== null && rawCached !== '' && Number.isFinite(Number(rawCached)) && Number(rawCached) >= 0;
    if (!prev || (prev.deprecated && !m.deprecated)) {
      aaPrices.set(m.family, {
        input: Number(m.priceInput),
        output: Number(m.priceOutput),
        ...(hasCached ? { cached: Number(rawCached) } : {}),
        deprecated: !!m.deprecated,
      });
    }
  }

  // Harvest list prices from the same RAP revision (metered/api preferred over subscription rows)
  const rapApiPrices = new Map();
  const rapSubPrices = new Map();
  const seenRawIds = new Set();
  for (const p of pointsData.points) {
    if (!isPlainObject(p)) {
      throw new Error('Corrupt RAP points.json: point entry is not an object');
    }
    const rawId = String(p.id || '');
    if (rawId) {
      if (seenRawIds.has(rawId)) {
        throw new Error(`Corrupt RAP points.json: duplicate point id ${rawId}`);
      }
      seenRawIds.add(rawId);
    }
    if (!p.list_price) continue;
    const rawModel = p.model || rawId.split('::')[1];
    const fam = normalizeRapFamily(rawModel);
    if (!isSafeId(fam)) continue;
    const lp = normalizeListPrice(p.list_price, parsedConv.usdPerCny);
    if (!lp) continue;
    if (p.billing === 'api' || p.billing === 'metered') {
      if (!rapApiPrices.has(fam)) rapApiPrices.set(fam, lp);
    } else if (!rapSubPrices.has(fam)) {
      rapSubPrices.set(fam, lp);
    }
  }

  const pointsBlobUrl = rapBlobUrl(revision, 'derived/points.json');
  const conventionsBlobUrl = rapBlobUrl(revision, 'data/conventions.json');

  const accounting = {
    totalSubRows: 0,
    directKept: 0,
    weeklyEmitted: 0,
    withheldWeeklyEmitted: 0,
    scaledCompiled: 0,
    expiredCompiled: 0,
    skippedReseller: 0,
    skippedNonEligible: 0,
    skippedCrossLab: 0,
    skippedFree: 0,
    rejectedUnpriced: 0,
    rejectedInvalid: 0,
    warnings: [],
  };

  const plans = {};
  const seenRawPlanFees = new Map();
  const seenCanonicalPlanFees = new Map();
  const candidatesByKey = new Map();
  const archivedDirectByKey = new Map();

  for (const p of pointsData.points) {
    if (p.billing !== 'subscription') continue;
    accounting.totalSubRows++;

    const rawId = String(p.id || '');
    const idParts = rawId.split('::');
    const [rawPlanId, rawModelPart] = idParts;
    if (idParts.length !== 2 || !rawPlanId || !rawModelPart || !isSafeId(rawPlanId) || !isSafeId(rawModelPart)) {
      accounting.rejectedInvalid++;
      accounting.warnings.push(`Rejected invalid point id: ${rawId}`);
      continue;
    }

    const quotaPlan = quotaByPlanId.get(rawPlanId) || null;
    const planName = String(p.plan_en || p.plan || quotaPlan?.name || rawPlanId).trim();
    const { lab: sellerLab, rejectedReseller } = inferPlanSellerLab(rawPlanId, planName, quotaPlan);
    if (rejectedReseller) {
      accounting.skippedReseller++;
      continue;
    }

    let identified = identifyPlan(planName, sellerLab, rawPlanId);
    if (!identified && quotaPlan?.name && quotaPlan.name.trim() !== planName) {
      identified = identifyPlan(quotaPlan.name.trim(), sellerLab, rawPlanId);
    }
    if (!identified && RAP_DATE_POLICY_TAG_RE.test(planName)) {
      identified = identifyPlan(planName.replace(RAP_DATE_POLICY_TAG_RE, '').trim(), sellerLab, rawPlanId);
    }
    if (!identified) {
      accounting.skippedNonEligible++;
      continue;
    }
    if (
      !isPlainObject(identified) ||
      !isSafeId(identified.id) ||
      !FOUR_LABS.has(identified.lab) ||
      typeof identified.name !== 'string' ||
      !identified.name.trim()
    ) {
      accounting.rejectedInvalid++;
      accounting.warnings.push(`Invalid identifyPlan output for ${rawPlanId}`);
      continue;
    }
    if (sellerLab && identified.lab !== sellerLab) {
      accounting.rejectedInvalid++;
      accounting.warnings.push(`Seller lab mismatch for ${rawPlanId}: inferred ${sellerLab}, identifyPlan ${identified.lab}`);
      continue;
    }

    // Reject cross-lab models (e.g., third-party model hosted on a first-party plan)
    if (p.vendor && String(p.vendor).trim().toLowerCase() !== 'other') {
      const modelLab = mapVendorToLab(p.vendor);
      if (modelLab !== identified.lab) {
        accounting.skippedCrossLab++;
        continue;
      }
    }

    // Skip free tiers
    if (quotaPlan?.billingCycle === 'free' || (p.price_usd != null && p.price_usd !== '' && Number(p.price_usd) === 0)) {
      accounting.skippedFree++;
      continue;
    }

    const planId = identified.id;
    const lab = identified.lab;
    const family = normalizeRapFamily(p.model || rawModelPart);
    if (!isSafeId(family)) {
      accounting.rejectedInvalid++;
      accounting.warnings.push(`Rejected invalid model family on ${rawId}`);
      continue;
    }
    const key = `${planId}::${family}`;

    // Validate observed fee consistency
    let fee = null;
    let feeFromQuotaFile = false;
    if (p.price_usd != null) {
      const nFee = Number(p.price_usd);
      if (!Number.isFinite(nFee) || nFee <= 0) {
        accounting.rejectedInvalid++;
        accounting.warnings.push(`Rejected invalid price_usd on ${rawId}`);
        continue;
      }
      if (seenRawPlanFees.has(rawPlanId) && Math.abs(seenRawPlanFees.get(rawPlanId) - nFee) > 0.01) {
        throw new Error(`Corrupt RAP feed: conflicting price_usd on ${rawPlanId} (${nFee} vs ${seenRawPlanFees.get(rawPlanId)})`);
      }
      if (seenCanonicalPlanFees.has(planId) && Math.abs(seenCanonicalPlanFees.get(planId) - nFee) > 0.01) {
        accounting.rejectedInvalid++;
        accounting.warnings.push(`Rejected conflicting fee across aliases for ${planId}: ${nFee} vs ${seenCanonicalPlanFees.get(planId)}`);
        continue;
      }
      seenRawPlanFees.set(rawPlanId, nFee);
      seenCanonicalPlanFees.set(planId, nFee);
      fee = nFee;
    } else if (quotaPlan?.priceStatus === 'verified_official' && String(quotaPlan.currency || '').toUpperCase() === 'USD' && Number(quotaPlan.priceUsd) > 0) {
      fee = Number(quotaPlan.priceUsd);
      feeFromQuotaFile = true;
    }

    // Register / update discovered plan metadata
    const canonicalQuotaPlan = quotaPlan || quotaByPlanId.get(planId) || null;
    const officialPlanUrl =
      canonicalQuotaPlan?.priceStatus === 'verified_official' && isOfficialLabUrl(canonicalQuotaPlan.sourceUrl, lab)
        ? canonicalQuotaPlan.sourceUrl.trim()
        : null;
    const feeDate =
      feeFromQuotaFile && canonicalQuotaPlan?.priceCheckedAt && isCalendarDay(canonicalQuotaPlan.priceCheckedAt)
        ? canonicalQuotaPlan.priceCheckedAt
        : pointsDate;
    if (!plans[planId]) {
      plans[planId] = {
        id: planId,
        name: identified.name.trim(),
        short: typeof identified.short === 'string' && identified.short.trim() ? identified.short.trim() : identified.name.trim(),
        lab,
        fee,
        dataDate: pointsDate,
        feeDate,
        sourceUrl: officialPlanUrl || pointsBlobUrl,
        sourcePlanId: rawPlanId,
        ...(canonicalQuotaPlan?.region ? { region: canonicalQuotaPlan.region } : {}),
        ...(Object.hasOwn(OFFICIAL_WORTH_MULTS, planId) ? { worthMult: OFFICIAL_WORTH_MULTS[planId] } : {}),
      };
    } else if (plans[planId].fee == null && fee != null) {
      plans[planId].fee = fee;
    }

    // Validate required numerical / date / workload / confidence fields
    const real = Number(p.real_usd_per_mtok);
    const workload = String(p.workload || '');
    const confidence = String(p.confidence || '');
    const dataDate = String(p.data_date || '');
    if (
      !(fee > 0) ||
      !Number.isFinite(real) || real <= 0 ||
      !(workload === 'measured' || Object.hasOwn(parsedConv.mixes, workload)) ||
      !['high', 'medium', 'low'].includes(confidence) ||
      !isValidDateRange(dataDate)
    ) {
      accounting.rejectedInvalid++;
      accounting.warnings.push(`Rejected malformed fields on ${rawId}`);
      continue;
    }

    // Unit consistency check: RAP defines real_usd_per_mtok = price_usd / (monthly_yi * 100)
    if (p.monthly_yi != null && p.monthly_yi !== '') {
      const monthlyYi = Number(p.monthly_yi);
      if (!Number.isFinite(monthlyYi) || monthlyYi <= 0) {
        accounting.rejectedInvalid++;
        accounting.warnings.push(`Rejected invalid monthly_yi on ${rawId}`);
        continue;
      }
      const impliedReal = fee / (monthlyYi * 100);
      if (Math.abs(impliedReal - real) / real > 0.05) {
        accounting.rejectedInvalid++;
        accounting.warnings.push(`Rejected unit mismatch on ${rawId}: real=${real} vs fee/(monthly_yi*100)=${impliedReal}`);
        continue;
      }
    }

    // Resolve list price from same RAP revision or verified AA model prices
    let listPrice = null;
    let listSource = null;
    if (p.list_price) {
      const cand = normalizeListPrice(p.list_price, parsedConv.usdPerCny);
      if (cand) {
        listPrice = cand;
        listSource = 'rap';
      }
    }
    if (!listPrice && rapApiPrices.has(family)) {
      listPrice = rapApiPrices.get(family);
      listSource = 'rap_api';
    }
    if (!listPrice && rapSubPrices.has(family)) {
      listPrice = rapSubPrices.get(family);
      listSource = 'rap_sub';
    }
    if (!listPrice) {
      const aa = aaPrices.get(family);
      if (aa && aa.cached != null) {
        listPrice = { input: aa.input, cached: aa.cached, output: aa.output };
        listSource = 'aa_direct';
      } else if (aa && Object.hasOwn(VERIFIED_CACHE_RATIOS, family)) {
        listPrice = {
          input: aa.input,
          cached: +(aa.input * VERIFIED_CACHE_RATIOS[family]).toPrecision(6),
          output: aa.output,
        };
        listSource = 'aa_verified';
      }
    }

    let L = listPrice ? blendListPrice(listPrice, workload, parsedConv.mixes) : null;
    if (!L && workload === 'standard' && Number.isFinite(Number(p.list_blended_usd_per_mtok)) && Number(p.list_blended_usd_per_mtok) > 0) {
      L = Number(p.list_blended_usd_per_mtok);
      listSource = 'rap_blended';
    }
    if (!L) {
      accounting.rejectedUnpriced++;
      accounting.warnings.push(`Rejected unpriced ${key}`);
      continue;
    }

    const share = real / L;
    if (!(share > 0 && share <= 1 && Number.isFinite(share))) {
      accounting.rejectedInvalid++;
      accounting.warnings.push(`Rejected invalid share on ${key}`);
      continue;
    }

    // Check pool and reset window BEFORE computing weekly allowance
    const poolInfo = resolvePoolAndReset(p, {
      planId,
      family,
      lab,
      quotaPlan: canonicalQuotaPlan,
      monthWeeks: parsedConv.monthWeeks,
    });
    if (poolInfo.rejected) {
      accounting.rejectedInvalid++;
      accounting.warnings.push(`Rejected ${key}: ${poolInfo.reason}`);
      continue;
    }

    const candidateAllowanceWk = poolInfo.weekly ? (fee / share) / poolInfo.weeks : null;
    if (poolInfo.weekly && !(candidateAllowanceWk > 0 && Number.isFinite(candidateAllowanceWk))) {
      accounting.rejectedInvalid++;
      accounting.warnings.push(`Rejected non-positive allowance on ${key}`);
      continue;
    }

    // Raw unnormalized workload rows require corroboration (prevent fabricating a workload mix)
    let rawValidated = false;
    if (workload === 'measured') {
      const pin = Object.hasOwn(VALIDATED_RAW_ROWS, key) ? VALIDATED_RAW_ROWS[key] : null;
      if (!pin || !poolInfo.weekly) {
        accounting.rejectedUnpriced++;
        accounting.warnings.push(`Rejected uncorroborated raw-mix ${key}`);
        continue;
      }
      const dateMatch = dataDate === pin.dataDate;
      const rateMatch = Math.abs(real - pin.real) / pin.real <= pin.tol;
      const worthMatch = candidateAllowanceWk >= pin.minWkWorth && candidateAllowanceWk <= pin.maxWkWorth;
      if (!dateMatch || !rateMatch || !worthMatch) {
        accounting.rejectedUnpriced++;
        accounting.warnings.push(`Rejected drifted raw-mix ${key}`);
        continue;
      }
      rawValidated = true;
    }

    let listPriceDriftRatio = null;
    const aaLive = aaPrices.get(family);
    if (aaLive && listPrice && listSource !== 'aa_verified' && listSource !== 'aa_direct') {
      const inRatio = aaLive.input / listPrice.input;
      const outRatio = aaLive.output / listPrice.output;
      if (Math.abs(inRatio - 1) > 0.10 || Math.abs(outRatio - 1) > 0.10) {
        listPriceDriftRatio = +inRatio.toFixed(2);
        accounting.warnings.push(`List-price drift on ${key}: ${listPriceDriftRatio}x`);
      }
    }

    const cls = classifyEvidence(p, { rawValidated });
    const isWeeklyValid = poolInfo.weekly && cls.sourceClass !== 'conflict';
    const allowanceWk = isWeeklyValid ? candidateAllowanceWk : null;
    const sourceClass = poolInfo.weekly || cls.sourceClass === 'conflict' ? cls.sourceClass : 'price_ratio';
    const lane = (isWeeklyValid && listPriceDriftRatio == null && cls.sourceClass !== 'inferred') ? cls.lane : 2;

    if (isWeeklyValid) {
      plans[planId].period = 'week';
      plans[planId].weeks = poolInfo.weeks;
    }

    const candidate = {
      rawId,
      key,
      planId,
      family,
      lab,
      fee,
      real,
      L,
      share,
      allowanceWk,
      weekly: isWeeklyValid,
      period: poolInfo.period,
      weeks: isWeeklyValid ? poolInfo.weeks : null,
      pool: poolInfo.pool,
      withholdReason: poolInfo.weekly ? null : poolInfo.reason,
      workload,
      confidence,
      dataDate,
      dataDateKind: p.data_date_kind || null,
      dataDateFrom: p.data_date_from || null,
      promoUntil: p.promo_until && isCalendarDay(String(p.promo_until)) ? String(p.promo_until) : null,
      subCapOverride: Number.isFinite(Number(p.sub_cap)) && Number(p.sub_cap) > 0 && Number(p.sub_cap) < 1 ? Number(p.sub_cap) : null,
      listSource,
      rawValidated,
      listPriceDriftRatio,
      sourceClass,
      lane,
      isDirect: cls.isDirect,
      isDerived: cls.isDerived,
      isPreliminary: cls.isPreliminary,
      conflict: cls.hasConflict ? { reason: 'upstream_unresolved_conflict' } : null,
      superseded: [],
    };

    const prev = candidatesByKey.get(key);
    const chosen = prev ? resolveCandidateCompetition(prev, candidate) : candidate;
    candidatesByKey.set(key, chosen);
    accounting.directKept++;
  }

  const capFor = (planId, family, overrideFrac = null) => {
    if (overrideFrac != null) {
      return { subCap: overrideFrac, subCapLabel: `${Math.round(overrideFrac * 100)}% cap`, subCapNote: null };
    }
    const c = Object.hasOwn(SUB_CAPS, family) ? SUB_CAPS[family] : null;
    if (c && c.plans.includes(planId)) {
      return { subCap: c.fraction, subCapLabel: c.label, subCapNote: c.note };
    }
    return { subCap: 1, subCapLabel: null, subCapNote: null };
  };

  const rows = {};

  // Emit rows from candidates (applying documented promo expiries when observation predates expiry)
  for (const [key, c] of candidatesByKey) {
    const promo = Object.hasOwn(PROMO_EXPIRIES, key) ? PROMO_EXPIRIES[key] : null;
    const promoExpDay = promo ? promo.expiresAt.slice(0, 10) : null;
    const hitStaticPromo = promo && endDate(c.dataDate) <= promoExpDay && pointsDate > promoExpDay;
    const hitFeedPromo = c.promoUntil && c.promoUntil < pointsDate;

    if (hitStaticPromo || hitFeedPromo) {
      if (c.weekly && c.isDirect && c.confidence !== 'low') {
        archivedDirectByKey.set(key, c);
      }
      rows[key] = {
        planId: c.planId,
        family: c.family,
        lab: c.lab,
        allowanceWk: null,
        period: c.period || 'week',
        weeks: c.weeks || parsedConv.monthWeeks,
        pool: c.pool,
        subCap: 1,
        subCapLabel: null,
        subCapNote: null,
        status: 'expired',
        expiresAt: hitStaticPromo ? promo.expiresAt : `${c.promoUntil}T23:59:59Z`,
        reasonCode: 'expired_promo',
        shortReason: hitStaticPromo ? promo.shortReason : `${plans[c.planId].name} offer ended`,
        detailReason: hitStaticPromo ? promo.detailReason : `Promotional offer ended ${c.promoUntil}`,
        sourceClass: 'expired_promo',
        lane: null,
        confidence: c.confidence,
        dataDate: c.dataDate,
        evidence: {
          ids: [hitStaticPromo ? promo.evidenceId : `rap-promo::${key}`, `rap::${c.rawId}`],
          verifiedAt: hitStaticPromo ? promo.verifiedAt : pointsDate,
          sourceUrl: hitStaticPromo ? promo.sourceUrl : pointsBlobUrl,
          conventionsUrl: conventionsBlobUrl,
          revision,
        },
      };
      accounting.expiredCompiled++;
      continue;
    }

    const cap = capFor(c.planId, c.family, c.subCapOverride);
    const activeExpiresAt = c.promoUntil ? `${c.promoUntil}T23:59:59Z` : null;
    const row = {
      planId: c.planId,
      family: c.family,
      lab: c.lab,
      allowanceWk: c.allowanceWk,
      period: c.period,
      weeks: c.weeks,
      pool: c.pool,
      ...cap,
      status: 'active',
      expiresAt: activeExpiresAt,
      reasonCode: c.weekly ? 'ok' : (c.sourceClass === 'conflict' ? 'conflict' : 'no_weekly_evidence'),
      sourceClass: c.sourceClass,
      lane: c.lane,
      confidence: c.confidence,
      dataDate: c.dataDate,
      ...(c.allowanceWk == null ? { priceRatio: c.share, observedFee: c.fee } : {}),
      evidence: {
        ids: [`rap::${c.rawId}`],
        sourceUrl: pointsBlobUrl,
        conventionsUrl: conventionsBlobUrl,
        revision,
        workload: c.workload,
        listSource: c.listSource,
        observedFee: c.fee,
        ...(c.dataDateKind ? { dataDateKind: c.dataDateKind } : {}),
        ...(c.dataDateFrom ? { dataDateFrom: c.dataDateFrom } : {}),
        ...(c.rawValidated ? { rawValidated: true } : {}),
        ...(c.listPriceDriftRatio ? { listPriceDriftRatio: c.listPriceDriftRatio } : {}),
        ...(c.isPreliminary ? { preliminary: true } : {}),
        ...(c.conflict ? { conflict: c.conflict } : {}),
        ...(c.superseded.length ? { superseded: c.superseded } : {}),
        note: buildRowNote(c),
      },
    };
    rows[key] = row;
    if (c.weekly) accounting.weeklyEmitted++;
    else accounting.withheldWeeklyEmitted++;
  }

  // Apply audited official/sibling scaling targets ONLY when:
  // 1) both target & donor plans were discovered via identifyPlan in this feed,
  // 2) no direct row already exists for that key (so direct Neon Ultra 20x/5x measurements always beat older scaling!),
  // 3) donor is a verified weekly direct non-low measurement.
  const directWeeklyCandidates = [...candidatesByKey.values()].filter(
    c => c.weekly && c.isDirect && c.confidence !== 'low' && (c.sourceClass === 'measured' || c.sourceClass === 'measured_raw')
  );

  for (const spec of AUDITED_SCALED_TARGETS) {
    const key = `${spec.planId}::${spec.family}`;
    if (Object.hasOwn(rows, key)) continue;
    const targetPlan = plans[spec.planId];
    const donorPlan = plans[spec.donorPlanId];
    if (!targetPlan || !donorPlan || targetPlan.lab !== donorPlan.lab) continue;

    const donorKey = `${spec.donorPlanId}::${spec.family}`;
    const donor = candidatesByKey.get(donorKey) || archivedDirectByKey.get(donorKey);
    if (!donor || !donor.weekly || !donor.isDirect || donor.confidence === 'low') continue;
    if (rows[donorKey]?.status === 'expired' && !spec.allowArchivedDonor) continue;

    let mult = null;
    let siblings = [];
    if (spec.method === 'worth_mult') {
      if (!(targetPlan.worthMult > 0 && donorPlan.worthMult > 0)) continue;
      mult = targetPlan.worthMult / donorPlan.worthMult;
    } else if (spec.method === 'sibling_median') {
      const s = siblingAllowanceMultiplier(directWeeklyCandidates, plans, spec.donorPlanId, spec.planId, donor.workload, spec.family);
      if (!s) continue;
      mult = s.allowanceMult;
      siblings = s.siblings;
    } else {
      continue;
    }

    const allowanceWk = donor.allowanceWk * mult;
    if (!(allowanceWk > 0 && Number.isFinite(allowanceWk))) continue;
    const cap = capFor(spec.planId, spec.family);
    targetPlan.period = 'week';
    targetPlan.weeks = donor.weeks;

    rows[key] = {
      planId: spec.planId,
      family: spec.family,
      lab: targetPlan.lab,
      allowanceWk,
      period: donor.period,
      weeks: donor.weeks,
      pool: donor.pool,
      ...cap,
      status: 'active',
      expiresAt: null,
      reasonCode: 'ok',
      sourceClass: 'scaled',
      lane: 1,
      confidence: donor.confidence,
      dataDate: donor.dataDate,
      evidence: {
        ids: [spec.evidenceId, `rap::${donor.rawId}`],
        donorPlanId: spec.donorPlanId,
        donorPlanName: donorPlan.name,
        donorFamily: spec.family,
        method: spec.method,
        multiplier: +mult.toPrecision(8),
        siblings,
        verifiedAt: spec.verifiedAt,
        sourceUrl: spec.sourceUrl,
        conventionsUrl: conventionsBlobUrl,
        revision,
        note: spec.note,
      },
    };
    accounting.scaledCompiled++;
  }

  if (!Object.keys(plans).length || !Object.keys(rows).length) {
    throw new Error('Corrupt or empty RAP feed: zero eligible plans or allowance observations');
  }

  return {
    date: pointsDate,
    revision,
    sourceUrl: `https://github.com/${RAP_REPO}/tree/${revision}`,
    license: 'MIT',
    attribution: `Copyright (c) 2026 Fei2411 — Real API Pricing (https://github.com/${RAP_REPO})`,
    monthWeeks: parsedConv.monthWeeks,
    mixes: parsedConv.mixes,
    plans,
    rows,
    accounting: {
      totalSubRows: accounting.totalSubRows,
      directKept: accounting.directKept,
      weeklyEmitted: accounting.weeklyEmitted,
      withheldWeeklyEmitted: accounting.withheldWeeklyEmitted,
      scaledCompiled: accounting.scaledCompiled,
      expiredCompiled: accounting.expiredCompiled,
      totalRows: Object.keys(rows).length,
      totalPlans: Object.keys(plans).length,
      skippedReseller: accounting.skippedReseller,
      skippedNonEligible: accounting.skippedNonEligible,
      skippedCrossLab: accounting.skippedCrossLab,
      skippedFree: accounting.skippedFree,
      rejectedUnpriced: accounting.rejectedUnpriced,
      rejectedInvalid: accounting.rejectedInvalid,
      warningCount: accounting.warnings.length,
    },
  };
}

function resolveIdentifyPlan(override) {
  const fn = override ?? defaultIdentifyPlan;
  if (typeof fn !== 'function') {
    throw new Error('scripts/subscription-sellers.mjs must export identifyPlan(name, lab, sourceId?)');
  }
  return fn;
}

async function fetchJsonStrict(fetcher, url, label, headers = {}) {
  const res = await fetcher(url, {
    headers: { 'user-agent': UA, accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${label} (${url}): HTTP ${res.status}`);
  }
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`Corrupt JSON in ${label} (${url})`, { cause: err });
  }
}

async function fetchJsonOptional(fetcher, url, label) {
  const res = await fetcher(url, {
    headers: { 'user-agent': UA, accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Failed to fetch ${label} (${url}): HTTP ${res.status}`);
  }
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`Corrupt JSON in ${label} (${url})`, { cause: err });
  }
}

export async function resolveRapRevision({ fetcher = fetch, revision = null } = {}) {
  if (revision != null) {
    const cleaned = String(revision).trim();
    if (!SHA_RE.test(cleaned)) {
      throw new Error(`Invalid immutable RAP revision SHA: ${JSON.stringify(revision)}`);
    }
    return cleaned.toLowerCase();
  }

  const authHeaders = process.env.GITHUB_TOKEN
    ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
    : {};

  let apiErr = null;
  try {
    const res = await fetcher(RAP_COMMIT_API, {
      headers: {
        'user-agent': UA,
        accept: 'application/vnd.github+json',
        ...authHeaders,
      },
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const data = await res.json();
      const sha = String(data?.sha || '').trim();
      if (!FULL_SHA_RE.test(sha)) {
        throw new Error(`Invalid commit SHA in GitHub API response: ${JSON.stringify(data?.sha)}`);
      }
      return sha.toLowerCase();
    }
    apiErr = new Error(`GitHub commits API HTTP ${res.status}`);
  } catch (err) {
    apiErr = err;
  }

  // Fallback to GitHub's Atom commits feed (no API rate limit), still resolving an immutable 40-char commit SHA.
  for (const atomUrl of [RAP_COMMIT_ATOM_CANONICAL, RAP_COMMIT_ATOM]) {
    try {
      const res = await fetcher(atomUrl, {
        headers: { 'user-agent': UA, accept: 'application/atom+xml, application/xml, text/xml' },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) continue;
      const xml = await res.text();
      const m = /<id>tag:github\.com,2008:Grit::Commit\/([0-9a-f]{40})<\/id>/i.exec(xml);
      if (m) return m[1].toLowerCase();
    } catch {
      // Try next fallback URL
    }
  }

  throw new Error(`Unable to resolve immutable RAP source revision: ${apiErr?.message || 'unknown error'}`, {
    cause: apiErr || undefined,
  });
}

export async function fetchRap({ fetcher = fetch, models = [], revision = null, identifyPlan = null } = {}) {
  const idFn = resolveIdentifyPlan(identifyPlan);
  const pinnedRevision = await resolveRapRevision({ fetcher, revision });

  const [pointsData, conventions, quotasData] = await Promise.all([
    fetchJsonStrict(fetcher, rapRawUrl(pinnedRevision, 'derived/points.json'), 'RAP derived/points.json'),
    fetchJsonStrict(fetcher, rapRawUrl(pinnedRevision, 'data/conventions.json'), 'RAP data/conventions.json'),
    fetchJsonOptional(fetcher, rapRawUrl(pinnedRevision, 'data/subscription-quotas.json'), 'RAP data/subscription-quotas.json'),
  ]);

  return parseRapSnapshot({
    pointsData,
    conventions,
    quotasData,
    revision: pinnedRevision,
    models,
    identifyPlan: idFn,
  });
}
