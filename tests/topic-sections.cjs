// Topic sections in the axis lists. Run with PLAYWRIGHT_PATH pointing to playwright. All network traffic is mocked; the
// benchmarks are made up (one borrows argoBench's key for its description) around whichever models the committed data ranks top, so new data never breaks this.
const { chromium, webkit } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const root = path.join(__dirname, '..'), read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const ctx = { window: {}, console }; ctx.globalThis = ctx; vm.createContext(ctx);
for (const f of ['data/models.js', 'scoring.js']) vm.runInContext(read(f), ctx);
const DATA = ctx.window.AA_DATA, top = ctx.FrontierScoring.frontierFor(DATA.models, DATA.scrapedAt).frontier;
const version = (m) => m.familyName.match(/\d+\.\d+/)?.[0], lead = top[0], others = top.filter((m) => m !== lead && (!version(lead) || version(m) !== version(lead)));
const rows = (fams, efforts) => fams.flatMap((m) => efforts.map((effort, i) => ({ name: m.familyName, fam: m.family, effort, value: 0.5 + i / 20, cost: 1 + i })));
const board = (key, group, r, cost) => ({ key, ...(group ? { group } : {}), label: key, long: `${key} (made up)`, fmt: 'pct', frac: true, by: 'Nobody', url: 'https://example.com', updated: null, rows: r, ...(cost ? { cost: { key: key + 'Cost', label: key + ' cost', long: 'Cost of ' + key } } : {}) });
const X = 'Spreadsheets & data', C = 'Controls & automation';
const EXT = { sources: [
  board('waits', X, rows(others.slice(0, 2), ['high']), true), board('single', X, rows(top, ['high'])), board('everyone', X, rows(top, ['low', 'high', 'max']), true), board('argoBench', X, [...rows([lead], ['low', 'high']), ...rows(others, ['high'])]),
  board('controls', C, rows(top, ['low', 'high'])), board('picked', 'Work & documents', rows(others.slice(0, 1), ['high'])), board('plain', null, rows(others.slice(0, 1), ['high'])),
] };
const js = (name, o) => `window.${name} = ${JSON.stringify(o)};`;
const later = { ...DATA, scrapedAt: new Date(Date.parse(DATA.scrapedAt) + 60 * 864e5).toISOString() }; // past every release's 14-day grace
const newLeader = { ...later, models: [{ ...lead, id: 'brand-new', slug: 'brand-new', family: 'brand-new-9', familyName: 'Brand New 9', name: 'Brand New 9', shortName: 'Brand New 9', intelligence: 99, releaseDate: later.scrapedAt.slice(0, 10) }, ...later.models] };
async function open(browser, { data = later, phone } = {}) {
  const page = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: browser.browserType().name() !== 'firefox' } : { viewport: { width: 1280, height: 900 } });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url()), file = path.join(root, url.pathname);
    if (url.hostname !== 'sections.test' || !fs.existsSync(file)) return route.abort();
    const body = url.pathname === '/data/models.js' ? js('AA_DATA', data) : url.pathname === '/data/external.js' ? js('EXT_DATA', EXT) : fs.readFileSync(file, 'utf8');
    return route.fulfill({ contentType: url.pathname.endsWith('.html') ? 'text/html' : 'text/javascript', body });
  });
  await page.goto('https://sections.test/index.html?noAutoUpdate'); await page.click('#ySel');
  return { page, errors };
}
const section = (page, name) => page.evaluate((name) => {
  const head = [...document.querySelectorAll('#menuList .mh')].find((h) => h.textContent.startsWith(name)), out = {};
  for (let r = head?.nextElementSibling; r?.classList.contains('mi'); r = r.nextElementSibling) out[r.dataset.k.replace('ext:', '')] = { note: r.querySelector('.mi-meta').textContent, grey: r.classList.contains('inactive'), date: r.querySelector('.mi-date').textContent, desc: r.querySelector('.mi-desc')?.innerText };
  return out;
}, name);
const listed = (page) => page.$$eval('#menuList .mi', (r) => r.map((x) => x.dataset.k));
async function check(type) {
  const browser = await type.launch();
  try {
    const { page, errors } = await open(browser);
    const s = await section(page, X), short = (m) => m.familyName.replace(/^Claude /, ''), gone = version(lead) || short(lead);
    assert.deepEqual(Object.keys(s).filter((k) => k !== 'atlasFinance'), ['everyone', 'argoBench', 'single', 'waits'], 'comparable first, waiting last, nothing hidden');
    assert.equal(s.everyone.note, `all top ${top.length}`); assert.equal(s.single.note, '1 effort each'); assert.match(s.waits.note, new RegExp(`^1 effort, no .*${gone.replace('.', '\\.')}`));
    assert.ok(short(lead).includes(s.argoBench.note), 'names the one model with several levels'); assert.deepEqual([s.everyone.grey, s.single.grey, s.waits.grey], [false, false, true]);
    assert.ok(s.waits.date, 'a source with no date shows its newest model');
    assert.deepEqual(Object.keys(await section(page, C)), ['controls']);
    const all = await listed(page); assert.ok(all.includes('ext:picked'), 'a pick in another section stays listed'); assert.ok(!all.includes('ext:plain'), 'others still follow Active only');
    await page.hover('.mi[data-k="ext:argoBench"]'); assert.deepEqual(await page.$$eval('#mtip .cov-table tr:first-child b.on', (b) => b.map((x) => x.textContent)), ['L', 'H'], 'hover card gives the levels');
    await page.fill('#menuSearch', 'excel'); const found = await listed(page); assert.ok(['waits', 'single', 'argoBench', 'everyone'].every((k) => found.includes('ext:' + k)), 'searching "excel" finds the whole section'); await page.fill('#menuSearch', '');
    await page.click('.mi[data-k="ext:waits"]'); await page.click('#xSel');
    const costs = (await listed(page)).filter((k) => /Cost$/.test(k) && k.startsWith('ext:')); assert.deepEqual(costs, ['ext:waitsCost'], 'only the charted benchmark offers its own cost, even a waiting one');
    // a ready-made average keeps to the general benchmarks: topic boards join only when you tick them
    await page.keyboard.press('Escape'); await page.click('#ySel'); await page.click('#menuTabs [data-v="avg"]'); await page.selectOption('#avgFrom', 'C');
    const ticked = () => page.$$eval('#menuList .mi[aria-checked="true"]', (r) => r.map((x) => x.dataset.k)); assert.ok(!(await ticked()).some((k) => ['ext:everyone', 'ext:controls', 'ext:picked'].includes(k)), 'topic boards do not join by themselves');
    await page.click('#menuList .mi[data-k="ext:everyone"]'); assert.ok((await ticked()).includes('ext:everyone'), 'but you can tick one');
    assert.deepEqual(errors, []); await page.close();
    const fresh = await open(browser, { data: newLeader }); assert.equal((await section(fresh.page, X)).argoBench.grey, false, 'an untested new number one leaves the section as it was'); assert.deepEqual(fresh.errors, []); await fresh.page.close();
    const phone = await open(browser, { phone: true }); assert.match((await section(phone.page, X)).argoBench.desc, /: low, high$/, 'phones list the levels under the name'); assert.deepEqual(phone.errors, []);
    console.log(type.name(), 'topic sections passed');
  } finally { await browser.close(); }
}
(async () => { await Promise.all([chromium, webkit].map(check)); })().catch((e) => { console.error(e); process.exitCode = 1; });
