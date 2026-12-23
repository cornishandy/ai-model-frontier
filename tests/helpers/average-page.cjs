// The page with planted scores, for the tests of averages, groups and saved sets. Run them with PLAYWRIGHT_PATH pointing to playwright.
// All traffic is mocked; the scores are planted on the committed data.
const { chromium, webkit } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const root = path.join(__dirname, '../..'), read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const ctx = { window: {}, console }; ctx.globalThis = ctx; vm.createContext(ctx);
for (const f of ['data/models.js', 'data/external.js', 'scoring.js', 'aa-data.js']) vm.runInContext(read(f), ctx);
const DATA = structuredClone(JSON.parse(JSON.stringify(ctx.window.AA_DATA))), EXT = structuredClone(JSON.parse(JSON.stringify(ctx.window.EXT_DATA)));
DATA.v = ctx.AAData.VERSION;
// Two current model lines with an index and a cost at several efforts: the dots of this test
const live = DATA.models.filter((m) => !m.deprecated && m.intelligence > 0 && m.costPerTask > 0), byFam = new Map();
for (const m of live) if (['medium', 'high', 'xhigh'].includes(m.effort)) byFam.set(m.family, [...(byFam.get(m.family) || []), m]);
const fams = [...byFam].filter(([, v]) => v.length === 3).sort((a, b) => Math.max(...b[1].map((m) => m.intelligence)) - Math.max(...a[1].map((m) => m.intelligence))).slice(0, 2);
assert.equal(fams.length, 2, 'the committed data has two lines with medium, high and xhigh'); const dots = fams.flatMap(([, v]) => v), ids = dots.map((m) => m.id);
const rank = [...live.reduce((o, m) => o.set(m.family, Math.max(o.get(m.family) || 0, m.intelligence)), new Map())].sort((a, b) => b[1] - a[1]).map(([f]) => f), weak = live.find((m) => m.family === rank[20]);
assert.ok(weak, 'and a model well outside the top 15');
// itBench: a score at two of each line's three efforts, so the third is estimated. hleDiamond and briefcase: a score for every dot. gdpPdf: none for the second line. mlcr: a score but no cost. harvey: odd.
for (const m of DATA.models) for (const k of ['hleDiamond', 'gdpPdf', 'mlcr', 'harvey', 'itBench']) m[k] = null;
dots.forEach((m, i) => { m.hleDiamond = 0.5 + i / 100; m.briefcase = 1500 + i; m.mlcr = 0.4; m.harvey = 0.2; if (i < 3) m.gdpPdf = 0.3; if (i % 3 < 2) m.itBench = 0.4; m.evals = { ...m.evals, hleDiamond: [0.5 + i, 1], briefcase: [8 + i, 1] }; });
weak.harvey = 0.9;
DATA.models.find((m) => !m.deprecated && !ids.includes(m.id) && m !== weak && m.effort === 'low').effort = 'persistent'; // an effort level the page doesn't know by itself
// the other leading models have taken them too, so none of these counts as old
for (const m of live.filter((m) => rank.indexOf(m.family) < 10 && !ids.includes(m.id))) Object.assign(m, { hleDiamond: 0.4, mlcr: 0.3, harvey: 0.1, ...(m.family === fams[1][0] ? {} : { gdpPdf: 0.2 }) });
for (const s of EXT.sources) if (s.key === 'argoBench') s.rows = dots.map((m, i) => ({ name: m.familyName, fam: m.familyName, effort: m.effort, value: 0.6, cost: 2 + i })).concat({ name: dots[0].familyName, fam: dots[0].familyName, effort: 'minimal', value: 0.3, cost: 1 });
// arcAgi3: publishes what a whole run costs. valsExcel: only the first two dots took it. zapierAutomation: the last dot has a score but no cost.
const outside = (key, row) => { const s = EXT.sources.find((x) => x.key === key); assert.ok(s?.cost, key); s.rows = s.rows.filter((r) => !fams.some(([f]) => dots.some((m) => m.family === f && [r.fam, r.name].includes(m.familyName)))).concat(dots.map((m, i) => ({ name: m.familyName, fam: m.familyName, effort: m.effort, ...row(i) })).filter((r) => r.value != null)); };
outside('arcAgi3', (i) => ({ value: 0.3, cost: 5000 + i })); outside('valsExcel', (i) => ({ value: i < 2 ? 0.5 : null, cost: 4 })); outside('zapierAutomation', (i) => ({ value: 0.4, cost: i === 5 ? null : 1 + i }));
const argoCost = EXT.sources.some((s) => s.key === 'argoBench' && s.cost);
const js = (name, o) => `window.${name} = ${JSON.stringify(o)};`;
const hook = 'window.__avg = { S, METRICS, BY_ID, ODD, snapshot, applySet, get points() { return lastPoints; }, get keys() { return BASIS_KEYS; }, sets: () => sets, answered: 0 }; document.querySelector("#askBox").addEventListener("close", () => { __avg.answered++; });\n';
const base = { x: 'costPerTask', y: 'intelligence', price: 'api', selected: ids, efforts: ['medium', 'high', 'xhigh'], hideOlder: false, basis: 'aa' };
async function open(browser, state = base, { phone = false, sets = {}, query = '', before, data = () => DATA } = {}) {
  const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 900 } }), page = await context.newPage(), errors = []; page.setDefaultTimeout(20000); page.on('pageerror', (e) => errors.push(e.message));
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url()), file = path.join(root, url.pathname);
    if (url.hostname !== 'avg.test' || !fs.existsSync(file)) return route.abort();
    const body = url.pathname === '/data/models.js' ? js('AA_DATA', data()) : url.pathname === '/data/external.js' ? js('EXT_DATA', EXT) : url.pathname === '/index.html' ? read('index.html').replace('  // ---------- boot ----------', hook + '  // ---------- boot ----------') : fs.readFileSync(file, 'utf8');
    return route.fulfill({ contentType: url.pathname.endsWith('.html') ? 'text/html' : 'text/javascript', body });
  });
  if (before) await before(context);
  if (state) await context.addInitScript(([s, sets]) => { if (!localStorage.getItem('aa-charts:state:v2')) { localStorage.setItem('aa-charts:state:v2', s); localStorage.setItem('aa-charts:sets', sets); } }, [JSON.stringify(state), JSON.stringify(sets)]);
  await page.goto('https://avg.test/index.html?noAutoUpdate' + query); await page.waitForFunction(() => window.__avg && document.querySelector('#ySel .pk-label'));
  const hit = (s) => phone ? page.tap(s) : page.click(s), text = (s) => page.locator(s).innerText(), row = (k) => `#menuList .mi[data-k="${k}"]`;
  return {
    page, errors, hit, text, row, close: () => context.close(),
    y: () => text('#ySel .pk-label'), x: async () => (await text('#xSel')).replace(/\s+/g, ' ').trim(),
    axes: () => page.evaluate(() => [__avg.S.x, __avg.S.y, __avg.S.costAuto]), drawn: () => page.evaluate(() => __avg.points.length),
    weights: () => page.evaluate(() => ({ ...__avg.S.customWeights })), ticked: () => page.$$eval('#menuList .mi[aria-checked="true"]', (r) => r.map((x) => x.dataset.k)),
    chart: async (k) => { await hit('#ySel'); if (await page.locator('#menuTabs [data-v="one"]').getAttribute('aria-pressed') !== 'true') await hit('#menuTabs [data-v="one"]'); await page.fill('#menuSearch', await page.evaluate((k) => __avg.METRICS[k].label, k)); await hit(row(k)); },
    average: async (...keys) => { await hit('#ySel'); await hit('#menuTabs [data-v="avg"]'); await page.selectOption('#avgFrom', 'none'); for (const k of keys) await hit(row(k)); await hit('#avgDone'); },
  };
}
// One pretend GitHub copy that several devices read and write, as the private gist does. A device can lose its connection.
function cloud(sets) {
  const c = { sets: structuredClone(sets), writes: 0 };
  c.device = async (browser, { token = true, set = 'mine', phone = false, down = false } = {}) => { // down: no connection when it first opens
    const link = { down: false, hold: null, asks: 0 }; link.down = down; // hold: a promise that answers wait for, as they were when asked. asks: how many requests came in
    const d = await open(browser, null, { phone, before: async (context) => {
      await context.route('https://api.github.com/gists/**', async (route) => {
        const r = route.request(); link.asks++; if (link.down) return route.abort();
        if (c.limited && !r.headers().authorization) return route.fulfill({ status: 403, contentType: 'application/json', body: '{"message":"API rate limit exceeded"}' });
        if (r.method() === 'PATCH') { const was = c.sets; c.writes++; c.sets = JSON.parse(JSON.parse(r.postData()).files['aa-charts-sync.json'].content).sets; c.wrote?.(was, c.sets); }
        link.read = structuredClone(c.sets); // what this device last saw there
        const body = JSON.stringify({ files: { 'aa-charts-sync.json': { content: JSON.stringify({ version: 2, sets: c.sets }) } } }); await link.hold;
        return route.fulfill({ contentType: 'application/json', body }).catch(() => {}); // the page can be gone by now
      });
      if (token) await context.addInitScript(() => localStorage.setItem('aa-charts:gh-token', 'test'));
    } });
    const { page } = d, still = () => page.waitForFunction(() => window.__avg && (document.querySelector('#askBox').open || (!/ing…$/.test(document.querySelector('#saveWord').textContent) && !/Checking|Sending/.test(document.querySelector('#syncStatus').textContent)))).then(() => page.waitForTimeout(40));
    Object.assign(d, {
      link, still, word: () => d.text('#saveWord'), dot: () => page.getAttribute('#setUpdate', 'data-due'), sets: () => page.evaluate(() => __avg.sets()),
      name: () => page.evaluate(() => document.querySelector('#setSelect').selectedOptions[0].textContent),
      save: async () => { await d.hit('#setUpdate'); await still(); }, syncNow: async () => { await d.hit('#setMore'); await d.hit('#syncNow'); await still(); },
      again: async () => { await page.reload(); await page.waitForFunction(() => window.__avg && document.querySelector('#ySel .pk-label')); await still(); },
      asked: async () => await page.evaluate(() => document.querySelector('#askBox').open) ? d.text('#askText') : '',
      answer: async (v) => { const n = await page.evaluate(() => __avg.answered); if (v) await d.hit(v === 'mine' ? '#askMine' : '#askTheirs'); else await page.keyboard.press('Escape'); await page.waitForFunction((n) => __avg.answered > n, n); await page.waitForTimeout(40); await still(); }, // what follows, maybe the next question, starts once it has closed
      drop: async () => { await d.hit('#setMore'); await d.hit('#setDelete'); await d.answer('mine'); },
    });
    if (down) link.down = false; await still(); if (set) await page.selectOption('#setSelect', set); return d;
  };
  return c;
}
// Every scenario in both engines, three at a time: a busy machine makes clicks time out. Names on the command line run just those.
function run(jobs, says) {
  const only = process.argv.slice(2), chosen = jobs.filter((job) => !only.length || only.includes(job.name));
  const check = async (type) => {
    const browser = await type.launch(), queue = [...chosen];
    try { await Promise.all(Array.from({ length: 3 }, async () => { for (let job; (job = queue.shift());) await job(browser); })); console.log(`PASS ${type.name()}: ${only.length ? `${only.join(', ')} only` : says}`); }
    finally { await browser.close(); }
  };
  Promise.all([chromium, webkit].map(check)).catch((e) => { console.error(e); process.exit(1); });
}
module.exports = { assert, open, cloud, run, base, ids, dots, fams, DATA, EXT, argoCost, root };
