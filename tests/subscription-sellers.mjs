// Unit, synthetic, and live official-source tests for first-party seller adapters & plan manifest.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  SELLER_MANIFEST,
  SUPPORTED_LABS,
  detectHtmlChallenge,
  extractEvidenceDate,
  identifyPlan,
  isValidDay,
  parseExplicitWithdrawals,
  sellerSources,
} from '../scripts/subscription-sellers.mjs';
import {
  buildCatalogs,
  collectSources,
  newState,
  parseAssignment,
} from '../scripts/subscription-state.mjs';

const SEED = {
  catalog: parseAssignment(
    fs.readFileSync(new URL('../data/plan-allowances.js', import.meta.url), 'utf8'),
    'PLAN_ALLOWANCES',
  ),
  shares: parseAssignment(
    fs.readFileSync(new URL('../data/plan-shares.js', import.meta.url), 'utf8'),
    'PLAN_SHARES',
  ),
};

function makeResponse(body, { status = 200, url = 'https://example.com/', headers = {} } = {}) {
  const res = new Response(body, { status, headers });
  Object.defineProperty(res, 'url', { value: url });
  return res;
}

function router(routes) {
  return async (url, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase();
    const hit = routes[`${method} ${url}`] ?? routes[url];
    if (!hit) return makeResponse('Not Found', { status: 404, url });
    return typeof hit === 'function' ? hit(url, opts) : hit();
  };
}

test('1. Checked-in manifest & all 13 checked-in IDs are synchronously preserved', () => {
  assert.equal(SELLER_MANIFEST.version, 1);
  assert.ok(isValidDay(SELLER_MANIFEST.updated));
  assert.deepEqual([...SUPPORTED_LABS], ['openai', 'anthropic', 'google', 'xai']);

  for (const [id, plan] of Object.entries(SEED.catalog.plans)) {
    const byName = identifyPlan(plan.name, plan.lab);
    assert.deepEqual(byName, { id, name: plan.name, short: plan.short, lab: plan.lab }, `byName failed for ${id}`);

    const byBoth = identifyPlan(plan.name, plan.lab, id);
    assert.deepEqual(byBoth, { id, name: plan.name, short: plan.short, lab: plan.lab }, `byBoth failed for ${id}`);

    const byIdOnly = identifyPlan('', plan.lab, id);
    assert.deepEqual(byIdOnly, { id, name: plan.name, short: plan.short, lab: plan.lab }, `byIdOnly failed for ${id}`);
  }
});

test('2. Verified documented aliases, date-cohort tags, and unicode multipliers resolve cleanly', () => {
  // Verified Anthropic Max 20x -> Ultra rename (support.claude.com/en/articles/17728952-what-is-the-ultra-plan)
  assert.deepEqual(identifyPlan('Claude Ultra', 'anthropic'), {
    id: 'claude_max_20x',
    name: 'Claude Max 20x',
    short: 'Max 20x',
    lab: 'anthropic',
  });
  assert.deepEqual(identifyPlan('Claude Ultra', 'anthropic', 'claude_ultra'), {
    id: 'claude_max_20x',
    name: 'Claude Max 20x',
    short: 'Max 20x',
    lab: 'anthropic',
  });
  assert.deepEqual(identifyPlan('Claude Max 20x (9/14+)', 'anthropic', 'claude_max_20x'), {
    id: 'claude_max_20x',
    name: 'Claude Max 20x',
    short: 'Max 20x',
    lab: 'anthropic',
  });
  assert.deepEqual(identifyPlan('Claude Max 5x (9/14+)', 'anthropic', 'claude_max_5x'), {
    id: 'claude_max_5x',
    name: 'Claude Max 5x',
    short: 'Max 5x',
    lab: 'anthropic',
  });

  // Verified OpenAI Pro 100/200 aliases (help.openai.com/en/articles/9793128-about-chatgpt-pro-plans)
  assert.equal(identifyPlan('ChatGPT Pro 100', 'openai')?.id, 'chatgpt_pro_10x');
  assert.equal(identifyPlan('ChatGPT Pro $100', 'openai')?.id, 'chatgpt_pro_10x');
  assert.equal(identifyPlan('ChatGPT Pro ($100)', 'openai')?.id, 'chatgpt_pro_10x');
  assert.equal(identifyPlan('ChatGPT Pro 200', 'openai')?.id, 'chatgpt_pro_20x');
  assert.equal(identifyPlan('ChatGPT Pro $200', 'openai')?.id, 'chatgpt_pro_20x');
  assert.equal(identifyPlan('ChatGPT Pro ($200)', 'openai')?.id, 'chatgpt_pro_20x');

  // Verified Google AI Premium -> Google AI Plus rename (one.google.com/about/google-ai-plans/)
  assert.deepEqual(identifyPlan('Google AI Premium', 'google'), {
    id: 'google_ai_plus_us',
    name: 'Google AI Plus',
    short: 'AI Plus',
    lab: 'google',
  });
  assert.equal(identifyPlan('Google AI Pro (US)', 'google')?.id, 'google_ai_pro_us');
  assert.equal(identifyPlan('Google AI Ultra 5×', 'google')?.id, 'google_ai_ultra_5x_us');
  assert.equal(identifyPlan('Claude Max 20×', 'anthropic')?.id, 'claude_max_20x');
  assert.equal(identifyPlan('ChatGPT Pro 10×', 'openai')?.id, 'chatgpt_pro_10x');
});

test('3. Distinct coexisting SuperGrok and The X Subscription SKUs never collide', () => {
  // Legacy / continuing SuperGrok namespace
  assert.deepEqual(identifyPlan('SuperGrok', 'xai'), { id: 'supergrok', name: 'SuperGrok', short: 'SuperGrok', lab: 'xai' });
  assert.deepEqual(identifyPlan('SuperGrok, legacy', 'SpaceXAI'), { id: 'supergrok', name: 'SuperGrok', short: 'SuperGrok', lab: 'xai' });
  assert.deepEqual(identifyPlan('SuperGrok Plus, legacy', 'xai'), { id: 'supergrok_plus', name: 'SuperGrok Plus', short: 'Grok Plus', lab: 'xai' });
  assert.deepEqual(identifyPlan('SuperGrok Heavy (legacy)', 'x.ai'), { id: 'supergrok_heavy', name: 'SuperGrok Heavy', short: 'Grok Heavy', lab: 'xai' });
  assert.deepEqual(identifyPlan('SuperGrok Lite, legacy', 'xai'), { id: 'supergrok_lite', name: 'SuperGrok Lite', short: 'Grok Lite', lab: 'xai' });

  // Coexisting The X Subscription namespace
  assert.deepEqual(identifyPlan('X Plus', 'xai'), { id: 'x_plus', name: 'X Plus', short: 'X Plus', lab: 'xai' });
  assert.deepEqual(identifyPlan('X Premium', 'xai'), { id: 'x_premium', name: 'X Premium', short: 'X Premium', lab: 'xai' });
  assert.deepEqual(identifyPlan('X Super', 'xai'), { id: 'x_super', name: 'X Super', short: 'X Super', lab: 'xai' });
  assert.deepEqual(identifyPlan('The X Subscription Super', 'xai'), { id: 'x_super', name: 'X Super', short: 'X Super', lab: 'xai' });
  assert.deepEqual(identifyPlan('X Ultra', 'xai'), { id: 'x_ultra', name: 'X Ultra', short: 'X Ultra', lab: 'xai' });

  // Strictly distinct & cross-SKU sourceId conflicts rejected
  assert.notEqual(identifyPlan('SuperGrok Plus', 'xai').id, identifyPlan('X Super', 'xai').id);
  assert.notEqual(identifyPlan('SuperGrok Heavy', 'xai').id, identifyPlan('X Ultra', 'xai').id);
  assert.equal(identifyPlan('SuperGrok Plus', 'xai', 'x_super'), null);
  assert.equal(identifyPlan('X Super', 'xai', 'supergrok_plus'), null);
  assert.equal(identifyPlan('X Premium+', 'xai'), null);
});

test('4. Resellers, wrong labs, non-US regions/currencies, non-retail variants, and ambiguity are rejected', () => {
  // Resellers & IDE plans (even when paired with model vendor or spoofed first-party sourceId)
  const resellerCases = [
    ['Devin Max', 'openai', 'devin_max'],
    ['Devin Max', 'openai', 'chatgpt_pro_20x'],
    ['Devin Pro', 'anthropic', 'devin_pro'],
    ['Droid Max', 'anthropic', 'droid_max'],
    ['Droid Pro', 'anthropic', 'droid_pro'],
    ['Command Code GOAT', 'openai', 'command_code_goat'],
    ['OpenCode Go', 'xai', 'opencode_go'],
    ['OpenCode Go Plus', 'openai', undefined],
    ['Cursor Ultra', 'xai', 'cursor_ultra'],
    ['Cursor Ultra (Fast)', 'xai', 'cursor_ultra_fast'],
    ['Cursor Pro, legacy', 'xai', 'cursor_pro'],
    ['Cursor Ultra (Other Models), legacy', 'anthropic', undefined],
    ['GitHub Copilot Pro', 'openai', undefined],
    ['Windsurf Pro', 'anthropic', undefined],
    ['Claude Pro via OpenRouter', 'anthropic', undefined],
    ['ChatGPT Plus (Bedrock)', 'openai', undefined],
    ['Kimi Allegretto', 'kimi', 'kimi_allegretto_cn'],
  ];
  for (const [name, lab, sid] of resellerCases) {
    assert.equal(identifyPlan(name, lab, sid), null, `Should reject reseller: ${name} (${lab})`);
  }

  // Wrong lab / cross-lab mismatch
  assert.equal(identifyPlan('Claude Pro', 'openai'), null);
  assert.equal(identifyPlan('ChatGPT Plus', 'anthropic'), null);
  assert.equal(identifyPlan('ChatGPT Plus', 'openai', 'claude_pro'), null);
  assert.equal(identifyPlan('Google AI Pro', 'openai', 'google_ai_pro_us'), null);

  // Non-US region and non-USD currency rejection
  const regionCases = [
    ['Google AI Pro', 'google', 'google_ai_pro_in'],
    ['Google AI Pro', 'google', 'google_ai_pro_uk'],
    ['Google AI Pro (India)', 'google', undefined],
    ['ChatGPT Plus (EU)', 'openai', undefined],
    ['ChatGPT Plus UK', 'openai', undefined],
    ['ChatGPT Go', 'openai', 'chatgpt_go_in'],
    ['Claude Pro JP', 'anthropic', undefined],
    ['Claude Pro €18', 'anthropic', undefined],
    ['SuperGrok ¥200', 'xai', 'supergrok_cn'],
    ['ChatGPT Plus £20', 'openai', undefined],
    ['Google AI Pro ₹1950', 'google', undefined],
  ];
  for (const [name, lab, sid] of regionCases) {
    assert.equal(identifyPlan(name, lab, sid), null, `Should reject non-US/non-USD: ${name} (${sid})`);
  }

  // Non-retail / promo / service-mode variants
  for (const [name, lab] of [
    ['Google AI Pro (Student)', 'google'],
    ['ChatGPT Free', 'openai'],
    ['Claude Free', 'anthropic'],
    ['X Free', 'xai'],
    ['ChatGPT Enterprise', 'openai'],
    ['Claude Enterprise', 'anthropic'],
    ['ChatGPT Pro 20x (Fast)', 'openai'],
    ['Claude Pro (Annual)', 'anthropic'],
  ]) {
    assert.equal(identifyPlan(name, lab), null, `Should reject non-retail variant: ${name}`);
  }

  // Ambiguous names without disambiguating canonical sourceId
  for (const [name, lab] of [
    ['Plus', 'openai'],
    ['Pro', 'openai'],
    ['ChatGPT Pro', 'openai'],
    ['Max', 'anthropic'],
    ['Claude Max', 'anthropic'],
    ['Claude Team', 'anthropic'],
    ['Google AI Ultra', 'google'],
    ['Ultra', 'google'],
    ['Plus', 'xai'],
    ['Super', 'xai'],
    ['X', 'xai'],
    ['The X Subscription', 'xai'],
  ]) {
    assert.equal(identifyPlan(name, lab), null, `Should reject ambiguous name: ${name} (${lab})`);
  }

  // Disambiguated via matching canonical sourceId only; mismatched sourceId rejected
  assert.equal(identifyPlan('Claude Max', 'anthropic', 'claude_max_5x')?.id, 'claude_max_5x');
  assert.equal(identifyPlan('Claude Max', 'anthropic', 'claude_pro'), null);
  assert.equal(identifyPlan('ChatGPT Pro', 'openai', 'chatgpt_pro_20x')?.id, 'chatgpt_pro_20x');
  assert.equal(identifyPlan('ChatGPT Pro', 'openai', 'chatgpt_plus'), null);
  assert.equal(identifyPlan('Google AI Ultra', 'google', 'google_ai_ultra_20x_us')?.id, 'google_ai_ultra_20x_us');

  // Unsafe / prototype-pollution IDs rejected
  assert.equal(identifyPlan('ChatGPT Plus', 'openai', '__proto__'), null);
  assert.equal(identifyPlan('ChatGPT Plus', 'openai', 'constructor'), null);
  assert.equal(identifyPlan('ChatGPT Plus', 'openai', 'chatgpt_plus::gpt-6-astra'), null);
});

test('5. Dynamic first-party new SKU admission works without hardcoded version edits', () => {
  assert.deepEqual(identifyPlan('ChatGPT Pro 500', 'openai'), {
    id: 'chatgpt_pro_500',
    name: 'ChatGPT Pro 500',
    short: 'Pro 500',
    lab: 'openai',
  });
  assert.deepEqual(identifyPlan('ChatGPT Pro ($500)', 'openai'), {
    id: 'chatgpt_pro_500',
    name: 'ChatGPT Pro 500',
    short: 'Pro 500',
    lab: 'openai',
  });
  assert.deepEqual(identifyPlan('ChatGPT Pro ($1,000)', 'openai'), {
    id: 'chatgpt_pro_1000',
    name: 'ChatGPT Pro 1000',
    short: 'Pro 1000',
    lab: 'openai',
  });
  assert.deepEqual(identifyPlan('ChatGPT Studio', 'openai'), {
    id: 'chatgpt_studio',
    name: 'ChatGPT Studio',
    short: 'Studio',
    lab: 'openai',
  });
  assert.deepEqual(identifyPlan('Claude Apex', 'anthropic'), {
    id: 'claude_apex',
    name: 'Claude Apex',
    short: 'Apex',
    lab: 'anthropic',
  });
  assert.deepEqual(identifyPlan('Claude Ultra 20x', 'anthropic'), {
    id: 'claude_ultra_20x',
    name: 'Claude Ultra 20x',
    short: 'Ultra 20x',
    lab: 'anthropic',
  });
  assert.deepEqual(identifyPlan('Google AI Ultra 50x', 'google'), {
    id: 'google_ai_ultra_50x_us',
    name: 'Google AI Ultra 50x',
    short: 'Ultra 50x',
    lab: 'google',
  });
  // Google sourceId with or without _us converges to canonical _us ID
  assert.equal(identifyPlan('Google AI Ultra 50x', 'google', 'google_ai_ultra_50x')?.id, 'google_ai_ultra_50x_us');
  assert.equal(identifyPlan('Google AI Ultra 50x', 'google', 'google_ai_ultra_50x_us')?.id, 'google_ai_ultra_50x_us');
  assert.deepEqual(identifyPlan('X Mega', 'xai'), {
    id: 'x_mega',
    name: 'X Mega',
    short: 'X Mega',
    lab: 'xai',
  });
  assert.deepEqual(identifyPlan('SuperGrok Max', 'xai'), {
    id: 'supergrok_max',
    name: 'SuperGrok Max',
    short: 'Grok Max',
    lab: 'xai',
  });
  // Conflict between dynamic name and sourceId is rejected
  assert.equal(identifyPlan('ChatGPT Pro 500', 'openai', 'chatgpt_pro_20x'), null);
});

test('6. Synthetic new plans, unknown pool restraint, partial prices, and HTML challenges', async () => {
  // 6a. OpenAI synthetic new first-party SKUs (Pro 1000 + Studio), partial price (Go TBD), no unknown pool guessing
  const syntheticOpenAiMd = `
# Pricing
Last updated: December 5, 2026
<PricingCard name="Go" price="TBD" interval="/month">- Lightweight</PricingCard>
<PricingCard name="Plus" price="$20" interval="/month">- GPT-6.2 Sol</PricingCard>
<PricingCard name="Studio" price="$45" interval="/month">- Creative studio</PricingCard>
<PricingCard name="Pro" priceEyebrow="From" price="$100" interval="/month">
  - Plans at $100, $200, $500, or $1,000 USD per month
</PricingCard>
Weekly limits may also apply.
`;
  const oaiSlice = await sellerSources.openai({
    fetcher: router({
      [SELLER_MANIFEST.labs.openai.sources.primary]: () =>
        makeResponse(syntheticOpenAiMd, { url: SELLER_MANIFEST.labs.openai.sources.primary }),
    }),
  });
  assert.equal(oaiSlice.date, '2026-12-05');
  assert.equal(oaiSlice.plans.chatgpt_plus.fee, 20);
  assert.equal(oaiSlice.plans.chatgpt_plus.pool, 'shared_week');
  // Partial price on Go -> plan emitted without unsafe fee
  assert.equal('fee' in oaiSlice.plans.chatgpt_go, false);
  // New first-party SKUs dynamically admitted WITHOUT guessing unknown pool!
  assert.equal(oaiSlice.plans.chatgpt_studio.fee, 45);
  assert.equal(oaiSlice.plans.chatgpt_studio.pool, undefined);
  assert.equal(oaiSlice.plans.chatgpt_studio.period, undefined);
  assert.equal(oaiSlice.plans.chatgpt_pro_1000.fee, 1000);
  assert.equal(oaiSlice.plans.chatgpt_pro_1000.pool, undefined);
  assert.equal(oaiSlice.plans.chatgpt_pro_1000.period, undefined);

  // 6b. Conflicting official prices across OpenAI pricing.md and help article -> omit unsafe fee
  const conflictingHelpHtml = `
<html lang="en-US"><head><title>About ChatGPT Pro tiers</title></head><body>
<script>["updatedAt",1796419702.423]</script>
<table><tr><td>Pro 100</td><td>$120</td></tr><tr><td>Pro 200</td><td>$200</td></tr></table>
Weekly allowance applies.
</body></html>`;
  const oaiConflict = await sellerSources.openai({
    fetcher: router({
      [SELLER_MANIFEST.labs.openai.sources.primary]: () =>
        makeResponse(syntheticOpenAiMd, { url: SELLER_MANIFEST.labs.openai.sources.primary }),
      [SELLER_MANIFEST.labs.openai.sources.proTiers]: () =>
        makeResponse(conflictingHelpHtml, { url: SELLER_MANIFEST.labs.openai.sources.proTiers }),
    }),
  });
  assert.equal('fee' in oaiConflict.plans.chatgpt_pro_10x, false);
  assert.equal(oaiConflict.plans.chatgpt_pro_10x.feeConflict, true);
  assert.equal(oaiConflict.plans.chatgpt_pro_20x.fee, 200);

  // 6c. Synthetic Anthropic new SKU (Apex) + partial price (Pro missing monthly) + no guessed pool
  const syntheticClaudeHtml = `
<html lang="en-US"><head><title>Pricing | Claude</title></head><body>
<script>{"_updatedAt":"2026-12-03T12:00:00Z"}</script>
<h3>Pro</h3><p data-plan="pro_monthly">Contact us</p>
<h3>Apex</h3><p data-plan="apex_monthly">$400</p><p>Per month</p>
</body></html>`;
  const claudeSlice = await sellerSources.anthropic({
    fetcher: router({
      [SELLER_MANIFEST.labs.anthropic.sources.primary]: () =>
        makeResponse(syntheticClaudeHtml, { url: SELLER_MANIFEST.labs.anthropic.sources.primary }),
    }),
  });
  assert.equal(claudeSlice.date, '2026-12-03');
  assert.equal('fee' in claudeSlice.plans.claude_pro, false);
  assert.equal(claudeSlice.plans.claude_apex.fee, 400);
  assert.equal(claudeSlice.plans.claude_apex.pool, undefined);
  assert.equal(claudeSlice.plans.claude_apex.period, undefined);

  // 6d. Synthetic Google new Ultra 50x + Max SKU (no guessed pool) + ambiguous bare Ultra rejected
  const syntheticGoogleHtml = `
<html lang="en-US"><head><title>Google AI Plans</title></head><body>
<div>Google AI Pro</div><div>$19.99 / month</div><div>Gemini 4 Neon</div>
<div>Google AI Max</div><div>$49.99 / month</div><div>Gemini 4 Carbon</div>
<div>Google AI Ultra</div>
<div>$99.99 / month: 5x higher usage limits vs. AI Pro</div>
<div>$499.99 / month: 50x higher usage limits vs. AI Pro</div>
</body></html>`;
  const googleSlice = await sellerSources.google({
    fetcher: router({
      [SELLER_MANIFEST.labs.google.sources.primary]: () =>
        makeResponse(syntheticGoogleHtml, {
          url: SELLER_MANIFEST.labs.google.sources.primary,
          headers: { 'last-modified': 'Thu, 03 Dec 2026 10:00:00 GMT' },
        }),
    }),
  });
  assert.equal(googleSlice.date, '2026-12-03');
  assert.equal(googleSlice.plans.google_ai_max_us.fee, 49.99);
  assert.equal(googleSlice.plans.google_ai_max_us.pool, undefined);
  assert.equal(googleSlice.plans.google_ai_max_us.worthMult, undefined);
  assert.equal(googleSlice.plans.google_ai_ultra_50x_us.fee, 499.99);
  assert.equal(googleSlice.plans.google_ai_ultra_50x_us.worthMult, 50);
  assert.equal(googleSlice.plans.google_ai_ultra_50x_us.pool, undefined);

  // 6e. HTML challenges, non-US locales, and missing evidence dates reject the source
  const cfChallenge = '<html><head><title>Just a moment...</title></head><body>Enable JavaScript and cookies to continue</body></html>';
  assert.ok(detectHtmlChallenge(makeResponse(cfChallenge), cfChallenge));
  await assert.rejects(
    sellerSources.xai({
      fetcher: router({
        [SELLER_MANIFEST.labs.xai.sources.primary]: () => makeResponse(cfChallenge),
      }),
    }),
    /HTML challenge/,
  );

  // Missing evidence date (only HTTP Date fetch header, no Last-Modified / dateModified) MUST reject!
  const undatedXai = `<html lang="en-US"><body><h1>The X Subscription</h1>
  <table><thead><tr><th>Plan</th><th>Monthly</th></tr></thead>
  <tbody><tr><td>Super</td><td>$100/mo</td></tr></tbody></table></body></html>`;
  assert.equal(
    extractEvidenceDate(makeResponse(undatedXai, { headers: { date: 'Sat, 05 Dec 2026 23:00:00 GMT' } }), undatedXai),
    null,
  );
  await assert.rejects(
    sellerSources.xai({
      fetcher: router({
        [SELLER_MANIFEST.labs.xai.sources.primary]: () =>
          makeResponse(undatedXai, { headers: { date: 'Sat, 05 Dec 2026 23:00:00 GMT' } }),
      }),
    }),
    /No verifiable seller evidence date/,
  );

  // Non-US locale rejected
  const ukGoogle = '<html lang="en-GB"><body><div>Google AI Pro</div><div>£18.99 / month</div></body></html>';
  await assert.rejects(
    sellerSources.google({
      fetcher: router({
        [SELLER_MANIFEST.labs.google.sources.primary]: () =>
          makeResponse(ukGoogle, { headers: { 'last-modified': 'Thu, 03 Dec 2026 10:00:00 GMT' } }),
      }),
    }),
    /Non-US locale/,
  );
});

test('7. Absent vs continuing legacy vs explicit plan/model withdrawals + subscription-state integration', async () => {
  // 7a. Continuing legacy SuperGrok plans are NOT retired; X Mega dynamically admitted without guessing pool
  const xaiContinuingHtml = `
<html lang="en-US"><head><title>Pricing | Docs</title>
<script type="application/ld+json">{"@type":"Article","dateModified":"2026-12-02T00:00:00Z"}</script>
</head><body>
<p>The X Subscription brings together Grok, Cursor, and X. Existing Cursor, SuperGrok, and X Premium plans continue. Switching is optional.</p>
<table><thead><tr><th>Plan</th><th>Monthly</th><th>Annual</th><th>Included usage</th></tr></thead>
<tbody>
<tr><td>Free</td><td>$0</td><td>$0</td><td>Limited</td></tr>
<tr><td>Plus</td><td>$8/mo</td><td>$80/yr</td><td>Base</td></tr>
<tr><td>Super</td><td>$100/mo</td><td>$1000/yr</td><td>15x</td></tr>
<tr><td>Mega</td><td>$450/mo</td><td>$4500/yr</td><td>100x</td></tr>
<tr><td>Ultra</td><td>TBD</td><td>$2000/yr</td><td>50x</td></tr>
</tbody></table>
<p>Grok Bot is included on Premium, Super, and Ultra. Bot usage draws from that seat's shared weekly usage pool.</p>
</body></html>`;
  const xaiSlice = await sellerSources.xai({
    fetcher: router({
      [SELLER_MANIFEST.labs.xai.sources.primary]: () =>
        makeResponse(xaiContinuingHtml, { url: SELLER_MANIFEST.labs.xai.sources.primary }),
    }),
  });
  assert.equal(xaiSlice.date, '2026-12-02');
  assert.equal(xaiSlice.plans.x_super.fee, 100);
  assert.equal(xaiSlice.plans.x_super.pool, 'x_subscription_shared_week');
  assert.equal(xaiSlice.plans.x_mega.fee, 450);
  assert.equal(xaiSlice.plans.x_mega.pool, undefined); // Never guess unknown pool for new SKU
  assert.equal('fee' in xaiSlice.plans.x_ultra, false); // Partial price omitted (not inferred from annual $2000/yr!)
  // Continuing SuperGrok plans are NOT falsely marked retired!
  assert.equal(xaiSlice.plans.supergrok, undefined);
  assert.equal(xaiSlice.plans.supergrok_plus, undefined);
  assert.equal(xaiSlice.plans.supergrok_heavy, undefined);

  // 7b. Explicit withdrawal of SuperGrok Plus + explicit model withdrawal on ChatGPT Plus
  const xaiRetiredHtml = `
<html lang="en-US"><head>
<script type="application/ld+json">{"@type":"Article","dateModified":"2026-12-04T00:00:00Z"}</script>
</head><body>
<p>The X Subscription pricing.</p>
<table><thead><tr><th>Plan</th><th>Monthly</th></tr></thead>
<tbody><tr><td>Super</td><td>$100/mo</td></tr></tbody></table>
<p>SuperGrok Plus has been permanently discontinued as of December 1, 2026.</p>
<p>Existing SuperGrok Heavy plans continue unless you cancel.</p>
</body></html>`;
  const xaiRetired = await sellerSources.xai({
    fetcher: router({
      [SELLER_MANIFEST.labs.xai.sources.primary]: () =>
        makeResponse(xaiRetiredHtml, { url: SELLER_MANIFEST.labs.xai.sources.primary }),
    }),
  });
  assert.equal(xaiRetired.plans.x_super.status, 'active');
  assert.equal(xaiRetired.plans.supergrok_plus.status, 'retired');
  assert.equal(xaiRetired.plans.supergrok_plus.retiredAt, '2026-12-01');
  assert.equal(xaiRetired.plans.supergrok_heavy, undefined); // Continuation sentence ignored!

  // 7c. Explicit model-coverage withdrawal passes subscription-state validateSlice
  const oaiModelWithdrawMd = `
# Pricing
Last updated: December 4, 2026
<PricingCard name="Plus" price="$20" interval="/month">- Codex</PricingCard>
GPT-6 Astra has been removed from ChatGPT Plus.
`;
  const oaiWithdrawn = await sellerSources.openai({
    fetcher: router({
      [SELLER_MANIFEST.labs.openai.sources.primary]: () =>
        makeResponse(oaiModelWithdrawMd, { url: SELLER_MANIFEST.labs.openai.sources.primary }),
    }),
  });
  assert.equal(oaiWithdrawn.rows['chatgpt_plus::gpt-6-astra'].status, 'retired');
  assert.equal(oaiWithdrawn.rows['chatgpt_plus::gpt-6-astra'].planId, 'chatgpt_plus');

  // Direct unit check on parseExplicitWithdrawals: ambiguous plan names & resellers ignored
  const wCheck = parseExplicitWithdrawals(
    'ChatGPT Pro has been discontinued. Devin Max has been discontinued. Claude Max 5x has been retired.',
    'anthropic',
    { sourceUrl: 'https://claude.com/pricing', dataDate: '2026-12-04' },
  );
  assert.deepEqual(Object.keys(wCheck.retiredPlans), ['claude_max_5x']);

  // 7d. End-to-end integration with subscription-state.mjs:
  // Preserves SuperGrok Plus distinct from X Super, keeps SuperGrok Heavy on absence, retires SuperGrok Plus only on explicit withdrawal!
  const unavail = async () => { throw new Error('offline'); };
  const s1 = await collectSources(
    newState(SEED.catalog, SEED.shares),
    { rap: unavail, priors: unavail, openai: async () => oaiWithdrawn, anthropic: unavail, google: unavail, xai: async () => xaiSlice },
    { today: '2026-12-05' },
  );
  const c1 = buildCatalogs(s1);
  assert.equal(c1.catalog.plans.supergrok_plus.fee, 100);
  assert.notEqual(c1.catalog.plans.supergrok_plus.status, 'retired');
  assert.equal(c1.catalog.plans.x_super.fee, 100);
  assert.equal(c1.catalog.plans.x_mega.fee, 450);

  const s2 = await collectSources(
    s1,
    { rap: unavail, priors: unavail, openai: async () => oaiWithdrawn, anthropic: unavail, google: unavail, xai: async () => xaiRetired },
    { today: '2026-12-06' },
  );
  const c2 = buildCatalogs(s2);
  assert.equal(c2.catalog.plans.supergrok_plus.status, 'retired');
  assert.equal(c2.catalog.plans.x_super.status, 'active');
  assert.equal(c2.catalog.plans.supergrok_heavy.fee, 300);
  assert.notEqual(c2.catalog.plans.supergrok_heavy.status, 'retired');
  assert.ok(!Object.hasOwn(c2.shares.plans, 'SuperGrok Plus'));
  assert.ok(Object.hasOwn(c2.shares.plans, 'X Super'));
});

test('8. Live official seller sources (OpenAI, Anthropic, Google, xAI) parse real dated terms and integrate cleanly', {
  skip: process.env.OFFLINE === '1' ? 'OFFLINE=1' : false,
}, async () => {
  const [openai, anthropic, google, xai] = await Promise.all([
    sellerSources.openai(),
    sellerSources.anthropic(),
    sellerSources.google(),
    sellerSources.xai(),
  ]);

  // The live smoke test accepts future price changes and new product names.
  // The dated fixtures above pin annual/monthly handling, aliases and expiry.
  const results = { openai, anthropic, google, xai };
  for (const [lab, slice] of Object.entries(results)) {
    assert.ok(isValidDay(slice.date));
    const products = Object.values(slice.plans);
    assert.ok(products.length > 0, lab + ' must supply identifiable products');
    assert.ok(products.some(p => Number.isFinite(p.fee)), lab + ' must supply at least one price');
    for (const p of products) {
      assert.equal(p.lab, lab);
      assert.ok(p.sourceUrl.startsWith('https://'));
      if (p.fee != null) assert.ok(Number.isFinite(p.fee) && p.fee >= 0);
    }
  }
  const unavail = async () => { throw new Error('skip mirror'); };
  const state = await collectSources(
    newState(SEED.catalog, SEED.shares),
    {
      rap: unavail,
      priors: unavail,
      openai: async () => openai,
      anthropic: async () => anthropic,
      google: async () => google,
      xai: async () => xai,
    },
    { today: '2026-12-05' },
  );
  const { catalog } = buildCatalogs(state);
  for (const lab of SUPPORTED_LABS) {
    assert.equal(catalog.refresh.sources[lab].staleSince, null, `${lab} should not be stale`);
    assert.equal(catalog.refresh.sources[lab].missing, 0, `${lab} should have 0 missing items`);
  }
  for (const slice of Object.values(results)) {
    for (const p of Object.values(slice.plans)) {
      assert.equal(catalog.plans[p.id].lab, p.lab);
      if (p.fee != null) assert.equal(catalog.plans[p.id].fee, p.fee);
    }
  }
});
