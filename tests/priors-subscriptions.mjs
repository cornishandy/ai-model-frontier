import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

import {
  PRIORS_SNAPSHOT_URL,
  PRIORS_SOURCE_URL,
  blendListPrice,
  decodePackedColumns,
  fetchPriors,
  inferSellerLab,
  isCalendarDay,
  isValidDataDate,
  parsePriorsSnapshot,
  roundRatio,
  validateMix,
} from '../scripts/priors-subscriptions.mjs';
import {
  buildCatalogs,
  collectSources,
  newState,
  parseAssignment,
  SOURCE_NAMES,
} from '../scripts/subscription-state.mjs';

const require = createRequire(import.meta.url);
const PlanMath = require('../plan-math.js');

const SEED = {
  catalog: parseAssignment(
    fs.readFileSync(new URL('../data/plan-allowances.js', import.meta.url), 'utf8'),
    'PLAN_ALLOWANCES'
  ),
  shares: parseAssignment(
    fs.readFileSync(new URL('../data/plan-shares.js', import.meta.url), 'utf8'),
    'PLAN_SHARES'
  ),
};

const STD_MIX = { cache: 0.97, input: 0.025, output: 0.005 };
const ANTHROPIC_MIX = { cache: 0.97, input: 0, cacheWrite: 0.025, output: 0.005 };

/**
 * Helper to build a valid Priors /api/snapshot?view=core&packed=2 payload
 * with delta-encoded sparse columns (including an unrelated leading benchmark
 * so non-zero starting deltas and gaps are always exercised).
 */
function buildPackedSnapshot({
  snapshotDate = '2026-12-05',
  models = [],
  variants = [],
  observations = [],
  benchmarkUrl = 'https://github.com/FeiZhuLulu/real-api-pricing',
  benchmarkLastUpdated = '2026-12-02',
} = {}) {
  const benchmarks = [
    { id: 'other-bench', name: 'Other Benchmark', url: 'https://example.com/other' },
    {
      id: 'subscription-token-price',
      name: 'Subscription token price (USD per 1M tokens)',
      url: benchmarkUrl,
      lastUpdated: benchmarkLastUpdated,
    },
  ];

  const packedBenchmarks = ['other-bench', 'subscription-token-price'];
  const packedVariants = [];
  const variantIdxMap = new Map();
  const internVariant = (id) => {
    if (!variantIdxMap.has(id)) {
      variantIdxMap.set(id, packedVariants.length);
      packedVariants.push(id);
    }
    return variantIdxMap.get(id);
  };

  const packedUrls = [];
  const urlIdxMap = new Map();
  const internUrl = (url) => {
    if (url == null) return -1;
    if (!urlIdxMap.has(url)) {
      urlIdxMap.set(url, packedUrls.length);
      packedUrls.push(url);
    }
    return urlIdxMap.get(url);
  };

  const b = [];
  const v = [];
  const u = [];
  const value = [];
  const detailEntries = [];
  const noteEntries = [];

  // Seed two unrelated leading observations so sparse column deltas start > 0.
  const dummyVariantId = variants[0]?.id || 'dummy@max';
  for (let k = 0; k < 2; k++) {
    b.push(0);
    v.push(internVariant(dummyVariantId));
    u.push(internUrl('https://example.com/other'));
    value.push(50 + k);
  }

  for (const obs of observations) {
    // Optionally insert an unrelated spacer observation between subscription entries.
    if (obs.spacerBefore) {
      b.push(0);
      v.push(internVariant(dummyVariantId));
      u.push(internUrl('https://example.com/other'));
      value.push(75);
    }
    const idx = b.length;
    b.push(1);
    v.push(internVariant(obs.variant));
    u.push(internUrl(obs.url ?? null));
    value.push(obs.value ?? 0);
    if (obs.details !== undefined) detailEntries.push([idx, obs.details]);
    if (obs.note !== undefined) noteEntries.push([idx, obs.note]);
  }

  const encodeSparse = (entries, pooled = false) => {
    const at = [];
    const values = [];
    const pool = [];
    const poolMap = new Map();
    let prev = 0;
    for (const [idx, val] of entries) {
      at.push(at.length === 0 ? idx : idx - prev);
      prev = idx;
      if (pooled) {
        if (!poolMap.has(val)) {
          poolMap.set(val, pool.length);
          pool.push(val);
        }
        values.push(poolMap.get(val));
      } else {
        values.push(val);
      }
    }
    return pooled ? { at, values, pool } : { at, values };
  };

  const columns = {
    details: encodeSparse(detailEntries, false),
    ...(noteEntries.length ? { note: encodeSparse(noteEntries, true) } : {}),
  };

  return {
    snapshot: {
      version: 1,
      date: snapshotDate,
      generatedAt: `${snapshotDate}T23:12:24.851Z`,
      models,
      variants,
      benchmarks,
      packed: {
        benchmarks: packedBenchmarks,
        variants: packedVariants,
        urls: packedUrls,
        b,
        v,
        u,
        value,
        columns,
      },
    },
  };
}

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

// --- 1. Exact live OpenAI Pro 20x $1 API test (.06530825 / .05148270) ---

test('actual OpenAI GPT-6.2 Astra & GPT-6.2 Sol Pro 20x $1 API produces .06530825 and .05148270 as Lane 1 across Plan $, % of week, and Tasks/wk', async () => {
  const payload = buildPackedSnapshot({
    snapshotDate: '2026-12-05',
    models: [
      { id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra', labId: 'openai' },
      { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', labId: 'openai' },
    ],
    variants: [
      {
        id: 'gpt-6.2-astra@max',
        modelId: 'gpt-6.2-astra',
        sourceModel: { slug: 'gpt-6-2-astra-high', url: 'https://artificialanalysis.ai/models/gpt-6-2-astra-high' },
      },
      {
        id: 'gpt-6.2-sol@max',
        modelId: 'gpt-6.2-sol',
        sourceModel: { slug: 'gpt-6-2-sol-high', url: 'https://artificialanalysis.ai/models/gpt-6-2-sol-high' },
      },
    ],
    observations: [
      {
        variant: 'gpt-6.2-astra@max',
        url: 'https://developers.openai.com/codex/pricing',
        value: 0.051462904911180773,
        details: {
          plan: 'ChatGPT Pro 10x',
          feeUsd: 100,
          confidence: 'high',
          mix: STD_MIX,
          dataDate: '2026-11-27',
          listPrice: { cached: 0.4, input: 8, output: 40 },
          plans: [
            { plan: 'ChatGPT Pro 500', feeUsd: 500, usdPerMtok: 0.051462904911180773, confidence: 'medium' },
            { plan: 'ChatGPT Pro 20x', feeUsd: 200, usdPerMtok: 0.051462904911180773, confidence: 'medium' },
            { plan: 'ChatGPT Pro 10x', feeUsd: 100, usdPerMtok: 0.051462904911180773, confidence: 'high' },
            { plan: 'ChatGPT Plus', feeUsd: 20, usdPerMtok: 0.10292580982236155, confidence: 'medium' },
            { plan: 'Devin Max', feeUsd: 200, usdPerMtok: 0.38956865653194916, confidence: 'medium' },
          ],
        },
      },
      {
        spacerBefore: true,
        variant: 'gpt-6.2-sol@max',
        url: 'https://developers.openai.com/codex/pricing',
        value: 0.010142092257001648,
        details: {
          plan: 'ChatGPT Pro 10x',
          feeUsd: 100,
          confidence: 'high',
          mix: STD_MIX,
          dataDate: '2026-11-27',
          listPrice: { cached: 0.1, input: 2, output: 10 },
          plans: [
            { plan: 'ChatGPT Pro 500', feeUsd: 500, usdPerMtok: 0.010142092257001648, confidence: 'medium' },
            { plan: 'ChatGPT Pro 20x', feeUsd: 200, usdPerMtok: 0.010142092257001648, confidence: 'medium' },
            { plan: 'ChatGPT Pro 10x', feeUsd: 100, usdPerMtok: 0.010142092257001648, confidence: 'high' },
            { plan: 'ChatGPT Plus', feeUsd: 20, usdPerMtok: 0.020284184514003295, confidence: 'medium' },
            { plan: 'Devin Max', feeUsd: 200, usdPerMtok: 0.0588147484699209, confidence: 'medium' },
          ],
        },
      },
    ],
  });

  const requestedUrls = [];
  const slice = await fetchPriors({
    fetcher: async (url) => {
      requestedUrls.push(url);
      if (url === PRIORS_SNAPSHOT_URL) return jsonResponse(payload);
      return new Response('', { status: 404 });
    },
  });

  assert.equal(requestedUrls[0], PRIORS_SNAPSHOT_URL);
  // Top-level date must be observation evidence date (2026-11-27), never snapshot/fetch date (2026-12-05).
  assert.equal(slice.date, '2026-11-27');

  // Reseller Devin Max must be excluded; first-party ChatGPT Pro 500 admitted without code edits.
  assert.deepEqual(Object.keys(slice.plans), [
    'chatgpt_plus',
    'chatgpt_pro_10x',
    'chatgpt_pro_20x',
    'chatgpt_pro_500',
  ]);
  assert.equal(slice.plans.chatgpt_pro_20x.fee, 200);
  assert.equal(slice.plans.chatgpt_pro_20x.sourceUrl, 'https://developers.openai.com/codex/pricing');
  assert.equal(slice.plans.chatgpt_pro_500.fee, 500);

  const astraRow = slice.rows['chatgpt_pro_20x::gpt-6-2-astra'];
  const solRow = slice.rows['chatgpt_pro_20x::gpt-6-2-sol'];
  assert.ok(astraRow);
  assert.ok(solRow);

  assert.equal(astraRow.priceRatio, 0.06530825);
  assert.equal(astraRow.priceRatio.toFixed(8), '0.06530825');
  assert.equal(astraRow.observedFee, 200);
  assert.equal(astraRow.dataDate, '2026-11-27');
  assert.equal(astraRow.confidence, 'medium');
  assert.equal(astraRow.evidence.sourceUrl, 'https://developers.openai.com/codex/pricing');
  assert.equal(astraRow.evidence.blendedListUsdPerMtok, 0.788);
  assert.equal(astraRow.allowanceWk, undefined);
  assert.equal(astraRow.period, undefined);
  assert.equal(astraRow.weeks, undefined);
  assert.equal(astraRow.pool, undefined);

  assert.equal(solRow.priceRatio, 0.0514827);
  assert.equal(solRow.priceRatio.toFixed(8), '0.05148270');
  assert.equal(solRow.observedFee, 200);
  assert.equal(solRow.dataDate, '2026-11-27');
  assert.equal(solRow.evidence.blendedListUsdPerMtok, 0.197);
  assert.equal(solRow.allowanceWk, undefined);

  // End-to-end integration through subscription-state.mjs and plan-math.js ($1 API task).
  const unavailable = async () => { throw new Error('offline'); };
  const adapters = Object.fromEntries(SOURCE_NAMES.map((k) => [k, unavailable]));
  adapters.priors = async () => slice;

  const state = await collectSources(newState(SEED.catalog, SEED.shares), adapters, { today: '2026-12-05' });
  const { catalog, shares } = buildCatalogs(state);
  const heavy = PlanMath.getExampleProfile(catalog, 'heavy');

  const astraPlan = PlanMath.priceTask(catalog, { family: 'gpt-6-2-astra', lab: 'openai', costPerTask: 1 }, heavy, { price: 'plan' });
  const solPlan = PlanMath.priceTask(catalog, { family: 'gpt-6-2-sol', lab: 'openai', costPerTask: 1 }, heavy, { price: 'plan' });
  assert.equal(astraPlan.omitted, false);
  assert.equal(astraPlan.planCost.toFixed(8), '0.06530825');
  assert.equal(astraPlan.lane, 1);
  assert.equal(astraPlan.isEstimated, false);
  assert.equal(astraPlan.mark, 'solid');
  assert.equal(astraPlan.dataDate, '2026-11-27');

  assert.equal(solPlan.omitted, false);
  assert.equal(solPlan.planCost.toFixed(8), '0.05148270');
  assert.equal(solPlan.lane, 1);
  assert.equal(solPlan.isEstimated, false);
  assert.equal(solPlan.mark, 'solid');
  assert.equal(solPlan.dataDate, '2026-11-27');

  // Weekly-plan Priors observations derive full weekly capacity for % of week and Tasks / week.
  const astraPct = PlanMath.priceTask(catalog, { family: 'gpt-6-2-astra', lab: 'openai', costPerTask: 1 }, heavy, { price: 'pct' });
  const solPct = PlanMath.priceTask(catalog, { family: 'gpt-6-2-sol', lab: 'openai', costPerTask: 1 }, heavy, { price: 'pct' });
  assert.equal(astraPct.omitted, false);
  assert.equal(astraPct.lane, 1);
  assert.ok(Math.abs(astraPct.allowanceWk - 765.6) < 0.05);
  assert.ok(Math.abs(astraPct.tasksPerWeek - 765.6) < 0.05);
  assert.equal(solPct.omitted, false);
  assert.equal(solPct.lane, 1);
  assert.ok(Math.abs(solPct.allowanceWk - 971.2) < 0.05);
  assert.ok(Math.abs(solPct.tasksPerWeek - 971.2) < 0.05);

  // Fee & utilization adjustment work on the Priors ratio without changing observedFee.
  const halfUseCustomFee = { ...heavy, plans: { ...heavy.plans, openai: { id: 'chatgpt_pro_20x', fee: 100 } }, use: 0.5 };
  const adjusted = PlanMath.priceTask(catalog, { family: 'gpt-6-2-astra', lab: 'openai', costPerTask: 1 }, halfUseCustomFee, { price: 'plan' });
  assert.equal(adjusted.planCost.toFixed(8), '0.06530825');

  // Legacy plan-shares.js receives exact normalized ratios too.
  const shareAstra = shares.rows.find((r) => r[0] === 'ChatGPT Pro 20x' && r[1] === 'gpt-6-2-astra');
  const shareSol = shares.rows.find((r) => r[0] === 'ChatGPT Pro 20x' && r[1] === 'gpt-6-2-sol');
  assert.ok(shareAstra && shareSol);
  assert.equal((shareAstra[2] / shareAstra[3]).toFixed(8), '0.06530825');
  assert.equal((shareSol[2] / shareSol[3]).toFixed(8), '0.05148270');
});

// --- 2. Fable own/shared explicit readings & halfCap preservation ---

test('preserves Fable explicit own/shared readings and halfCap without carrying across plans or silently doubling', async () => {
  const payload = buildPackedSnapshot({
    models: [
      { id: 'claude-fable-5.2', name: 'Fable 5.2', labId: 'anthropic' },
      { id: 'claude-fable-5', name: 'Fable 5', labId: 'anthropic' },
      { id: 'claude-fable-5.3', name: 'Fable 5.3', labId: 'anthropic' },
      { id: 'claude-fable-5.4', name: 'Fable 5.4', labId: 'anthropic' },
      { id: 'claude-fable-5.5', name: 'Fable 5.5', labId: 'anthropic' },
    ],
    variants: [
      { id: 'claude-fable-5.2@max', modelId: 'claude-fable-5.2' },
      { id: 'claude-fable-5@max', modelId: 'claude-fable-5' },
      { id: 'claude-fable-5.3@max', modelId: 'claude-fable-5.3' },
      { id: 'claude-fable-5.4@max', modelId: 'claude-fable-5.4' },
      { id: 'claude-fable-5.5@max', modelId: 'claude-fable-5.5' },
    ],
    observations: [
      // Live Fable 5.2 explicit scoped readings on Claude Ultra -> claude_max_20x
      {
        variant: 'claude-fable-5.2@max',
        url: 'https://x.com/theo/status/2119960608816988596',
        value: 0.0367281045,
        details: {
          plan: 'Claude Ultra',
          feeUsd: 200,
          confidence: 'medium',
          ratio: 0.0367281045,
          readings: [
            {
              id: 'shared',
              name: 'Shared limit',
              ratio: 0.0367281045,
              note: 'A Fable dollar priced at what it burns of the weekly limit it shares with Opus.',
            },
            {
              id: 'own',
              name: 'Fable only',
              ratio: 0.07344231914893616,
              note: 'Only the Fable a plan can buy: Fable stops at half the weekly limit.',
            },
          ],
          source: 'https://x.com/theo/status/2119960608816988596',
          dataDate: '2026-11-11',
          plans: [],
        },
      },
      // Live Fable 5 halfCap per-plan observation
      {
        variant: 'claude-fable-5@max',
        url: 'https://realapipricing.com',
        value: 0.05414185,
        details: {
          plan: 'Claude Max 5x',
          feeUsd: 100,
          confidence: 'low',
          mix: STD_MIX,
          dataDate: '2026-08',
          listPrice: { cached: 1, input: 10, output: 50 },
          plans: [
            { plan: 'Claude Max 5x', feeUsd: 100, usdPerMtok: 0.05414185, confidence: 'low', halfCap: true },
            { plan: 'Claude Ultra', feeUsd: 200, usdPerMtok: 0.08280202, confidence: 'low', halfCap: true },
          ],
        },
      },
      // Own-only reading without shared context must be rejected (never mislabeled as shared or halved)
      {
        variant: 'claude-fable-5.3@max',
        url: 'https://example.com/own-only',
        value: 0.08,
        details: {
          plan: 'Claude Ultra',
          feeUsd: 200,
          confidence: 'medium',
          readings: [{ id: 'own', name: 'Fable only', ratio: 0.08 }],
          dataDate: '2026-11-12',
          plans: [],
        },
      },
      // Shared-only reading without halfCap must NOT synthesize ownPriceRatio
      {
        variant: 'claude-fable-5.4@max',
        url: 'https://example.com/shared-only',
        value: 0.04,
        details: {
          plan: 'Claude Ultra',
          feeUsd: 200,
          confidence: 'medium',
          ratio: 0.04,
          readings: [{ id: 'shared', name: 'Shared limit', ratio: 0.04 }],
          dataDate: '2026-11-12',
          plans: [],
        },
      },
      // Corrupted reading where own < shared must be rejected
      {
        variant: 'claude-fable-5.5@max',
        url: 'https://example.com/bad-order',
        value: 0.05,
        details: {
          plan: 'Claude Ultra',
          feeUsd: 200,
          confidence: 'medium',
          ratio: 0.05,
          readings: [
            { id: 'shared', ratio: 0.05 },
            { id: 'own', ratio: 0.025 },
          ],
          dataDate: '2026-11-12',
          plans: [],
        },
      },
    ],
  });

  const slice = parsePriorsSnapshot(payload);

  // Fable 5.2 mapped to claude_max_20x ONLY (never carried to claude_max_5x or claude_pro)
  const f52 = slice.rows['claude_max_20x::claude-fable-5-2'];
  assert.ok(f52);
  assert.equal(slice.rows['claude_max_5x::claude-fable-5-2'], undefined);
  assert.equal(slice.rows['claude_pro::claude-fable-5-2'], undefined);
  assert.equal(f52.priceRatio, 0.0367281);
  assert.equal(f52.ownPriceRatio, 0.07344232); // exact explicit reading, NOT 2 * 0.0367281 = 0.0734562
  assert.equal(f52.flags.hasExplicitReadings, true);
  assert.equal(f52.evidence.ownPriceRatioSource, 'explicit_reading');
  assert.equal(f52.evidence.readings.shared.ratio, 0.0367281);
  assert.equal(f52.evidence.readings.own.ratio, 0.07344232);
  assert.equal(f52.evidence.sourceUrl, 'https://x.com/theo/status/2119960608816988596');

  // Fable 5 halfCap rows preserve shared priceRatio + explicit 50%-cap ownPriceRatio
  const f5Max5 = slice.rows['claude_max_5x::claude-fable-5'];
  const f5Max20 = slice.rows['claude_max_20x::claude-fable-5'];
  assert.ok(f5Max5 && f5Max20);
  assert.equal(f5Max5.priceRatio, 0.03683119);
  assert.equal(f5Max5.ownPriceRatio, 0.07366238);
  assert.equal(f5Max5.flags.halfCap, true);
  assert.equal(f5Max5.evidence.ownPriceRatioSource, 'halfCap');
  assert.equal(f5Max20.priceRatio, 0.0563279);
  assert.equal(f5Max20.ownPriceRatio, 0.11265581);
  assert.equal(f5Max20.flags.halfCap, true);

  // Own-only and inverted own<shared readings are rejected; shared-only omits ownPriceRatio
  assert.equal(slice.rows['claude_max_20x::claude-fable-5-3'], undefined);
  assert.equal(slice.rows['claude_max_20x::claude-fable-5-5'], undefined);
  const f54 = slice.rows['claude_max_20x::claude-fable-5-4'];
  assert.ok(f54);
  assert.equal(f54.priceRatio, 0.04);
  assert.equal(f54.ownPriceRatio, undefined);

  // Verify PlanMath switches between shared and own ratios for Fable 5.2 estimate,
  // and returns missing_scoped_price for a shared-only Fable reading in own mode.
  const mockCatalog = structuredClone(SEED.catalog);
  mockCatalog.allowances['claude_max_20x::claude-fable-5-2'] = {
    planId: 'claude_max_20x',
    family: 'claude-fable-5-2',
    lab: 'anthropic',
    status: 'active',
    priceEstimate: f52,
  };
  mockCatalog.allowances['claude_max_20x::claude-fable-5-4'] = {
    planId: 'claude_max_20x',
    family: 'claude-fable-5-4',
    lab: 'anthropic',
    status: 'active',
    priceEstimate: f54,
  };
  const sharedProf = { ...PlanMath.getExampleProfile(mockCatalog, 'heavy'), fableCap: 'shared' };
  const ownProf = { ...sharedProf, fableCap: 'own' };
  const sharedRes = PlanMath.priceTask(mockCatalog, { family: 'claude-fable-5-2', lab: 'anthropic', costPerTask: 1 }, sharedProf, { price: 'plan' });
  const ownRes = PlanMath.priceTask(mockCatalog, { family: 'claude-fable-5-2', lab: 'anthropic', costPerTask: 1 }, ownProf, { price: 'plan' });
  assert.equal(sharedRes.planCost, 0.0367281);
  assert.equal(ownRes.planCost, 0.07344232);
  const sharedOnlyInOwn = PlanMath.priceTask(mockCatalog, { family: 'claude-fable-5-4', lab: 'anthropic', costPerTask: 1 }, ownProf, { price: 'plan' });
  assert.equal(sharedOnlyInOwn.omitted, true);
  assert.equal(sharedOnlyInOwn.reasonCode, 'missing_scoped_price');
});

// --- 3. Source data flags (preliminary, extrapolated, promotion, legacy, listOnly) & xAI SKU separation ---

test('preserves source data flags per plan without smearing and keeps SuperGrok Plus distinct from X Super', () => {
  const payload = buildPackedSnapshot({
    models: [
      { id: 'gemini-4-neon', name: 'Gemini 4 Neon', labId: 'google' },
      { id: 'grok-4.7', name: 'Grok 4.7', labId: 'xai' },
    ],
    variants: [
      { id: 'gemini-4-neon@max', modelId: 'gemini-4-neon' },
      { id: 'grok-4.7@max', modelId: 'grok-4.7' },
    ],
    observations: [
      {
        variant: 'gemini-4-neon@max',
        url: 'https://www.testingcatalog.com/google-prepares-to-release-gemini-4-neon-model-on-apis/',
        value: 0.006151503724807179,
        details: {
          plan: 'Google AI Ultra 20x',
          feeUsd: 199.99,
          confidence: 'preliminary',
          mix: STD_MIX,
          dataDate: '2026-11-18',
          listPrice: { cached: 0.15, input: 3, output: 15 },
          preliminary: {
            label: 'Preliminary, 1 user',
            short: 'From one user (Pyrmi).',
            source: 'https://www.testingcatalog.com/google-prepares-to-release-gemini-4-neon-model-on-apis/',
            samples: 1,
          },
          plans: [
            {
              plan: 'Google AI Ultra 20x',
              feeUsd: 199.99,
              usdPerMtok: 0.006151503724807179,
              confidence: 'preliminary',
              preliminary: {
                label: 'Preliminary, 1 user',
                short: 'From one user (Pyrmi).',
                source: 'https://www.testingcatalog.com/google-prepares-to-release-gemini-4-neon-model-on-apis/',
                samples: 1,
              },
            },
            {
              plan: 'Google AI Ultra 5x',
              feeUsd: 99.99,
              usdPerMtok: 0.012302392268482818,
              confidence: 'preliminary',
              preliminary: {
                label: 'Extrapolated from 20x plan',
                short: 'Extrapolated from 20x plan (Pyrmi).',
                source: 'https://www.testingcatalog.com/google-prepares-to-release-gemini-4-neon-model-on-apis/',
              },
            },
            {
              plan: 'Google AI Pro',
              feeUsd: 19.99,
              usdPerMtok: 0.014223360783698753,
              confidence: 'preliminary',
              preliminary: {
                label: 'Preliminary, 2 users',
                short: 'From 2 users (Ash, @Bolmercl).',
                source: 'https://www.testingcatalog.com/google-prepares-to-release-gemini-4-neon-model-on-apis/',
                samples: 2,
              },
            },
            { plan: 'Devin Pro', feeUsd: 20, usdPerMtok: 0.12903226, confidence: 'medium' },
          ],
        },
      },
      {
        variant: 'grok-4.7@max',
        url: 'https://realapipricing.com',
        value: 0.027972027733333335,
        details: {
          plan: 'X Ultra',
          feeUsd: 200,
          confidence: 'low',
          mix: STD_MIX,
          dataDate: '2026-09-22',
          listPrice: { cached: 0.5, input: 2, output: 6 },
          listOnly: true,
          plans: [
            { plan: 'X Ultra', feeUsd: 200, usdPerMtok: 0.027972027733333335, confidence: 'low' },
            { plan: 'SuperGrok Plus, legacy', feeUsd: 100, usdPerMtok: 0.043668122, confidence: 'medium' },
            { plan: 'X Super', feeUsd: 100, usdPerMtok: 0.046620046222222225, confidence: 'low' },
            { plan: 'SuperGrok Heavy, legacy', feeUsd: 300, usdPerMtok: 0.052447552, confidence: 'medium' },
            { plan: 'SuperGrok, legacy', feeUsd: 30, usdPerMtok: 0.052447552, confidence: 'medium' },
            {
              plan: 'X Premium',
              feeUsd: 30,
              usdPerMtok: 0.052447552,
              confidence: 'low',
              preliminary: { label: 'Promotion', short: 'Launch promo.', source: 'https://x.com/xai/status/1' },
            },
          ],
        },
      },
    ],
  });

  const slice = parsePriorsSnapshot(payload);
  assert.equal(slice.date, '2026-11-18');

  const u20 = slice.rows['google_ai_ultra_20x_us::gemini-4-neon'];
  const u5 = slice.rows['google_ai_ultra_5x_us::gemini-4-neon'];
  const gpro = slice.rows['google_ai_pro_us::gemini-4-neon'];
  assert.equal(u20.priceRatio, 0.02081727);
  assert.equal(u20.flags.preliminary, true);
  assert.equal(u20.flags.extrapolated, false);
  assert.equal(u20.evidence.preliminary.samples, 1);

  assert.equal(u5.priceRatio, 0.04163246);
  assert.equal(u5.flags.preliminary, true);
  assert.equal(u5.flags.extrapolated, true);

  assert.equal(gpro.priceRatio, 0.0481332);
  assert.equal(gpro.flags.preliminary, true);
  assert.equal(gpro.flags.extrapolated, false);
  assert.equal(gpro.evidence.preliminary.samples, 2);

  // SuperGrok Plus (legacy) and X Super stay strictly separate
  const sgPlus = slice.rows['supergrok_plus::grok-4-7'];
  const xSuper = slice.rows['x_super::grok-4-7'];
  const xPrem = slice.rows['x_premium::grok-4-7'];
  assert.ok(sgPlus && xSuper && xPrem);
  assert.equal(sgPlus.priceRatio, 0.07728871);
  assert.equal(sgPlus.flags.legacy, true);
  assert.equal(sgPlus.flags.listOnly, true);
  assert.equal(slice.plans.supergrok_plus.legacy, true);

  assert.equal(xSuper.priceRatio, 0.08251336);
  assert.equal(xSuper.flags.legacy, false);
  assert.equal(slice.plans.x_super.legacy, undefined);

  assert.equal(xPrem.flags.promotion, true);
  assert.equal(xPrem.flags.preliminary, false);
  assert.equal(xPrem.evidence.sourceUrl, 'https://x.com/xai/status/1');

  // Verify zero weekly quota fields anywhere
  for (const row of Object.values(slice.rows)) {
    assert.equal('allowanceWk' in row, false);
    assert.equal('period' in row, false);
    assert.equal('weeks' in row, false);
    assert.equal('pool' in row, false);
  }
});

// --- 4. Seller identity, reseller exclusion, cross-lab rejection, ambiguity & conflict handling ---

test('rejects resellers, cross-lab hosting, non-US/student/free/assumed rows, and ambiguous/conflicting mappings', () => {
  const payload = buildPackedSnapshot({
    models: [
      { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', labId: 'openai' },
      { id: 'claude-opus-5.5', name: 'Opus 5.5', labId: 'anthropic' },
      { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', labId: 'google' },
      { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', labId: 'google' },
    ],
    variants: [
      { id: 'gpt-6.2-sol@max', modelId: 'gpt-6.2-sol' },
      { id: 'claude-opus-5.5@max', modelId: 'claude-opus-5.5' },
      { id: 'gemini-4-carbon@max', modelId: 'gemini-4-carbon' },
      {
        id: 'gemini-3.8-flash@max',
        modelId: 'gemini-3.8-flash',
        sourceModel: {
          slug: 'gemini-3-8-flash',
          url: 'https://artificialanalysis.ai/models/gemini-3-8-flash',
          metadata: { price1mInputTokens: 0.75, price1mOutputTokens: 3.75, cacheHitPrice: 0.075, cacheWritePrice: 0.75 },
        },
      },
    ],
    observations: [
      {
        variant: 'gpt-6.2-sol@max',
        url: 'https://developers.openai.com/codex/pricing',
        details: {
          plan: 'ChatGPT Plus',
          feeUsd: 20,
          confidence: 'medium',
          mix: STD_MIX,
          dataDate: '2026-11-27',
          listPrice: { cached: 0.1, input: 2, output: 10 },
          plans: [
            { plan: 'ChatGPT Plus', feeUsd: 20, usdPerMtok: 0.020284184514003295, confidence: 'medium' },
            // Resellers on OpenAI model must be rejected
            { plan: 'Devin Max', feeUsd: 200, usdPerMtok: 0.0588, confidence: 'medium' },
            { plan: 'Droid Max', feeUsd: 200, usdPerMtok: 0.0395, confidence: 'medium' },
            { plan: 'Cursor Ultra, legacy', feeUsd: 200, usdPerMtok: 0.04, confidence: 'medium' },
            { plan: 'OpenCode Go', feeUsd: 10, usdPerMtok: 0.05, confidence: 'high' },
            { plan: 'Command Code GOAT', feeUsd: 10, usdPerMtok: 0.06, confidence: 'medium' },
            // Ambiguous bare / regional / student names must be rejected
            { plan: 'ChatGPT Pro', feeUsd: 200, usdPerMtok: 0.01, confidence: 'medium' },
            { plan: 'Pro', feeUsd: 20, usdPerMtok: 0.02, confidence: 'medium' },
            { plan: 'ChatGPT Plus (UK)', feeUsd: 20, usdPerMtok: 0.02, confidence: 'medium' },
            // Cross-lab hosting (OpenAI model on Google plan) must be rejected
            { plan: 'Google AI Ultra 20x', feeUsd: 199.99, usdPerMtok: 0.01, confidence: 'medium' },
            // Dynamic new first-party SKU in known namespace works without code edits
            { plan: 'ChatGPT Pro 50x', feeUsd: 500, usdPerMtok: 0.010142092257001648, confidence: 'medium' },
          ],
        },
      },
      // Intra-observation ambiguity: Claude Ultra and Claude Max 20x collide with DIFFERENT ratios
      {
        variant: 'claude-opus-5.5@max',
        url: 'https://realapipricing.com',
        details: {
          plan: 'Claude Max 5x',
          feeUsd: 100,
          confidence: 'medium',
          mix: ANTHROPIC_MIX,
          dataDate: '2026-10-03',
          listPrice: { cached: 0.2, input: 4, output: 20 },
          plans: [
            { plan: 'Claude Max 5x', feeUsd: 100, usdPerMtok: 0.0054543471, confidence: 'medium' },
            { plan: 'Claude Ultra', feeUsd: 200, usdPerMtok: 0.0063415562, confidence: 'medium' },
            { plan: 'Claude Max 20x', feeUsd: 200, usdPerMtok: 0.0099999999, confidence: 'medium' },
          ],
        },
      },
      // Assumed / sameAs proxy must be skipped
      {
        variant: 'gemini-4-carbon@max',
        url: 'https://realapipricing.com',
        details: {
          plan: 'Google AI Pro (assumed same as Flash)',
          feeUsd: 19.99,
          confidence: 'assumed',
          mix: STD_MIX,
          dataDate: '2026-11-23',
          sameAs: 'gemini-3.8-flash',
          plans: [],
        },
      },
      // Free-tier wrapper with nested paid plans + variant AA list price fallback
      {
        variant: 'gemini-3.8-flash@max',
        url: 'https://aistudio.google.com/docs/pricing',
        value: 0,
        details: {
          plan: 'Gemini API free tier',
          feeUsd: 0,
          confidence: 'high',
          ratio: 0,
          source: 'https://aistudio.google.com/docs/pricing',
          dataDate: '2026-12-05',
          free: true,
          plans: [],
          paid: {
            plan: 'Google AI Pro',
            feeUsd: 19.99,
            confidence: 'high',
            mix: STD_MIX,
            dataDate: '2026-09-12~2026-09-27',
            plans: [
              { plan: 'Google AI Pro', feeUsd: 19.99, usdPerMtok: 0.0063784301, confidence: 'high' },
              { plan: 'Google AI Pro (Student)', feeUsd: 0, usdPerMtok: 0.001, confidence: 'high' },
            ],
          },
        },
      },
    ],
  });

  const slice = parsePriorsSnapshot(payload);
  // Only valid first-party rows survive
  assert.deepEqual(Object.keys(slice.rows), [
    'chatgpt_plus::gpt-6-2-sol',
    'chatgpt_pro_50x::gpt-6-2-sol',
    'claude_max_5x::claude-opus-5-5',
    'google_ai_pro_us::gemini-3-8-flash',
  ]);
  // Anthropic cacheWrite (1.25x input) blends to 0.419 -> 0.0054543471 / 0.419 = 0.01301753
  assert.equal(slice.rows['claude_max_5x::claude-opus-5-5'].priceRatio, 0.01301753);
  // Conflicting Claude Ultra vs Claude Max 20x intra-observation mapping was rejected
  assert.equal(slice.rows['claude_max_20x::claude-opus-5-5'], undefined);
  // Paid-under-free row uses AA variant list price (0.11025) and NEVER inherits free-tier URL
  const flash = slice.rows['google_ai_pro_us::gemini-3-8-flash'];
  assert.equal(flash.priceRatio, 0.05785424);
  assert.equal(flash.evidence.listPriceSource, 'snapshot_variant');
  assert.notEqual(flash.evidence.sourceUrl, 'https://aistudio.google.com/docs/pricing');
  assert.equal(flash.evidence.sourceUrl, 'https://github.com/FeiZhuLulu/real-api-pricing');

  // Even a permissive/buggy custom identifyPlan cannot smuggle a reseller or cross-lab ambiguous plan
  const permissiveSlice = parsePriorsSnapshot(payload, {
    identifyPlan: (name, lab) => {
      if (name === 'Devin Max') return { id: 'chatgpt_devin', name: 'Devin Max', short: 'Devin', lab };
      if (name === 'ChatGPT Plus') return { id: 'chatgpt_plus', name: 'ChatGPT Plus', short: 'Plus', lab: 'openai' };
      return null;
    },
  });
  assert.deepEqual(Object.keys(permissiveSlice.rows), ['chatgpt_plus::gpt-6-2-sol']);
});

// --- 5. AA family slug resolution, cross-observation conflicts, date precedence & fee conflicts ---

test('resolves unambiguous AA family slugs, prefers newer dates, and rejects same-date conflicts', () => {
  const payload = buildPackedSnapshot({
    models: [
      { id: 'gemini-4', name: 'Gemini 4 Argon', labId: 'google' },
      { id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra', labId: 'openai' },
      { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', labId: 'openai' },
    ],
    variants: [
      {
        id: 'gemini-4@high',
        modelId: 'gemini-4',
        sourceModel: { slug: 'gemini-4-argon', url: 'https://artificialanalysis.ai/models/gemini-4-argon' },
      },
      { id: 'gpt-6.2-astra@max', modelId: 'gpt-6.2-astra' },
      { id: 'gpt-6.2-astra@high', modelId: 'gpt-6.2-astra' },
      { id: 'gpt-6.2-sol@max', modelId: 'gpt-6.2-sol' },
      { id: 'gpt-6.2-sol@high', modelId: 'gpt-6.2-sol' },
    ],
    observations: [
      // gemini-4 resolves to AA family gemini-4-argon
      {
        variant: 'gemini-4@high',
        url: 'https://realapipricing.com',
        details: {
          plan: 'Google AI Pro',
          feeUsd: 19.99,
          confidence: 'medium',
          mix: STD_MIX,
          dataDate: '2026-11-20',
          listPrice: { cached: 0.2, input: 4, output: 20 },
          plans: [{ plan: 'Google AI Pro', feeUsd: 19.99, usdPerMtok: 0.0394, confidence: 'medium' }],
        },
      },
      // Older vs newer observation for same planId::family -> newer wins
      {
        variant: 'gpt-6.2-astra@high',
        url: 'https://realapipricing.com',
        details: {
          plan: 'ChatGPT Plus',
          feeUsd: 20,
          confidence: 'high',
          mix: STD_MIX,
          dataDate: '2026-11-01',
          listPrice: { cached: 0.4, input: 8, output: 40 },
          plans: [{ plan: 'ChatGPT Plus', feeUsd: 20, usdPerMtok: 0.1576, confidence: 'high' }],
        },
      },
      {
        variant: 'gpt-6.2-astra@max',
        url: 'https://developers.openai.com/codex/pricing',
        details: {
          plan: 'ChatGPT Plus',
          feeUsd: 20,
          confidence: 'medium',
          mix: STD_MIX,
          dataDate: '2026-11-27',
          listPrice: { cached: 0.4, input: 8, output: 40 },
          plans: [{ plan: 'ChatGPT Plus', feeUsd: 20, usdPerMtok: 0.10292580982236155, confidence: 'medium' }],
        },
      },
      // Same-date, same-confidence conflicting ratios for gpt-6.2-sol on ChatGPT Plus -> rejected
      {
        variant: 'gpt-6.2-sol@high',
        url: 'https://developers.openai.com/codex/pricing',
        details: {
          plan: 'ChatGPT Plus',
          feeUsd: 20,
          confidence: 'medium',
          mix: STD_MIX,
          dataDate: '2026-11-27',
          listPrice: { cached: 0.1, input: 2, output: 10 },
          plans: [{ plan: 'ChatGPT Plus', feeUsd: 20, usdPerMtok: 0.02, confidence: 'medium' }],
        },
      },
      {
        variant: 'gpt-6.2-sol@max',
        url: 'https://developers.openai.com/codex/pricing',
        details: {
          plan: 'ChatGPT Plus',
          feeUsd: 20,
          confidence: 'medium',
          mix: STD_MIX,
          dataDate: '2026-11-27',
          listPrice: { cached: 0.1, input: 2, output: 10 },
          plans: [{ plan: 'ChatGPT Plus', feeUsd: 20, usdPerMtok: 0.04, confidence: 'medium' }],
        },
      },
    ],
  });

  const slice = parsePriorsSnapshot(payload);
  assert.ok(slice.rows['google_ai_pro_us::gemini-4-argon']);
  assert.equal(slice.rows['google_ai_pro_us::gemini-4'], undefined);
  assert.equal(slice.rows['chatgpt_plus::gpt-6-2-astra'].dataDate, '2026-11-27');
  assert.equal(slice.rows['chatgpt_plus::gpt-6-2-astra'].priceRatio, 0.13061651);
  assert.equal(slice.rows['chatgpt_plus::gpt-6-2-sol'], undefined);
});

// --- 6. Safe decimals, bounds, mix/date validation & packed column corruption checks ---

test('enforces safe decimals, numeric bounds, mix/date validation, and packed structure checks', () => {
  assert.equal(isCalendarDay('2026-11-27'), true);
  assert.equal(isCalendarDay('2026-02-30'), false);
  assert.equal(isCalendarDay('2026-13-01'), false);
  assert.equal(isValidDataDate('2026-08'), true);
  assert.equal(isValidDataDate('2026-06-10~2026-09-06'), true);
  assert.equal(isValidDataDate('2026-09-06~2026-06-10'), false);
  assert.equal(isValidDataDate('2026-02-30'), false);
  assert.equal(roundRatio(0.051462904911180773 / 0.788), 0.06530825);
  assert.equal(roundRatio(0.010142092257001648 / 0.197), 0.0514827);

  assert.deepEqual(validateMix(STD_MIX), { cached: 0.97, input: 0.025, cacheWrite: 0, output: 0.005 });
  assert.equal(validateMix({ cache: 0.5, input: 0.2, output: 0.1 }), null); // sum != 1
  assert.equal(validateMix({ cache: 0.97, input: 0.025, output: 0.005, audio: 0.1 }), null); // unknown key
  assert.equal(validateMix({ cache: 0.9, cached: 0.8, input: 0.1, output: 0 }), null); // conflicting alias

  assert.equal(blendListPrice({ cached: 0.4, input: 8, output: 40 }, STD_MIX), 0.788);
  assert.equal(blendListPrice({ cached: 9, input: 8, output: 40 }, STD_MIX), null); // cached > input
  assert.equal(blendListPrice({ input: 8, output: 40 }, STD_MIX), null); // missing cached when cache > 0
  assert.equal(blendListPrice({ cached: 0.4, input: -1, output: 40 }, STD_MIX), null);
  assert.equal(blendListPrice({ cached: 0.4, input: NaN, output: 40 }, STD_MIX), null);

  assert.equal(inferSellerLab('ChatGPT Pro 20x'), 'openai');
  assert.equal(inferSellerLab('Claude Ultra'), 'anthropic');
  assert.equal(inferSellerLab('Google AI Ultra 20x'), 'google');
  assert.equal(inferSellerLab('SuperGrok Plus, legacy'), 'xai');
  assert.equal(inferSellerLab('X Super'), 'xai');
  assert.equal(inferSellerLab('Devin Max'), null);
  assert.equal(inferSellerLab('Pro'), null);
  assert.equal(inferSellerLab('Google AI Pro (Student)'), null);

  // Corrupted packed arrays and sparse column deltas throw loudly
  assert.throws(() => decodePackedColumns(null), /missing packed/);
  assert.throws(
    () => decodePackedColumns({ benchmarks: ['a'], variants: ['v'], urls: [], b: [0, 0], v: [0], u: [0, 0], value: [1, 2], columns: { details: { at: [0], values: [{}] } } }),
    /length mismatch/
  );
  assert.throws(
    () => decodePackedColumns({ benchmarks: ['a'], variants: ['v'], urls: [], b: [0, 0], v: [0, 0], u: [0, 0], value: [1, 2], columns: { details: { at: [0, 0], values: [{}, {}] } } }),
    /sparse column delta/
  );
  assert.throws(
    () => decodePackedColumns({ benchmarks: ['a'], variants: ['v'], urls: [], b: [0, 0], v: [0, 0], u: [0, 0], value: [1, 2], columns: { details: { at: [5], values: [{}] } } }),
    /Out-of-bounds/
  );
  assert.throws(
    () => decodePackedColumns({ benchmarks: ['a'], variants: ['v'], urls: [], b: [0], v: [0], u: [0], value: [1], columns: { details: { at: [0], values: [{}] }, note: { at: [0], values: [99], pool: ['ok'] } } }),
    /Invalid pool index/
  );

  // Out-of-bounds fees, ratios, missing dataDate, and javascript: URLs are filtered/sanitized
  const edgePayload = buildPackedSnapshot({
    models: [{ id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra', labId: 'openai' }],
    variants: [{ id: 'gpt-6.2-astra@max', modelId: 'gpt-6.2-astra' }],
    observations: [
      {
        variant: 'gpt-6.2-astra@max',
        url: 'javascript:alert(1)',
        details: {
          plan: 'ChatGPT Pro 20x',
          feeUsd: 200,
          confidence: 'medium',
          mix: STD_MIX,
          dataDate: '2026-11-27',
          listPrice: { cached: 0.4, input: 8, output: 40 },
          plans: [
            { plan: 'ChatGPT Pro 20x', feeUsd: 200, usdPerMtok: 0.051462904911180773, confidence: 'medium' },
            { plan: 'ChatGPT Plus', feeUsd: 0, usdPerMtok: 0.1, confidence: 'medium' }, // fee <= 0
            { plan: 'ChatGPT Pro 10x', feeUsd: 100, usdPerMtok: 999999, confidence: 'medium' }, // ratio > bound
            { plan: 'ChatGPT Pro 500', feeUsd: 500, usdPerMtok: '0.05', confidence: 'medium' }, // string, not float
          ],
        },
      },
      // Missing dataDate must be rejected
      {
        variant: 'gpt-6.2-astra@max',
        url: 'https://developers.openai.com/codex/pricing',
        details: {
          plan: 'ChatGPT Pro 10x',
          feeUsd: 100,
          confidence: 'high',
          mix: STD_MIX,
          listPrice: { cached: 0.4, input: 8, output: 40 },
          plans: [{ plan: 'ChatGPT Pro 10x', feeUsd: 100, usdPerMtok: 0.05, confidence: 'high' }],
        },
      },
    ],
  });

  const edgeSlice = parsePriorsSnapshot(edgePayload);
  assert.deepEqual(Object.keys(edgeSlice.rows), ['chatgpt_pro_20x::gpt-6-2-astra']);
  // Malicious javascript: obsUrl falls back to valid benchmark URL or PRIORS_SOURCE_URL
  assert.equal(edgeSlice.rows['chatgpt_pro_20x::gpt-6-2-astra'].evidence.sourceUrl, 'https://github.com/FeiZhuLulu/real-api-pricing');
  assert.ok(edgeSlice.rows['chatgpt_pro_20x::gpt-6-2-astra'].evidence.mirrorUrl === PRIORS_SOURCE_URL);
});

// --- 7. Network errors, HTML challenges & empty payload handling ---

test('fetchPriors rejects cleanly on HTTP errors, HTML challenges, invalid JSON, and empty snapshots', async () => {
  await assert.rejects(
    fetchPriors({ fetcher: async () => new Response('Forbidden', { status: 403 }) }),
    /HTTP 403/
  );
  await assert.rejects(
    fetchPriors({
      fetcher: async () => new Response('<html><title>Just a moment...</title></html>', { status: 200 }),
    }),
    /non-JSON/
  );
  await assert.rejects(
    fetchPriors({ fetcher: async () => jsonResponse({}) }),
    /missing snapshot object/
  );
  await assert.rejects(
    fetchPriors({
      fetcher: async () => jsonResponse(buildPackedSnapshot({
        models: [{ id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra', labId: 'openai' }],
        variants: [{ id: 'gpt-6.2-astra@max', modelId: 'gpt-6.2-astra' }],
        observations: [
          {
            variant: 'gpt-6.2-astra@max',
            url: 'https://devin.ai/pricing',
            details: {
              plan: 'Devin Max',
              feeUsd: 200,
              confidence: 'medium',
              mix: STD_MIX,
              dataDate: '2026-11-27',
              listPrice: { cached: 0.4, input: 8, output: 40 },
              plans: [{ plan: 'Devin Max', feeUsd: 200, usdPerMtok: 0.3, confidence: 'medium' }],
            },
          },
        ],
      })),
    }),
    /zero valid first-party/
  );
  await assert.rejects(
    fetchPriors({ url: 'file:///etc/passwd', fetcher: async () => jsonResponse({}) }),
    /Invalid Priors snapshot URL/
  );
  await assert.rejects(
    fetchPriors({ fetcher: 'not-a-function' }),
    TypeError
  );
});

test('planPrices supplement recovers free-wrapped and assumed/median models using AA slugs without overriding snapshot rows', async () => {
  const payload = buildPackedSnapshot({
    models: [
      { id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra', labId: 'openai' },
      { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', labId: 'google' },
      { id: 'gemini-4', name: 'Gemini 4 Argon', labId: 'google' },
      { id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra', labId: 'openai' },
    ],
    variants: [
      { id: 'gpt-6.2-astra@max', modelId: 'gpt-6.2-astra' },
      { id: 'gemini-4-hydrogen@max', modelId: 'gemini-4-hydrogen' },
      { id: 'gemini-4@max', modelId: 'gemini-4' },
      { id: 'gpt-6.1-terra@max', modelId: 'gpt-6.1-terra' },
    ],
    observations: [
      {
        variant: 'gpt-6.2-astra@max',
        url: 'https://developers.openai.com/codex/pricing',
        details: {
          plan: 'ChatGPT Pro 20x',
          feeUsd: 200,
          confidence: 'medium',
          mix: STD_MIX,
          dataDate: '2026-11-27',
          listPrice: { cached: 0.4, input: 8, output: 40 },
          plans: [{ plan: 'ChatGPT Pro 20x', feeUsd: 200, usdPerMtok: 0.051462904911180773, confidence: 'medium' }],
        },
      },
      {
        variant: 'gemini-4-hydrogen@max',
        url: 'https://aistudio.google.com/docs/pricing',
        details: {
          plan: 'Gemini API free tier',
          feeUsd: 0,
          free: true,
          paid: { plan: 'Google AI Pro (assumed same as Flash)', feeUsd: 19.99, confidence: 'medium', dataDate: '2026-11-16', sameAs: 'gemini-3.8-flash', plans: [] },
        },
      },
      {
        variant: 'gemini-4@max',
        url: 'https://realapipricing.com',
        details: { plan: 'Google AI Pro (assumed same as Flash)', feeUsd: 19.99, confidence: 'assumed', dataDate: '2026-11-23', sameAs: 'gemini-3.8-flash', plans: [] },
      },
    ],
  });

  const planPrices = {
    date: '2026-12-05',
    models: [
      {
        id: 'gpt-6.2-astra', lab: 'openai', aa: ['gpt-6-2-astra', 'gpt-6-2-astra-xhigh'],
        plans: { 'ChatGPT Pro 20x': { feeUsd: 200, ratio: 0.999, confidence: 'low' } }, // must NOT override snapshot row
      },
      {
        id: 'gemini-4-hydrogen', lab: 'google', aa: ['gemini-4-hydrogen', 'gemini-4-hydrogen-high'],
        plans: { 'Google AI Ultra 20x': { feeUsd: 199.99, ratio: 0.02894, confidence: 'medium' } },
      },
      {
        id: 'gemini-4', lab: 'google', aa: ['gemini-4-argon', 'gemini-4-argon-medium'],
        plans: { 'Google AI Ultra 20x': { feeUsd: 199.99, ratio: 0.02894, confidence: 'assumed' } },
      },
      {
        id: 'gpt-6.1-terra', lab: 'openai', aa: ['gpt-6-1-terra', 'gpt-6-1-terra-high'],
        plans: { 'ChatGPT Pro 20x': { feeUsd: 200, ratio: 0.043587, confidence: 'estimated from the median share of gpt-6.2-astra' } },
      },
    ],
  };

  const slice = parsePriorsSnapshot(payload, { planPrices });
  // Snapshot row preserved untouched
  assert.equal(slice.rows['chatgpt_pro_20x::gpt-6-2-astra'].priceRatio, 0.06530825);
  assert.equal(slice.rows['chatgpt_pro_20x::gpt-6-2-astra'].dataDate, '2026-11-27');
  // Supplemented rows mapped cleanly via AA slugs with preserved dates and flags
  assert.equal(slice.rows['google_ai_ultra_20x_us::gemini-4-hydrogen'].confidence, 'medium');
  assert.equal(slice.rows['google_ai_ultra_20x_us::gemini-4-hydrogen'].dataDate, '2026-11-16');
  assert.equal(slice.rows['google_ai_ultra_20x_us::gemini-4-argon'].flags.assumed, true);
  assert.equal(slice.rows['google_ai_ultra_20x_us::gemini-4-argon'].dataDate, '2026-11-23');
  assert.equal(slice.rows['chatgpt_pro_20x::gpt-6-1-terra'].flags.medianEstimated, true);

  // Verify lanes after state merge: hydrogen=Lane 1, argon/terra=Lane 2 (with weekly allowances)
  const unavail = async () => { throw new Error('offline'); };
  const adapters = { ...Object.fromEntries(SOURCE_NAMES.map((k) => [k, unavail])), priors: async () => slice };
  const { catalog } = buildCatalogs(await collectSources(newState(SEED.catalog, SEED.shares), adapters, { today: '2026-12-05' }));
  assert.equal(catalog.allowances['google_ai_ultra_20x_us::gemini-4-hydrogen'].lane, 1);
  assert.equal(catalog.allowances['google_ai_ultra_20x_us::gemini-4-argon'].lane, 2);
  assert.ok(catalog.allowances['google_ai_ultra_20x_us::gemini-4-argon'].allowanceWk > 1000);
  assert.equal(catalog.allowances['chatgpt_pro_20x::gpt-6-1-terra'].lane, 2);
  assert.ok(catalog.allowances['chatgpt_pro_20x::gpt-6-1-terra'].allowanceWk > 1000);
});

test('19. parsePriorsT3TurnCosts & attachT3TurnCosts map efforts, plan-prices aliases, and carry forward on outage', async () => {
  const { parsePriorsT3TurnCosts, attachT3TurnCosts } = await import('../scripts/priors-subscriptions.mjs');
  const payload = {
    snapshot: {
      date: '2026-12-05',
      benchmarks: [{ id: 't3-cost-per-turn', name: 'T3 Code cost per turn', lastUpdated: '2026-12-03', url: 'https://t3.codes' }],
      variants: [
        { id: 'gpt-6.2-astra@xhigh', modelId: 'gpt-6.2-astra', sourceModel: { url: 'https://artificialanalysis.ai/models/gpt-6-2-astra-xhigh', slug: 'gpt-6-2-astra-xhigh' } },
        { id: 'claude-fable-5-2@xhigh', modelId: 'claude-fable-5-2' },
        { id: 'gpt-6.1-terra@none', modelId: 'gpt-6.1-terra' },
        { id: 'gemini-4@high', modelId: 'gemini-4' },
        { id: 'fake-est@high', modelId: 'fake-est' },
      ],
      packed: {
        benchmarks: ['t3-cost-per-turn'],
        variants: ['gpt-6.2-astra@xhigh', 'claude-fable-5-2@xhigh', 'gpt-6.1-terra@none', 'gemini-4@high', 'fake-est@high'],
        urls: ['https://t3.codes'],
        b: [0, 0, 0, 0, 0],
        v: [0, 1, 2, 3, 4],
        u: [0, 0, 0, 0, 0],
        value: [2.2713, 2.1259, 0.0812, 1.9657, 9.99],
        columns: {
          details: {
            at: [0, 1, 1, 1, 1],
            values: [
              { users: 7196, turns: 248848 },
              { users: 7935, turns: 532795 },
              { users: 40, turns: 500 },
              { users: 84, turns: 704 },
              { users: 10, turns: 50, priorsEstimate: true },
            ],
          },
          observedAt: { at: [0, 1, 1, 1, 1], values: ['2026-12-03', '2026-12-03', '2026-12-03', '2026-12-03', '2026-12-03'] },
        },
      },
    },
  };
  const planPrices = { models: [{ id: 'gemini-4', aa: ['gemini-4-argon', 'gemini-4-argon-medium'] }] };
  const parsed = parsePriorsT3TurnCosts(payload, { planPrices });
  assert.ok(parsed);
  assert.equal(parsed.date, '2026-12-03');
  assert.equal(parsed.bySlugEffort['gpt-6-2-astra-xhigh::xhigh'].usd, 2.2713);
  assert.equal(parsed.byFamilyEffort['gemini-4-argon::high'].usd, 1.9657);
  assert.equal(parsed.byFamilyEffort['gpt-6-1-terra::non-reasoning'].usd, 0.0812);
  assert.equal(parsed.byFamilyEffort['fake-est::high'], undefined);

  const models = [
    { slug: 'gpt-6-2-astra-xhigh', family: 'gpt-6-2-astra', effort: 'xhigh' },
    { slug: 'claude-fable-5-2-xhigh', family: 'claude-fable-5-2', effort: 'xhigh' },
    { slug: 'gpt-6-1-terra-non-reasoning', family: 'gpt-6-1-terra', effort: 'non-reasoning' },
    { slug: 'gemini-4-argon', family: 'gemini-4-argon', effort: 'high' },
  ];
  const meta = attachT3TurnCosts(models, parsed, null);
  assert.equal(meta.matched, 4);
  assert.equal(meta.stale, false);
  assert.equal(models[0].t3CostPerTurn, 2.2713);
  assert.equal(models[0].t3CostUsers, 7196);
  assert.equal(models[0].t3CostTurns, 248848);
  assert.equal(models[2].t3CostPerTurn, 0.0812);
  assert.equal(models[3].t3CostPerTurn, 1.9657);

  // Carry-forward when Priors is unavailable
  const nextModels = models.map(({ slug, family, effort }) => ({ slug, family, effort }));
  const carried = attachT3TurnCosts(nextModels, null, { models, t3CostMeta: meta });
  assert.equal(carried.matched, 4);
  assert.equal(carried.stale, true);
  assert.equal(nextModels[0].t3CostPerTurn, 2.2713);

  // Effort agreement on unsuffixed AA URLs: a low-effort observation whose sourceModel.url points to the unsuffixed slug must NOT attach to max.
  const unsuffixedPayload = {
    snapshot: {
      date: '2026-12-05',
      benchmarks: [{ id: 't3-cost-per-turn', lastUpdated: '2026-12-04', url: 'https://t3.codes' }],
      variants: [
        { id: 'gpt-6.2-astra@low', modelId: 'gpt-6.2-astra', sourceModel: { url: 'https://artificialanalysis.ai/models/gpt-6-2-astra', slug: 'gpt-6-2-astra' } },
      ],
      packed: {
        benchmarks: ['t3-cost-per-turn'],
        variants: ['gpt-6.2-astra@low'],
        urls: ['https://t3.codes'],
        b: [0], v: [0], u: [0], value: [0.5424],
        columns: { details: { at: [0], values: [{ users: 100, turns: 500 }] }, observedAt: { at: [0], values: ['2026-12-04'] } },
      },
    },
  };
  const unsuffixedParsed = parsePriorsT3TurnCosts(unsuffixedPayload);
  const pair = [
    { slug: 'gpt-6-2-astra', family: 'gpt-6-2-astra', effort: 'max' },
    { slug: 'gpt-6-2-astra-low', family: 'gpt-6-2-astra', effort: 'low' },
  ];
  attachT3TurnCosts(pair, unsuffixedParsed, null);
  assert.equal(pair[0].t3CostPerTurn, undefined, 'low observation must not attach to unsuffixed max model');
  assert.equal(pair[1].t3CostPerTurn, 0.5424, 'low observation must attach to low model');

  // Monotonic benchmark dates: an older Priors snapshot (2026-12-01) must NOT replace newer retained data (2026-12-03).
  const olderPayload = structuredClone(payload);
  olderPayload.snapshot.benchmarks[0].lastUpdated = '2026-12-01';
  olderPayload.snapshot.packed.value[0] = 9.9999;
  const olderParsed = parsePriorsT3TurnCosts(olderPayload, { planPrices });
  const freshModels = models.map(({ slug, family, effort }) => ({ slug, family, effort }));
  const retained = attachT3TurnCosts(freshModels, olderParsed, { models, t3CostMeta: meta });
  assert.equal(retained.stale, true);
  assert.equal(retained.date, '2026-12-03');
  assert.equal(freshModels[0].t3CostPerTurn, 2.2713);

  // Newer family/effort match (Dec 3) must beat an older direct slug match (Dec 1).
  const mixedAge = [{ slug: 'demo-high', family: 'demo', effort: 'high' }];
  attachT3TurnCosts(mixedAge, {
    date: '2026-12-03',
    bySlugEffort: { 'demo-high::high': { usd: 3, obsDay: '2026-12-01' } },
    byFamilyEffort: { 'demo::high': { usd: 2, obsDay: '2026-12-03' } },
  });
  assert.equal(mixedAge[0].t3CostPerTurn, 2);

  // Persistent effort maps cleanly through T3_EFFORT_MAP and EFFORT_SUFFIX_RE.
  const persistentPayload = {
    snapshot: {
      date: '2026-12-13',
      benchmarks: [{ id: 't3-cost-per-turn', lastUpdated: '2026-12-13', url: 'https://t3.codes' }],
      variants: [
        { id: 'gpt-6.3-astra@persistent', modelId: 'gpt-6.3-astra', sourceModel: { url: 'https://artificialanalysis.ai/models/gpt-6-3-astra-persistent', slug: 'gpt-6-3-astra-persistent' } },
      ],
      packed: {
        benchmarks: ['t3-cost-per-turn'],
        variants: ['gpt-6.3-astra@persistent'],
        urls: ['https://t3.codes'],
        b: [0], v: [0], u: [0], value: [6.3062],
        columns: { details: { at: [0], values: [{ users: 200, turns: 1500 }] }, observedAt: { at: [0], values: ['2026-12-13'] } },
      },
    },
  };
  const persistentParsed = parsePriorsT3TurnCosts(persistentPayload, {
    planPrices: { models: [{ id: 'gpt-6.3-astra', aa: ['gpt-6-3-astra-persistent', 'gpt-6-3-astra-max'] }] },
  });
  assert.ok(persistentParsed);
  assert.equal(persistentParsed.bySlugEffort['gpt-6-3-astra-persistent::persistent'].usd, 6.3062);
  assert.equal(persistentParsed.byFamilyEffort['gpt-6-3-astra::persistent'].usd, 6.3062);
  const persistentModels = [{ slug: 'gpt-6-3-astra-persistent', family: 'gpt-6-3-astra', effort: 'persistent' }];
  const persistentMeta = attachT3TurnCosts(persistentModels, persistentParsed, null);
  assert.equal(persistentMeta.matched, 1);
  assert.equal(persistentModels[0].t3CostPerTurn, 6.3062);
});
