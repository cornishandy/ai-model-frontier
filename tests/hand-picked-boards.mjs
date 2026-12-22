// The hand-picked boards' loaders (external.mjs), on small copies of what each site serves. No network: fetch is stubbed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const attr = (o) => JSON.stringify(o).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const island = (name, props) => `<astro-island component-url="/_astro/${name}.x.js" props="${attr(props)}" client="load"></astro-island>`;
// Astro writes every value as [0, value] and every list as [1, items]
const astro = (v) => Array.isArray(v) ? [1, v.map(astro)] : v && typeof v === 'object' ? [0, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, astro(x)]))] : [0, v];
const props = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, astro(v)]));
const valsPage = (id) => {
  const board = (extra) => ({ metadata: { benchmark_id: id, updated: '2026-12-21' }, tasks: { overall: {
    'anthropic/claude-opus-5-6': { accuracy: 76.5, stderr: 2.3, cost_per_test: 2.13, ...extra({ compute_effort: 'high', reasoning_effort: null }) },
    'anthropic/claude-opus-5-5': { accuracy: 75.8, stderr: 2.4, cost_per_test: 9.33, ...extra({ compute_effort: 'max', reasoning_effort: null }) },
    'x/lucky-1': { accuracy: 74.4, stderr: 2.3, cost_per_test: 4, ...extra({ reasoning_effort: 'high' }) },
    'openai/gpt-6.3-astra': { accuracy: 78.2, stderr: 2.4, cost_per_test: 5.03, ...extra({ reasoning_effort: 'max' }) } } } });
  const sweep = (model, label, rows) => rows.map(([effort, score, se, cost, main]) => ({ model, label, effort, score, se, cost_per_test: cost, is_default: !!main, benchmark: 'b' }));
  return island('ScatterGraph', props({ benchmarkView: board(() => ({})) })) + island('ReasoningEffortChart', props({ records: [
    ...sweep('anthropic/claude-opus-5-6', 'Claude Opus 5.6', [['low', 76.6, 2.3, 1.6], ['high', 76.5, 2.3, 2.13, true], ['max', 78.5, 2.2, 7.2]]), // the board's own run
    ...sweep('x/lucky-1', 'Lucky 1', [['low', 71, 3.4, 2], ['high', 74.4, 3.3, 3.5, true]]), // a subset that happens to score the same
    ...sweep('anthropic/claude-opus-5-5', 'Opus 5.5', [['low', 75.3, 3.2, 0.5], ['high', 77.3, 3.3, 1.6], ['max', 78.6, 3.3, 6.8, true]]) ] })) // easier subset
    + island('AnalysisBar', props({ benchmarkView: board((x) => x) }));
};
const surgeRow = (brand, model, score) => `<div role="listitem"><div class="head-rank-table-brand"><div class="txt">${brand}</div></div><div class="head-rank-table-name"><div class="txt">${model}</div></div><div data-score="" class="txt">${score}</div></div>`;
const surgePage = (title) => `<div class="t">${title} Leaderboard</div>${surgeRow('Claude', 'Fable 5.2 (Adaptive/Max)', '52.3')}${surgeRow('Gemini', '4 Neon (High reasoning)', '52.3')}${surgeRow('Muse', 'Wonder 1.0 (Max reasoning)', '30.6')}<h2>More benchmarks</h2>${surgeRow('Claude', 'Opus 5.5 (Adaptive/Max)', '99')}`;
const pages = {
  'argo-bench.com/': '<link rel="modulepreload" href="./_app/immutable/chunks/a.js"><link rel="modulepreload" href="./_app/immutable/chunks/b.js">',
  'argo-bench.com/_app/immutable/chunks/a.js': 'export const x=1',
  'argo-bench.com/_app/immutable/chunks/b.js': `const d="2026-12-22T12:02:23+00:00",m=JSON.parse('${JSON.stringify([
    { id: 'opus-5.6', name: 'Claude Opus 5.6', rungs: [{ effort: 'low', score: 62.9, cost: 1.45 }, { effort: 'xhigh', score: 68.9, cost: 3.04 }] },
    { id: 'deepseek-v4.1-flash-1017', name: 'DeepSeek V4.1 Flash 1017', rungs: [{ effort: 'xhigh', score: 31.3, cost: 0.24 }] }])}')`,
  'www.vals.ai/benchmarks/emb-v1-1': valsPage('emb_v1_1'), 'www.vals.ai/benchmarks/fabv2-1': valsPage('finance_agent_v2_1'),
  'spreadsheetbench.github.io/data/leaderboards.json': JSON.stringify([{ id: 'v2-verified', file: 'main.json' }]),
  'spreadsheetbench.github.io/data/main.json': JSON.stringify([{ model: 'Opus 5.5', scaffold: 'mini-swe-agent', effort: 'max', score: 63.56, cost_per_task: 5, date: '2026-12-02' }, { model: 'Opus 5.5', scaffold: 'Claude Code', effort: 'max', score: 64.37 }]),
  'surgehq.ai/benchmarks/gdp-xlsx': surgePage('GDP.xlsx'), 'surgehq.ai/benchmarks/handbook': surgePage('HANDBOOK.md Agents'), 'surgehq.ai/benchmarks/dayjob-accounting': surgePage('DAYJOB: Accounting'),
  'zapier.com/benchmarks': '<a aria-label="Claude Opus 5.6 (Max): 63.0%, mastery 29.2% at &#x24;1.95 per task"></a><a aria-label="Deep\u00adSeek V4.1 Flash (Max): 14.0%, mastery 3.0% at $0.10 per task"></a><a aria-label="Sort by cost"></a>',
  'sakanaai.github.io/ALE-Bench-Leaderboard/data/results_summary.json': JSON.stringify([['claude-4.6-opus-no-thinking', 1500.4], ['gpt-6.3-astra-max', 3372.4]].map(([model_name, mean]) => ({ model_name, overall_results: [{ num_self_refine: 16, performance: { all: { mean: 9 } } }, { num_self_refine: 1, performance: { all: { mean } } }] }))),
};
globalThis.fetch = async (url) => {
  const key = String(url).replace(/^https:\/\//, '');
  if (key.startsWith('datasets-server.huggingface.co')) return new Response('{"num_rows_total":0,"rows":[]}'); // the other sources just come back empty
  return Object.hasOwn(pages, key) ? new Response(pages[key], { headers: { 'last-modified': 'Tue, 22 Dec 2026 15:49:00 GMT' } }) : new Response('', { status: 404 });
};
const { scrapeExternal } = await import('../external.mjs');
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'boards-')), 'external.js');
const by = new Map((await scrapeExternal(file)).map((s) => [s.key, s]));
const rows = (k) => by.get(k).rows.map((r) => [r.fam, r.effort, +(r.value * (by.get(k).frac ? 100 : 1)).toFixed(2)]);

assert.deepEqual(rows('argoBench'), [['Claude Opus 5.6', 'low', 62.9], ['Claude Opus 5.6', 'xhigh', 68.9], ['DeepSeek V4.1 Flash 1017', 'max', 31.3]]);
assert.equal(by.get('argoBench').updated, '2026-12-22');
// A sweep on the whole test set is used in full; one on the easier subset is left out, keeping the main board's single row.
const vals = [['claude-opus-5-6', 'low', 76.6], ['claude-opus-5-6', 'high', 76.5], ['claude-opus-5-6', 'max', 78.5], ['claude-opus-5-5', 'max', 75.8], ['lucky-1', 'high', 74.4], ['gpt-6.3-astra', 'max', 78.2]];
assert.deepEqual(rows('valsExcel'), vals); assert.deepEqual(rows('valsFinance'), vals);
assert.deepEqual(rows('spreadsheetBench2'), [['claude Opus 5.5', 'max', 63.56]], 'one agent only');
for (const k of ['gdpXlsx', 'handbook', 'dayjobAccounting']) assert.deepEqual(rows(k), [['Claude Fable 5.2', 'max', 52.3], ['Gemini 4 Neon', 'high', 52.3], ['muse-wonder', 'max', 30.6]], `${k}: its own board, not the next one`);
assert.deepEqual(rows('zapierAutomation'), [['Claude Opus 5.6', 'max', 63], ['DeepSeek V4.1 Flash', 'max', 14]]);
assert.deepEqual(rows('aleBench'), [['claude-opus-4.6', 'non-reasoning', 1500], ['gpt-6.3-astra', 'max', 3372]]);
for (const s of by.values()) assert.ok(s.group, `${s.key} should be the only kind left`);

// A page that breaks keeps the last good copy: far fewer rows than before, or scores in the wrong units.
const good = [...by.values()].map((s) => s.key === 'handbook' ? { ...s, rows: Array.from({ length: 30 }, (_, i) => ({ name: `Model ${i}`, fam: `model-${i}`, effort: 'max', value: 0.4 })) } : s);
fs.writeFileSync(file, `window.EXT_DATA = ${JSON.stringify({ sources: good })};`);
pages['zapier.com/benchmarks'] = '<a aria-label="Claude Opus 5.6 (Max): 6300%, mastery 29.2% at $1.95 per task"></a>';
const again = new Map((await scrapeExternal(file)).map((s) => [s.key, s]));
assert.equal(again.get('handbook').rows.length, 30); assert.ok(again.get('handbook').stale);
assert.deepEqual(again.get('zapierAutomation').rows, by.get('zapierAutomation').rows); assert.ok(again.get('zapierAutomation').stale);
assert.ok(!again.get('gdpXlsx').stale);
// A renamed score field is no score (never 0%), and a date that isn't one is left out.
pages['argo-bench.com/_app/immutable/chunks/b.js'] = pages['argo-bench.com/_app/immutable/chunks/b.js'].replaceAll('"score"', '"result"');
pages['www.vals.ai/benchmarks/emb-v1-1'] = pages['www.vals.ai/benchmarks/emb-v1-1'].replace(/&quot;2026-12-21&quot;/g, '20261221');
const third = new Map((await scrapeExternal(file)).map((s) => [s.key, s]));
assert.deepEqual(third.get('argoBench').rows, by.get('argoBench').rows); assert.ok(third.get('argoBench').stale);
assert.ok(third.get('valsExcel').updated === null || typeof third.get('valsExcel').updated === 'string');

// Dated builds of one family stay apart on hand-picked boards; other sources match as they always did.
await import('../scoring.js');
const model = (family, name, deprecated, releaseDate) => ({ id: family, slug: family, family, familyName: 'X1 Flash', name, shortName: name, effort: 'max', effortLevel: 60, releaseDate, deprecated });
const models = () => [model('x1-flash', 'X1 Flash 1214 (Max)', false, '2026-12-14'), model('x1-flash-1017', 'X1 Flash 1017 (Max)', true, '2026-10-17'), model('x1-flash-0910', 'X1 Flash (Max)', true, '2026-09-10')];
const joined = (rows, group) => { const all = models(); globalThis.FrontierScoring.joinExternal(all, [{ key: 'b', ...(group ? { group } : {}), rows: rows.map(([fam, value]) => ({ name: fam, fam, effort: 'max', value })) }]); return all.map((m) => m['ext:b']); };
assert.deepEqual(joined([['X1 Flash 1017', 0.43], ['x1-flash-1214', 0.42], ['X1 Flash', 0.3]], 'Topic'), [0.42, 0.43, 0.3]);
assert.deepEqual(joined([['X1 Flash 1017', 0.43]], 'Topic'), [undefined, 0.43, undefined], 'an older build never stands in for the current one');
assert.deepEqual(joined([['X1 Flash 0801', 0.2]], 'Topic'), [undefined, undefined, undefined], 'nor does a build the app does not have');
assert.deepEqual(joined([['X1 Flash 1017', 0.43]]), [0.43, undefined, undefined]);
console.log(`PASS ${by.size} hand-picked boards: right board, right rows, right effort levels, one agent, no easier-subset scores`);
