// Benchmarks from outside Artificial Analysis, refreshed by scrape.mjs into data/external.js.
// Each source becomes a list of { name (as the source writes it), fam, effort, value, … } rows; the page matches
// them to Artificial Analysis models by family + reasoning effort (see joinExternal in index.html).
// A source that fails to load keeps its previous rows, so one site being down never blanks the others.
import fs from 'node:fs';

// An honest client name: Kaggle, for one, answers browser user-agents with a captcha.
const UA = 'ai-model-frontier/1.0 (+https://github.com/cornishandy/ai-model-frontier)';
const get = async (url, opts = {}) => {
  const res = await fetch(url, { ...opts, headers: { 'user-agent': UA, ...opts.headers } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
};
// When a source last changed, as YYYY-MM-DD. A missing date never fails a source.
const ymd = (d) => { const t = new Date(d); return Number.isNaN(+t) ? null : t.toISOString().slice(0, 10); };
const latest = (dates) => dates.map((d) => d && ymd(d)).filter(Boolean).sort().at(-1) || null;
// The last commit touching a file in a GitHub repo (the workflow passes its token, as runners share rate limits).
async function commitDate(repo, path) {
  try {
    const auth = process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {};
    const [c] = await (await get(`https://api.github.com/repos/${repo}/commits?path=${encodeURIComponent(path)}&per_page=1`, { headers: { accept: 'application/vnd.github+json', ...auth } })).json();
    return ymd(c?.commit?.committer?.date);
  } catch { return null; }
}
const EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const effortOf = (s) => {
  s = String(s || '').toLowerCase().trim();
  if (/^(none|no[ _-]?thinking|non[ -]?reasoning|not_reasoning)$/.test(s)) return 'non-reasoning';
  return EFFORTS.includes(s) ? s : null;
};
// "openai/gpt-6-astra-pro" -> "gpt-6-astra-pro"; drops "@default", ":max", provider prefixes
const famOf = (s) => String(s).toLowerCase().replace(/^.*\//, '').replace(/[@:].*$/, '').trim();
// "claude-opus-5.5-high" / "muse-spark-1.2 (xHigh)" -> { fam, effort }
const splitEffort = (s) => {
  const m = String(s).match(/^(.*?)(?:\s*\((minimal|low|medium|high|xhigh|max|no thinking|non-reasoning)\)|-(minimal|low|medium|high|xhigh|max))$/i);
  return m ? { fam: famOf(m[1]), effort: effortOf(m[2] || m[3]) } : { fam: famOf(s), effort: null };
};

function parseCsv(text) {
  const rows = []; let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(field); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.some((f) => f.trim()));
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}
const n = (v) => (v === '' || v == null ? null : Number.isFinite(+v) ? +v : null);

async function loadKaggleArena(benchmarkSlug) {
  // Kaggle's own (undocumented) leaderboard API, as used by the benchmark page.
  const api = (method, body) => get(`https://www.kaggle.com/api/i/benchmarks.BenchmarkService/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const b = await api('GetBenchmark', { benchmarkIdentifier: { slugIdentifier: { ownerSlug: 'kaggle', benchmarkSlug } } });
  const versionId = b.version?.id ?? b.benchmarkVersion?.id ?? b.currentVersion?.id;
  if (!versionId) throw new Error(`Game Arena (${benchmarkSlug}): no benchmark version in the response`);
  const lb = await api('GetBenchmarkLeaderboard', { versionIdentifier: { versionIdSelector: { id: versionId } } });
  return {
    updated: latest(lb.rows.flatMap((r) => (r.results || []).map((x) => x.evaluationDate))) ?? ymd(b.version?.updateTime),
    rows: lb.rows.map((r) => {
      const res = (r.results || []).find((x) => x.numericResult?.unevenConfidenceInterval) || (r.results || [])[0];
      const mv = r.modelVersion || {};
      const parsed = splitEffort(mv.displayName || '');
      return { name: mv.displayName, fam: famOf(mv.modelProxySlug || mv.slug || parsed.fam), effort: parsed.effort, value: n(res?.numericResult?.value) };
    }).filter((r) => r.value != null && r.name),
  };
}

async function loadLmArena(config) {
  // Hugging Face's datasets server: its /filter endpoint times out on this dataset, so page through /rows
  // (which lists the "overall" category first, by rank) and stop once past it. Retries cover the odd HTTP 500.
  const rows = [];
  for (let offset = 0, total = Infinity; offset < total && offset < 20000; offset += 100) {
    const q = new URLSearchParams({ dataset: 'lmarena-ai/leaderboard-dataset', config, split: 'latest', offset, length: 100 });
    let d;
    for (let attempt = 0; !d; attempt++) {
      try { d = await (await get(`https://datasets-server.huggingface.co/rows?${q}`)).json(); }
      catch (err) { if (attempt >= 3) throw err; await new Promise((r) => setTimeout(r, 1500 * (attempt + 1))); }
    }
    total = d.num_rows_total;
    const overall = d.rows.map((r) => r.row).filter((r) => r.category === 'overall');
    rows.push(...overall);
    if (rows.length && overall.length < d.rows.length) break;
  }
  return {
    updated: rows[0]?.leaderboard_publish_date,
    rows: rows.map((r) => ({ name: r.model_name, ...splitEffort(r.model_name), value: r.rating, votes: r.vote_count })),
  };
}

// ---------- hand-picked boards (sources that name a `group`) ----------
// Each reads the numbers a public page or file already shows. Check a site's terms before adding one.
const getPlain = (url) => get(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; benchmark-reader/1.0)' } });
// Names a board writes differently from Artificial Analysis. Anthropic's brand is added by rule ("Opus 5.5").
const ALIAS = new Map(Object.entries({
  'amazon ergo 1.0': 'amazon-ergo', 'ergo 1.0': 'amazon-ergo', 'ergo-1.0': 'amazon-ergo', 'beam 1.0': 'reflection-beam', 'beam-1.0': 'reflection-beam', 'beam-1.0-501b-a23b': 'reflection-beam',
  'hy4': 'tencent-hy4', 'hy hy4': 'tencent-hy4', 'hy4 flash': 'tencent-hy4-flash', 'hy4-flash': 'tencent-hy4-flash',
  'mistral 5 flash': 'mistral-5-0-flash', 'mistral large 4.0': 'mistral-large-4', 'muse wonder 1.0': 'muse-wonder', 'muse ember 1.0': 'muse-ember',
  'muse-glimmer-1.5-30b': 'muse-glimmer-1-5', 'gemini 3.1 pro': 'gemini-3-1-pro-preview',
  'nemotron 3 ultra': 'nemotron-3-ultra-550b-a55b', 'nemotron-3.5-super-vl-120b-a12b': 'nemotron-3-5-super-vl',
}));
const boardFam = (s) => {
  const t = String(s).trim();
  return ALIAS.get(t.toLowerCase()) ?? (/^(opus|sonnet|haiku|fable)\b/i.test(t) ? `claude ${t}` : t);
};
// A page that changes its layout can still yield a few rows, or numbers in other units. Better the last good copy than those.
function boardLooksRight(meta, rows, before) {
  if (meta.frac && rows.some((r) => !(r.value >= 0 && r.value <= 1))) throw new Error('a score outside 0–100%');
  if (before && rows.length < before.length / 2) throw new Error(`only ${rows.length} rows, was ${before.length}`);
}
const share = (v) => { const x = n(v); return x == null ? null : x / 100; }; // 68.9 -> 0.689, and no number stays no number
const day = (d) => (typeof d === 'string' && d ? ymd(d) : null);
const scoredRows = (rows) => rows.filter((r) => Number.isFinite(r.value));
const plainText = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

// Argo-Bench: the scores sit in one of the home page's script files, whose hashed name changes with each release.
async function loadArgo() {
  const base = 'https://argo-bench.com/';
  const home = await (await getPlain(base)).text();
  const files = [...new Set([...home.matchAll(/["'(]\.?\/?(_app\/immutable\/[\w./-]+\.js)/g)].map((m) => m[1]))];
  for (const f of files.reverse()) {
    const js = await (await getPlain(base + f)).text();
    const at = js.indexOf("JSON.parse('[{\"id\":");
    if (at < 0 || !js.includes('"rungs"')) continue;
    const from = at + "JSON.parse('".length;
    const models = JSON.parse(js.slice(from, js.indexOf("')", from)).replace(/\\'/g, "'").replace(/\\\\/g, '\\'));
    return {
      updated: day(js.match(/"(20\d\d-\d\d-\d\d)T[\d:]+\+00:00"/)?.[1]),
      rows: scoredRows(models.flatMap((m) => m.rungs.map((r) => ({
        name: m.name, fam: boardFam(m.name),
        // The site labels DeepSeek V4.1 Flash's top setting "Max", though its data says xhigh.
        effort: /^deepseek-v4\.1-flash/.test(m.id) && r.effort === 'xhigh' ? 'max' : effortOf(r.effort),
        value: share(r.score), cost: n(r.cost),
      })))),
    };
  }
  throw new Error('Argo-Bench: no script file with scores');
}

// Vals: component props in the page, serialised as [type, value]. The main board for every model, plus the effort sweep only
// where it used the whole test set: its default row is the board's own run (same score, error and cost), and the other rows have
// an error of the same size. The other sweeps ran on a fixed subset, whose scores aren't comparable with the board's.
async function loadVals(slug, id) {
  const html = await (await getPlain(`https://www.vals.ai/benchmarks/${slug}`)).text();
  const unescape = (s) => s.replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const decode = (v) => {
    if (!Array.isArray(v) || v.length !== 2 || !Number.isInteger(v[0])) return v;
    const [t, x] = v;
    if (t === 1) return x.map(decode);
    return x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, decode(y)])) : x;
  };
  const islands = [...html.matchAll(/<astro-island[^>]*? props="([^"]*)"[^>]*>/g)].flatMap((m) => {
    try { return [Object.fromEntries(Object.entries(JSON.parse(unescape(m[1]))).map(([k, v]) => [k, decode(v)]))]; } catch { return []; } // some other component
  });
  // Several components carry the board; one of them also says which effort each model ran at.
  const boards = islands.map((p) => p.benchmarkView).filter((v) => v?.tasks?.overall && v.metadata?.benchmark_id === id);
  const view = boards.find((v) => Object.values(v.tasks.overall).some((m) => 'reasoning_effort' in m)) ?? boards[0];
  if (!view) throw new Error(`Vals: no ${id} board on the page`);
  const sweeps = Map.groupBy(islands.find((p) => Array.isArray(p.records) && p.records[0]?.effort)?.records || [], (r) => r.model);
  const rows = [];
  for (const [model, m] of Object.entries(view.tasks.overall)) {
    const name = model.replace(/^.*\//, ''), sweep = sweeps.get(model) || [], main = sweep.find((r) => r.is_default);
    const sameRun = main && main.score === m.accuracy && main.se === m.stderr && main.cost_per_test === m.cost_per_test;
    if (sameRun) rows.push(...sweep.filter((r) => r.se < m.stderr * 1.25).map((r) => ({ name: r.label, fam: boardFam(name), effort: effortOf(r.effort), value: share(r.score), cost: n(r.cost_per_test) })));
    else rows.push({ name, fam: boardFam(name), effort: effortOf(m.reasoning_effort ?? m.compute_effort), value: share(m.accuracy), cost: n(m.cost_per_test) });
  }
  return { updated: day(view.metadata.updated), rows: scoredRows(rows) };
}

// SpreadsheetBench 2 Verified: the main file only, where every model runs in the same agent. The site's other files run the
// same models in other agents, so mixing them would blend different set-ups under one name.
async function loadSpreadsheetBench2() {
  const base = 'https://spreadsheetbench.github.io/data/';
  const board = (await (await getPlain(base + 'leaderboards.json')).json()).find((b) => b.id === 'v2-verified');
  if (!board) throw new Error('SpreadsheetBench 2: no v2-verified board');
  const list = (await (await getPlain(base + board.file)).json()).filter((r) => r.scaffold === 'mini-swe-agent');
  return { updated: latest(list.map((r) => r.date)), rows: scoredRows(list.map((r) => ({ name: r.model, fam: boardFam(r.model), effort: effortOf(r.effort), value: share(r.score), cost: n(r.cost_per_task) }))) };
}

// Surge AI: its page template carries several boards, so take the one titled exactly as asked. The pages give no date.
async function loadSurge(slug, title) {
  const html = await (await getPlain(`https://surgehq.ai/benchmarks/${slug}`)).text();
  const at = html.indexOf(`${title} Leaderboard<`), end = html.indexOf('More benchmarks', at); // other boards follow that heading
  if (at < 0 || end < 0) throw new Error(`Surge: no "${title} Leaderboard"`);
  const rows = html.slice(at, end).split('role="listitem"').slice(1).map((r) => {
    const brand = plainText(r.match(/head-rank-table-brand">([\s\S]*?)<\/div><\/div>/)?.[1] || ''), model = plainText(r.match(/head-rank-table-name"><div[^>]*>([\s\S]*?)<\/div>/)?.[1] || '');
    const score = n(r.match(/data-score=""[^>]*>([\d.]+)</)?.[1]), [, base, note] = model.match(/^(.*?)(?:\s*\(([^)]*)\))?$/);
    return { name: `${brand} ${model}`, fam: boardFam(base.toLowerCase().startsWith(brand.toLowerCase()) ? base : `${brand} ${base}`), effort: effortOf(String(note || '').replace(/reasoning|adaptive\//gi, '')), value: share(score) };
  });
  return { updated: null, rows: scoredRows(rows) };
}

// Zapier: its cost chart labels every configuration "Claude Opus 5.6 (Max): 63.0%, mastery 29.2% at $1.95 per task".
async function loadZapier() {
  const html = (await (await getPlain('https://zapier.com/benchmarks')).text()).replace(/&#x24;/g, '$').replace(/&amp;/g, '&').replace(/\u00ad|&shy;/g, '');
  const rows = new Map();
  for (const [, name, effort, score, cost] of html.matchAll(/aria-label="([^":]+?)(?: \((Minimal|Low|Medium|High|XHigh|Max|None)\))?: ([\d.]+)%, mastery [\d.]+% at \$([\d.]+) per task"/g))
    rows.set(`${name}|${effort}`, { name: effort ? `${name} (${effort})` : name, fam: boardFam(name.replace(/^(Claude \w+ \d+)\.0$/, '$1')), effort: effortOf(effort), value: +score / 100, cost: +cost });
  return { updated: null, rows: [...rows.values()] };
}

// ALE-Bench: Sakana AI publishes its results file for download. Scores are contest performance ratings, one attempt per problem.
async function loadAle() {
  const res = await getPlain('https://sakanaai.github.io/ALE-Bench-Leaderboard/data/results_summary.json');
  const tail = /-(no-thinking|minimal|low|medium|high|xhigh|max)$/;
  return {
    updated: day(res.headers.get('last-modified')),
    rows: scoredRows((await res.json()).map((m) => {
      const base = m.model_name.replace(tail, ''), effort = m.model_name.match(tail)?.[1]?.replace('no-thinking', 'none');
      return { name: m.model_name, fam: boardFam(base.replace(/^claude-(\d+(?:\.\d+)?)-(\w+)$/, 'claude-$2-$1')), effort: effortOf(effort), value: Math.round(m.overall_results.find((r) => r.num_self_refine === 1)?.performance?.all?.mean) };
    })),
  };
}

const SOURCES = [
  {
    key: 'weirdml', label: 'WeirdML v3', long: 'WeirdML v3 (agentic ML engineering; score ×100)', fmt: 'score', frac: true,
    url: 'https://htihle.github.io/weirdml.html', by: 'Håvard Tveit Ihle',
    async load() {
      const d = await (await get('https://htihle.github.io/assets/data/weirdml_v3.json')).json();
      return {
        updated: d.generated?.slice(0, 10),
        rows: d.models.map((m) => ({ name: m.name, fam: famOf(m.slug), effort: effortOf(m.reasoning_effort), value: m.score, lo: m.interval?.[0], hi: m.interval?.[1], cost: m.mean_api_cost_usd })),
      };
    },
  },
  {
    key: 'weirdml2', label: 'WeirdML v2', long: 'WeirdML v2 (17 unusual ML tasks; average accuracy)', fmt: 'pct', frac: true,
    url: 'https://htihle.github.io/weirdml_v2.html', by: 'Håvard Tveit Ihle',
    async load() {
      const rows = parseCsv(await (await get('https://htihle.github.io/data/weirdml_data.csv')).text());
      return {
        updated: await commitDate('htihle/htihle.github.io', 'data/weirdml_data.csv'),
        rows: rows.map((r) => {
          const [, fam, eff] = r.display_name.match(/^(.*?)\s*(?:\(([^)]*)\))?$/);
          return { name: r.display_name, fam: famOf(fam), effort: effortOf(eff), value: n(r.avg_acc), cost: n(r.cost_per_run_usd) };
        }).filter((r) => r.value != null),
      };
    },
  },
  {
    key: 'llmChess', label: 'LLM Chess (Elo)', long: 'LLM Chess Elo (maxim-saplin; games vs. random & Komodo Dragon)', fmt: 'elo',
    url: 'https://maxim-saplin.github.io/llm_chess/', by: 'Maxim Saplin',
    async load() {
      const base = 'https://raw.githubusercontent.com/maxim-saplin/llm_chess/main/data/';
      const [elo, meta] = await Promise.all(['elo_refined.csv', 'models_metadata.csv'].map(async (f) => parseCsv(await (await get(base + f)).text())));
      const info = new Map(meta.map((m) => [m.model, m]));
      return {
        updated: await commitDate('maxim-saplin/llm_chess', 'data/elo_refined.csv'),
        rows: elo.filter((r) => n(r.elo) != null).map((r) => {
          const m = info.get(r.Player);
          const suffix = r.Player.match(/-(minimal|low|medium|high|xhigh|max)$/)?.[1];
          const effort = m?.reasoning_status?.trim() === 'not_reasoning' ? 'non-reasoning' : effortOf(suffix) ?? effortOf(m?.reasoning_level);
          const fam = famOf(r.Player.replace(/-(minimal|low|medium|high|xhigh|max)$/, '').replace(/_adaptive-thinking|_thinking|-thinking$/, '').replace(/-non-reasoning$|-reasoning$/, ''));
          return { name: r.Player, fam, effort, value: n(r.elo), moe: n(r.elo_moe_95), cost: n(r.average_game_cost) };
        }),
      };
    },
  },
  {
    key: 'gameArena', label: 'Kaggle Game Arena chess', long: 'Kaggle Game Arena chess rating (Google DeepMind & Kaggle; text chess)', fmt: 'elo',
    url: 'https://www.kaggle.com/benchmarks/kaggle/chess-text', by: 'Google DeepMind, Google Cloud, Kaggle',
    load: () => loadKaggleArena('chess-text'),
  },
  {
    key: 'gameArenaWerewolf', label: 'Kaggle Game Arena Werewolf', long: 'Kaggle Game Arena Werewolf social deduction score (Google DeepMind & Kaggle)', fmt: 'score',
    url: 'https://www.kaggle.com/benchmarks/kaggle/werewolf', by: 'Google DeepMind, Google Cloud, Kaggle',
    load: () => loadKaggleArena('werewolf'),
  },
  {
    key: 'dubesorChess', label: 'dubesor chess (Elo)', long: 'dubesor.de LLM chess Elo (games between models; mixed modes)', fmt: 'elo',
    url: 'https://dubesor.de/chess/chess-leaderboard', by: 'dubesor',
    async load() {
      const d = await (await get('https://dubesor.de/chess/chess-data.json')).json();
      // The leaderboard's default "mixed modes" view: each model's Reasoning and Continuation Elo, weighted by games played.
      const byName = new Map();
      for (const r of Object.values(d.eloRatings)) {
        if (!r.mode || !Number.isFinite(r.elo)) continue;
        const name = r.name.replace(/\s*˟$/, '');
        const s = byName.get(name) || byName.set(name, { elo: 0, games: 0 }).get(name);
        s.elo += r.elo * r.games; s.games += r.games;
      }
      return {
        updated: d.lastUpdated?.slice(0, 10),
        rows: [...byName].filter(([, s]) => s.games >= 5).map(([name, s]) => ({ name, fam: famOf(name), effort: null, value: Math.round(s.elo / s.games), games: s.games })),
      };
    },
  },
  {
    key: 'arcAgi3', label: 'ARC-AGI-3', long: 'ARC-AGI-3 (interactive visual agent environments; semi-private set)', fmt: 'pct', frac: true,
    cost: { key: 'arcAgi3Cost', label: 'ARC-AGI-3 cost', long: 'ARC-AGI-3 run cost (USD)' },
    url: 'https://arcprize.org/leaderboard', by: 'ARC Prize Foundation',
    async load() {
      const [res, models] = await Promise.all([get('https://arcprize.org/media/data/evaluations.json'), get('https://arcprize.org/media/data/models.json').then((r) => r.json())]);
      const evals = await res.json(), info = new Map(models.map((m) => [m.id, m]));
      // Prefer the standard ARC Prize harness when a model has both standard and "-provider-adapter" runs.
      const byKey = new Map();
      for (const e of evals) {
        if (e.datasetId !== 'v3_Semi_Private' || e.display === false || !Number.isFinite(e.score)) continue;
        const m = info.get(e.modelId); if (!m || m.modelGroup === 'Human') continue;
        const cleanName = m.displayName.replace(/\s*-\s*Provider Adapter\b/i, '');
        const { fam, effort } = splitEffort(cleanName);
        const isAdapter = /provider-adapter/i.test(e.modelId) || /Provider Adapter/i.test(m.displayName);
        const k = `${fam}|${effort || ''}`;
        const prev = byKey.get(k);
        if (!prev || (prev.isAdapter && !isAdapter) || (prev.isAdapter === isAdapter && e.score > prev.value)) {
          byKey.set(k, { name: cleanName, fam, effort, value: e.score, cost: n(e.costPerTask ?? e.cost), isAdapter });
        }
      }
      return {
        updated: ymd(res.headers.get('last-modified')),
        rows: [...byKey.values()].map(({ isAdapter, ...r }) => r),
      };
    },
  },
  {
    key: 'arcAgi2', label: 'ARC-AGI-2', long: 'ARC-AGI-2 (novel visual puzzles; semi-private set)', fmt: 'pct', frac: true,
    cost: { key: 'arcAgi2Cost', label: 'ARC-AGI-2 cost per task', long: 'ARC-AGI-2 cost per task (USD)' },
    url: 'https://arcprize.org/leaderboard', by: 'ARC Prize Foundation',
    async load() {
      const [res, models] = await Promise.all([get('https://arcprize.org/media/data/evaluations.json'), get('https://arcprize.org/media/data/models.json').then((r) => r.json())]);
      const evals = await res.json(), info = new Map(models.map((m) => [m.id, m]));
      return {
        // The results carry no dates, so use the file's own.
        updated: ymd(res.headers.get('last-modified')),
        rows: evals.filter((e) => e.datasetId === 'v2_Semi_Private' && e.display !== false && Number.isFinite(e.score)).map((e) => {
          const m = info.get(e.modelId); if (!m || m.modelGroup === 'Human') return null;
          return { name: m.displayName, ...splitEffort(m.displayName), value: e.score, cost: n(e.costPerTask) };
        }).filter(Boolean),
      };
    },
  },
  {
    key: 'simpleBench', label: 'SimpleBench', long: 'SimpleBench (trick questions humans find easy)', fmt: 'pct', frac: true,
    url: 'https://simple-bench.com', by: 'SimpleBench',
    async load() {
      const js = await (await get('https://simple-bench.com/static/js/leaderboard-data.js')).text();
      const rows = [...js.matchAll(/model:\s*"([^"]+)",\s*score:\s*"([\d.]+)%"/g)].map(([, name, score]) => ({ name, ...splitEffort(name), value: +score / 100 }));
      return { updated: latest([...js.matchAll(/dateAdded:\s*"([\d-]+)"/g)].map((m) => m[1])), rows: rows.filter((r) => !/human/i.test(r.name)) };
    },
  },
  {
    key: 'lmarenaText', label: 'LMArena Text (Elo)', long: 'LMArena Text arena rating (human preference votes; style control)', fmt: 'elo',
    url: 'https://lmarena.ai/leaderboard/text', by: 'LMArena',
    load: () => loadLmArena('text_style_control'),
  },
  {
    key: 'lmarenaWebdev', label: 'LMArena WebDev (Elo)', long: 'LMArena WebDev arena rating (human preference on web app builds)', fmt: 'elo',
    url: 'https://lmarena.ai/leaderboard/webdev', by: 'LMArena',
    load: () => loadLmArena('webdev'),
  },
  {
    key: 'lmarenaVision', label: 'LMArena Vision (Elo)', long: 'LMArena Vision arena rating (multimodal human preference; style control)', fmt: 'elo',
    url: 'https://lmarena.ai/leaderboard/vision', by: 'LMArena',
    load: () => loadLmArena('vision_style_control'),
  },
  {
    key: 'lmarenaSearch', label: 'LMArena Search (Elo)', long: 'LMArena Search arena rating (web-grounded human preference; style control)', fmt: 'elo',
    url: 'https://lmarena.ai/leaderboard/search', by: 'LMArena',
    load: () => loadLmArena('search_style_control'),
  },
  {
    key: 'argoBench', group: 'Spreadsheets & data', label: 'Argo-Bench', long: 'Argo-Bench (linked company tables)', fmt: 'pct', frac: true,
    cost: { key: 'argoBenchCost', label: 'Argo-Bench cost per task', long: 'Cost per Argo-Bench question (USD)' },
    url: 'https://argo-bench.com', by: 'TextQL',
    load: loadArgo,
  },
  {
    key: 'valsExcel', group: 'Spreadsheets & data', label: 'Vals Excel Modeling', long: 'Vals Excel Modeling v1.1 (finance models)', fmt: 'pct', frac: true,
    cost: { key: 'valsExcelCost', label: 'Vals Excel Modeling cost per task', long: 'Cost per Vals Excel Modeling task (USD)' },
    url: 'https://www.vals.ai/benchmarks/emb-v1-1', by: 'Vals AI',
    load: () => loadVals('emb-v1-1', 'emb_v1_1'),
  },
  {
    key: 'spreadsheetBench2', group: 'Spreadsheets & data', label: 'SpreadsheetBench 2', long: 'SpreadsheetBench 2 Verified (real workbooks)', fmt: 'pct', frac: true,
    cost: { key: 'spreadsheetBench2Cost', label: 'SpreadsheetBench 2 cost per task', long: 'Cost per SpreadsheetBench 2 task (USD)' },
    url: 'https://spreadsheetbench.github.io/leaderboard/', by: 'Renmin University, Ant Group and Aptura AI',
    load: loadSpreadsheetBench2,
  },
  {
    key: 'gdpXlsx', group: 'Spreadsheets & data', label: 'GDP.xlsx', long: 'GDP.xlsx (questions across sheets)', fmt: 'pct', frac: true,
    url: 'https://surgehq.ai/benchmarks/gdp-xlsx', by: 'Surge AI',
    load: () => loadSurge('gdp-xlsx', 'GDP.xlsx'),
  },
  {
    key: 'zapierAutomation', group: 'Controls & automation', label: 'AutomationBench (Zapier)', long: 'AutomationBench 1.5, run by Zapier (right 5 times out of 5)', fmt: 'pct', frac: true,
    cost: { key: 'zapierAutomationCost', label: 'AutomationBench (Zapier) cost per task', long: 'Cost per AutomationBench task, run by Zapier (USD)' },
    url: 'https://zapier.com/benchmarks', by: 'Zapier',
    load: loadZapier,
  },
  {
    key: 'handbook', group: 'Controls & automation', label: 'HANDBOOK.md', long: 'HANDBOOK.md (following company rules)', fmt: 'pct', frac: true,
    url: 'https://surgehq.ai/benchmarks/handbook', by: 'Surge AI',
    load: () => loadSurge('handbook', 'HANDBOOK.md Agents'),
  },
  {
    key: 'dayjobAccounting', group: 'Controls & automation', label: 'DAYJOB: Accounting', long: 'DAYJOB: Accounting (audit and controls included)', fmt: 'pct', frac: true,
    url: 'https://surgehq.ai/benchmarks/dayjob-accounting', by: 'Surge AI',
    load: () => loadSurge('dayjob-accounting', 'DAYJOB: Accounting'),
  },
  {
    key: 'aleBench', group: 'Coding & terminal', label: 'ALE-Bench', long: 'ALE-Bench (optimisation contests)', fmt: 'elo',
    url: 'https://sakanaai.github.io/ALE-Bench-Leaderboard/', by: 'Sakana AI',
    load: loadAle,
  },
  {
    key: 'valsFinance', group: 'Work & documents', label: 'Vals Finance Agent', long: 'Vals Finance Agent v2.1 (company filings)', fmt: 'pct', frac: true,
    cost: { key: 'valsFinanceCost', label: 'Vals Finance Agent cost per task', long: 'Cost per Vals Finance Agent question (USD)' },
    url: 'https://www.vals.ai/benchmarks/fabv2-1', by: 'Vals AI',
    load: () => loadVals('fabv2-1', 'finance_agent_v2_1'),
  },
];

export async function scrapeExternal(file, log = () => {}) {
  let prev = {};
  try { prev = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^window\.EXT_DATA = /, '').replace(/;\s*$/, '')); } catch {}
  const prevBy = new Map((prev.sources || []).map((s) => [s.key, s]));
  const sources = [];
  for (const { load, ...meta } of SOURCES) {
    try {
      const { rows, updated } = await load();
      if (!rows.length) throw new Error('no rows');
      if (meta.group) boardLooksRight(meta, rows, prevBy.get(meta.key)?.rows);
      // No date this time (e.g. GitHub's API was busy): the previous one still holds if nothing changed.
      const old = prevBy.get(meta.key), same = old && JSON.stringify(old.rows) === JSON.stringify(rows);
      sources.push({ ...meta, fetchedAt: new Date().toISOString(), updated: updated || (same && old.updated) || null, rows });
      log(`${meta.label}: ${rows.length} rows`);
    } catch (err) {
      const old = prevBy.get(meta.key);
      if (old) sources.push({ ...old, ...meta, rows: old.rows, stale: true });
      log(`${meta.label}: FAILED (${err.message})${old ? ' — kept the previous copy' : ''}`);
    }
  }
  fs.writeFileSync(file, `window.EXT_DATA = ${JSON.stringify({ fetchedAt: new Date().toISOString(), sources })};\n`);
  return sources;
}
