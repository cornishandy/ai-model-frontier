// First-party seller manifest, synchronous plan identity resolver, and official seller adapters.
// Zero dependencies (Node 22 built-ins only). Never fabricates fetch date as evidence date,
// never guesses unknown quota pools, and rejects HTML challenges, resellers, non-US pricing, and ambiguity.

const UA = 'ai-model-frontier/1.0 (+https://github.com/cornishandy/ai-model-frontier)';
const SAFE_ID_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i;
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const FETCH_TIMEOUT_MS = 15000;

export const SUPPORTED_LABS = Object.freeze(['openai', 'anthropic', 'google', 'xai']);

// Dated, checked-in manifest of first-party seller namespaces, allowed regions/currencies,
// checked-in canonical plan identities, verified documented aliases, and official source links.
export const SELLER_MANIFEST = Object.freeze({
  version: 1,
  updated: '2026-12-05',
  allowedRegions: Object.freeze(['us', 'global']),
  allowedCurrencies: Object.freeze(['USD']),
  labs: Object.freeze({
    openai: Object.freeze({
      lab: 'openai',
      sellerId: 'openai',
      sellerAliases: Object.freeze(['openai', 'chatgpt']),
      defaultRegionSuffix: '',
      productPrefixes: Object.freeze(['chatgpt']),
      sourceIdPrefixes: Object.freeze(['chatgpt_']),
      ambiguousNames: Object.freeze(['chatgpt', 'chatgpt pro', 'pro', 'plus']),
      sources: Object.freeze({
        primary: 'https://developers.openai.com/codex/pricing.md',
        html: 'https://developers.openai.com/codex/pricing',
        proTiers: 'https://help.openai.com/en/articles/9793128-about-chatgpt-pro-plans',
      }),
      canonicalPlans: Object.freeze({
        chatgpt_plus: Object.freeze({
          id: 'chatgpt_plus',
          name: 'ChatGPT Plus',
          short: 'Plus',
          lab: 'openai',
          checkedIn: true,
          aliases: Object.freeze(['chatgpt plus']),
          sourceIdAliases: Object.freeze(['chatgpt_plus']),
        }),
        chatgpt_pro_10x: Object.freeze({
          id: 'chatgpt_pro_10x',
          name: 'ChatGPT Pro 10x',
          short: 'Pro 10x',
          lab: 'openai',
          checkedIn: true,
          aliases: Object.freeze([
            'chatgpt pro 10x',
            'chatgpt pro 100',
            'chatgpt pro $100',
            'chatgpt pro ($100)',
          ]),
          sourceIdAliases: Object.freeze(['chatgpt_pro_10x', 'chatgpt_pro_100']),
          aliasVerification: Object.freeze({
            sourceUrl: 'https://help.openai.com/en/articles/9793128-about-chatgpt-pro-plans',
            verifiedAt: '2026-12-05',
            note: 'OpenAI Pro tiers docs name the $100/mo ChatGPT Pro plan "Pro 100" / "Pro $100".',
          }),
        }),
        chatgpt_pro_20x: Object.freeze({
          id: 'chatgpt_pro_20x',
          name: 'ChatGPT Pro 20x',
          short: 'Pro 20x',
          lab: 'openai',
          checkedIn: true,
          aliases: Object.freeze([
            'chatgpt pro 20x',
            'chatgpt pro 200',
            'chatgpt pro $200',
            'chatgpt pro ($200)',
          ]),
          sourceIdAliases: Object.freeze(['chatgpt_pro_20x', 'chatgpt_pro_200']),
          aliasVerification: Object.freeze({
            sourceUrl: 'https://help.openai.com/en/articles/9793128-about-chatgpt-pro-plans',
            verifiedAt: '2026-12-05',
            note: 'OpenAI Pro tiers docs name the $200/mo ChatGPT Pro plan "Pro 200" / "Pro $200".',
          }),
        }),
      }),
    }),
    anthropic: Object.freeze({
      lab: 'anthropic',
      sellerId: 'anthropic',
      sellerAliases: Object.freeze(['anthropic', 'claude']),
      defaultRegionSuffix: '',
      productPrefixes: Object.freeze(['claude']),
      sourceIdPrefixes: Object.freeze(['claude_']),
      ambiguousNames: Object.freeze(['claude', 'claude max', 'claude team', 'pro', 'max', 'ultra']),
      sources: Object.freeze({
        primary: 'https://claude.com/pricing',
        maxHelp: 'https://support.claude.com/en/articles/11049741-what-is-the-max-plan',
        ultraHelp: 'https://support.claude.com/en/articles/17728952-what-is-the-ultra-plan',
        fableLaunchOffers: 'https://support.claude.com/en/articles/17506494-claude-fable-5-2-launch-offers',
      }),
      canonicalPlans: Object.freeze({
        claude_pro: Object.freeze({
          id: 'claude_pro',
          name: 'Claude Pro',
          short: 'Pro',
          lab: 'anthropic',
          checkedIn: true,
          aliases: Object.freeze(['claude pro']),
          sourceIdAliases: Object.freeze(['claude_pro']),
        }),
        claude_max_5x: Object.freeze({
          id: 'claude_max_5x',
          name: 'Claude Max 5x',
          short: 'Max 5x',
          lab: 'anthropic',
          checkedIn: true,
          aliases: Object.freeze(['claude max 5x', 'claude max ($100)', 'claude max $100']),
          sourceIdAliases: Object.freeze(['claude_max_5x']),
          aliasVerification: Object.freeze({
            sourceUrl: 'https://support.claude.com/en/articles/11049741-what-is-the-max-plan',
            verifiedAt: '2026-12-05',
            note: 'Anthropic Max plan ($100/mo) provides 5x Pro usage.',
          }),
        }),
        claude_max_20x: Object.freeze({
          id: 'claude_max_20x',
          name: 'Claude Max 20x',
          short: 'Max 20x',
          lab: 'anthropic',
          checkedIn: true,
          aliases: Object.freeze([
            'claude max 20x',
            'claude ultra',
            'claude max ($200)',
            'claude max $200',
          ]),
          sourceIdAliases: Object.freeze(['claude_max_20x', 'claude_ultra']),
          aliasVerification: Object.freeze({
            sourceUrl: 'https://support.claude.com/en/articles/17728952-what-is-the-ultra-plan',
            verifiedAt: '2026-12-05',
            note: 'Verified directly on Anthropic Help Center: "The Max 20x plan is now called the Ultra plan. Existing Max 20x subscribers move to Ultra automatically, with no price change." ($200/mo).',
          }),
        }),
        claude_team: Object.freeze({
          id: 'claude_team',
          name: 'Claude Team Premium',
          short: 'Team',
          lab: 'anthropic',
          checkedIn: true,
          aliases: Object.freeze(['claude team premium', 'claude team premium seat']),
          sourceIdAliases: Object.freeze(['claude_team', 'claude_team_premium']),
        }),
      }),
    }),
    google: Object.freeze({
      lab: 'google',
      sellerId: 'google',
      sellerAliases: Object.freeze(['google', 'google one', 'google deepmind', 'gemini']),
      defaultRegionSuffix: '_us',
      productPrefixes: Object.freeze(['google ai']),
      sourceIdPrefixes: Object.freeze(['google_ai_']),
      ambiguousNames: Object.freeze(['google ai', 'google ai ultra', 'ai pro', 'ai ultra', 'pro', 'ultra']),
      sources: Object.freeze({
        primary: 'https://gemini.google/subscriptions/',
        googleOne: 'https://one.google.com/about/google-ai-plans/',
      }),
      canonicalPlans: Object.freeze({
        google_ai_pro_us: Object.freeze({
          id: 'google_ai_pro_us',
          name: 'Google AI Pro',
          short: 'AI Pro',
          lab: 'google',
          checkedIn: true,
          aliases: Object.freeze(['google ai pro']),
          sourceIdAliases: Object.freeze(['google_ai_pro_us', 'google_ai_pro']),
        }),
        google_ai_ultra_5x_us: Object.freeze({
          id: 'google_ai_ultra_5x_us',
          name: 'Google AI Ultra 5x',
          short: 'Ultra 5x',
          lab: 'google',
          checkedIn: true,
          aliases: Object.freeze(['google ai ultra 5x']),
          sourceIdAliases: Object.freeze(['google_ai_ultra_5x_us', 'google_ai_ultra_5x']),
        }),
        google_ai_ultra_20x_us: Object.freeze({
          id: 'google_ai_ultra_20x_us',
          name: 'Google AI Ultra 20x',
          short: 'Ultra 20x',
          lab: 'google',
          checkedIn: true,
          aliases: Object.freeze(['google ai ultra 20x']),
          sourceIdAliases: Object.freeze(['google_ai_ultra_20x_us', 'google_ai_ultra_20x']),
        }),
        google_ai_plus_us: Object.freeze({
          id: 'google_ai_plus_us',
          name: 'Google AI Plus',
          short: 'AI Plus',
          lab: 'google',
          checkedIn: false,
          aliases: Object.freeze(['google ai plus', 'google ai premium']),
          sourceIdAliases: Object.freeze(['google_ai_plus_us', 'google_ai_plus', 'google_ai_premium_us', 'google_ai_premium']),
          aliasVerification: Object.freeze({
            sourceUrl: 'https://one.google.com/about/google-ai-plans/',
            verifiedAt: '2026-12-05',
            note: 'Verified directly on Google One AI Plans FAQ: "The Google AI Premium plan has a new name: Google AI Plus."',
          }),
        }),
      }),
    }),
    xai: Object.freeze({
      lab: 'xai',
      sellerId: 'xai',
      sellerAliases: Object.freeze(['xai', 'x.ai', 'spacexai', 'spacex super intelligence', 'grok']),
      defaultRegionSuffix: '',
      productPrefixes: Object.freeze(['supergrok', 'x', 'the x subscription']),
      sourceIdPrefixes: Object.freeze(['supergrok', 'x_']),
      ambiguousNames: Object.freeze(['x', 'the x subscription', 'x subscription', 'plus', 'premium', 'super', 'ultra', 'grok']),
      sources: Object.freeze({
        primary: 'https://docs.grok.com/x-subscription/pricing',
        markdown: 'https://docs.grok.com/x-subscription/pricing.md',
      }),
      canonicalPlans: Object.freeze({
        // Continuing legacy SuperGrok SKUs — strictly distinct from The X Subscription SKUs.
        supergrok: Object.freeze({
          id: 'supergrok',
          name: 'SuperGrok',
          short: 'SuperGrok',
          lab: 'xai',
          checkedIn: true,
          family: 'supergrok',
          aliases: Object.freeze(['supergrok']),
          sourceIdAliases: Object.freeze(['supergrok']),
        }),
        supergrok_plus: Object.freeze({
          id: 'supergrok_plus',
          name: 'SuperGrok Plus',
          short: 'Grok Plus',
          lab: 'xai',
          checkedIn: true,
          family: 'supergrok',
          aliases: Object.freeze(['supergrok plus']),
          sourceIdAliases: Object.freeze(['supergrok_plus']),
        }),
        supergrok_heavy: Object.freeze({
          id: 'supergrok_heavy',
          name: 'SuperGrok Heavy',
          short: 'Grok Heavy',
          lab: 'xai',
          checkedIn: true,
          family: 'supergrok',
          aliases: Object.freeze(['supergrok heavy']),
          sourceIdAliases: Object.freeze(['supergrok_heavy']),
        }),
        supergrok_lite: Object.freeze({
          id: 'supergrok_lite',
          name: 'SuperGrok Lite',
          short: 'Grok Lite',
          lab: 'xai',
          checkedIn: false,
          family: 'supergrok',
          aliases: Object.freeze(['supergrok lite']),
          sourceIdAliases: Object.freeze(['supergrok_lite']),
        }),
        // Coexisting first-party "The X Subscription" SKUs (docs.grok.com/x-subscription/pricing).
        x_plus: Object.freeze({
          id: 'x_plus',
          name: 'X Plus',
          short: 'X Plus',
          lab: 'xai',
          checkedIn: false,
          family: 'x_subscription',
          aliases: Object.freeze(['x plus', 'the x subscription plus', 'x subscription plus']),
          sourceIdAliases: Object.freeze(['x_plus', 'x_subscription_plus']),
        }),
        x_premium: Object.freeze({
          id: 'x_premium',
          name: 'X Premium',
          short: 'X Premium',
          lab: 'xai',
          checkedIn: false,
          family: 'x_subscription',
          aliases: Object.freeze(['x premium', 'the x subscription premium', 'x subscription premium']),
          sourceIdAliases: Object.freeze(['x_premium', 'x_subscription_premium']),
        }),
        x_super: Object.freeze({
          id: 'x_super',
          name: 'X Super',
          short: 'X Super',
          lab: 'xai',
          checkedIn: false,
          family: 'x_subscription',
          aliases: Object.freeze(['x super', 'the x subscription super', 'x subscription super']),
          sourceIdAliases: Object.freeze(['x_super', 'x_subscription_super']),
        }),
        x_ultra: Object.freeze({
          id: 'x_ultra',
          name: 'X Ultra',
          short: 'X Ultra',
          lab: 'xai',
          checkedIn: false,
          family: 'x_subscription',
          aliases: Object.freeze(['x ultra', 'the x subscription ultra', 'x subscription ultra']),
          sourceIdAliases: Object.freeze(['x_ultra', 'x_subscription_ultra']),
        }),
      }),
    }),
  }),
});

// Explicit denylist of third-party resellers, aggregators, IDEs, cloud hosts, and non-target labs.
const RESELLER_OR_THIRD_PARTY_RE = new RegExp(
  '(?:^|[\\s_/.,:()-])(?:' +
  [
    'devin', 'droid', 'factory', 'cursor', 'windsurf', 'codeium', 'copilot', 'github',
    'opencode', 'opendesign', 'openrouter', 'command\\s*code', 'command_code',
    'poe', 'perplexity', 'kagi', 'you\\.com', 'phind', 'raycast', 'notion', 'slack',
    'kiro', 'cline', 'roo', 'amp', 'augment', 'trae', 'zed', 'jetbrains', 'replit',
    'lovable', 'bolt', 'sourcegraph', 'cody', 'tabnine', 'bedrock', 'vertex', 'azure',
    'aws', 'together', 'fireworks', 'groq', 'cerebras', 'sambanova', 'replicate',
    'huggingface', 'ollama', 'mistral', 'kimi', 'moonshot', 'qwen', 'aliyun', 'alibaba',
    'zhipu', 'glm', 'minimax', 'deepseek', 'stepfun', 'mimo', 'xiaomi', 'tencent',
    'baidu', 'bytedance', 'doubao', 'reseller', 'third[-\\s]?party', 'other\\s+models',
    'api[-\\s]?key', 'payg', 'pay[-\\s]?as[-\\s]?you[-\\s]?go', 'credits\\s+only',
    'top[-\\s]?up', 'additional\\s+usage',
  ].join('|') +
  ')(?:$|[\\s_/.,:()-])',
  'i'
);

const VIA_RESELLER_RE = /\b(?:via|through|resold\s+by|powered\s+by|hosted\s+on)\b/i;

// Non-USD currency symbols/codes and non-US regional codes/names.
const NON_USD_CURRENCY_RE = /(?:[¥￥€£₹₩₽₺]|(?:CA|AU|HK|NT|NZ|MX|[ACSR])\$|\b(?:CNY|RMB|EUR|GBP|INR|JPY|KRW|CAD|AUD|SGD|HKD|TWD|BRL|MXN|RUB|TRY|CHF|SEK|PLN)\b)/i;

const NON_US_REGION_CODES = [
  'cn', 'china', 'in', 'india', 'uk', 'gb', 'eu', 'europe', 'eea', 'jp', 'japan',
  'kr', 'korea', 'ca', 'canada', 'au', 'australia', 'nz', 'sg', 'singapore',
  'hk', 'tw', 'taiwan', 'de', 'germany', 'fr', 'france', 'es', 'spain', 'it', 'italy',
  'br', 'brazil', 'mx', 'mexico', 'id', 'indonesia', 'vn', 'vietnam', 'th', 'thailand',
  'ph', 'my', 'tr', 'turkey', 'ru', 'russia', 'pl', 'nl', 'se', 'ch', 'ae', 'sa',
  'za', 'il', 'ar', 'cl', 'co', 'pe', 'emea', 'apac', 'latam', 'intl',
];

const NON_US_SOURCE_ID_RE = new RegExp(`(?:^|_)(?:${NON_US_REGION_CODES.join('|')})(?:$|_)`, 'i');
const NON_US_NAME_PAREN_RE = new RegExp(`\\((?:${NON_US_REGION_CODES.join('|')})\\b[^)]*\\)`, 'i');
const NON_US_NAME_TRAIL_RE = new RegExp(`(?:^|[\\s,-])(?:${NON_US_REGION_CODES.join('|')})$`, 'i');

// Non-retail / promotional / non-fixed / service-mode qualifiers that must never alias or pollute paid retail SKUs.
const EXCLUDED_VARIANT_RE = /(?:^|[\s_/.,:()-])(?:free|student|edu|education|trial|promo|promotional|beta|preview|enterprise|contact\s+sales|sales[- ]assisted|annual|yearly|fast|ultrafast|peak|off[- ]?peak|night|day|new\s+user|existing\s+subscribers?|composer)(?:$|[\s_/.,:()-])/i;

const MONTHS = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4,
  may: 5, june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8,
  september: 9, sep: 9, sept: 9, october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12,
};

function isSafeId(id) {
  return typeof id === 'string' && SAFE_ID_RE.test(id) && !Object.hasOwn(Object.prototype, id);
}

export function isValidDay(s) {
  if (typeof s !== 'string' || !ISO_DAY_RE.test(s)) return false;
  const ms = Date.parse(s + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(s);
}

function normalizeLab(lab) {
  const raw = String(lab || '').trim().toLowerCase();
  if (raw === 'openai' || raw === 'anthropic' || raw === 'google') return raw;
  if (raw === 'xai' || raw === 'x.ai' || raw === 'spacexai' || raw === 'spacex super intelligence') return 'xai';
  return null;
}

function normalizeSpaces(s) {
  return String(s || '')
    .replace(/[\u00a0\u2007\u202f]/g, ' ')
    .replace(/×/g, 'x')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeHtmlEntities(s) {
  return String(s || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#(?:x27|0*39);/gi, "'")
    .replace(/&#(?:x2f|0*47);/gi, '/')
    .replace(/&#(\d+);/g, (_, d) => {
      const n = Number(d);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const n = parseInt(h, 16);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    });
}

function htmlToLines(html) {
  const stripped = String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '\n')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '\n')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '\n')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, '\n')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(?:p|div|li|tr|td|th|h[1-6]|section|article|header|footer|ul|ol|table|thead|tbody|tfoot|dd|dt|dl|hr|blockquote|pre)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(stripped)
    .split(/\r?\n/)
    .map(normalizeSpaces)
    .filter(Boolean);
}

// Build fast lookup tables from SELLER_MANIFEST.
const MANIFEST_LOOKUPS = (() => {
  const out = {};
  for (const lab of SUPPORTED_LABS) {
    const cfg = SELLER_MANIFEST.labs[lab];
    const byAlias = new Map();
    const bySourceId = new Map();
    const byId = new Map();
    for (const plan of Object.values(cfg.canonicalPlans)) {
      const pub = Object.freeze({ id: plan.id, name: plan.name, short: plan.short, lab: plan.lab });
      byId.set(plan.id, pub);
      bySourceId.set(plan.id.toLowerCase(), pub);
      for (const a of plan.aliases || []) byAlias.set(a.toLowerCase(), pub);
      for (const sid of plan.sourceIdAliases || []) bySourceId.set(sid.toLowerCase(), pub);
    }
    out[lab] = { cfg, byAlias, bySourceId, byId, ambiguous: new Set(cfg.ambiguousNames) };
  }
  return out;
})();

function toPlanResult(p) {
  return { id: p.id, name: p.name, short: p.short, lab: p.lab };
}

function titleToken(tok) {
  if (/^\d+(?:\.\d+)?x$/i.test(tok)) return tok.toLowerCase();
  if (/^\d+(?:\.\d+)?$/.test(tok)) return tok;
  if (/^[A-Z0-9]{2,4}$/.test(tok)) return tok;
  return tok.charAt(0).toUpperCase() + tok.slice(1).toLowerCase();
}

function formatTierTitle(rawTier) {
  return rawTier
    .trim()
    .split(/\s+/)
    .map(titleToken)
    .join(' ');
}

function slugifyTokens(s) {
  return s
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9._]/g, '')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

function stripAllowedNameDecorations(raw) {
  let s = normalizeSpaces(raw);
  // Strip trailing ", legacy" or "(legacy)"
  s = s.replace(/(?:,\s*legacy|\s*\(\s*legacy\s*\))$/i, '').trim();
  // Strip allowed US region markers: (US), (U.S.), (USA), (United States), trailing " US"
  s = s.replace(/\s*\(\s*(?:us|u\.s\.|usa|united\s+states)\s*\)\s*$/i, '').trim();
  s = s.replace(/\s+(?:us|u\.s\.|usa)$/i, '').trim();
  // Strip pure date-effective parenthetical suffix such as RAP's "(9/14+)" or "(2026-09-14+)"
  s = s.replace(/\s*\(\s*(?:\d{1,2}\/\d{1,2}|\d{4}-\d{2}-\d{2})\+?\s*\)\s*$/i, '').trim();
  // Re-strip trailing ", legacy" if it preceded the date tag or vice versa
  s = s.replace(/(?:,\s*legacy|\s*\(\s*legacy\s*\))$/i, '').trim();
  return s;
}

function validateSourceIdForLab(sourceId, lab) {
  if (sourceId == null || sourceId === '') return { ok: true, id: null, resolved: null };
  if (typeof sourceId !== 'string') return { ok: false };
  const sid = sourceId.trim();
  if (!isSafeId(sid) || sid.includes('::')) return { ok: false };
  const lower = sid.toLowerCase();
  if (NON_US_SOURCE_ID_RE.test(lower)) return { ok: false };
  if (RESELLER_OR_THIRD_PARTY_RE.test(lower)) return { ok: false };
  if (EXCLUDED_VARIANT_RE.test(lower)) return { ok: false };

  const lookup = MANIFEST_LOOKUPS[lab];
  const known = lookup.bySourceId.get(lower);
  if (known) return { ok: true, id: known.id, resolved: known };

  // Dynamic first-party sourceId must match lab's first-party prefix.
  const prefixOk = lookup.cfg.sourceIdPrefixes.some(pref =>
    lower === pref || lower.startsWith(pref)
  );
  if (!prefixOk) return { ok: false };

  // Normalize Google regional suffix to canonical _us when omitted.
  let normalizedId = lower;
  if (lab === 'google' && !normalizedId.endsWith('_us')) {
    normalizedId = `${normalizedId}_us`;
  }
  if (lab === 'xai' && normalizedId.startsWith('x_subscription_')) {
    normalizedId = 'x_' + normalizedId.slice('x_subscription_'.length);
  }
  if (!isSafeId(normalizedId)) return { ok: false };
  return { ok: true, id: normalizedId, resolved: null };
}

function parseFirstPartyDynamicName(cleanName, lab) {
  const lower = cleanName.toLowerCase();
  let prefixKind = null;
  let tierRaw = '';

  if (lab === 'openai') {
    const m = /^chatgpt\s+(.+)$/i.exec(cleanName);
    if (!m) return null;
    prefixKind = 'chatgpt';
    tierRaw = m[1].trim();
    // Normalize documented OpenAI price-tier style: "Pro $500" / "Pro ($500)" -> "Pro 500"
    tierRaw = tierRaw.replace(/^(pro)\s+\(?\$(\d+)\)?$/i, '$1 $2');
  } else if (lab === 'anthropic') {
    const m = /^claude\s+(.+)$/i.exec(cleanName);
    if (!m) return null;
    prefixKind = 'claude';
    tierRaw = m[1].trim();
  } else if (lab === 'google') {
    const m = /^google\s+ai\s+(.+)$/i.exec(cleanName);
    if (!m) return null;
    prefixKind = 'google_ai';
    tierRaw = m[1].trim();
  } else if (lab === 'xai') {
    let m = /^supergrok(?:\s+(.+))?$/i.exec(cleanName);
    if (m) {
      prefixKind = 'supergrok';
      tierRaw = (m[1] || '').trim();
      if (!tierRaw) return null; // bare SuperGrok is already canonical
    } else {
      m = /^(?:the\s+)?x(?:\s+subscription)?(?:\s*[-–—:]\s*|\s+)(.+)$/i.exec(cleanName);
      if (!m) return null;
      prefixKind = 'x';
      tierRaw = m[1].trim();
      // Reject X.com non-subscription / social-only / developer products (e.g. "X Premium+", "X API", "X Basic")
      if (/[+]/.test(tierRaw) || /^(?:api|developer|ads|verified|basic|blue|business\s+verification)\b/i.test(tierRaw)) {
        return null;
      }
    }
  } else {
    return null;
  }

  // Reject any leftover parentheticals, currency symbols, or unsafe punctuation in dynamic tier.
  if (!tierRaw || tierRaw.length > 48 || /[()$€£¥₹/:;?!&@%=+,]/.test(tierRaw)) return null;
  if (!/^[a-z0-9][a-z0-9 .-]*$/i.test(tierRaw)) return null;
  const tokens = tierRaw.split(/\s+/).filter(Boolean);
  if (tokens.length < 1 || tokens.length > 4) return null;
  // Reject prose-like / non-tier words.
  if (tokens.some(t => /^(?:plan|plans|subscription|tier|tiers|account|for|with|and|or|the|of|in|on|at|to|from|by|per|month|year|usd)$/i.test(t))) {
    return null;
  }

  const tierSlug = slugifyTokens(tierRaw);
  if (!tierSlug) return null;
  const tierTitle = formatTierTitle(tierRaw);

  let id;
  let name;
  let short;
  if (prefixKind === 'chatgpt') {
    id = `chatgpt_${tierSlug}`;
    name = `ChatGPT ${tierTitle}`;
    short = tierTitle;
  } else if (prefixKind === 'claude') {
    id = `claude_${tierSlug}`;
    name = `Claude ${tierTitle}`;
    short = tierTitle;
  } else if (prefixKind === 'google_ai') {
    id = `google_ai_${tierSlug}_us`;
    name = `Google AI ${tierTitle}`;
    short = /^Ultra\b/i.test(tierTitle) ? tierTitle : `AI ${tierTitle}`;
  } else if (prefixKind === 'supergrok') {
    id = `supergrok_${tierSlug}`;
    name = `SuperGrok ${tierTitle}`;
    short = `Grok ${tierTitle}`;
  } else if (prefixKind === 'x') {
    id = `x_${tierSlug}`;
    name = `X ${tierTitle}`;
    short = `X ${tierTitle}`;
  } else {
    return null;
  }

  if (!isSafeId(id)) return null;
  // Re-check canonical alias table after normalizing OpenAI price syntax (e.g. "Pro ($100)" -> "Pro 100")
  const lookup = MANIFEST_LOOKUPS[lab];
  const canonicalById = lookup.byId.get(id) || lookup.bySourceId.get(id);
  if (canonicalById) return toPlanResult(canonicalById);
  if (lookup.ambiguous.has(name.toLowerCase())) return null;

  return { id, name, short, lab };
}

/**
 * Synchronously resolve a subscription plan to its canonical first-party identity:
 * `{ id, name, short, lab }` or `null`.
 *
 * Preserves checked-in IDs, verified documented aliases (including Claude Ultra -> claude_max_20x),
 * distinct coexisting SuperGrok vs X Subscription SKUs, US/USD region restriction,
 * strict first-party seller namespace, and dynamic admission of new first-party SKUs.
 */
export function identifyPlan(name, lab, sourceId) {
  const normLab = normalizeLab(lab);
  if (!normLab) return null;

  const lookup = MANIFEST_LOOKUPS[normLab];
  const sidCheck = validateSourceIdForLab(sourceId, normLab);
  if (!sidCheck.ok) return null;

  const rawName = typeof name === 'string' ? normalizeSpaces(name) : '';
  if (!rawName) {
    // Allow resolving purely by a known canonical sourceId when name is omitted.
    return sidCheck.resolved ? toPlanResult(sidCheck.resolved) : null;
  }

  // Reject non-USD currency or non-US regions immediately.
  if (NON_USD_CURRENCY_RE.test(rawName)) return null;
  if (NON_US_NAME_PAREN_RE.test(rawName)) return null;

  // Reject resellers, aggregators, third-party model hosts, and non-retail variants.
  if (RESELLER_OR_THIRD_PARTY_RE.test(rawName) || VIA_RESELLER_RE.test(rawName)) return null;
  if (EXCLUDED_VARIANT_RE.test(rawName)) return null;

  const cleanName = stripAllowedNameDecorations(rawName);
  if (!cleanName) return null;
  if (NON_US_NAME_TRAIL_RE.test(cleanName)) return null;

  // Normalize documented OpenAI price-tier syntax ("ChatGPT Pro ($500)" / "ChatGPT Pro $500") before parenthetical screening.
  const normalizedClean = normLab === 'openai'
    ? cleanName.replace(/^(ChatGPT\s+Pro)\s+\(?\$(\d{1,3}(?:,\d{3})+|\d+)\)?$/i, (_, p, n) => `${p} ${n.replace(/,/g, '')}`)
    : cleanName;

  const lowerClean = normalizedClean.toLowerCase();

  // Check exact canonical / verified alias match first.
  const exact = lookup.byAlias.get(lowerClean);
  if (exact) {
    if (sidCheck.id && sidCheck.id !== exact.id) return null;
    return toPlanResult(exact);
  }

  // Handle documented ambiguous names (e.g., bare "ChatGPT Pro", "Claude Max", "Claude Team", "Google AI Ultra").
  // Ambiguous names are rejected unless a compatible canonical sourceId disambiguates them.
  if (lookup.ambiguous.has(lowerClean)) {
    if (!sidCheck.resolved) return null;
    // Ensure the disambiguating sourceId actually belongs to the same ambiguous family.
    const familyOk =
      (lowerClean === 'chatgpt pro' && /^chatgpt_pro_/.test(sidCheck.resolved.id)) ||
      (lowerClean === 'claude max' && /^claude_max_/.test(sidCheck.resolved.id)) ||
      (lowerClean === 'claude team' && /^claude_team/.test(sidCheck.resolved.id)) ||
      (lowerClean === 'google ai ultra' && /^google_ai_ultra_/.test(sidCheck.resolved.id));
    return familyOk ? toPlanResult(sidCheck.resolved) : null;
  }

  // Reject any remaining parentheticals (such as "(Other Models)", "(Student)", "(Custom)").
  if (/[()]/.test(normalizedClean)) return null;

  // Dynamic first-party new SKU admission within the lab's checked-in namespace.
  const dynamic = parseFirstPartyDynamicName(normalizedClean, normLab);
  if (!dynamic) return null;
  if (sidCheck.id && sidCheck.id !== dynamic.id) return null;
  return dynamic;
}

// --- Shared fetching, HTML challenge detection, evidence-date extraction, and withdrawal parsing ---

export function detectHtmlChallenge(res, text) {
  const raw = String(text || '');
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw);
  const title = titleMatch ? normalizeSpaces(decodeHtmlEntities(titleMatch[1])) : '';
  if (/(?:just a moment|attention required|access denied|verify you are human|security check|bot verification|ddos-guard|captcha|are you a robot|one more step|checking your browser|request blocked)/i.test(title)) {
    return `HTML challenge title: ${title}`;
  }
  if (
    /<form\b[^>]*id=["']challenge-form["']/i.test(raw) ||
    /class=["'][^"']*\bcf-error-details\b/i.test(raw) ||
    /id=["']cf-challenge-running["']/i.test(raw) ||
    /<meta\b[^>]*http-equiv=["']refresh["'][^>]*__cf_chl/i.test(raw)
  ) {
    return 'HTML challenge markup detected';
  }
  const visible = htmlToLines(raw).join(' ');
  if (visible.length < 4000 && /(?:enable javascript and cookies to continue|verify you are human|checking if the site connection is secure|cf-browser-verification|why have i been blocked|please complete the security check|performing security verification|access denied|attention required!\s*\|\s*cloudflare)/i.test(visible)) {
    return 'HTML challenge body detected';
  }
  return null;
}

function parseMonthDayYear(str) {
  const m = /\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)\.?\s+(\d{1,2}),?\s+(20\d{2})\b/i.exec(str);
  if (!m) return null;
  const mo = MONTHS[m[1].toLowerCase()];
  const d = Number(m[2]);
  const y = Number(m[3]);
  if (!mo || d < 1 || d > 31) return null;
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isValidDay(iso) ? iso : null;
}

function toIsoDayFromTimestamp(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return null;
  const ms = n > 1e12 ? n : n * 1000;
  const dt = new Date(ms);
  if (Number.isNaN(+dt)) return null;
  const y = dt.getUTCFullYear();
  if (y < 2020 || y > 2035) return null;
  const iso = dt.toISOString().slice(0, 10);
  return isValidDay(iso) ? iso : null;
}

function toIsoDayFromHeader(headerVal) {
  if (!headerVal) return null;
  const ms = Date.parse(headerVal);
  if (!Number.isFinite(ms)) return null;
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  if (y < 2020 || y > 2035) return null;
  const iso = dt.toISOString().slice(0, 10);
  return isValidDay(iso) ? iso : null;
}

/**
 * Extract a server-authored evidence date (`YYYY-MM-DD`) from structured metadata,
 * explicit "Last updated" prose, or HTTP `Last-Modified`. NEVER uses fetch date or HTTP `Date`.
 */
export function extractEvidenceDate(res, text) {
  const raw = String(text || '');
  const candidates = [];

  // 1. JSON-LD / CMS / app-data ISO timestamps (unescaped or escaped inside flight payloads)
  for (const re of [
    /\\?"(?:dateModified|_updatedAt|updatedAt|updated_at|lastUpdated|last_updated|modifiedTime)\\?"\s*:\s*\\?"(\d{4}-\d{2}-\d{2})/gi,
    /<meta\b[^>]+(?:property|name)=["'](?:article:modified_time|last-modified|dcterms\.modified|updated_at)["'][^>]+content=["'](\d{4}-\d{2}-\d{2})/gi,
    /<meta\b[^>]+content=["'](\d{4}-\d{2}-\d{2})[^"']*["'][^>]+(?:property|name)=["'](?:article:modified_time|last-modified|dcterms\.modified|updated_at)["']/gi,
  ]) {
    for (const m of raw.matchAll(re)) {
      if (isValidDay(m[1])) candidates.push(m[1]);
    }
  }

  // 2. Numeric Unix timestamps specifically keyed as updatedAt / updated_at (e.g. OpenAI Help Center Flight array)
  for (const m of raw.matchAll(/\\?"(?:updatedAt|updated_at)\\?"\s*[,:]\s*(\d{10,13}(?:\.\d+)?)\b/gi)) {
    const iso = toIsoDayFromTimestamp(m[1]);
    if (iso) candidates.push(iso);
  }

  // 3. Explicit visible "Last updated: <date>" / "Updated: <date>" lines
  const lines = htmlToLines(raw);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^(?:last\s+updated|updated(?:\s+on)?)\s*:?\s*$/i.test(l) && lines[i + 1]) {
      const next = lines[i + 1];
      const d = (ISO_DAY_RE.test(next) && isValidDay(next) ? next : null) || parseMonthDayYear(next);
      if (d) candidates.push(d);
    } else if (/^(?:last\s+updated|updated(?:\s+on)?)\s*[:\s]+/i.test(l)) {
      const isoM = /\b(\d{4}-\d{2}-\d{2})\b/.exec(l);
      const d = (isoM && isValidDay(isoM[1]) ? isoM[1] : null) || parseMonthDayYear(l);
      if (d) candidates.push(d);
    }
  }

  // 4. HTTP Last-Modified header (never HTTP Date header)
  const lm = toIsoDayFromHeader(res?.headers?.get?.('last-modified'));
  if (lm) candidates.push(lm);

  if (!candidates.length) return null;
  return candidates.sort().at(-1);
}

function checkUsLocale(html) {
  const m = /<html\b[^>]*\blang=["']([^"']+)["']/i.exec(String(html || ''));
  if (!m) return { ok: true, lang: null };
  const lang = m[1].trim().toLowerCase();
  if (lang === 'en' || lang === 'en-us') return { ok: true, lang };
  return { ok: false, lang };
}

function parseSingleUsdAmount(str) {
  const s = normalizeSpaces(str);
  if (!s || NON_USD_CURRENCY_RE.test(s)) return null;
  // Reject range or ambiguous multi-price strings
  const matches = [...s.matchAll(/(?:US\$|\$)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?!\d)/g)];
  if (matches.length !== 1) return null;
  const numStr = matches[0][1].replace(/,/g, '') + (matches[0][2] != null ? '.' + matches[0][2] : '');
  const val = Number(numStr);
  return Number.isFinite(val) && val >= 0 ? val : null;
}

async function fetchDoc(fetcher, url, { method = 'GET', accept } = {}) {
  const headers = { 'user-agent': UA, ...(accept ? { accept } : {}) };
  const res = await fetcher(url, {
    method,
    headers,
    redirect: 'follow',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  if (method === 'HEAD') return { res, url: res.url || url, text: '' };
  const text = await res.text();
  const challenge = detectHtmlChallenge(res, text);
  if (challenge) throw new Error(`${url}: ${challenge}`);
  return { res, url: res.url || url, text };
}

// Explicit sentence-level withdrawal / retirement parser.
// Strictly distinguishes explicit withdrawal from absence or grandfathered continuation.
const CONTINUATION_OR_NEGATION_RE = /\b(?:continue|continues|continuing|remain|remains|remaining|still\s+available|still\s+active|grandfathered|keep\s+your|kept|switching\s+is\s+optional|not\s+retired|not\s+discontinued|not\s+withdrawn|not\s+ended|will\s+not\s+be\s+retired|no\s+longer\s+available\s+for\s+new|move\s+to\s+\w+\s+automatically|now\s+called)\b/i;

const PLAN_WITHDRAWAL_PATTERNS = {
  openai: /\b(ChatGPT\s+[A-Z0-9][A-Za-z0-9]*(?:\s+[A-Z0-9][A-Za-z0-9]*){0,2})\b/g,
  anthropic: /\b(Claude\s+[A-Z0-9][A-Za-z0-9]*(?:\s+[A-Z0-9][A-Za-z0-9]*){0,2})\b/g,
  google: /\b(Google\s+AI\s+[A-Z0-9][A-Za-z0-9]*(?:\s+[A-Z0-9][A-Za-z0-9]*){0,2})\b/g,
  xai: /\b((?:SuperGrok(?:\s+[A-Z0-9][A-Za-z0-9]*)?|The\s+X\s+Subscription\s+[A-Z0-9][A-Za-z0-9]*|X\s+(?:Plus|Premium|Super|Ultra|Max|Pro|Heavy|Mega)))\b/g,
};

const RETIREMENT_VERB_AFTER_RE = /^(?:\s+plan|\s+tier|\s+subscription)?\s+(?:has\s+been|was|is|will\s+be)\s+(?:permanently\s+|officially\s+)?(?:retired|discontinued|withdrawn|sunset|shut\s+down|terminated|ended)\b/i;
const RETIREMENT_VERB_BEFORE_RE = /\b(?:we\s+have\s+|we\s+are\s+|officially\s+|permanently\s+)?(?:retired|discontinued|withdrawn|sunset|shut\s+down|terminated)\s+(?:the\s+)?$/i;

const MODEL_FAMILY_RE = /\b((?:GPT-\d+(?:\.\d+)?(?:[ \t]+[A-Z][a-z]+)?|Claude[ \t]+(?:Opus|Sonnet|Haiku|Fable)[ \t]+\d+(?:\.\d+)?|Gemini[ \t]+\d+(?:\.\d+)?[ \t]+[A-Z][a-z]+|Grok[ \t]+\d+(?:\.\d+)?))\b/g;

function normalizeModelFamily(raw) {
  return normalizeSpaces(raw)
    .toLowerCase()
    .replace(/\./g, '-')
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '');
}

export function parseExplicitWithdrawals(text, lab, { sourceUrl, dataDate } = {}) {
  const retiredPlans = {};
  const retiredRows = {};
  const planRe = PLAN_WITHDRAWAL_PATTERNS[lab];
  if (!planRe) return { retiredPlans, retiredRows };

  const sentences = htmlToLines(text)
    .join('\n')
    .split(/(?<=[.!?])\s+|\n+/)
    .map(normalizeSpaces)
    .filter(s => s.length >= 12 && s.length <= 600);

  for (const sentence of sentences) {
    if (CONTINUATION_OR_NEGATION_RE.test(sentence)) continue;

    // 1. Explicit plan retirement/withdrawal
    if (/\b(?:retired|discontinued|withdrawn|sunset|shut\s+down|terminated|ended)\b/i.test(sentence)) {
      for (const m of sentence.matchAll(planRe)) {
        const candidateName = m[1].replace(/\s+(?:plan|tier|subscription)$/i, '').trim();
        const before = sentence.slice(Math.max(0, m.index - 45), m.index);
        const after = sentence.slice(m.index + m[0].length, m.index + m[0].length + 80);
        if (!RETIREMENT_VERB_AFTER_RE.test(after) && !RETIREMENT_VERB_BEFORE_RE.test(before)) continue;
        // Do not misread model-level withdrawal ("X model was retired on Plan") as retiring the whole plan.
        if (/\b(?:model|offer|promotion|promo|reset|feature)\b/i.test(before)) continue;
        const plan = identifyPlan(candidateName, lab);
        if (!plan) continue;
        const effectiveDate = parseMonthDayYear(sentence) || (/\b(20\d{2}-\d{2}-\d{2})\b/.exec(sentence)?.[1] ?? null);
        retiredPlans[plan.id] = {
          ...plan,
          status: 'retired',
          ...(effectiveDate && isValidDay(effectiveDate) ? { retiredAt: effectiveDate } : {}),
          ...(dataDate ? { dataDate } : {}),
          sourceUrl,
          evidence: {
            ids: [`seller-withdrawal::${plan.id}`],
            sourceUrl,
            ...(dataDate ? { verifiedAt: dataDate } : {}),
            note: sentence.slice(0, 240),
          },
        };
      }
    }

    // 2. Explicit model-coverage withdrawal on a named plan
    if (/\b(?:removed\s+from|no\s+longer\s+included\s+(?:in|on)|withdrawn\s+from|retired\s+(?:on|from))\b/i.test(sentence)) {
      const models = [...sentence.matchAll(MODEL_FAMILY_RE)].map(m => normalizeModelFamily(m[1])).filter(isSafeId);
      const plans = [...sentence.matchAll(planRe)]
        .map(m => identifyPlan(m[1].replace(/\s+(?:plan|tier|subscription)$/i, '').trim(), lab))
        .filter(Boolean);
      if (models.length && plans.length) {
        for (const p of plans) {
          for (const family of models) {
            const key = `${p.id}::${family}`;
            retiredRows[key] = {
              planId: p.id,
              family,
              lab,
              allowanceWk: null,
              status: 'retired',
              reasonCode: 'withdrawn_model',
              sourceClass: 'withdrawn',
              lane: null,
              dataDate,
              evidence: {
                ids: [`seller-model-withdrawal::${key}`],
                sourceUrl,
                ...(dataDate ? { verifiedAt: dataDate } : {}),
                note: sentence.slice(0, 240),
              },
            };
          }
        }
      }
    }
  }

  return { retiredPlans, retiredRows };
}

function finalizeSlice(lab, { date, plans, rows }) {
  if (!isValidDay(date)) throw new Error(`${lab}: No verifiable seller evidence date`);
  const cleanPlans = {};
  for (const [id, p] of Object.entries(plans)) {
    if (!isSafeId(id) || p?.id !== id || p.lab !== lab || typeof p.name !== 'string' || !p.name.trim()) continue;
    const rec = { ...p };
    if (rec.fee != null && !(Number.isFinite(rec.fee) && rec.fee >= 0)) {
      delete rec.fee;
      delete rec.feeDate;
    }
    if (!rec.dataDate || !isValidDay(rec.dataDate)) rec.dataDate = date;
    cleanPlans[id] = rec;
  }
  if (!Object.keys(cleanPlans).length) throw new Error(`${lab}: No verifiable first-party plans parsed`);

  const cleanRows = {};
  for (const [key, r] of Object.entries(rows || {})) {
    if (!r || !isSafeId(r.family) || key !== `${r.planId}::${r.family}`) continue;
    if (cleanPlans[r.planId]?.lab !== lab) continue;
    if (!['expired', 'retired'].includes(r.status)) continue;
    if (!r.dataDate || !isValidDay(String(r.dataDate).split('~').at(-1))) continue;
    if (!r.evidence || typeof r.evidence !== 'object' || Array.isArray(r.evidence)) continue;
    cleanRows[key] = r;
  }
  return { date, plans: cleanPlans, rows: cleanRows };
}

// --- 1. OpenAI seller adapter ---

function parseOpenAiPricingMd(md, { sourceUrl, dataDate }) {
  const plans = {};
  const cardRe = /<PricingCard\b([\s\S]*?)>([\s\S]*?)<\/PricingCard>/gi;

  // Extract documented model list from the Included usage table when present.
  const includedModels = [];
  const tableMatch = /<tbody[\s\S]*?<\/tbody>/i.exec(md);
  if (tableMatch) {
    for (const m of tableMatch[0].matchAll(/<td[^>]*>\s*(GPT-\d+(?:\.\d+)?(?:\s+[A-Z][a-z]+)?)\s*<\/td>/gi)) {
      const fam = normalizeModelFamily(m[1]);
      if (isSafeId(fam) && !includedModels.includes(fam)) includedModels.push(fam);
    }
  }
  const hasWeeklyMention = /\bweekly\s+(?:limits?|allowance|window)\b/i.test(md);

  for (const m of md.matchAll(cardRe)) {
    const attrs = m[1];
    const body = m[2];
    const attr = key => {
      const am = new RegExp(`\\b${key}=["']([^"']*)["']`, 'i').exec(attrs);
      return am ? decodeHtmlEntities(am[1]).trim() : '';
    };
    const cardName = attr('name');
    const priceAttr = attr('price');
    const intervalAttr = attr('interval');
    const eyebrowAttr = attr('priceEyebrow');
    const footnoteAttr = attr('footnoteLabel');
    if (!cardName) continue;

    // Skip Free, API Key, Enterprise/Edu
    if (/^(?:free|api\s*key|enterprise)/i.test(cardName)) continue;

    // Special multi-tier Pro card: "Plans at $100, $200, or $500 USD per month"
    if (/^pro$/i.test(cardName)) {
      const tierLine = /Plans\s+at\s+([^.\n]+?)\s+USD\s+per\s+month/i.exec(body);
      if (tierLine && !NON_USD_CURRENCY_RE.test(tierLine[1])) {
        const amounts = [...tierLine[1].matchAll(/\$(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?!\d)/g)]
          .map(x => Number(x[1].replace(/,/g, '') + (x[2] != null ? '.' + x[2] : '')))
          .filter(v => Number.isFinite(v) && v > 0);
        for (const amt of amounts) {
          const ident = identifyPlan(`ChatGPT Pro ${amt}`, 'openai');
          if (!ident) continue;
          const isKnownProWeekly = ident.id === 'chatgpt_pro_10x' || ident.id === 'chatgpt_pro_20x';
          plans[ident.id] = {
            ...ident,
            fee: amt,
            status: 'active',
            sellerName: `ChatGPT Pro ${amt}`,
            ...(dataDate ? { dataDate, feeDate: dataDate } : {}),
            ...(hasWeeklyMention && isKnownProWeekly ? { period: 'week', weeks: 4, pool: 'shared_week' } : {}),
            ...(includedModels.length ? { models: includedModels } : {}),
            sourceUrl,
          };
        }
      }
      continue;
    }

    const ident = identifyPlan(`ChatGPT ${cardName}`, 'openai');
    if (!ident) continue;

    let fee;
    if (/^from$/i.test(eyebrowAttr)) {
      // Multi-tier "From $X" without explicit tier breakdown -> omit unsafe fee
      fee = undefined;
    } else if (/billed\s+annually/i.test(footnoteAttr) || /\*/.test(intervalAttr)) {
      // Annual headline price: only trust explicit monthly price in footnote (e.g. "$25 per user per month when billed monthly")
      const monthlyM = /\$([\d]+(?:\.\d{1,2})?)\s*(?:per\s+user\s+)?(?:per\s+month|\/mo(?:nth)?)\s+when\s+billed\s+monthly/i.exec(footnoteAttr);
      fee = monthlyM && Number(monthlyM[1]) > 0 ? Number(monthlyM[1]) : undefined;
    } else if (/month/i.test(intervalAttr)) {
      const parsed = parseSingleUsdAmount(priceAttr);
      fee = parsed != null && parsed > 0 ? parsed : undefined;
    }

    const cardModels = [];
    for (const mm of body.matchAll(/\b(GPT-\d+(?:\.\d+)?(?:\s+[A-Z][a-z]+)?)\b/g)) {
      const fam = normalizeModelFamily(mm[1]);
      if (isSafeId(fam) && !cardModels.includes(fam)) cardModels.push(fam);
    }
    const mergedModels = ident.id === 'chatgpt_plus' || ident.id === 'chatgpt_business'
      ? [...new Set([...cardModels, ...includedModels])]
      : cardModels;

    const rec = {
      ...ident,
      status: 'active',
      ...(fee != null ? { fee } : {}),
      ...(dataDate ? { dataDate, ...(fee != null ? { feeDate: dataDate } : {}) } : {}),
      ...(ident.id === 'chatgpt_plus' && hasWeeklyMention ? { period: 'week', weeks: 4, pool: 'shared_week' } : {}),
      ...(mergedModels.length ? { models: mergedModels } : {}),
      sourceUrl,
    };
    plans[ident.id] = rec;
  }

  return plans;
}

function parseOpenAiPricingHtmlFallback(html, { sourceUrl, dataDate }) {
  const plans = {};
  const lines = htmlToLines(html);
  const fullText = lines.join('\n');
  const hasWeeklyMention = /\bweekly\s+(?:limits?|allowance|window)\b/i.test(fullText);

  // Extract Pro multi-tier line if present ("Plans at $100, $200, or $500 USD per month")
  const proLine = /Plans\s+at\s+([^.\n]+?)\s+USD\s+per\s+month/i.exec(fullText);
  if (proLine && !NON_USD_CURRENCY_RE.test(proLine[1])) {
    for (const m of proLine[1].matchAll(/\$(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?!\d)/g)) {
      const amt = Number(m[1].replace(/,/g, '') + (m[2] != null ? '.' + m[2] : ''));
      const ident = identifyPlan(`ChatGPT Pro ${amt}`, 'openai');
      if (ident && amt > 0) {
        const isKnownProWeekly = ident.id === 'chatgpt_pro_10x' || ident.id === 'chatgpt_pro_20x';
        plans[ident.id] = {
          ...ident,
          fee: amt,
          status: 'active',
          sellerName: `ChatGPT Pro ${amt}`,
          ...(dataDate ? { dataDate, feeDate: dataDate } : {}),
          ...(hasWeeklyMention && isKnownProWeekly ? { period: 'week', weeks: 4, pool: 'shared_week' } : {}),
          sourceUrl,
        };
      }
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!/^(?:Go|Plus|Business)$/i.test(l)) continue;
    const windowLines = lines.slice(i + 1, i + 8);
    if (!windowLines.some(w => new RegExp(`Get\\s+${l}`, 'i').test(w))) continue;
    const ident = identifyPlan(`ChatGPT ${l}`, 'openai');
    if (!ident) continue;
    let fee;
    if (/^Business$/i.test(l)) {
      const mLine = windowLines.find(w => /billed\s+monthly/i.test(w));
      const mm = mLine && /\$([\d]+(?:\.\d{1,2})?)\s*(?:per\s+user\s+)?per\s+month\s+when\s+billed\s+monthly/i.exec(mLine);
      if (mm && Number(mm[1]) > 0) fee = Number(mm[1]);
    } else {
      const priceLine = windowLines.find(w => /^\$\d+(?:\.\d{1,2})?(?:\s*\/\s*month)?$/i.test(w));
      const parsed = priceLine ? parseSingleUsdAmount(priceLine) : null;
      if (parsed != null && parsed > 0) fee = parsed;
    }
    plans[ident.id] = {
      ...ident,
      status: 'active',
      ...(fee != null ? { fee } : {}),
      ...(dataDate ? { dataDate, ...(fee != null ? { feeDate: dataDate } : {}) } : {}),
      ...(ident.id === 'chatgpt_plus' && hasWeeklyMention ? { period: 'week', weeks: 4, pool: 'shared_week' } : {}),
      sourceUrl,
    };
  }
  return plans;
}

function parseOpenAiProTiersHelp(html, { sourceUrl, dataDate }) {
  const plans = {};
  const lines = htmlToLines(html);
  const fullText = lines.join('\n');
  const hasWeekly = /\bweekly\s+(?:allowance|window|reset)\b/i.test(fullText);

  for (let i = 0; i < lines.length; i++) {
    const m = /^Pro\s+\$?(\d{1,3}(?:,\d{3})+|\d+)$/i.exec(lines[i]);
    if (!m) continue;
    const tierNum = m[1].replace(/,/g, '');
    const next = lines[i + 1] || '';
    const fee = /^\$(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/.test(next) ? parseSingleUsdAmount(next) : null;
    if (fee == null || fee <= 0) continue;
    const ident = identifyPlan(`ChatGPT Pro ${tierNum}`, 'openai');
    if (!ident) continue;
    plans[ident.id] = {
      ...ident,
      fee,
      status: 'active',
      sellerName: `ChatGPT Pro ${tierNum}`,
      ...(dataDate ? { dataDate, feeDate: dataDate } : {}),
      ...(hasWeekly ? { period: 'week', weeks: 4, pool: 'shared_week' } : {}),
      sourceUrl,
    };
  }
  return plans;
}

async function fetchOpenAi({ fetcher = fetch } = {}) {
  const urls = SELLER_MANIFEST.labs.openai.sources;
  let primaryDoc = null;
  let primaryIsMd = false;

  try {
    primaryDoc = await fetchDoc(fetcher, urls.primary);
    primaryIsMd = true;
  } catch (err) {
    // Only fall back to HTML if .md returned 404; never mask a challenge or 403/5xx!
    if (!/HTTP 404/.test(err.message)) throw err;
    primaryDoc = await fetchDoc(fetcher, urls.html);
    primaryIsMd = false;
  }

  if (!primaryIsMd) {
    const loc = checkUsLocale(primaryDoc.text);
    if (!loc.ok) throw new Error(`openai: Non-US locale ${loc.lang}`);
  }

  let primaryDate = extractEvidenceDate(primaryDoc.res, primaryDoc.text);
  if (!primaryDate && primaryIsMd) {
    try {
      const head = await fetchDoc(fetcher, urls.html, { method: 'HEAD' });
      primaryDate = extractEvidenceDate(head.res, '');
    } catch {
      // Optional date header check; supplemental help doc may also carry updatedAt.
    }
  }

  const plans = primaryIsMd
    ? parseOpenAiPricingMd(primaryDoc.text, { sourceUrl: primaryDoc.url, dataDate: primaryDate })
    : parseOpenAiPricingHtmlFallback(primaryDoc.text, { sourceUrl: primaryDoc.url, dataDate: primaryDate });

  const dates = [];
  if (primaryDate) dates.push(primaryDate);
  const rows = {};

  // Supplemental Pro tiers help article (verifies Pro 100 / Pro 200 / Pro 500 + updatedAt).
  try {
    const helpDoc = await fetchDoc(fetcher, urls.proTiers);
    const helpLoc = checkUsLocale(helpDoc.text);
    if (helpLoc.ok) {
      const helpDate = extractEvidenceDate(helpDoc.res, helpDoc.text);
      if (helpDate) dates.push(helpDate);
      const helpPlans = parseOpenAiProTiersHelp(helpDoc.text, { sourceUrl: helpDoc.url, dataDate: helpDate });
      for (const [id, hp] of Object.entries(helpPlans)) {
        if (!plans[id]) {
          plans[id] = hp;
        } else if (plans[id].fee != null && hp.fee != null && Math.abs(plans[id].fee - hp.fee) > 0.01) {
          // Conflicting monthly fees across official OpenAI pages -> omit unsafe fee
          delete plans[id].fee;
          delete plans[id].feeDate;
          plans[id].feeConflict = true;
        } else if (plans[id].fee == null && hp.fee != null) {
          plans[id].fee = hp.fee;
          if (hp.feeDate) plans[id].feeDate = hp.feeDate;
        }
        if (plans[id] && hp.period && !plans[id].period) {
          plans[id].period = hp.period;
          plans[id].weeks = hp.weeks;
          plans[id].pool = hp.pool;
        }
      }
      const wHelp = parseExplicitWithdrawals(helpDoc.text, 'openai', { sourceUrl: helpDoc.url, dataDate: helpDate || primaryDate });
      for (const [id, rp] of Object.entries(wHelp.retiredPlans)) plans[id] = rp;
      Object.assign(rows, wHelp.retiredRows);
    }
  } catch {
    // Supplemental Pro tiers doc is optional if primary pricing doc succeeded.
  }

  const sliceDate = dates.sort().at(-1) || null;
  const wPrimary = parseExplicitWithdrawals(primaryDoc.text, 'openai', { sourceUrl: primaryDoc.url, dataDate: primaryDate || sliceDate });
  for (const [id, rp] of Object.entries(wPrimary.retiredPlans)) plans[id] = rp;
  Object.assign(rows, wPrimary.retiredRows);

  return finalizeSlice('openai', { date: sliceDate, plans, rows });
}

// --- 2. Anthropic seller adapter ---

function parseAnthropicPricingHtml(html, { sourceUrl, dataDate, verifiedUltraAlias = true, verifiedMaxIs5x = false }) {
  const plans = {};
  const raw = String(html || '');

  // Helper to resolve a monthly Anthropic plan card from heading/data-plan key + scoped text.
  const registerCard = ({ heading, dataPlanKey, scopedText, fee }) => {
    const cleanHeading = normalizeSpaces(heading || '');
    const keyLower = String(dataPlanKey || '').toLowerCase();

    if (/^(?:free|enterprise)$/i.test(cleanHeading) || keyLower === 'free') return;

    let rawName = '';
    let sourceIdHint;

    if (keyLower) {
      if (keyLower === 'pro_monthly') {
        rawName = 'Claude Pro';
        sourceIdHint = 'claude_pro';
      } else if (keyLower === 'max_5x_monthly') {
        rawName = 'Claude Max 5x';
        sourceIdHint = 'claude_max_5x';
      } else if (keyLower === 'max_20x_monthly') {
        if (!verifiedUltraAlias) return;
        rawName = 'Claude Max 20x';
        sourceIdHint = 'claude_max_20x';
      } else if (keyLower === 'team_premium_monthly_per_seat' || keyLower === 'team_premium_monthly') {
        rawName = 'Claude Team Premium';
        sourceIdHint = 'claude_team';
      } else if (keyLower === 'team_monthly_per_seat' || keyLower === 'team_monthly') {
        rawName = 'Claude Team Standard';
        sourceIdHint = 'claude_team_standard';
      } else {
        // Dynamic admission of any future monthly data-plan key (e.g. "super_monthly" -> "Claude Super")
        const dynM = /^([a-z0-9_]+?)_monthly(?:_per_seat)?$/.exec(keyLower);
        if (!dynM) return;
        const slugWords = dynM[1].replace(/_/g, ' ');
        rawName = `Claude ${slugWords}`;
        sourceIdHint = `claude_${dynM[1]}`;
      }
    } else if (cleanHeading) {
      rawName = /^Claude\b/i.test(cleanHeading) ? cleanHeading : `Claude ${cleanHeading}`;
      if (/^Claude\s+Max$/i.test(rawName)) {
        if (/\b5x\s+Pro\s+usage\b/i.test(scopedText) || verifiedMaxIs5x) {
          rawName = 'Claude Max 5x';
          sourceIdHint = 'claude_max_5x';
        }
      }
      if (/^Claude\s+Ultra$/i.test(rawName) && !verifiedUltraAlias) return;
    }

    const ident = identifyPlan(rawName, 'anthropic', sourceIdHint);
    if (!ident) return;

    const hasWeekly = /\bevery\s+week\b|\bweekly\s+limit/i.test(scopedText);
    const hasFableHalfCap = /\bFable\b[^.]*\b(?:half\s+your\s+weekly\s+limit|50%\s+of\s+weekly\s+limits?)\b/i.test(scopedText)
      || (ident.id === 'claude_max_20x' && /\bEverything\s+in\s+Max\b/i.test(scopedText));
    const multMatch = /\b(\d+)x\s+Pro\s+usage\b/i.exec(scopedText);

    plans[ident.id] = {
      ...ident,
      status: 'active',
      ...(fee != null ? { fee } : {}),
      ...(dataDate ? { dataDate, ...(fee != null ? { feeDate: dataDate } : {}) } : {}),
      ...(hasWeekly ? { period: 'week', weeks: 4, pool: 'shared_week' } : {}),
      ...(hasFableHalfCap ? { subCaps: { 'claude-fable-5-2': 0.5 } } : {}),
      ...(multMatch ? { usageMultVsPro: Number(multMatch[1]) } : {}),
      ...(ident.id === 'claude_max_5x' && /^Max$/i.test(cleanHeading) ? { sellerName: 'Claude Max' } : {}),
      ...(ident.id === 'claude_max_20x' && (/^Ultra$/i.test(cleanHeading) || keyLower === 'max_20x_monthly') ? {
        sellerName: 'Claude Ultra',
        aliases: ['Claude Ultra'],
        aliasSourceUrl: SELLER_MANIFEST.labs.anthropic.sources.ultraHelp,
      } : {}),
      sourceUrl,
    };
  };

  // Strategy A (primary, machine-readable): parse official data-plan="*_monthly*" elements on claude.com/pricing.
  const dataPlanRe = /<([a-z0-9]+)\b[^>]*\bdata-plan=["']([^"']+)["'][^>]*>([\s\S]*?)<\/\1>/gi;
  const headingPositions = [];
  for (const hm of raw.matchAll(/<h[23]\b[^>]*>([\s\S]*?)<\/h[23]>/gi)) {
    headingPositions.push({
      index: hm.index,
      end: hm.index + hm[0].length,
      text: normalizeSpaces(decodeHtmlEntities(hm[1].replace(/<[^>]+>/g, ' '))),
    });
  }

  let matchedDataPlan = false;
  for (const dm of raw.matchAll(dataPlanRe)) {
    const key = dm[2].trim();
    if (!/monthly/i.test(key) || /annual/i.test(key)) continue;
    matchedDataPlan = true;
    const priceText = normalizeSpaces(decodeHtmlEntities(dm[3].replace(/<[^>]+>/g, ' ')));
    const parsedFee = parseSingleUsdAmount(priceText);
    const fee = parsedFee != null && parsedFee > 0 ? parsedFee : undefined;

    // Find nearest preceding <h2>/<h3> heading and slice until the next heading to read card terms.
    let prevH = null;
    let nextH = null;
    for (const h of headingPositions) {
      if (h.index < dm.index) prevH = h;
      else if (h.index > dm.index) { nextH = h; break; }
    }
    const sectionStart = prevH ? prevH.index : Math.max(0, dm.index - 400);
    const sectionEnd = nextH ? nextH.index : Math.min(raw.length, dm.index + 2500);
    const scopedText = htmlToLines(raw.slice(sectionStart, sectionEnd)).join(' ');

    registerCard({ heading: prevH?.text || '', dataPlanKey: key, scopedText, fee });
  }

  // Strategy B (fallback for clean semantic HTML without data-plan attributes): parse <h2>/<h3> plan cards.
  if (!matchedDataPlan) {
    for (let idx = 0; idx < headingPositions.length; idx++) {
      const h = headingPositions[idx];
      const next = headingPositions[idx + 1];
      const title = h.text;
      if (!title || /^(?:Free|Enterprise|Compare|Features|Products|Programs|Usage limits|Models and usage|FAQ|Frequently asked)/i.test(title)) continue;
      const sectionHtml = raw.slice(h.end, next ? next.index : Math.min(raw.length, h.end + 3000));
      const scopedText = htmlToLines(sectionHtml).join(' ');
      if (!/(?:per\s+month|if\s+billed\s+monthly|\/\s*mo(?:nth)?)/i.test(scopedText)) continue;
      if (/prompt\s+caching|mtok|million\s+tokens/i.test(scopedText)) continue;

      if (/^Team$/i.test(title)) {
        const stdM = /Standard\s+seat[\s\S]{0,160}?\$(\d+(?:\.\d{1,2})?)\s+if\s+billed\s+monthly/i.exec(scopedText);
        if (stdM) registerCard({ heading: 'Team Standard', scopedText, fee: Number(stdM[1]) });
        const premM = /Premium\s+seat[\s\S]{0,160}?\$(\d+(?:\.\d{1,2})?)\s+if\s+billed\s+monthly/i.exec(scopedText);
        if (premM) registerCard({ heading: 'Team Premium', scopedText, fee: Number(premM[1]) });
        continue;
      }

      let fee;
      const billedMonthlyM = /\$(\d+(?:\.\d{1,2})?)\s+if\s+billed\s+monthly/i.exec(scopedText);
      if (billedMonthlyM && Number(billedMonthlyM[1]) > 0) {
        fee = Number(billedMonthlyM[1]);
      } else if (!/\bannual(?:ly)?\b/i.test(scopedText.slice(0, 120))) {
        const directM = /(?:US\$|\$)(\d+(?:\.\d{1,2})?)\s*(?:per\s+month|\/\s*mo(?:nth)?)/i.exec(scopedText.slice(0, 160));
        if (directM && !NON_USD_CURRENCY_RE.test(scopedText.slice(0, 160)) && Number(directM[1]) > 0) {
          fee = Number(directM[1]);
        }
      }
      registerCard({ heading: title, scopedText, fee });
    }
  }

  return plans;
}

function parseAnthropicFableLaunchExpiry(html, { sourceUrl, dataDate }) {
  const text = htmlToLines(html).join(' ');
  // Verify exact official launch-offer expiry for Claude Pro & Fable 5.2:
  // "If you're on a Pro plan ... all Fable models are included in your plan's weekly usage limits
  //  from launch on November 9, 2026 through November 16, 2026 at 11:59 pm PT."
  const hasPro = /\bPro\s+plans?\b/i.test(text);
  const hasFable52 = /\bFable\s+5\.2\b/i.test(text);
  const hasUsageCreditsAfter = /\busage\s+credits\b/i.test(text);
  const endM = /\bthrough\s+((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+20\d{2})\s+at\s+11:59\s*pm\s*PT\b/i.exec(text)
    || /\bexpires\s+on\s+((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+20\d{2})\s+at\s+11:59\s*pm\s*PT\b/i.exec(text);
  if (!hasPro || !hasFable52 || !hasUsageCreditsAfter || !endM) return null;

  const endDay = parseMonthDayYear(endM[1]);
  if (!endDay) return null;
  const expiresAt = `${endDay}T23:59:59-08:00`;
  const shortMonth = endM[1].replace(/^([A-Za-z]{3})[a-z]*\s+(\d{1,2}).*$/, '$1 $2');

  return {
    planId: 'claude_pro',
    family: 'claude-fable-5-2',
    lab: 'anthropic',
    allowanceWk: null,
    period: 'week',
    weeks: 4,
    pool: 'shared_week',
    subCap: 1,
    status: 'expired',
    expiresAt,
    reasonCode: 'expired_promo',
    shortReason: `Claude Pro offer ended ${shortMonth}`,
    detailReason: `Usage credits only on Claude Pro (included launch offer ended ${shortMonth}; included on Max 5x and Max 20x)`,
    sourceClass: 'expired_promo',
    lane: null,
    dataDate,
    evidence: {
      ids: [`anthropic-fable-5-2-launch-${endDay}`],
      sourceUrl,
      verifiedAt: dataDate,
      note: `Official Anthropic Help Center confirms Fable 5.2 launch offer on Claude Pro ended ${endDay} at 11:59 pm PT; Fable runs on usage credits only thereafter.`,
    },
  };
}

async function fetchAnthropic({ fetcher = fetch } = {}) {
  const urls = SELLER_MANIFEST.labs.anthropic.sources;
  const pricingDoc = await fetchDoc(fetcher, urls.primary);
  const loc = checkUsLocale(pricingDoc.text);
  if (!loc.ok) throw new Error(`anthropic: Non-US locale ${loc.lang}`);

  const dates = [];
  const pricingDate = extractEvidenceDate(pricingDoc.res, pricingDoc.text);
  if (pricingDate) dates.push(pricingDate);

  let verifiedMaxIs5x = false;
  let verifiedUltraFee = null;
  let ultraDate = null;
  let maxFee = null;
  let maxDate = null;
  const rows = {};

  // Supplemental official Help Center docs (verify Max 20x -> Ultra alias, Max 5x, and Fable Pro expiry).
  let ultraDoc = null;
  try {
    ultraDoc = await fetchDoc(fetcher, urls.ultraHelp);
    const uText = htmlToLines(ultraDoc.text).join(' ');
    ultraDate = extractEvidenceDate(ultraDoc.res, ultraDoc.text);
    if (ultraDate) dates.push(ultraDate);
    const feeM = /Ultra\s+plan\s+is\s+available\s+for\s+\$(\d+(?:\.\d{1,2})?)\s+per\s+month/i.exec(uText);
    if (feeM) verifiedUltraFee = Number(feeM[1]);
  } catch {
    // Supplemental doc optional when primary pricing page succeeds.
  }

  let maxDoc = null;
  try {
    maxDoc = await fetchDoc(fetcher, urls.maxHelp);
    const mText = htmlToLines(maxDoc.text).join(' ');
    maxDate = extractEvidenceDate(maxDoc.res, maxDoc.text);
    if (maxDate) dates.push(maxDate);
    if (/\bfive\s+times\s+the\s+Pro\s+plan/i.test(mText)) verifiedMaxIs5x = true;
    const feeM = /Max\s+plan\s+is\s+available\s+for\s+\$(\d+(?:\.\d{1,2})?)\s+per\s+month/i.exec(mText);
    if (feeM) maxFee = Number(feeM[1]);
  } catch {
    // Supplemental doc optional.
  }

  let fableDoc = null;
  try {
    fableDoc = await fetchDoc(fetcher, urls.fableLaunchOffers);
    const fDate = extractEvidenceDate(fableDoc.res, fableDoc.text);
    if (fDate) dates.push(fDate);
    const expiryRow = parseAnthropicFableLaunchExpiry(fableDoc.text, {
      sourceUrl: fableDoc.url,
      dataDate: fDate || pricingDate,
    });
    if (expiryRow) rows[`${expiryRow.planId}::${expiryRow.family}`] = expiryRow;
  } catch {
    // Supplemental doc optional.
  }

  const sliceDate = dates.sort().at(-1) || null;
  const plans = parseAnthropicPricingHtml(pricingDoc.text, {
    sourceUrl: pricingDoc.url,
    dataDate: pricingDate || sliceDate,
    verifiedUltraAlias: true,
    verifiedMaxIs5x,
  });

  // Cross-check Max / Ultra fees with official Help Center articles; omit unsafe fee on conflict.
  if (plans.claude_max_5x && maxFee != null && plans.claude_max_5x.fee != null && Math.abs(plans.claude_max_5x.fee - maxFee) > 0.01) {
    delete plans.claude_max_5x.fee;
    delete plans.claude_max_5x.feeDate;
    plans.claude_max_5x.feeConflict = true;
  }
  if (plans.claude_max_20x && verifiedUltraFee != null && plans.claude_max_20x.fee != null && Math.abs(plans.claude_max_20x.fee - verifiedUltraFee) > 0.01) {
    delete plans.claude_max_20x.fee;
    delete plans.claude_max_20x.feeDate;
    plans.claude_max_20x.feeConflict = true;
  }

  // Parse explicit withdrawals across pricing & support docs.
  for (const doc of [
    { doc: pricingDoc, d: pricingDate || sliceDate },
    ...(ultraDoc ? [{ doc: ultraDoc, d: ultraDate || sliceDate }] : []),
    ...(maxDoc ? [{ doc: maxDoc, d: maxDate || sliceDate }] : []),
  ]) {
    const w = parseExplicitWithdrawals(doc.doc.text, 'anthropic', { sourceUrl: doc.doc.url, dataDate: doc.d });
    for (const [id, rp] of Object.entries(w.retiredPlans)) plans[id] = rp;
    for (const [k, rr] of Object.entries(w.retiredRows)) {
      if (!rows[k]) rows[k] = rr;
    }
  }

  return finalizeSlice('anthropic', { date: sliceDate, plans, rows });
}

// --- 3. Google seller adapter ---

function parseGoogleSubscriptionsHtml(html, { sourceUrl, dataDate }) {
  const plans = {};
  const lines = htmlToLines(html);

  // Scan top-level plan cards in order: "Google AI <Tier>" (Plus, Pro, Ultra, or any new first-party tier).
  // Also handles the comparison table ("Google AI Ultra 5x $99.99/mo", etc.).
  const cardIndices = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^Google\s+AI\s+[A-Z][A-Za-z0-9]*(?:\s+[A-Z0-9][A-Za-z0-9]*)?$/i.test(lines[i])) {
      // Ensure it is a card header (followed within 8 lines by a USD price or "Starting at")
      const ahead = lines.slice(i + 1, i + 10).join(' ');
      if (/\$\d+(?:\.\d{1,2})?/.test(ahead)) {
        cardIndices.push(i);
      }
    }
  }

  const seenCardStarts = new Set();
  for (let idx = 0; idx < cardIndices.length; idx++) {
    const start = cardIndices[idx];
    const title = lines[start];
    if (seenCardStarts.has(title.toLowerCase())) continue;
    const nextStart = cardIndices[idx + 1] ?? Math.min(lines.length, start + 35);
    const end = Math.min(nextStart, start + 35);
    const blockLines = lines.slice(start + 1, end);
    const blockText = blockLines.join('\n');

    // Skip footer/FAQ mentions where no monthly pricing follows within the first 10 lines.
    const headText = blockLines.slice(0, 12).join(' ');
    if (!/(?:\/\s*month|per\s+month|\/mo\b)/i.test(headText)) continue;
    seenCardStarts.add(title.toLowerCase());

    const models = [];
    for (const mm of blockText.matchAll(/\b(Gemini[ \t]+\d+(?:\.\d+)?[ \t]+[A-Z][a-z]+)\b/g)) {
      const fam = normalizeModelFamily(mm[1]);
      if (isSafeId(fam) && !models.includes(fam)) models.push(fam);
    }

    // Special multi-tier Ultra card: "$99.99 / month: 5x higher usage limits vs. AI Pro"
    // or stacked "$99.99 per month", "$199.99 per month", "5x", "20x"
    if (/^Google\s+AI\s+Ultra$/i.test(title)) {
      const inlineMatches = [...blockText.matchAll(/(?:US\$|\$)(\d+(?:\.\d{1,2})?)\s*(?:\/\s*month|per\s+month)\s*:\s*(\d+)x\s+higher\s+usage\s+limits?\s+vs\.?\s+AI\s+Pro/gi)];
      if (inlineMatches.length) {
        for (const m of inlineMatches) {
          const fee = Number(m[1]);
          const mult = Number(m[2]);
          const ident = identifyPlan(`Google AI Ultra ${mult}x`, 'google');
          if (!ident || !(fee > 0) || !(mult > 0)) continue;
          plans[ident.id] = {
            ...ident,
            fee,
            worthMult: mult,
            status: 'active',
            ...(dataDate ? { dataDate, feeDate: dataDate } : {}),
            ...(models.length ? { models } : {}),
            sourceUrl,
          };
        }
        continue;
      }

      // Paired sequential prices + multipliers (e.g. "$99.99" "per month" "$199.99" "per month" "5x" "20x")
      const pairedPrices = [...headText.matchAll(/(?:US\$|\$)(\d+(?:\.\d{1,2})?)\s*(?:per\s+month|\/\s*month)/gi)]
        .map(m => Number(m[1]))
        .filter(v => Number.isFinite(v) && v > 0);
      const pairedMults = [...headText.matchAll(/\b(\d+)x\b/gi)]
        .map(m => Number(m[1]))
        .filter(v => Number.isFinite(v) && v > 0);
      const uniquePrices = [...new Set(pairedPrices)];
      const uniqueMults = [...new Set(pairedMults)];
      if (uniquePrices.length >= 2 && uniquePrices.length === uniqueMults.length) {
        for (let k = 0; k < uniquePrices.length; k++) {
          const ident = identifyPlan(`Google AI Ultra ${uniqueMults[k]}x`, 'google');
          if (!ident) continue;
          plans[ident.id] = {
            ...ident,
            fee: uniquePrices[k],
            worthMult: uniqueMults[k],
            status: 'active',
            ...(dataDate ? { dataDate, feeDate: dataDate } : {}),
            ...(models.length ? { models } : {}),
            sourceUrl,
          };
        }
      }
      // If Ultra has no unambiguous multiplier breakdown, do NOT emit an ambiguous google_ai_ultra SKU.
      continue;
    }

    const ident = identifyPlan(title, 'google');
    if (!ident) continue;

    // Extract single monthly USD price from the card header.
    const monthlyMatches = [...headText.matchAll(/(?:US\$|\$)(\d+(?:\.\d{1,2})?)\s*(?:per\s+month|\/\s*month|\/mo\b)/gi)];
    const uniqueFees = [...new Set(monthlyMatches.map(m => Number(m[1])).filter(v => Number.isFinite(v) && v > 0))];
    // Only assign fee when there is a single unambiguous monthly USD fee on the card (and no non-USD currency).
    const fee = !NON_USD_CURRENCY_RE.test(headText) && uniqueFees.length === 1 ? uniqueFees[0] : undefined;

    plans[ident.id] = {
      ...ident,
      status: 'active',
      ...(fee != null ? { fee } : {}),
      ...(dataDate ? { dataDate, ...(fee != null ? { feeDate: dataDate } : {}) } : {}),
      ...(ident.id === 'google_ai_pro_us' ? { worthMult: 1 } : {}),
      ...(models.length ? { models } : {}),
      sourceUrl,
    };
  }

  // Also check explicit "Google AI Ultra <N>x" lines with direct "$price/mo" in comparison table (fills any new Ultra tier).
  for (let i = 0; i < lines.length - 1; i++) {
    const m = /^(Google\s+AI\s+Ultra\s+\d+x)$/i.exec(lines[i])
      || (/^Google\s+AI$/i.test(lines[i]) && /^Ultra\s+\d+x$/i.test(lines[i + 1]) ? [null, `Google AI ${lines[i + 1]}`] : null);
    if (!m) continue;
    const priceLine = /^Google\s+AI$/i.test(lines[i]) ? lines[i + 2] : lines[i + 1];
    if (!priceLine || NON_USD_CURRENCY_RE.test(priceLine)) continue;
    const pm = /^\$(\d+(?:\.\d{1,2})?)\s*(?:\/\s*mo(?:nth)?|per\s+month)$/i.exec(priceLine);
    if (!pm) continue;
    const ident = identifyPlan(m[1], 'google');
    if (!ident) continue;
    const fee = Number(pm[1]);
    const multM = /(\d+)x/i.exec(ident.name);
    if (!plans[ident.id]) {
      plans[ident.id] = {
        ...ident,
        fee,
        ...(multM ? { worthMult: Number(multM[1]) } : {}),
        status: 'active',
        ...(dataDate ? { dataDate, feeDate: dataDate } : {}),
        sourceUrl,
      };
    } else if (plans[ident.id].fee != null && Math.abs(plans[ident.id].fee - fee) > 0.01) {
      delete plans[ident.id].fee;
      delete plans[ident.id].feeDate;
      plans[ident.id].feeConflict = true;
    }
  }

  return plans;
}

function parseGoogleOnePlansCrossCheck(html, { sourceUrl, dataDate }) {
  const plans = {};
  const lines = htmlToLines(html);
  // Google One bundle calculator shows:
  // "Google AI Pro bundle" / "$19.99/mo" and "Google AI Ultra bundle" / "$99.99/mo" (explicitly "5x more Gemini access than Pro")
  for (let i = 0; i < lines.length; i++) {
    if (/^Google\s+AI\s+Pro\s+bundle$/i.test(lines[i])) {
      const m = /^\$(\d+(?:\.\d{1,2})?)\/mo$/i.exec(lines[i + 1] || '');
      if (m) {
        const ident = identifyPlan('Google AI Pro', 'google');
        if (ident) {
          plans[ident.id] = { ...ident, fee: Number(m[1]), worthMult: 1, status: 'active', ...(dataDate ? { dataDate, feeDate: dataDate } : {}), sourceUrl };
        }
      }
    } else if (/^Google\s+AI\s+Ultra\s+bundle$/i.test(lines[i])) {
      const m = /^\$(\d+(?:\.\d{1,2})?)\/mo$/i.exec(lines[i + 1] || '');
      const ctx = lines.slice(Math.max(0, i - 35), i + 2).join(' ');
      const multM = /\b(\d+)x\s+(?:more\s+Gemini\s+access|higher\s+usage\s+limits?)\s+(?:than|vs\.?)\s+(?:AI\s+)?Pro\b/i.exec(ctx);
      if (m && multM) {
        const ident = identifyPlan(`Google AI Ultra ${multM[1]}x`, 'google');
        if (ident) {
          plans[ident.id] = { ...ident, fee: Number(m[1]), worthMult: Number(multM[1]), status: 'active', ...(dataDate ? { dataDate, feeDate: dataDate } : {}), sourceUrl };
        }
      }
    }
  }
  return plans;
}

async function fetchGoogle({ fetcher = fetch } = {}) {
  const urls = SELLER_MANIFEST.labs.google.sources;
  const subDoc = await fetchDoc(fetcher, urls.primary);
  const loc = checkUsLocale(subDoc.text);
  if (!loc.ok) throw new Error(`google: Non-US locale ${loc.lang}`);

  const dates = [];
  const subDate = extractEvidenceDate(subDoc.res, subDoc.text);
  if (subDate) dates.push(subDate);

  let oneDoc = null;
  let oneDate = null;
  try {
    oneDoc = await fetchDoc(fetcher, urls.googleOne);
    const oneLoc = checkUsLocale(oneDoc.text);
    if (oneLoc.ok) {
      oneDate = extractEvidenceDate(oneDoc.res, oneDoc.text);
      if (oneDate) dates.push(oneDate);
    } else {
      oneDoc = null;
    }
  } catch {
    // Companion page optional if primary page already supplies an evidence date.
  }

  const sliceDate = dates.sort().at(-1) || null;
  const plans = parseGoogleSubscriptionsHtml(subDoc.text, {
    sourceUrl: subDoc.url,
    dataDate: subDate || sliceDate,
  });

  const rows = {};
  if (oneDoc) {
    const onePlans = parseGoogleOnePlansCrossCheck(oneDoc.text, {
      sourceUrl: oneDoc.url,
      dataDate: oneDate || sliceDate,
    });
    for (const [id, op] of Object.entries(onePlans)) {
      if (!plans[id]) {
        plans[id] = op;
      } else if (plans[id].fee != null && op.fee != null && Math.abs(plans[id].fee - op.fee) > 0.01) {
        delete plans[id].fee;
        delete plans[id].feeDate;
        plans[id].feeConflict = true;
      }
    }
    const wOne = parseExplicitWithdrawals(oneDoc.text, 'google', { sourceUrl: oneDoc.url, dataDate: oneDate || sliceDate });
    for (const [id, rp] of Object.entries(wOne.retiredPlans)) plans[id] = rp;
    Object.assign(rows, wOne.retiredRows);
  }

  const wSub = parseExplicitWithdrawals(subDoc.text, 'google', { sourceUrl: subDoc.url, dataDate: subDate || sliceDate });
  for (const [id, rp] of Object.entries(wSub.retiredPlans)) plans[id] = rp;
  Object.assign(rows, wSub.retiredRows);

  return finalizeSlice('google', { date: sliceDate, plans, rows });
}

// --- 4. xAI seller adapter ---

function parseXaiTables(text, { sourceUrl, dataDate }) {
  const plans = {};
  const visible = htmlToLines(text).join(' ');

  // Check which tiers are explicitly included in The X Subscription's documented shared weekly usage pool.
  const weeklyPoolTiers = new Set();
  const grokBotPoolM = /Grok\s+Bot\s+is\s+included\s+on\s+([^.]+)\./i.exec(visible);
  if (grokBotPoolM && /shared\s+weekly\s+usage\s+pool/i.test(visible)) {
    for (const tok of grokBotPoolM[1].split(/,|\band\b/i)) {
      const t = tok.trim().toLowerCase();
      if (t) weeklyPoolTiers.add(t);
    }
  }

  const rawRows = [];

  // 1. HTML <table> rows
  for (const tblM of String(text || '').matchAll(/<table\b[\s\S]*?<\/table>/gi)) {
    const tbl = tblM[0];
    if (!/<th[^>]*>\s*Plan\s*<\/th>/i.test(tbl) || !/<th[^>]*>\s*Monthly\s*<\/th>/i.test(tbl)) continue;
    for (const trM of tbl.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const cells = [...trM[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)]
        .map(c => normalizeSpaces(decodeHtmlEntities(c[1].replace(/<[^>]+>/g, ' '))));
      if (cells.length >= 2) rawRows.push(cells);
    }
  }

  // 2. Markdown pipe table fallback ("| Plan | Monthly | Annual | Included usage |")
  if (!rawRows.length) {
    const lines = String(text || '').split(/\r?\n/);
    let inTable = false;
    for (const line of lines) {
      const trimmed = line.trim();
      if (/^\|\s*Plan\s*\|\s*Monthly\s*\|/i.test(trimmed)) {
        inTable = true;
        continue;
      }
      if (!inTable) continue;
      if (!trimmed.startsWith('|')) {
        inTable = false;
        continue;
      }
      if (/^\|\s*[-:]+/.test(trimmed)) continue;
      const cells = trimmed.slice(1, trimmed.endsWith('|') ? -1 : undefined)
        .split('|')
        .map(normalizeSpaces);
      if (cells.length >= 2) rawRows.push(cells);
    }
  }

  const isXSubscriptionTable = /The\s+X\s+Subscription/i.test(visible);

  for (const cells of rawRows) {
    const [rawTier, monthlyCell = '', , usageCell = ''] = cells;
    if (!rawTier || /^free$/i.test(rawTier)) continue;

    // Preserve SuperGrok vs X Subscription separation:
    // If a table row explicitly says "SuperGrok ...", resolve in the SuperGrok namespace;
    // otherwise in The X Subscription table resolve as "X <Tier>".
    let candidateName;
    if (/^SuperGrok\b/i.test(rawTier)) {
      candidateName = rawTier;
    } else if (/^(?:The\s+)?X\s+/i.test(rawTier)) {
      candidateName = rawTier;
    } else if (isXSubscriptionTable) {
      candidateName = `X ${rawTier}`;
    } else {
      continue;
    }

    const ident = identifyPlan(candidateName, 'xai');
    if (!ident) continue;

    // Monthly column MUST be a clean monthly USD fee (never infer monthly from annual!).
    let fee;
    if (!NON_USD_CURRENCY_RE.test(monthlyCell) && !/\/\s*(?:yr|year)\b/i.test(monthlyCell)) {
      const parsed = parseSingleUsdAmount(monthlyCell);
      if (parsed != null && parsed > 0) fee = parsed;
    }

    const tierKey = rawTier.toLowerCase().replace(/^x\s+/, '');
    const inDocumentedWeeklyPool = /^x_/.test(ident.id) && weeklyPoolTiers.has(tierKey);

    plans[ident.id] = {
      ...ident,
      status: 'active',
      ...(fee != null ? { fee } : {}),
      ...(dataDate ? { dataDate, ...(fee != null ? { feeDate: dataDate } : {}) } : {}),
      ...(usageCell ? { usageTier: usageCell } : {}),
      ...(inDocumentedWeeklyPool ? { period: 'week', weeks: 4, pool: 'x_subscription_shared_week' } : {}),
      sourceUrl,
    };
  }

  return plans;
}

async function fetchXai({ fetcher = fetch } = {}) {
  const urls = SELLER_MANIFEST.labs.xai.sources;
  const doc = await fetchDoc(fetcher, urls.primary);
  const loc = checkUsLocale(doc.text);
  if (!loc.ok) throw new Error(`xai: Non-US locale ${loc.lang}`);

  const dates = [];
  let primaryDate = extractEvidenceDate(doc.res, doc.text);
  if (primaryDate) dates.push(primaryDate);

  let plans = parseXaiTables(doc.text, { sourceUrl: doc.url, dataDate: primaryDate });
  let mdDoc = null;

  // Fallback to official .md endpoint if HTML table markup shifted (never if primary returned a challenge!).
  if (!Object.keys(plans).length) {
    try {
      mdDoc = await fetchDoc(fetcher, urls.markdown);
      const mdDate = extractEvidenceDate(mdDoc.res, mdDoc.text);
      if (mdDate) dates.push(mdDate);
      plans = parseXaiTables(mdDoc.text, { sourceUrl: mdDoc.url, dataDate: mdDate || primaryDate });
    } catch {
      // Keep empty so finalizeSlice rejects cleanly.
    }
  }

  const sliceDate = dates.sort().at(-1) || null;
  const rows = {};

  // Parse explicit withdrawals (never retires continuing/grandfathered SuperGrok plans!).
  const w = parseExplicitWithdrawals(doc.text, 'xai', { sourceUrl: doc.url, dataDate: primaryDate || sliceDate });
  for (const [id, rp] of Object.entries(w.retiredPlans)) plans[id] = rp;
  Object.assign(rows, w.retiredRows);

  if (mdDoc) {
    const wm = parseExplicitWithdrawals(mdDoc.text, 'xai', { sourceUrl: mdDoc.url, dataDate: sliceDate });
    for (const [id, rp] of Object.entries(wm.retiredPlans)) {
      if (!plans[id]) plans[id] = rp;
    }
    Object.assign(rows, wm.retiredRows);
  }

  return finalizeSlice('xai', { date: sliceDate, plans, rows });
}

export const sellerSources = Object.freeze({
  openai: fetchOpenAi,
  anthropic: fetchAnthropic,
  google: fetchGoogle,
  xai: fetchXai,
});
