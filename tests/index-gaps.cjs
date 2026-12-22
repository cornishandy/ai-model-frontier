// "Your index" keeps working when Artificial Analysis renames, replaces or withdraws a benchmark, and an empty chart says why. Run with
// PLAYWRIGHT_PATH pointing to playwright. All traffic is mocked; the committed data is reshaped so the top models look new.
const { chromium, webkit } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const root = path.join(__dirname, '..'), read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const ctx = { window: {}, console }; ctx.globalThis = ctx; vm.createContext(ctx);
for (const f of ['data/models.js', 'data/external.js', 'scoring.js', 'aa-data.js']) vm.runInContext(read(f), ctx);
const DATA = structuredClone(JSON.parse(JSON.stringify(ctx.window.AA_DATA))), EXT = ctx.window.EXT_DATA;
const top = ctx.FrontierScoring.frontierFor(DATA.models, DATA.scrapedAt).frontier, isNew = new Set(top.slice(0, 2).map((m) => m.family));
// Terminal-Bench 4.1 takes over from 4.0: everyone current has it, the new models only have it. CritPt v2 is gone for all.
DATA.dynamicBenchmarks = [...(DATA.dynamicBenchmarks || []), { key: 'terminalBench41', rawKey: 'terminalBench41', label: 'Terminal-Bench 4.1', long: 'Terminal-Bench 4.1', fmt: 'pct', frac: true, group: 'Coding & terminal' }];
const OLD_BOARDS = ['mmmuPro', 'healthbench', 'healthbenchPro', 'scicode', 'mlcr', 'harvey', 'aa3d', 'gdpPdf'];
for (const m of DATA.models) {
  if (!m.deprecated && m.terminalBench40 == null) m.terminalBench40 = 0.3;
  if (!m.deprecated) m.terminalBench41 = m.terminalBench40;
  m.critptV2 = null;
  if (isNew.has(m.family)) { m.terminalBench40 = null; for (const k of OLD_BOARDS) m[k] = null; }
}
DATA.v = ctx.AAData.VERSION;
// a newer copy of the data saved by the page's previous version, with AA's respelled fields
const respell = { frontierCode20: 'frontiercode20', automationBench: 'automationbenchPartialScore' };
const STALE = { ...DATA, v: 6, scrapedAt: new Date(Date.parse(DATA.scrapedAt) + 36e5).toISOString(), models: DATA.models.map((m) => { const o = { ...m }; for (const [k, raw] of Object.entries(respell)) { o[raw] = o[k]; delete o[k]; } return o; }) };
const selected = DATA.models.filter((m) => isNew.has(m.family) && m.intelligence > 0 && m.costPerTask > 0 && m.effort !== 'non-reasoning').map((m) => m.id);
assert.ok(selected.length > 2, 'the committed data has new models with several efforts');
const mix = { terminalBench40: 0.95, hleDiamond: 0.8, critptV2: 0.95, briefcase: 0.95 };
const base = { x: 'costPerTask', y: 'myIndex', price: 'api', selected, efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'default', 'minimal'], basis: 'aa', customWeights: mix, customCover: 1 };
const js = (name, o) => `window.${name} = ${JSON.stringify(o)};`;
async function open(browser, state, query = '', cached = null) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }), errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url()), file = path.join(root, url.pathname);
    if (url.hostname !== 'gaps.test' || !fs.existsSync(file)) return route.abort();
    const body = url.pathname === '/data/models.js' ? js('AA_DATA', DATA) : url.pathname === '/data/external.js' ? js('EXT_DATA', EXT) : fs.readFileSync(file, 'utf8');
    return route.fulfill({ contentType: url.pathname.endsWith('.html') ? 'text/html' : 'text/javascript', body });
  });
  await page.addInitScript((s) => localStorage.setItem('aa-charts:state:v2', s), JSON.stringify({ ...base, ...state }));
  if (cached) await page.addInitScript((s) => localStorage.setItem('aa-charts:data', s), JSON.stringify(cached));
  await page.goto('https://gaps.test/index.html?noAutoUpdate' + query); await page.waitForFunction(() => document.querySelector('.basisSel option'));
  return { page, errors };
}
const look = (page) => page.evaluate(() => {
  const svg = document.querySelector('svg#chart') || document.querySelector('#chart');
  const notes = [...document.querySelectorAll('#aaiiBlock .ii-label')].find((e) => e.textContent === 'Adjusted');
  return { dots: svg.querySelectorAll('circle').length, says: svg.querySelectorAll('circle').length ? '' : svg.textContent, adjusted: notes?.nextElementSibling.textContent || '', fill: document.querySelector('.basisFill').checked };
});
const pick = (page, v) => page.locator('.basisSel').first().selectOption(v);
async function check(type) {
  const browser = await type.launch();
  try {
    const { page, errors } = await open(browser, { basisFill: false });
    const all = (await look(page)).dots; assert.ok(all > 2, 'AA\'s own index draws the models');
    await pick(page, 'custom'); let r = await look(page);
    assert.equal(r.dots, all, 'a saved mix still draws every model after a benchmark in it is replaced and another is withdrawn');
    assert.match(r.adjusted, /CritPt v2 left out/); assert.match(r.adjusted, /Terminal-Bench 4\.1 instead of Terminal-Bench 4\.0/); assert.equal(r.fill, false);
    for (const v of ['A', 'B', 'C', 'listed']) { // too few results is a real answer, but the page has to say so
      await pick(page, v); r = await look(page); assert.ok(r.dots > 0 || /No benchmark qualifies|has results for 75%/.test(r.says), `${v} is blank without a reason: ${r.says}`); assert.equal(r.fill, false, 'your setting is left alone');
    }
    // the slider for a withdrawn benchmark doesn't claim a share, and a fit only uses what the index uses
    const mixPage = await open(browser, { basis: 'custom' }); const values = await mixPage.page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.mix-slider')].map((e) => [e.dataset.bench, e.querySelector('.mix-values').textContent])));
    assert.match(values.critptV2, /no scores now, not counted/); assert.equal(['terminalBench40', 'hleDiamond', 'briefcase'].reduce((a, k) => a + parseInt(values[k], 10), 0), 100);
    await mixPage.page.evaluate(() => { document.querySelector('#mixCard').open = true; const g = document.querySelector('#fitGrade'); g.value = 'any'; g.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('#fitRun').click(); });
    await mixPage.page.waitForFunction(() => !document.querySelector('#fitApply').disabled, null, { timeout: 30000 }); await mixPage.page.evaluate(() => document.querySelector('#fitApply').click());
    assert.equal((await look(mixPage.page)).adjusted, '', 'an applied fit needs no swaps, so it scores what the preview showed'); errors.push(...mixPage.errors);
    await page.close();
    const empty = await open(browser, { customWeights: {}, customCover: 0.75 });
    await pick(empty.page, 'custom'); assert.equal((await look(empty.page)).dots, all, 'an empty mix starts from AA\'s index');
    const gone = await open(browser, { basis: 'custom', customWeights: { critptV2: 1 } }); assert.match((await look(gone.page)).says, /No scores are published now for the benchmarks in your mix/); errors.push(...gone.errors);
    const stale = await open(browser, { basis: 'custom', customWeights: { frontierCode20: 1, automationBench: 1 }, customCover: 1 }, '', STALE); r = await look(stale.page); assert.equal(r.dots, all, 'data saved by the previous version is not used'); assert.equal(r.adjusted, ''); errors.push(...stale.errors);
    const none = DATA.models.filter((m) => m.intelligence == null && m.effort === 'high').slice(0, 2).map((m) => m.id);
    if (none.length) { const bare = await open(browser, { selected: none, basisFill: false }); assert.match((await look(bare.page)).says, /has an Intelligence Index score yet/); errors.push(...bare.errors); }
    const thin = await open(browser, { basis: 'C', basisFill: false, customWeights: {}, customCover: 0.75 }); await pick(thin.page, 'custom'); assert.equal((await look(thin.page)).dots, all, 'even when it was opened from a sparse index'); errors.push(...thin.errors);
    assert.deepEqual([...errors, ...empty.errors], []);
  } finally { await browser.close(); }
}
(async () => { await Promise.all([chromium, webkit].map(check)); console.log('PASS index gaps: renamed, replaced and withdrawn benchmarks, old saved data, fitter and sliders, empty mix, reasons for an empty chart (Chromium, WebKit)'); })().catch((e) => { console.error(e); process.exit(1); });
