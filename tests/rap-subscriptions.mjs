// Focused unit, replay, and integration tests for the immutable-revision RAP evidence adapter.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  fetchRap,
  parseRapSnapshot,
  parseConventionsMixes,
  resolveRapRevision,
  RAP_COMMIT_API,
  RAP_COMMIT_ATOM_CANONICAL,
  rapRawUrl,
  rapBlobUrl,
} from '../scripts/rap-subscriptions.mjs';
import {
  collectSources,
  buildCatalogs,
  newState,
  parseAssignment,
  SOURCE_NAMES,
} from '../scripts/subscription-state.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PM = require(path.join(ROOT, 'plan-math.js'));

const LIVE_MODELS = (() => {
  const sb = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'data/models.js'), 'utf8'), sb);
  return sb.window.AA_DATA.models;
})();

const SEED = {
  catalog: parseAssignment(fs.readFileSync(path.join(ROOT, 'data/plan-allowances.js'), 'utf8'), 'PLAN_ALLOWANCES'),
  shares: parseAssignment(fs.readFileSync(path.join(ROOT, 'data/plan-shares.js'), 'utf8'), 'PLAN_SHARES'),
};

const REAL_REV = '64d484145f187563cdf0ac34552e58aa63917538';

// Exact Dec 2, 2026 RAP conventions (commit 64d484145f187563cdf0ac34552e58aa63917538)
function makeRealConventions(overrides = {}) {
  return {
    updatedAt: '2026-12-02',
    usdPerCny: 6.7787,
    monthWeeks: 4,
    standardTokenMix: { cache: 0.97, input: 0.025, output: 0.005 },
    lowCacheTokenMix: { cache: 0.85, input: 0.145, output: 0.005 },
    geminiTokenMix: { cache: 0.9, input: 0.095, output: 0.005 },
    anthropicTokenMix: { cache: 0.97, cacheWrite: 0.025, output: 0.005 },
    ...overrides,
  };
}

// Representative faithful slice of actual Dec 2, 2026 RAP derived/points.json (commit 64d484145f)
function makeRealPointsData(extraPoints = [], overrides = {}) {
  const basePoints = [
    // Google: direct 39pp Ultra 20x Neon (~$1,752/wk), direct 36pp Ultra 5x Neon (~$533/wk), Pro Neon, Flash, Argon
    {
      id: 'google_ai_pro_us::gemini-4-neon',
      plan: 'Google AI Pro', plan_en: null, billing: 'subscription',
      model: 'gemini-4-neon', vendor: 'Google', price_usd: 19.99, monthly_yi: 6.91,
      real_usd_per_mtok: 0.028929088, workload: 'gemini', confidence: 'medium',
      data_date: '2026-11-20', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.15, input: 3, output: 15, currency: 'USD' },
      source: '维护者本机 Antigravity，新 Google AI Pro：2026-11-20 Gemini 周剩余 63%（37pp）；issue #248',
      note: '段 worth $31.631193 ÷37pp＝$85.48971/周。Gemini 90% 负载档混合价 $0.495/MTok ×4周＝6.91亿。',
    },
    {
      id: 'google_ai_ultra_5x_us::gemini-4-neon',
      plan: 'Google AI Ultra 5x', plan_en: null, billing: 'subscription',
      model: 'gemini-4-neon', vendor: 'Google', price_usd: 99.99, monthly_yi: 43.06,
      real_usd_per_mtok: 0.023221087, workload: 'gemini', confidence: 'medium',
      data_date: '2026-11-23~2026-11-25', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.15, input: 3, output: 15, currency: 'USD' },
      source: '维护者本机 T3Code Antigravity ACP 独立账号（Google AI Ultra 5x $99.99/月）：Gemini 周剩余 64%（36pp）；issue #263',
      note: '段 worth $191.835760 ÷36pp＝$532.87711/周。同账号 Claude/GPT 周剩余 68% 属独立池不合池。',
    },
    {
      id: 'google_ai_ultra_20x_us::gemini-4-neon',
      plan: 'Google AI Ultra 20x', plan_en: null, billing: 'subscription',
      model: 'gemini-4-neon', vendor: 'Google', price_usd: 199.99, monthly_yi: 141.55,
      real_usd_per_mtok: 0.014128576, workload: 'gemini', confidence: 'medium',
      data_date: '2026-11-23~2026-11-25', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.15, input: 3, output: 15, currency: 'USD' },
      source: '维护者本机 Antigravity 主端 + T3Code Antigravity ACP（同一 Google AI Ultra 20x 账号）：累计 39pp；issue #258',
      note: '段 worth $683.172576 ÷39pp＝$1,751.72455/周（20.49× Pro Neon 周 $85.49）。Gemini 90% 负载档混合价 $0.495/MTok。',
    },
    {
      id: 'google_ai_pro_us::gemini-3.8-flash',
      plan: 'Google AI Pro', plan_en: null, billing: 'subscription',
      model: 'gemini-3.8-flash', vendor: 'Google', price_usd: 19.99, monthly_yi: 31.34,
      real_usd_per_mtok: 0.0063784301, workload: 'gemini', confidence: 'high',
      data_date: '2026-09-12~2026-09-27', data_date_kind: 'sample', data_date_from: null,
      list_price: null,
      source: 'Antigravity 周窗实测',
      note: 'Gemini 90% 负载档',
    },
    {
      id: 'google_ai_ultra_20x_us::gemini-3.8-flash',
      plan: 'Google AI Ultra 20x', plan_en: null, billing: 'subscription',
      model: 'gemini-3.8-flash', vendor: 'Google', price_usd: 199.99, monthly_yi: 626.8,
      real_usd_per_mtok: 0.0031906509, workload: 'gemini', confidence: 'low',
      data_date: '2026-09-12~2026-09-27', data_date_kind: 'derived', data_date_from: 'Google AI Pro · gemini-3.8-flash',
      list_price: null,
      source: '官方：Ultra $200 = 20× Pro token worth',
      note: 'Pro采用值×官方worth倍率20；非独立实测',
    },
    {
      id: 'google_ai_pro_us::gemini-4-argon',
      plan: 'Google AI Pro', plan_en: null, billing: 'subscription',
      model: 'gemini-4-argon', vendor: 'Google', price_usd: 19.99, monthly_yi: 0.85,
      real_usd_per_mtok: 0.23517647, workload: 'gemini', confidence: 'low',
      data_date: '2026-10-16', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.2, input: 4, output: 20, currency: 'USD' },
      source: '本机周窗低置信样本',
      note: 'n=1 低置信',
    },
    // OpenAI: direct measured, corroborated raw, AA-priced, official scaled
    {
      id: 'chatgpt_plus::gpt-6.1-sol',
      plan: 'ChatGPT Plus', plan_en: null, billing: 'subscription',
      model: 'gpt-6.1-sol', vendor: 'OpenAI', price_usd: 20, monthly_yi: 15.16,
      real_usd_per_mtok: 0.013192612, workload: 'standard', confidence: 'high',
      data_date: '2026-11-09', data_date_kind: 'sample', data_date_from: null,
      list_price: null,
      source: '维护者本机 Codex，2026-11-09 周窗两条标准负载读数等权中点',
      note: '15.16亿，周窗实测',
    },
    {
      id: 'chatgpt_plus::gpt-5.6-luna',
      plan: 'ChatGPT Plus', plan_en: null, billing: 'subscription',
      model: 'gpt-5.6-luna', vendor: 'OpenAI', price_usd: 20, monthly_yi: 70.58,
      real_usd_per_mtok: 0.0028336639, workload: 'standard', confidence: 'high',
      data_date: '2026-09-08', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.02, input: 0.2, output: 1.2, currency: 'USD' },
      source: '维护者Plus面板：112,666,769 total tokens = 周额度约6%',
      note: '标准负载折算',
    },
    {
      id: 'chatgpt_pro_10x::gpt-5.6-luna',
      plan: 'ChatGPT Pro 10x', plan_en: null, billing: 'subscription',
      model: 'gpt-5.6-luna', vendor: 'OpenAI', price_usd: 100, monthly_yi: 705.81,
      real_usd_per_mtok: 0.0014168119, workload: 'standard', confidence: 'medium',
      data_date: '2026-09-08~2026-10-30', data_date_kind: 'derived',
      data_date_from: 'ChatGPT Plus · gpt-5.6-luna；官方 $100 档倍率 5x→10x 复核 2026-10-30',
      list_price: { cached: 0.02, input: 0.2, output: 1.2, currency: 'USD' },
      source: 'Plus Luna实测×官方10x',
      note: '官方 $100 档倍率 5x→10x（2026-10-30），非Pro 10x账号独立实测',
    },
    {
      id: 'chatgpt_pro_20x::gpt-6-astra',
      plan: 'ChatGPT Pro 20x', plan_en: null, billing: 'subscription',
      model: 'gpt-6-astra', vendor: 'OpenAI', price_usd: 200, monthly_yi: 38.12,
      real_usd_per_mtok: 0.052465897, workload: 'measured', confidence: 'medium',
      data_date: '2026-09-07~2026-09-21', data_date_kind: 'sample', data_date_from: null,
      list_price: null,
      source: 'round14 周池加权实测',
      note: '未折算，保留 raw',
    },
    // Anthropic: parenthesized "(9/14+)" plan names, expired Pro Fable 5.2 launch offer, Opus 5.5 siblings, inferred Sonnet 5.5
    {
      id: 'claude_pro::claude-opus-5.5',
      plan: 'Claude Pro', plan_en: null, billing: 'subscription',
      model: 'claude-opus-5.5', vendor: 'Anthropic', price_usd: 20, monthly_yi: 30.46,
      real_usd_per_mtok: 0.0065659882, workload: 'anthropic', confidence: 'high',
      data_date: '2026-09-22~2026-11-07', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.2, input: 4, output: 20, currency: 'USD' },
      source: '维护者本机 Claude Code 周条实测',
      note: 'Anthropic 档实测',
    },
    {
      id: 'claude_max_5x::claude-opus-5.5',
      plan: 'Claude Max 5x (9/14+)', plan_en: null, billing: 'subscription',
      model: 'claude-opus-5.5', vendor: 'Anthropic', price_usd: 100, monthly_yi: 183.34,
      real_usd_per_mtok: 0.0054543471, workload: 'anthropic', confidence: 'medium',
      data_date: '2026-09-29~2026-10-03', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.2, input: 4, output: 20, currency: 'USD' },
      source: '维护者本机 Claude Code 周条实测',
      note: 'Anthropic 档实测',
    },
    {
      id: 'claude_max_20x::claude-opus-5.5',
      plan: 'Claude Max 20x (9/14+)', plan_en: null, billing: 'subscription',
      model: 'claude-opus-5.5', vendor: 'Anthropic', price_usd: 200, monthly_yi: 315.38,
      real_usd_per_mtok: 0.0063415562, workload: 'anthropic', confidence: 'medium',
      data_date: '2026-09-22~2026-09-27', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.2, input: 4, output: 20, currency: 'USD' },
      source: '维护者本机 Claude Code 周条实测',
      note: 'Anthropic 档实测',
    },
    {
      id: 'claude_pro::claude-fable-5.2',
      plan: 'Claude Pro', plan_en: null, billing: 'subscription',
      model: 'claude-fable-5.2', vendor: 'Anthropic', price_usd: 20, monthly_yi: 7.82,
      real_usd_per_mtok: 0.025575448, workload: 'anthropic', confidence: 'medium',
      data_date: '2026-11-09', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.2, input: 8, output: 40, currency: 'USD' },
      source: '维护者本机 Claude Code：同一周条 22%→29%（+7pp）',
      note: '新增7.82亿（2026-11-10，Anthropic 档，medium）',
    },
    {
      id: 'claude_pro::claude-sonnet-5.5',
      plan: 'Claude Pro', plan_en: null, billing: 'subscription',
      model: 'claude-sonnet-5.5', vendor: 'Anthropic', price_usd: 20, monthly_yi: 61.08,
      real_usd_per_mtok: 0.0032743942, workload: 'anthropic', confidence: 'low',
      data_date: '2026-09-22~2026-09-27', data_date_kind: 'derived', data_date_from: 'Claude Pro · claude-opus-5.5',
      list_price: { cached: 0.1, input: 2, output: 10, currency: 'USD' },
      source: '由同套餐 claude-opus-5.5 30.54 亿 × 2.0',
      note: '新增61.08亿：Pro Opus5.5 实测锚 × 混合价比 2',
    },
    {
      id: 'claude_team::claude-opus-5.5',
      plan: 'Claude Team Premium', plan_en: null, billing: 'subscription',
      model: 'claude-opus-5.5', vendor: 'Anthropic', price_usd: 125, monthly_yi: 126.05,
      real_usd_per_mtok: 0.0099166997, workload: 'anthropic', confidence: 'low',
      data_date: '2026-09-30~2026-10-06', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.2, input: 4, output: 20, currency: 'USD' },
      source: '社区周条样本',
      note: 'n=1 低置信',
    },
    // xAI: SuperGrok direct, Plus/Heavy official panel scaling, Grok 4.5 assumed proxy (not measured!), Lite placeholder rejected
    {
      id: 'supergrok::grok-4.7',
      plan: 'SuperGrok', plan_en: null, billing: 'subscription',
      model: 'grok-4.7', vendor: 'SpaceXAI', price_usd: 30, monthly_yi: 5.72,
      real_usd_per_mtok: 0.052447552, workload: 'standard', confidence: 'medium',
      data_date: '2026-09-22', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.5, input: 2, output: 6, currency: 'USD' },
      source: '维护者本机实测 round2：周额度 +45.5475%',
      note: '周$80.75 ÷ 标准档混合价$0.565/MTok',
    },
    {
      id: 'supergrok_plus::grok-4.7',
      plan: 'SuperGrok Plus', plan_en: null, billing: 'subscription',
      model: 'grok-4.7', vendor: 'SpaceXAI', price_usd: 100, monthly_yi: 22.9,
      real_usd_per_mtok: 0.043668122, workload: 'standard', confidence: 'medium',
      data_date: '2026-09-22', data_date_kind: 'derived', data_date_from: 'SuperGrok · grok-4.7',
      list_price: { cached: 0.5, input: 2, output: 6, currency: 'USD' },
      source: '面板周额度$100×Super 4.7实测标定×4周',
      note: '142,926,384×4周×100/25，非独立实测',
    },
    {
      id: 'supergrok_heavy::grok-4.7',
      plan: 'SuperGrok Heavy', plan_en: null, billing: 'subscription',
      model: 'grok-4.7', vendor: 'SpaceXAI', price_usd: 300, monthly_yi: 57.2,
      real_usd_per_mtok: 0.052447552, workload: 'standard', confidence: 'medium',
      data_date: '2026-09-22', data_date_kind: 'derived', data_date_from: 'SuperGrok · grok-4.7',
      list_price: { cached: 0.5, input: 2, output: 6, currency: 'USD' },
      source: '面板周额度$250×Super 4.7实测标定×4周',
      note: '142,926,384×4周×250/25，非独立实测',
    },
    {
      id: 'supergrok::grok-4.5',
      plan: 'SuperGrok', plan_en: null, billing: 'subscription',
      model: 'grok-4.5', vendor: 'SpaceXAI', price_usd: 30, monthly_yi: 5.16,
      real_usd_per_mtok: 0.058139535, workload: 'standard', confidence: 'medium',
      data_date: '2026-08-23~2026-09-20', data_date_kind: 'derived', data_date_from: 'SuperGrok · grok-4.6',
      list_price: { cached: 0.3, input: 2, output: 6, currency: 'USD' },
      source: '由同套餐 grok-4.6 5.16 亿 × 1.0',
      note: '维持同订阅额度假设5.16亿，尚无4.5独立面板实测',
    },
    {
      id: 'supergrok_lite::grok-4.6',
      plan: 'SuperGrok Lite', plan_en: null, billing: 'subscription',
      model: 'grok-4.6', vendor: 'SpaceXAI', price_usd: 10, monthly_yi: 1.5,
      real_usd_per_mtok: 0.066666667, workload: 'measured', confidence: 'low',
      data_date: '2026-07', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.5, input: 2, output: 6, currency: 'USD' },
      source: 'aa_grok_build_2026_07',
      note: '面板周额度未知，三轮联网均无；未折算：AA 占位值，无实测样本',
    },
    // Resellers serving 4-lab models (vendor is a 4-lab model vendor, NOT the plan seller!)
    {
      id: 'devin_max::gemini-4-neon',
      plan: 'Devin Max', plan_en: null, billing: 'subscription',
      model: 'gemini-4-neon', vendor: 'Google', price_usd: 200, monthly_yi: 80,
      real_usd_per_mtok: 0.025, workload: 'gemini', confidence: 'medium',
      data_date: '2026-11-25', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.15, input: 3, output: 15, currency: 'USD' },
      source: 'Devin Max 面板', note: 'Devin third-party subscription',
    },
    {
      id: 'cursor_ultra::claude-opus-5.5',
      plan: 'Cursor Ultra (Other Models)', plan_en: null, billing: 'subscription',
      model: 'claude-opus-5.5', vendor: 'Anthropic', price_usd: 200, monthly_yi: 8.96,
      real_usd_per_mtok: 0.22321429, workload: 'anthropic', confidence: 'medium',
      data_date: '2026-10-05', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.2, input: 4, output: 20, currency: 'USD' },
      source: 'Cursor CSV', note: 'Cursor third-party subscription',
    },
    {
      id: 'droid_max::gpt-6-astra',
      plan: 'Droid Max', plan_en: null, billing: 'subscription',
      model: 'gpt-6-astra', vendor: 'OpenAI', price_usd: 200, monthly_yi: 10,
      real_usd_per_mtok: 0.2, workload: 'standard', confidence: 'medium',
      data_date: '2026-10-03', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 1, input: 10, output: 50, currency: 'USD' },
      source: 'Factory Droid', note: 'Factory Droid wrapper',
    },
    {
      id: 'command_code_goat::gpt-5.6-sol',
      plan: 'Command Code GOAT', plan_en: null, billing: 'subscription',
      model: 'gpt-5.6-sol', vendor: 'OpenAI', price_usd: 10, monthly_yi: 1,
      real_usd_per_mtok: 0.1, workload: 'standard', confidence: 'medium',
      data_date: '2026-09-30', data_date_kind: 'official', data_date_from: null,
      list_price: { cached: 0.4, input: 4, output: 20, currency: 'USD' },
      source: 'https://commandcode.ai/pricing', note: 'Third-party wrapper',
    },
  ];
  return {
    generatedAt: '2026-12-02',
    mix: { cache: 0.97, input: 0.025, output: 0.005 },
    points: [...basePoints, ...extraPoints],
    ...overrides,
  };
}

function makeRealQuotasData(extraPlans = []) {
  return {
    updatedAt: '2026-09-05',
    plans: [
      {
        planId: 'chatgpt_plus', name: 'ChatGPT Plus', provider: 'OpenAI', region: 'GLOBAL',
        price: 20, currency: 'USD', priceUsd: 20, billingCycle: 'monthly',
        priceStatus: 'verified_official', sourceUrl: 'https://help.openai.com/en/articles/6950777-what-is-chatgpt-plus',
        priceCheckedAt: '2026-09-01',
      },
      {
        planId: 'google_ai_pro_us', name: 'Google AI Pro', provider: 'Google', region: 'US',
        price: 19.99, currency: 'USD', priceUsd: 19.99, billingCycle: 'monthly',
        priceStatus: 'verified_official', sourceUrl: 'https://one.google.com/about/google-ai-plans/',
        priceCheckedAt: '2026-09-02',
      },
      {
        planId: 'google_ai_ultra_20x_us', name: 'Google AI Ultra 20x', provider: 'Google', region: 'US',
        price: 199.99, currency: 'USD', priceUsd: 199.99, billingCycle: 'monthly',
        priceStatus: 'verified_official', sourceUrl: 'https://gemini.google/subscriptions/',
        priceCheckedAt: '2026-09-02',
      },
      {
        planId: 'claude_max_20x', name: 'Claude Max 20x', provider: 'Anthropic', region: 'GLOBAL',
        price: 200, currency: 'USD', priceUsd: 200, billingCycle: 'monthly',
        priceStatus: 'verified_official', sourceUrl: 'https://support.claude.com/en/articles/11049762-choose-a-claude-plan',
        priceCheckedAt: '2026-09-01',
      },
      {
        planId: 'supergrok_heavy', name: 'SuperGrok Heavy', provider: 'xAI', region: 'GLOBAL',
        price: 300, currency: 'USD', priceUsd: 300, billingCycle: 'monthly',
        priceStatus: 'verified_app_store', sourceUrl: 'https://appstoreprice.org/zh/apps/6670324846',
        priceCheckedAt: '2026-09-02',
      },
      {
        planId: 'devin_max', name: 'Devin Max', provider: 'Cognition', region: 'GLOBAL',
        price: 200, currency: 'USD', priceUsd: 200, billingCycle: 'monthly',
        priceStatus: 'verified_official', sourceUrl: 'https://devin.ai/pricing',
        priceCheckedAt: '2026-09-02',
      },
      ...extraPlans,
    ],
  };
}

function makeMockFetcher({
  sha = REAL_REV,
  pointsData = makeRealPointsData(),
  conventions = makeRealConventions(),
  quotasData = makeRealQuotasData(),
  commitStatus = 200,
  atomXml = null,
  rawOverrides = {},
} = {}) {
  const seenUrls = [];
  const fetcher = async (url) => {
    seenUrls.push(String(url));
    if (Object.hasOwn(rawOverrides, url)) {
      const ov = rawOverrides[url];
      return typeof ov === 'function' ? ov() : ov;
    }
    if (url === RAP_COMMIT_API) {
      if (commitStatus !== 200) return new Response('rate limited', { status: commitStatus });
      return new Response(JSON.stringify({ sha }), { status: 200 });
    }
    if (url === RAP_COMMIT_ATOM_CANONICAL) {
      if (!atomXml) return new Response('not found', { status: 404 });
      return new Response(atomXml, { status: 200 });
    }
    if (url === rapRawUrl(sha, 'derived/points.json')) {
      return new Response(typeof pointsData === 'string' ? pointsData : JSON.stringify(pointsData), { status: 200 });
    }
    if (url === rapRawUrl(sha, 'data/conventions.json')) {
      return new Response(typeof conventions === 'string' ? conventions : JSON.stringify(conventions), { status: 200 });
    }
    if (url === rapRawUrl(sha, 'data/subscription-quotas.json')) {
      if (quotasData === null) return new Response('not found', { status: 404 });
      return new Response(typeof quotasData === 'string' ? quotasData : JSON.stringify(quotasData), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };
  return { fetcher, seenUrls };
}

test('1. Actual Dec 2 RAP replay: immutable revision pinning, Neon Ultra20x ~$1752 beats older, classifications, reseller exclusion, and state integration', async () => {
  const { fetcher, seenUrls } = makeMockFetcher();
  const rap = await fetchRap({ fetcher, models: LIVE_MODELS });

  // Every raw GitHub URL must pin the exact same immutable commit SHA
  assert.equal(rap.revision, REAL_REV);
  assert.equal(rap.date, '2026-12-02');
  const rawUrls = seenUrls.filter(u => u.includes('raw.githubusercontent.com'));
  assert.equal(rawUrls.length, 3);
  assert.ok(rawUrls.every(u => u.includes(`/${REAL_REV}/`)));
  assert.ok(seenUrls.every(u => !u.includes('/main/')));

  // Direct Neon Ultra 20x 39-point reading (~$1,752/wk) beats older scaled seed
  const ultra20 = rap.rows['google_ai_ultra_20x_us::gemini-4-neon'];
  assert.ok(ultra20);
  assert.equal(ultra20.sourceClass, 'measured');
  assert.equal(ultra20.lane, 1);
  assert.equal(ultra20.period, 'week');
  assert.equal(ultra20.weeks, 4);
  assert.equal(ultra20.pool, 'google_pro_pool');
  assert.equal(ultra20.dataDate, '2026-11-23~2026-11-25');
  assert.ok(Math.abs(ultra20.allowanceWk - 1751.68) < 1, `expected ~$1752/wk, got ${ultra20.allowanceWk}`);
  assert.equal(ultra20.evidence.workload, 'gemini');
  assert.equal(ultra20.evidence.sourceUrl, rapBlobUrl(REAL_REV, 'derived/points.json'));
  assert.equal(ultra20.evidence.revision, REAL_REV);

  // Direct Neon Ultra 5x 36-point reading (~$533/wk) beats older 5x scaled ($427)
  const ultra5 = rap.rows['google_ai_ultra_5x_us::gemini-4-neon'];
  assert.equal(ultra5.sourceClass, 'measured');
  assert.equal(ultra5.lane, 1);
  assert.ok(Math.abs(ultra5.allowanceWk - 532.87) < 1);

  // Direct Neon Pro 37-point reading (~$85.51/wk)
  const proNeon = rap.rows['google_ai_pro_us::gemini-4-neon'];
  assert.equal(proNeon.sourceClass, 'measured');
  assert.ok(Math.abs(proNeon.allowanceWk - 85.51) < 0.2);

  // AA-priced OpenAI row preserves exact verified cache ratio
  assert.ok(Math.abs(rap.rows['chatgpt_plus::gpt-6-1-sol'].allowanceWk - 74.663) < 0.1);
  assert.equal(rap.rows['chatgpt_plus::gpt-6-1-sol'].sourceClass, 'measured');
  assert.equal(rap.rows['chatgpt_pro_20x::gpt-6-astra'].sourceClass, 'measured_raw');
  assert.equal(rap.rows['chatgpt_pro_20x::gpt-6-astra'].lane, 1);

  // Officially supported scaling stays labeled 'scaled' (not 'measured')
  assert.equal(rap.rows['chatgpt_pro_10x::gpt-5-6-luna'].sourceClass, 'scaled');
  assert.equal(rap.rows['chatgpt_pro_10x::gpt-5-6-luna'].lane, 1);
  assert.equal(rap.rows['supergrok_plus::grok-4-7'].sourceClass, 'scaled');
  assert.equal(rap.rows['supergrok_heavy::grok-4-7'].sourceClass, 'scaled');

  // Derived/assumed proxy data is NEVER automatically 'measured'
  assert.equal(rap.rows['supergrok::grok-4-5'].sourceClass, 'inferred');
  assert.equal(rap.rows['supergrok::grok-4-5'].lane, 2);
  assert.equal(rap.rows['supergrok::grok-4-5'].allowanceWk, null);
  assert.ok(rap.rows['supergrok::grok-4-5'].priceRatio > 0);
  assert.equal(rap.rows['claude_pro::claude-sonnet-5-5'].sourceClass, 'inferred');
  assert.equal(rap.rows['claude_pro::claude-sonnet-5-5'].lane, 2);
  assert.equal(rap.rows['google_ai_ultra_20x_us::gemini-3-8-flash'].sourceClass, 'inferred');
  assert.equal(rap.rows['google_ai_ultra_20x_us::gemini-3-8-flash'].lane, 2);

  // Direct low-confidence samples stay 'measured_low' on Lane 2
  assert.equal(rap.rows['google_ai_pro_us::gemini-4-argon'].sourceClass, 'measured_low');
  assert.equal(rap.rows['google_ai_pro_us::gemini-4-argon'].lane, 2);
  assert.equal(rap.rows['claude_team::claude-opus-5-5'].sourceClass, 'measured_low');
  assert.equal(rap.rows['claude_team::claude-opus-5-5'].lane, 2);

  // Claude Pro Fable 5.2 expired; Max 5x/20x scaled via audited siblings with 50% sub-cap
  assert.equal(rap.rows['claude_pro::claude-fable-5-2'].status, 'expired');
  assert.equal(rap.rows['claude_pro::claude-fable-5-2'].allowanceWk, null);
  assert.equal(rap.rows['claude_max_5x::claude-fable-5-2'].sourceClass, 'scaled');
  assert.equal(rap.rows['claude_max_5x::claude-fable-5-2'].subCap, 0.5);
  assert.equal(rap.rows['claude_max_20x::claude-fable-5-2'].sourceClass, 'scaled');
  assert.equal(rap.rows['claude_max_20x::claude-fable-5-2'].subCap, 0.5);
  assert.equal(rap.plans.claude_max_20x.name, 'Claude Max 20x');

  // Placeholder SuperGrok Lite emits no weekly quota row
  assert.equal('supergrok_lite::grok-4-6' in rap.rows, false);

  // Resellers excluded completely even when model vendor is one of the 4 labs
  for (const forbidden of ['devin_max', 'cursor_ultra', 'droid_max', 'command_code_goat']) {
    assert.equal(forbidden in rap.plans, false, `reseller ${forbidden} must not enter plans`);
    assert.ok(!Object.keys(rap.rows).some(k => k.startsWith(forbidden + '::')));
  }

  // Official seller URL kept only when verified_official on official lab host (not appstoreprice.org)
  assert.equal(rap.plans.google_ai_pro_us.sourceUrl, 'https://one.google.com/about/google-ai-plans/');
  assert.equal(rap.plans.supergrok_heavy.sourceUrl, rapBlobUrl(REAL_REV, 'derived/points.json'));

  // Full integration with subscription-state.mjs: direct ~$1,752 Neon beats seed $1,708.50 AND blocks Priors preliminary ~$2,402 probe
  const unavail = async () => { throw new Error('unavailable'); };
  const adapters = {
    ...Object.fromEntries(SOURCE_NAMES.map(k => [k, unavail])),
    rap: async () => rap,
    priors: async () => ({
      date: '2026-12-01',
      plans: {
        google_ai_ultra_20x_us: {
          id: 'google_ai_ultra_20x_us', name: 'Google AI Ultra 20x', short: 'Ultra 20x',
          lab: 'google', fee: 199.99, sourceUrl: 'https://mypriors.com',
        },
      },
      rows: {
        'google_ai_ultra_20x_us::gemini-4-neon': {
          planId: 'google_ai_ultra_20x_us', family: 'gemini-4-neon', lab: 'google',
          priceRatio: 0.02081, observedFee: 199.99, confidence: 'low',
          dataDate: '2026-11-22', evidence: { sourceUrl: 'https://mypriors.com', note: '0.00533-point preliminary probe (~$2,402/wk)' },
        },
      },
    }),
  };
  const state = await collectSources(newState(SEED.catalog, SEED.shares), adapters, { today: '2026-12-05' });
  assert.ok(!state.sources.rap.unavailable);
  const { catalog } = buildCatalogs(state);
  const proxy = catalog.allowances['google_ai_ultra_20x_us::gemini-3-8-flash'];
  assert.equal(proxy.allowanceWk, null, 'the migrated catalog cannot relabel the same inferred sample as measured');
  assert.ok(proxy.priceEstimate?.priceRatio > 0);
  const mergedNeon = catalog.allowances['google_ai_ultra_20x_us::gemini-4-neon'];
  assert.equal(mergedNeon.sourceClass, 'measured');
  assert.equal(mergedNeon.lane, 1);
  assert.ok(Math.abs(mergedNeon.allowanceWk - 1751.68) < 1);
  assert.equal(mergedNeon.priceEstimate, undefined);
});

test('2. Atom commit-feed fallback resolves immutable SHA when GitHub API is rate-limited; branch refs rejected', async () => {
  const atomSha = 'abcdef0123456789abcdef0123456789abcdef01';
  const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns="http://www.w3.org/2005/Atom">
      <entry><id>tag:github.com,2008:Grit::Commit/${atomSha}</id></entry>
    </feed>`;
  const { fetcher, seenUrls } = makeMockFetcher({ sha: atomSha, commitStatus: 403, atomXml, quotasData: null });
  const rap = await fetchRap({ fetcher, models: LIVE_MODELS });
  assert.equal(rap.revision, atomSha);
  assert.ok(seenUrls.includes(RAP_COMMIT_ATOM_CANONICAL));
  assert.ok(seenUrls.includes(rapRawUrl(atomSha, 'derived/points.json')));
  assert.ok(seenUrls.includes(rapRawUrl(atomSha, 'data/conventions.json')));

  // Branch names / non-SHA revisions must be rejected
  await assert.rejects(resolveRapRevision({ revision: 'main' }), /Invalid immutable RAP revision/);
  await assert.rejects(fetchRap({ fetcher, revision: 'refs/heads/main' }), /Invalid immutable RAP revision/);
});

test('3. Dynamic workload mixes, new first-party plan & family discovery, SuperGrok vs X Super isolation, and seller fee precedence', async () => {
  const synthSha = '11223344556677889900aabbccddeeff00112233';
  const conventions = makeRealConventions({
    updatedAt: '2026-12-10',
    codexTokenMix: { cache: 0.92, input: 0.075, output: 0.005 },
  });
  const newPoints = [
    // New OpenAI tier + new family + dynamic 'codex' workload mix
    {
      id: 'chatgpt_pro_50x::gpt-7-astra',
      plan: 'ChatGPT Pro 50x', plan_en: null, billing: 'subscription',
      model: 'gpt-7-astra', vendor: 'OpenAI', price_usd: 500, monthly_yi: 400,
      real_usd_per_mtok: 0.0125, workload: 'codex', confidence: 'high',
      data_date: '2026-12-09', data_date_kind: 'sample', data_date_from: null,
      period: 'week', pool: 'shared_week',
      list_price: { cached: 0.5, input: 5, output: 25, currency: 'USD' },
      source: 'Maintainer weekly meter test', note: 'Shared weekly pool on ChatGPT Pro 50x',
    },
    // Distinct X Super SKU (coexisting with SuperGrok Plus!)
    {
      id: 'x_super::grok-4.7',
      plan: 'X Super', plan_en: null, billing: 'subscription',
      model: 'grok-4.7', vendor: 'SpaceXAI', price_usd: 60, monthly_yi: 10,
      real_usd_per_mtok: 0.06, workload: 'standard', confidence: 'medium',
      data_date: '2026-12-08', data_date_kind: 'sample', data_date_from: null,
      period: 'week', pool: 'shared_week',
      list_price: { cached: 0.5, input: 2, output: 6, currency: 'USD' },
      source: 'Maintainer weekly test on X Super', note: 'Shared weekly pool on X Super',
    },
    // New Google family WITH explicit pool evidence -> weekly computed
    {
      id: 'google_ai_pro_us::gemini-5-neon',
      plan: 'Google AI Pro', plan_en: null, billing: 'subscription',
      model: 'gemini-5-neon', vendor: 'Google', price_usd: 19.99, monthly_yi: 8,
      real_usd_per_mtok: 0.0249875, workload: 'gemini', confidence: 'medium',
      data_date: '2026-12-09', data_date_kind: 'sample', data_date_from: null,
      pool: 'google_pro_pool',
      list_price: { cached: 0.15, input: 3, output: 15, currency: 'USD' },
      source: 'Antigravity weekly pool test', note: '同池 Neon',
    },
    // New Google family WITHOUT pool evidence -> weekly withheld, NO default 'shared_week'
    {
      id: 'google_ai_pro_us::gemini-5-mystery',
      plan: 'Google AI Pro', plan_en: null, billing: 'subscription',
      model: 'gemini-5-mystery', vendor: 'Google', price_usd: 19.99, monthly_yi: 5,
      real_usd_per_mtok: 0.03998, workload: 'gemini', confidence: 'medium',
      data_date: '2026-12-09', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.2, input: 4, output: 20, currency: 'USD' },
      source: 'Antigravity weekly probe', note: 'New tier model with undocumented quota bucket',
    },
  ];
  const pointsData = makeRealPointsData(newPoints, { generatedAt: '2026-12-10' });
  const { fetcher } = makeMockFetcher({ sha: synthSha, pointsData, conventions });
  const rap = await fetchRap({ fetcher, models: LIVE_MODELS });

  assert.ok('codex' in rap.mixes);
  // Check exact dynamic mix math: L = 0.92*0.5 + 0.075*5 + 0.005*25 = 0.46 + 0.375 + 0.125 = 0.96
  // share = 0.0125 / 0.96; allowanceWk = (500 / share) / 4 = 9600
  const pro50 = rap.rows['chatgpt_pro_50x::gpt-7-astra'];
  assert.ok(pro50);
  assert.equal(rap.plans.chatgpt_pro_50x.fee, 500);
  assert.equal(pro50.sourceClass, 'measured');
  assert.equal(pro50.pool, 'shared_week');
  assert.ok(Math.abs(pro50.allowanceWk - 9600) < 1e-6);

  // SuperGrok Plus and X Super remain strictly separate SKUs
  assert.equal(rap.plans.supergrok_plus.fee, 100);
  assert.equal(rap.plans.x_super.fee, 60);
  assert.ok(rap.rows['supergrok_plus::grok-4-7']);
  assert.ok(rap.rows['x_super::grok-4-7']);

  // New Google model with explicit pool gets weekly; without pool is withheld (never 'shared_week')
  assert.equal(rap.rows['google_ai_pro_us::gemini-5-neon'].pool, 'google_pro_pool');
  assert.ok(rap.rows['google_ai_pro_us::gemini-5-neon'].allowanceWk > 0);
  const mystery = rap.rows['google_ai_pro_us::gemini-5-mystery'];
  assert.equal(mystery.allowanceWk, null);
  assert.equal(mystery.pool, 'unknown_pool');
  assert.equal(mystery.lane, 2);
  assert.ok(mystery.priceRatio > 0 && mystery.observedFee === 19.99);

  // Seller fee governs over RAP fee in buildCatalogs, while allowanceWk stays anchored to RAP's observed fee
  const unavail = async () => { throw new Error('unavailable'); };
  const adapters = {
    ...Object.fromEntries(SOURCE_NAMES.map(k => [k, unavail])),
    rap: async () => rap,
    openai: async () => ({
      date: '2026-12-10',
      plans: {
        chatgpt_pro_50x: {
          id: 'chatgpt_pro_50x', name: 'ChatGPT Pro 50x', short: 'Pro 50x',
          lab: 'openai', fee: 600, sourceUrl: 'https://openai.com/pricing',
        },
      },
      rows: {},
    }),
  };
  const state = await collectSources(newState(SEED.catalog, SEED.shares), adapters, { today: '2026-12-10' });
  const { catalog } = buildCatalogs(state);
  assert.equal(catalog.plans.chatgpt_pro_50x.fee, 600);
  assert.equal(catalog.plans.chatgpt_pro_50x.feeSource, 'openai');
  // Unknown-pool model withholds weekly capacity in merged catalog and PlanMath
  assert.equal(catalog.allowances['google_ai_pro_us::gemini-5-mystery'].allowanceWk, null);
  assert.equal(catalog.allowances['google_ai_pro_us::gemini-5-mystery'].pool, 'unknown_pool');
  const googleProf = { plans: { google: { id: 'google_ai_pro_us', fee: null } }, use: 1, estimate: true };
  const mysteryWeekly = PM.priceTask(catalog, { family: 'gemini-5-mystery', lab: 'google', costPerTask: 1 }, googleProf, { price: 'pct', now: '2026-12-10T12:00:00Z' });
  assert.equal(mysteryWeekly.omitted, true);
  assert.equal(mysteryWeekly.reasonCode, 'no_weekly_evidence');
  const prof = { plans: { openai: { id: 'chatgpt_pro_50x', fee: null } }, use: 1, estimate: true };
  const priced = PM.priceTask(catalog, { family: 'gpt-7-astra', lab: 'openai', costPerTask: 1 }, prof, { price: 'plan', now: '2026-12-10T12:00:00Z' });
  // Plan cost uses seller's $600 fee over RAP's 4 * $9600/wk allowance
  assert.ok(Math.abs(priced.planCost - (600 / (4 * 9600))) < 1e-9);
});

test('4. Withholds weekly on unknown plan pool, non-weekly reset, separate unnamed pool; demotes inferred; rejects unit/currency/unmetered errors', () => {
  const conventions = makeRealConventions({ updatedAt: '2026-12-10' });
  const pointsData = makeRealPointsData([
    // New first-party plan with NO pool/reset evidence -> must NOT default to 'shared_week'
    {
      id: 'x_ultra::grok-4.7',
      plan: 'X Ultra', plan_en: null, billing: 'subscription',
      model: 'grok-4.7', vendor: 'SpaceXAI', price_usd: 150, monthly_yi: 20,
      real_usd_per_mtok: 0.075, workload: 'standard', confidence: 'medium',
      data_date: '2026-12-08', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.5, input: 2, output: 6, currency: 'USD' },
      source: 'User report', note: 'No reset window or pool documented',
    },
    // Monthly-only reset period -> weekly withheld
    {
      id: 'chatgpt_pro_20x::gpt-7-monthly',
      plan: 'ChatGPT Pro 20x', plan_en: null, billing: 'subscription',
      model: 'gpt-7-monthly', vendor: 'OpenAI', price_usd: 200, monthly_yi: 100,
      real_usd_per_mtok: 0.02, workload: 'standard', confidence: 'high',
      data_date: '2026-12-08', data_date_kind: 'official', data_date_from: null,
      period: 'month', pool: 'monthly_credits',
      list_price: { cached: 0.2, input: 2, output: 10, currency: 'USD' },
      source: 'Official monthly credit table', note: 'Monthly-only pool',
    },
    // Separate unnamed pool on otherwise shared-week plan -> weekly withheld
    {
      id: 'claude_max_20x::claude-research-1',
      plan: 'Claude Max 20x', plan_en: null, billing: 'subscription',
      model: 'claude-research-1', vendor: 'Anthropic', price_usd: 200, monthly_yi: 40,
      real_usd_per_mtok: 0.05, workload: 'anthropic', confidence: 'medium',
      data_date: '2026-12-08', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.2, input: 4, output: 20, currency: 'USD' },
      source: 'Weekly sample', note: 'Runs on a separate quota pool from standard models',
    },
    // Missing data_date_kind -> NOT automatically 'measured'
    {
      id: 'chatgpt_plus::gpt-7-unkind',
      plan: 'ChatGPT Plus', plan_en: null, billing: 'subscription',
      model: 'gpt-7-unkind', vendor: 'OpenAI', price_usd: 20, monthly_yi: 10,
      real_usd_per_mtok: 0.02, workload: 'standard', confidence: 'high',
      data_date: '2026-12-08', data_date_kind: null, data_date_from: null,
      list_price: { cached: 0.2, input: 2, output: 10, currency: 'USD' },
      source: 'Weekly reading', note: 'Weekly pool test',
    },
    // Unit mismatch: price_usd=20, monthly_yi=10 implies real=0.02, but real=0.20 (10x off) -> rejected
    {
      id: 'chatgpt_plus::gpt-7-badunit',
      plan: 'ChatGPT Plus', plan_en: null, billing: 'subscription',
      model: 'gpt-7-badunit', vendor: 'OpenAI', price_usd: 20, monthly_yi: 10,
      real_usd_per_mtok: 0.2, workload: 'standard', confidence: 'high',
      data_date: '2026-12-08', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.2, input: 2, output: 10, currency: 'USD' },
      source: 'Broken units', note: 'Weekly',
    },
    // Unmetered model -> rejected (never divide by 0)
    {
      id: 'chatgpt_plus::gpt-7-unmetered',
      plan: 'ChatGPT Plus', plan_en: null, billing: 'subscription',
      model: 'gpt-7-unmetered', vendor: 'OpenAI', price_usd: 20, monthly_yi: null,
      real_usd_per_mtok: 0.001, workload: 'standard', confidence: 'high', unmetered: true,
      data_date: '2026-12-08', data_date_kind: 'official', data_date_from: null,
      list_price: { cached: 0.1, input: 1, output: 5, currency: 'USD' },
      source: 'Unmetered promo', note: 'Unlimited',
    },
    // Unsupported EUR currency in list_price -> rejected as unpriced
    {
      id: 'chatgpt_plus::gpt-7-eur',
      plan: 'ChatGPT Plus', plan_en: null, billing: 'subscription',
      model: 'gpt-7-eur', vendor: 'OpenAI', price_usd: 20, monthly_yi: 10,
      real_usd_per_mtok: 0.02, workload: 'standard', confidence: 'high',
      data_date: '2026-12-08', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.2, input: 2, output: 10, currency: 'EUR' },
      source: 'EUR list price', note: 'Weekly',
    },
    // Cross-lab model on a first-party plan -> rejected
    {
      id: 'google_ai_ultra_20x_us::claude-opus-5.5',
      plan: 'Google AI Ultra 20x', plan_en: null, billing: 'subscription',
      model: 'claude-opus-5.5', vendor: 'Anthropic', price_usd: 199.99, monthly_yi: 100,
      real_usd_per_mtok: 0.019999, workload: 'anthropic', confidence: 'medium',
      data_date: '2026-12-08', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.2, input: 4, output: 20, currency: 'USD' },
      source: 'Antigravity Claude pool', note: 'Third-party model on Google plan',
    },
  ], { generatedAt: '2026-12-10' });

  const rap = parseRapSnapshot({ pointsData, conventions, revision: REAL_REV, models: LIVE_MODELS });

  const xUltra = rap.rows['x_ultra::grok-4-7'];
  assert.equal(xUltra.allowanceWk, null);
  assert.equal(xUltra.pool, 'unknown_pool');
  assert.equal(xUltra.lane, 2);
  assert.ok(xUltra.priceRatio > 0);

  const monthly = rap.rows['chatgpt_pro_20x::gpt-7-monthly'];
  assert.equal(monthly.allowanceWk, null);
  assert.equal(monthly.period, 'month');
  assert.equal(monthly.weeks, null);
  assert.ok(monthly.priceRatio > 0);

  const sepPool = rap.rows['claude_max_20x::claude-research-1'];
  assert.equal(sepPool.allowanceWk, null);
  assert.equal(sepPool.pool, 'unknown_pool');

  const unkind = rap.rows['chatgpt_plus::gpt-7-unkind'];
  assert.equal(unkind.sourceClass, 'inferred');
  assert.equal(unkind.lane, 2);

  assert.equal('chatgpt_plus::gpt-7-badunit' in rap.rows, false);
  assert.equal('chatgpt_plus::gpt-7-unmetered' in rap.rows, false);
  assert.equal('chatgpt_plus::gpt-7-eur' in rap.rows, false);
  assert.equal('google_ai_ultra_20x_us::claude-opus-5-5' in rap.rows, false);
});

test('5. Direct credible measurement outranks preliminary tiny probe without blending; unresolved same-date conflict is disclosed and excluded from frontier', () => {
  const conventions = makeRealConventions({ updatedAt: '2026-12-10' });
  const pointsData = makeRealPointsData([
    // Preliminary tiny probe (0.00533pp, ~$2,402/wk) competing against the 39pp direct Neon Ultra 20x (~$1,752/wk)
    {
      id: 'google_ai_ultra_20x::gemini-4-neon',
      plan: 'Google AI Ultra 20x', plan_en: null, billing: 'subscription',
      model: 'gemini-4-neon', vendor: 'Google', price_usd: 199.99, monthly_yi: 194.1,
      real_usd_per_mtok: 0.01030345, workload: 'gemini', confidence: 'medium',
      data_date: '2026-11-22', data_date_kind: 'sample', data_date_from: null,
      delta_pp: 0.00533, preliminary: true,
      list_price: { cached: 0.15, input: 3, output: 15, currency: 'USD' },
      source: 'Tiny 0.00533-point preliminary probe', note: 'Preliminary probe ~$2,402/wk',
    },
    // Two same-rank, same-date, same-confidence readings on ChatGPT Pro 20x disagreeing by >25% -> unresolved conflict
    {
      id: 'chatgpt_pro_20x::gpt-7-conflict',
      plan: 'ChatGPT Pro 20x', plan_en: null, billing: 'subscription',
      model: 'gpt-7-conflict', vendor: 'OpenAI', price_usd: 200, monthly_yi: 100,
      real_usd_per_mtok: 0.02, workload: 'standard', confidence: 'high',
      data_date: '2026-12-08', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.2, input: 2, output: 10, currency: 'USD' },
      source: 'Source A weekly test', note: 'Weekly pool test A',
    },
    {
      id: 'chatgpt_pro_20x_alias::gpt-7-conflict',
      plan: 'ChatGPT Pro 20x', plan_en: null, billing: 'subscription',
      model: 'gpt-7-conflict', vendor: 'OpenAI', price_usd: 200, monthly_yi: 150,
      real_usd_per_mtok: 0.01333333, workload: 'standard', confidence: 'high',
      data_date: '2026-12-08', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.2, input: 2, output: 10, currency: 'USD' },
      source: 'Source B weekly test', note: 'Weekly pool test B',
    },
  ], { generatedAt: '2026-12-10' });

  const customIdentify = (name, lab, sourceId) => {
    if (sourceId === 'google_ai_ultra_20x' || sourceId === 'google_ai_ultra_20x_us') {
      return { id: 'google_ai_ultra_20x_us', name: 'Google AI Ultra 20x', short: 'Ultra 20x', lab: 'google' };
    }
    if (sourceId === 'chatgpt_pro_20x_alias' || sourceId === 'chatgpt_pro_20x') {
      return { id: 'chatgpt_pro_20x', name: 'ChatGPT Pro 20x', short: 'Pro 20x', lab: 'openai' };
    }
    return null;
  };

  const rap = parseRapSnapshot({
    pointsData,
    conventions,
    revision: REAL_REV,
    models: LIVE_MODELS,
    identifyPlan: customIdentify,
  });

  // Credible 39pp ~$1,752 direct measurement wins outright (no blending with ~$2,402 probe!)
  const neon = rap.rows['google_ai_ultra_20x_us::gemini-4-neon'];
  assert.equal(neon.sourceClass, 'measured');
  assert.equal(neon.lane, 1);
  assert.ok(Math.abs(neon.allowanceWk - 1751.68) < 1);
  assert.equal(neon.evidence.superseded.length, 1);
  assert.equal(neon.evidence.superseded[0].sourceId, 'google_ai_ultra_20x::gemini-4-neon');

  // Unresolved conflict disclosed and excluded from measured frontier
  const conflict = rap.rows['chatgpt_pro_20x::gpt-7-conflict'];
  assert.equal(conflict.sourceClass, 'conflict');
  assert.equal(conflict.lane, 2);
  assert.equal(conflict.allowanceWk, null);
  assert.equal(conflict.evidence.conflict.candidates.length, 2);
});

test('6. Corrupt feeds are rejected while single bad/older rows allow per-row parent fallback', async () => {
  // 6a. Revision mismatch: points.json date !== conventions.json date
  await assert.rejects(
    fetchRap({
      fetcher: makeMockFetcher({ conventions: makeRealConventions({ updatedAt: '2026-11-21' }) }).fetcher,
      models: LIVE_MODELS,
    }),
    /revision mismatch/i
  );

  // 6b. Revision mismatch: standardTokenMix disagrees with points.json.mix
  await assert.rejects(
    fetchRap({
      fetcher: makeMockFetcher({
        conventions: makeRealConventions({ standardTokenMix: { cache: 0.90, input: 0.095, output: 0.005 } }),
      }).fetcher,
      models: LIVE_MODELS,
    }),
    /standard mix disagrees/i
  );

  // 6c. HTML challenge / corrupt JSON in points.json
  await assert.rejects(
    fetchRap({
      fetcher: makeMockFetcher({ pointsData: '<html><body>Just a moment...</body></html>' }).fetcher,
      models: LIVE_MODELS,
    }),
    /Corrupt JSON/i
  );

  // 6d. Corrupt conventions mix weights (do not sum to 1)
  assert.throws(
    () => parseConventionsMixes(makeRealConventions({ geminiTokenMix: { cache: 0.5, input: 0.1, output: 0.1 } })),
    /weights sum/i
  );

  // 6e. Duplicate upstream point id
  const dupPoints = makeRealPointsData();
  dupPoints.points.push({ ...dupPoints.points[0] });
  await assert.rejects(
    fetchRap({ fetcher: makeMockFetcher({ pointsData: dupPoints }).fetcher, models: LIVE_MODELS }),
    /duplicate point id/i
  );

  // 6f. Conflicting price_usd on same upstream plan
  const conflictFeePoints = makeRealPointsData([
    {
      id: 'chatgpt_plus::gpt-7-fee-conflict',
      plan: 'ChatGPT Plus', plan_en: null, billing: 'subscription',
      model: 'gpt-7-fee-conflict', vendor: 'OpenAI', price_usd: 25, monthly_yi: 10,
      real_usd_per_mtok: 0.025, workload: 'standard', confidence: 'high',
      data_date: '2026-12-02', data_date_kind: 'sample', data_date_from: null,
      list_price: { cached: 0.2, input: 2, output: 10, currency: 'USD' },
    },
  ]);
  await assert.rejects(
    fetchRap({ fetcher: makeMockFetcher({ pointsData: conflictFeePoints }).fetcher, models: LIVE_MODELS }),
    /conflicting price_usd/i
  );

  // 6g. Corrupt subscription-quotas.json (200 invalid JSON) rejects
  await assert.rejects(
    fetchRap({ fetcher: makeMockFetcher({ quotasData: '{not-json' }).fetcher, models: LIVE_MODELS }),
    /Corrupt JSON/i
  );

  // 6h. Per-row fallback with parent collectSources/mergeRecords:
  // Run 1 captures healthy Dec 2 snapshot; Run 2 has one malformed row (impossible date) + one older regression + one fresher row.
  const unavail = async () => { throw new Error('unavailable'); };
  const rapRun1 = await fetchRap({ fetcher: makeMockFetcher().fetcher, models: LIVE_MODELS });
  const state1 = await collectSources(
    newState(SEED.catalog, SEED.shares),
    { ...Object.fromEntries(SOURCE_NAMES.map(k => [k, unavail])), rap: async () => rapRun1 },
    { today: '2026-12-03' }
  );

  const run2Points = makeRealPointsData([], { generatedAt: '2026-12-05' });
  // Break one row (impossible calendar date) -> adapter skips only this row; parent retains Run 1's copy with staleSince
  run2Points.points.find(p => p.id === 'chatgpt_plus::gpt-6.1-sol').data_date = '2026-02-31';
  // Regress one row's date -> adapter emits truthful older date; parent retains newer Run 1 row
  const proNeonRow = run2Points.points.find(p => p.id === 'google_ai_pro_us::gemini-4-neon');
  proNeonRow.data_date = '2026-10-01';
  proNeonRow.real_usd_per_mtok = 0.05;
  proNeonRow.monthly_yi = 19.99 / (0.05 * 100);
  // Advance one row cleanly -> parent updates it
  const ultraNeonRow = run2Points.points.find(p => p.id === 'google_ai_ultra_20x_us::gemini-4-neon');
  ultraNeonRow.data_date = '2026-12-04';
  ultraNeonRow.monthly_yi = 150;
  ultraNeonRow.real_usd_per_mtok = 199.99 / (150 * 100);

  const run2Sha = '99887766554433221100ffeeddccbbaa99887766';
  const rapRun2 = await fetchRap({
    fetcher: makeMockFetcher({
      sha: run2Sha,
      pointsData: run2Points,
      conventions: makeRealConventions({ updatedAt: '2026-12-05' }),
    }).fetcher,
    models: LIVE_MODELS,
  });

  assert.equal('chatgpt_plus::gpt-6-1-sol' in rapRun2.rows, false);
  assert.equal(rapRun2.accounting.rejectedInvalid, 2); // bad date + SuperGrok Lite placeholder

  const state2 = await collectSources(
    state1,
    { ...Object.fromEntries(SOURCE_NAMES.map(k => [k, unavail])), rap: async () => rapRun2 },
    { today: '2026-12-05' }
  );

  // Missing/malformed row preserved from Run 1 with staleSince
  assert.equal(state2.sources.rap.rows['chatgpt_plus::gpt-6-1-sol'].staleSince, '2026-12-05');
  assert.ok(Math.abs(state2.sources.rap.rows['chatgpt_plus::gpt-6-1-sol'].allowanceWk - 74.663) < 0.1);
  // Older date row did not overwrite newer Run 1 row
  assert.equal(state2.sources.rap.rows['google_ai_pro_us::gemini-4-neon'].dataDate, '2026-11-20');
  assert.ok(Math.abs(state2.sources.rap.rows['google_ai_pro_us::gemini-4-neon'].allowanceWk - 85.51) < 0.2);
  // Fresher row advanced cleanly
  assert.equal(state2.sources.rap.rows['google_ai_ultra_20x_us::gemini-4-neon'].dataDate, '2026-12-04');
  assert.ok(Math.abs(state2.sources.rap.rows['google_ai_ultra_20x_us::gemini-4-neon'].allowanceWk - (150 * 100 * 0.495 / 4)) < 0.1);
});
