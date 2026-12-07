// The live Pages deployment is the durable predecessor. Each deployment carries
// the source observations needed by the next ephemeral runner.
import { createHash } from 'node:crypto';
import { FAMILY_POOL, SUB_CAPS } from './build-allowances.mjs';

export const SITE = 'https://cornishandy.github.io/ai-model-frontier/';
export const SOURCE_NAMES = ['rap', 'priors', 'openai', 'anthropic', 'google', 'xai'];
const labs = SOURCE_NAMES.slice(2);
const positive = n => Number.isFinite(n) && n > 0;
const map = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const safeId = s => typeof s === 'string' && /^[a-z0-9][a-z0-9._-]{0,127}$/i.test(s) && !Object.hasOwn(Object.prototype, s);
const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const day = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
const endDate = s => String(s || '').split('~').at(-1);

export function parseAssignment(text, variable) {
  // Public source files are data. Never execute a response in Node.
  const prefix = 'window.' + variable + ' = ';
  const body = text.replace(/^(?:\s*\/\/[^\n]*\n)*/, '').trim();
  if (!body.startsWith(prefix)) throw Error('Unexpected catalog format: ' + variable);
  return JSON.parse(body.slice(prefix.length).replace(/;\s*$/, ''));
}

function validateCatalog(catalog, shares) {
  if (catalog?.schemaVersion !== 3 || !day(catalog.catalogDate) || !map(catalog.plans) ||
      !map(catalog.allowances) || !map(catalog.presets?.entry?.plans) || !map(shares?.plans) ||
      !Array.isArray(shares.rows) || labs.some(lab => catalog.plans[catalog.presets.entry.plans[lab]]?.lab !== lab)) {
    throw Error('Unrecognized previous subscription catalogs');
  }
}

export function newState(catalog, shares) {
  validateCatalog(catalog, shares);
  if (catalog.refresh || shares.refreshId) throw Error('Versioned deployment is missing its prior subscription state');
  return { version: 1, site: SITE, seed: {catalog, shares}, sources: {} };
}

function validateSlice(slice) {
  if (!map(slice) || !day(slice.date) || !map(slice.plans) || !map(slice.rows) ||
      !Object.keys(slice.plans).length) throw Error('Incomplete subscription feed');
  for (const [id, p] of Object.entries(slice.plans)) {
    if (!safeId(id) || p?.id !== id || !labs.includes(p.lab) || typeof p.name !== 'string' || !p.name.trim() ||
        (p.fee != null && !(Number.isFinite(p.fee) && p.fee >= 0))) throw Error('Invalid subscription product: ' + id);
  }
  for (const [key, r] of Object.entries(slice.rows)) {
    const observed = endDate(r.dataDate);
    const dated = day(observed) || /^\d{4}-(0[1-9]|1[0-2])$/.test(observed);
    if (!safeId(r.family) || key !== r.planId + '::' + r.family || slice.plans[r.planId]?.lab !== r.lab ||
        !dated || !map(r.evidence) || !(positive(r.allowanceWk) || positive(r.priceRatio) || ['expired','retired','withdrawn'].includes(r.status))) {
      throw Error('Invalid subscription observation: ' + key);
    }
  }
}

async function readPublic(fetcher, path) {
  const url = new URL('data/' + path, SITE);
  url.searchParams.set('publication', String(Date.now()));
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetcher(url.href, {cache:'no-store', signal:AbortSignal.timeout(15000)});
      if (res.status === 404) return null;
      if (!res.ok) throw Error('HTTP ' + res.status);
      return await res.text();
    } catch (err) { lastError = err; }
  }
  throw Error('Cannot read previous ' + path, {cause:lastError});
}

// An environment job can already have a pending deployment record when its
// build starts. Only that first, still-pending deployment is safe to seed.
export async function verifyFirstPagesInstall(fetcher, env = process.env) {
  if (env.GITHUB_REPOSITORY !== 'cornishandy/ai-model-frontier' || !env.GITHUB_TOKEN) return false;
  const repoApi = 'https://api.github.com/repos/cornishandy/ai-model-frontier';
  const get = async path => {
    const response = await fetcher(repoApi + path, {
      headers:{Authorization:'Bearer ' + env.GITHUB_TOKEN},
      signal:AbortSignal.timeout(15000)
    });
    return response.ok ? response.json() : null;
  };
  const deployments = await get('/deployments?environment=github-pages&per_page=2');
  if (!Array.isArray(deployments)) return false;
  if (deployments.length === 0) return true;
  const [first] = deployments;
  if (deployments.length !== 1 || !env.GITHUB_SHA || first.sha !== env.GITHUB_SHA ||
      !Number.isSafeInteger(first.id)) return false;
  const statuses = await get('/deployments/' + first.id + '/statuses?per_page=100');
  return Array.isArray(statuses) && statuses.length < 100 &&
    statuses.every(s => ['pending','queued','in_progress'].includes(s.state));
}

export async function readPrevious({fetcher = fetch, bundled, verifyFirstInstall = async () => false}) {
  const [stateText, catalogText, sharesText] = await Promise.all(
    ['subscription-state.json','plan-allowances.js','plan-shares.js'].map(path => readPublic(fetcher, path))
  );
  if ([stateText,catalogText,sharesText].every(x => x === null) && await verifyFirstInstall()) {
    return newState(bundled.catalog, bundled.shares);
  }
  if (!catalogText || !sharesText) throw Error('Previous deployment incomplete; keeping the live site');
  const catalog = parseAssignment(catalogText, 'PLAN_ALLOWANCES');
  const shares = parseAssignment(sharesText, 'PLAN_SHARES');
  validateCatalog(catalog, shares);
  if (stateText === null) return newState(catalog, shares);
  const state = JSON.parse(stateText);
  if (state?.version !== 1 || state.site !== SITE || !map(state.sources) ||
      catalog.refresh?.id !== digest(state) || shares.refreshId !== catalog.refresh.id) throw Error('Previous subscription snapshot mismatch');
  validateCatalog(state.seed.catalog, state.seed.shares);
  for (const [name,s] of Object.entries(state.sources)) {
    if (!SOURCE_NAMES.includes(name)) throw Error('Unknown source in previous subscription state');
    if (s.date) validateSlice(s);
    else if (!s.unavailable) throw Error('Invalid previous source state');
  }
  return state;
}

// The workflow serializes Pages jobs. Also refuse an older build if the
// publication moved while its source requests were in flight.
export async function assertSamePredecessor(previous, readLatest) {
  if (digest(previous) !== digest(await readLatest())) {
    throw Error('Previous subscription deployment changed during refresh; keeping the newer publication');
  }
}

function mergeRecords(prev, incoming, today, sourceDate, isPlan) {
  const next = {};
  for (const [k, old] of Object.entries(prev || {})) {
    next[k] = {...old, staleSince: old.staleSince || today};
  }
  for (const [k, item] of Object.entries(incoming)) {
    const old = prev?.[k];
    if (old && endDate(old.dataDate) > endDate(item.dataDate || sourceDate)) continue;
    const current = {...item};
    if (isPlan && ['retired','expired','withdrawn'].includes(old?.status) && !current.status) {
      current.status = old.status;
    }
    if (isPlan && current.fee == null && Number.isFinite(old?.fee)) {
      current.fee = old.fee;
      current.feeDate = old.feeDate || old.dataDate;
      current.feeStaleSince = old.feeStaleSince || today;
    }
    if (isPlan) current.dataDate ||= sourceDate;
    next[k] = current;
  }
  return next;
}

export async function collectSources(previous, adapters, options = {}) {
  const today = options.today || new Date().toISOString().slice(0,10);
  const results = await Promise.all(SOURCE_NAMES.map(async name => {
    const prior = previous.sources[name];
    try {
      const fresh = await adapters[name](options);
      validateSlice(fresh);
      if ((name === 'rap' || name === 'priors') && !Object.keys(fresh.rows).length) throw Error('No pricing observations');
      if (prior?.date && fresh.date < prior.date) throw Error('Feed predates retained snapshot');
      return [name, {...fresh, plans:mergeRecords(prior?.plans, fresh.plans, today, fresh.date, true),
        rows:mergeRecords(prior?.rows, fresh.rows, today, fresh.date, false), lastSuccess:today}];
    } catch (err) {
      options.log?.(name + ': ' + err.message);
      return [name, {...prior, unavailable:true, staleSince:prior?.staleSince || today}];
    }
  }));
  return {...previous, sources:Object.fromEntries(results)};
}

function staleRecord(record, source) {
  const staleSince = record.staleSince || source.staleSince;
  return staleSince ? {...record, staleSince} : {...record};
}

function resolvePriorsWeeklyMeta(plan, family, lab) {
  if (plan?.period && plan.period !== 'week') return null;
  const weeks = positive(plan?.weeks) ? plan.weeks : 4;
  let pool = null;
  if (lab === 'google') {
    if (Object.hasOwn(FAMILY_POOL, family)) pool = FAMILY_POOL[family];
    else if (/(?:flash|hydrogen)/i.test(family)) pool = 'google_fast_pool';
    else if (/argon/i.test(family)) pool = 'google_argon_pool';
    else pool = 'google_pro_pool';
  } else if (plan?.pool && !['unknown_pool', 'unclassified_pool'].includes(plan.pool)) {
    pool = plan.pool;
  } else if (lab === 'xai' && /^x[_-]/.test(plan?.id || '')) {
    pool = 'x_subscription_shared_week';
  } else if (labs.includes(lab)) {
    pool = 'shared_week';
  }
  return pool ? { period: 'week', weeks, pool } : null;
}

function promotePriorsRow(row, plan) {
  const f = row.flags || {};
  const isEstimateOnly = Boolean(
    f.preliminary ||
    f.extrapolated ||
    f.assumed ||
    f.medianEstimated ||
    !['high', 'medium'].includes(row.confidence)
  );
  const lane = isEstimateOnly ? 2 : 1;
  const sourceClass = isEstimateOnly
    ? (f.assumed || f.medianEstimated ? 'predecessor' : 'measured_low')
    : (row.confidence === 'high' || f.hasExplicitReadings ? 'measured' : 'scaled');

  let subCap = 1;
  let subCapLabel = null;
  let subCapNote = null;
  const knownCap = Object.hasOwn(SUB_CAPS, row.family) && SUB_CAPS[row.family].plans.includes(row.planId)
    ? SUB_CAPS[row.family]
    : null;
  if (positive(row.ownPriceRatio) && row.ownPriceRatio > row.priceRatio * 1.01) {
    const rawCap = row.priceRatio / row.ownPriceRatio;
    subCap = Math.abs(rawCap - 0.5) < 0.02 ? 0.5 : Number(rawCap.toFixed(4));
    subCapLabel = knownCap?.label || `${Math.round(subCap * 100)}% cap`;
    subCapNote = knownCap?.note || row.evidence?.readings?.own?.note || null;
  } else if (f.halfCap) {
    subCap = 0.5;
    subCapLabel = knownCap?.label || '50% cap';
    subCapNote = knownCap?.note || null;
  }

  const weeklyMeta = resolvePriorsWeeklyMeta(plan, row.family, row.lab);
  if (!weeklyMeta) {
    return {
      planId: row.planId,
      family: row.family,
      lab: row.lab,
      status: 'active',
      priceEstimate: { ...row, lane },
    };
  }

  const allowanceWk = row.observedFee / (weeklyMeta.weeks * row.priceRatio);
  if (plan) {
    if (!plan.period) plan.period = weeklyMeta.period;
    if (!positive(plan.weeks)) plan.weeks = weeklyMeta.weeks;
    if (!plan.pool && row.lab !== 'google') plan.pool = weeklyMeta.pool;
  }

  return {
    planId: row.planId,
    family: row.family,
    lab: row.lab,
    allowanceWk,
    period: weeklyMeta.period,
    weeks: weeklyMeta.weeks,
    pool: weeklyMeta.pool,
    subCap,
    subCapLabel,
    subCapNote,
    status: 'active',
    expiresAt: null,
    reasonCode: 'ok',
    sourceClass,
    lane,
    confidence: row.confidence,
    dataDate: row.dataDate,
    ...(row.staleSince ? { staleSince: row.staleSince } : {}),
    evidence: {
      ...row.evidence,
      source: 'priors',
      observedFee: row.observedFee,
      priceRatio: row.priceRatio,
      ...(positive(row.ownPriceRatio) ? { ownPriceRatio: row.ownPriceRatio } : {}),
    },
  };
}

function shouldPriorsWin(existing, promoted) {
  if (!existing) return true;
  if (['expired', 'retired', 'withdrawn'].includes(existing.status)) return false;
  if (existing.sourceClass === 'conflict') {
    return promoted.lane === 1 && endDate(promoted.dataDate) > endDate(existing.dataDate);
  }
  const existingHasWk = positive(existing.allowanceWk) && existing.period === 'week';
  const promotedHasWk = positive(promoted.allowanceWk) && promoted.period === 'week';
  if (!existingHasWk && promotedHasWk) return true;
  if (existingHasWk && !promotedHasWk) return false;
  const sameMeasurement = existingHasWk && promotedHasWk &&
    Math.abs(existing.allowanceWk - promoted.allowanceWk) <= 0.005 * Math.max(existing.allowanceWk, promoted.allowanceWk);
  // If Priors mirrors the exact same underlying RAP number (same measurement within 0.5%),
  // keep RAP's primary classification and provenance rather than relabeling or laundering it.
  if (sameMeasurement && (existing.lane === 1 || endDate(promoted.dataDate) <= endDate(existing.dataDate))) {
    return false;
  }
  if (existing.lane === 1 && promoted.lane !== 1) return false;
  if (promoted.lane === 1 && existing.lane !== 1) return true;
  // Same lane: strictly newer observation wins; on ties RAP direct evidence retains precedence.
  return endDate(promoted.dataDate) > endDate(existing.dataDate);
}

function chooseCapacity(old, next) {
  const ended = status => ['expired','retired','withdrawn'].includes(status);
  if (!old || ended(next.status)) return next;
  if (ended(old.status)) return old;
  if ((next.sourceClass === 'conflict' || next.evidence?.listPriceDriftRatio != null) &&
      endDate(next.dataDate) >= endDate(old.dataDate)) return next;
  // Migration data and the current RAP feed may describe the very same
  // observation. The new parser can identify a previously mislabeled proxy.
  const rapIds = record => (record.evidence?.ids || []).filter(id => id.startsWith('rap::')).map(id => id.replaceAll('.', '-'));
  if (next.dataDate === old.dataDate && rapIds(next).some(id => rapIds(old).includes(id))) return next;
  const rank = x => ({measured:4, measured_raw:4, scaled:3, measured_low:2, predecessor:1})[x.sourceClass] || 0;
  if (rank(next) !== rank(old)) return rank(next) > rank(old) ? next : old;
  if (rank(next) >= 3 && old.evidence?.sourceUrl && next.evidence?.sourceUrl &&
      old.evidence.sourceUrl !== next.evidence.sourceUrl && endDate(next.dataDate) === endDate(old.dataDate) &&
      (next.pool !== old.pool || Math.abs(next.allowanceWk - old.allowanceWk) > 1e-6 * old.allowanceWk)) {
    return {...next, allowanceWk:null, lane:2, sourceClass:'conflict', evidence:{...next.evidence,
      note:'Conflicting quota measurements for the same period.', sources:[old.evidence.sourceUrl,next.evidence.sourceUrl]}};
  }
  return endDate(next.dataDate) >= endDate(old.dataDate) ? next : old;
}

export function buildCatalogs(state) {
  const catalog = structuredClone(state.seed.catalog);
  const priorShares = state.seed.shares;
  const sources = state.sources;
  const evidenceDates = [catalog.catalogDate];
  const summaries = {};
  for (const name of SOURCE_NAMES) {
    const s = sources[name];
    if (!s) continue;
    const missing = Object.values(s.rows || {}).filter(r => r.staleSince).length +
      Object.values(s.plans || {}).filter(p => p.staleSince || p.feeStaleSince).length;
    summaries[name] = {date:s.date || null, lastSuccess:s.lastSuccess || null, staleSince:s.staleSince || null, missing};
    if (s.date) evidenceDates.push(s.date);
  }
  // A seller record has priority for the fields it supplies. Keep separate
  // evidence dates for fees, which can survive a partially readable page.
  for (const name of ['priors','rap',...labs]) {
    const s = sources[name];
    for (const [id, record] of Object.entries(s?.plans || {})) {
      const next = staleRecord(record,s), old = catalog.plans[id] || {};
      const plan = {...old, ...next, short:next.short || old.short || next.name};
      if (next.fee == null || (old.feeSource && !labs.includes(name) && endDate(old.feeDate) > endDate(next.feeDate || next.dataDate))) {
        plan.fee = old.fee ?? null; plan.feeDate = old.feeDate; plan.feeSource = old.feeSource;
      } else {
        plan.feeDate = next.feeDate || next.dataDate; plan.feeSource = name;
      }
      if (old.status && ['expired','retired','withdrawn'].includes(old.status) && !labs.includes(name)) plan.status = old.status;
      catalog.plans[id] = plan;
    }
  }
  for (const [key, record] of Object.entries(sources.rap?.rows || {})) {
    const row = staleRecord(record,sources.rap);
    catalog.allowances[key] = chooseCapacity(catalog.allowances[key], row);
  }
  for (const [key, r] of Object.entries(catalog.allowances)) {
    if (state.seed.catalog.allowances[key] && !sources.rap?.rows?.[key] && !r.staleSince) {
      r.staleSince = sources.rap?.date || catalog.catalogDate;
    }
    if (r.sourceClass === 'predecessor') {
      delete catalog.allowances[key];
    } else if (r.pool === 'unknown_pool' || r.pool === 'unclassified_pool' || r.sourceClass === 'conflict') {
      r.allowanceWk = null;
      r.lane = 2;
    }
    if (r.status === 'active' && r.sourceClass !== 'conflict' && !positive(r.allowanceWk) && positive(r.priceRatio) && positive(r.observedFee)) {
      r.priceEstimate = {source:'rap', priceRatio:r.priceRatio, observedFee:r.observedFee,
        dataDate:r.dataDate, confidence:r.confidence, evidence:r.evidence, staleSince:r.staleSince};
    }
  }
  const rapAllowances = structuredClone(catalog.allowances);
  const hasPriorsRows = Object.keys(sources.priors?.rows || {}).length > 0;
  const priorsAllowances = hasPriorsRows ? {} : null;
  if (priorsAllowances) {
    for (const [key, r] of Object.entries(rapAllowances)) {
      if (['expired','retired','withdrawn'].includes(r.status)) {
        priorsAllowances[key] = structuredClone(r);
      }
    }
  }
  for (const [key, record] of Object.entries(sources.priors?.rows || {})) {
    const row = staleRecord(record, sources.priors);
    const existing = catalog.allowances[key];
    if (['expired','retired','withdrawn'].includes(existing?.status)) continue;
    if (!(positive(row.priceRatio) && positive(row.observedFee))) continue;
    const plan = catalog.plans[row.planId];
    const promoted = promotePriorsRow(row, plan);
    if (priorsAllowances) priorsAllowances[key] = promoted;
    if (shouldPriorsWin(existing, promoted)) {
      catalog.allowances[key] = structuredClone(promoted);
    }
  }
  // Seller withdrawal ends eligibility even if an empirical feed keeps its last
  // price or allowance. Keep other models on the same subscription usable.
  for (const lab of labs) {
    const seller = sources[lab];
    for (const [key, row] of Object.entries(seller?.rows || {})) {
      if (['retired','expired','withdrawn'].includes(row.status)) {
        const withdrawn = staleRecord(row, seller);
        catalog.allowances[key] = withdrawn;
        rapAllowances[key] = structuredClone(withdrawn);
        if (priorsAllowances) priorsAllowances[key] = structuredClone(withdrawn);
      }
    }
  }
  catalog.allowancesBySource = { rap: rapAllowances, priors: priorsAllowances };
  const id = digest(state);
  catalog.catalogDate = evidenceDates.sort().at(-1);
  catalog.sourceRevision = sources.rap?.revision || catalog.sourceRevision;
  catalog.refresh = {id, sources:summaries};
  catalog.accounting = {...catalog.accounting,totalCompiledRows:Object.keys(catalog.allowances).length};
  // Legacy chart consumes [effective token price, list price]. A normalized
  // ratio over 1 has exactly the same value, without inventing a token price.
  const legacy = new Map();
  const plans = {};
  const seedPlansByName = new Map(Object.entries(state.seed.catalog.plans).map(([id,p]) => [p.name,id]));
  for (const [name, feeAndLab] of Object.entries(priorShares.plans)) {
    if (!seedPlansByName.has(name)) plans[name] = feeAndLab;
  }
  for (const r of priorShares.rows) {
    const current = catalog.plans[seedPlansByName.get(r[0])];
    const name = current?.name || r[0];
    legacy.set(name+'::'+r[1], [name,...r.slice(1)]);
  }
  for (const p of Object.values(catalog.plans)) {
    if (p.status === 'retired' || p.status === 'withdrawn' || p.status === 'expired') {
      delete plans[p.name];
      continue;
    }
    if (Number.isFinite(p.fee)) plans[p.name] = [p.fee,p.lab];
  }
  for (const r of Object.values(catalog.allowances)) {
    const p = catalog.plans[r.planId];
    if (!p) continue;
    const key = p.name+'::'+r.family;
    legacy.delete(key);
    if (r.status !== 'active' || !plans[p.name]) continue;
    const e = r.priceEstimate;
    const ratio = e ? e.priceRatio * p.fee / e.observedFee :
      positive(r.allowanceWk) && r.period === 'week' ? p.fee / ((r.weeks || 4) * r.allowanceWk) : null;
    const fromPriors = e ? e.source !== 'rap' : r.evidence?.source === 'priors';
    if (positive(ratio)) legacy.set(key,[p.name,r.family,ratio,1,e?.confidence || r.confidence,e?.dataDate || r.dataDate,fromPriors ? 'Priors' : 'Real API Pricing']);
  }
  const shares = {...priorShares, snapshot:catalog.catalogDate,refreshId:id,plans,
    rows:[...legacy.values()].filter(r => Object.hasOwn(plans,r[0]))};
  return {catalog,shares};
}
