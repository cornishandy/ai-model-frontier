// "Your usage": the ages in the status line keep counting while the card stays open, and it asks whether the collector is still
// running only when GitHub's own copy was over a day old at the last check. Sample numbers, a random key and a pretend GitHub.
const { assert, open, run, base, root } = require('./helpers/average-page.cjs');
const crypto = require('node:crypto'), path = require('node:path');
const MIN = 60e3, H = 60 * MIN, T0 = Date.parse('2026-12-23T14:00:00Z'), gist = 'a'.repeat(32), key = crypto.randomBytes(32), collector = /is the collector still running/;
const usage = Promise.all([import(path.join(root, 'usage/collect.mjs')), import(path.join(root, 'usage/test-fixture.mjs'))]);
// The open card, its clock at T0. hub.at: when GitHub's copy was made. hub.down: no connection. hub.asks: how often it was asked
async function card(browser, at) {
  const [{ encryptPayload }, { browserPayload }] = await usage, hub = { at, down: false, asks: 0 };
  const d = await open(browser, base, { before: async (context) => {
    await context.clock.install({ time: T0 });
    await context.route(`https://api.github.com/gists/${gist}`, (route) => {
      hub.asks++; if (hub.down) return route.abort();
      const content = JSON.stringify(encryptPayload({ ...browserPayload(), generatedAt: new Date(hub.at).toISOString() }, key));
      return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ files: { 'aimf-usage.json': { content } } }) });
    });
    await context.addInitScript((cred) => localStorage.setItem('aa-charts:usage', cred), JSON.stringify({ gist, key: key.toString('base64url') }));
  } });
  const { page } = d, ready = () => page.waitForFunction(() => /Numbers as of/.test(document.querySelector('#usageStatus').textContent) && !document.querySelector('#usageRefresh').disabled);
  await d.hit('#usageCard > summary'); await ready();
  return Object.assign(d, {
    hub, line: async () => (await d.text('#usageStatus')).replace(/\s+/g, ' '), refresh: async () => { await d.hit('#usageRefresh'); await ready(); },
    // back to a tab whose timers were stopped meanwhile: only the clock moves
    back: async (t) => { await page.clock.setSystemTime(t); await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); },
    done: async () => { assert.deepEqual(d.errors, []); await d.close(); },
  });
}
async function counting(browser) {
  const d = await card(browser, T0 - 26 * MIN);
  assert.match(await d.line(), /\(26 min ago\).*checked just now/); const asks = d.hub.asks;
  await d.page.focus('#usageGapBtn'); await d.page.clock.fastForward(40 * MIN);
  assert.match(await d.line(), /\(1 h ago\).*checked 40 min ago/, 'the ages count while the card is in view');
  assert.equal(await d.page.evaluate(() => document.activeElement.id), 'usageGapBtn', 'and nothing else in the line is redrawn');
  assert.equal(d.hub.asks, asks, 'without asking GitHub again');
  await d.page.clock.fastForward(60 * MIN); assert.match(await d.line(), /\(2 h ago\).*checked 2 h ago/, 'and they go on counting'); await d.done();
}
async function daysLater(browser) {
  const d = await card(browser, T0 - 26 * MIN), later = T0 + 72 * H;
  await d.back(later);
  assert.match(await d.line(), /\(3 days ago\).*checked 3 days ago/, 'back at the tab, the ages are right at once');
  assert.doesNotMatch(await d.line(), collector, 'the page hasn\'t looked since, so it doesn\'t blame the collector');
  await d.refresh(); assert.match(await d.line(), /\(3 days ago\) — over a day old: is the collector still running on the Mac\?.*checked just now/, 'GitHub\'s own copy is old: now it asks');
  d.hub.at = later - 5 * MIN; await d.refresh();
  assert.match(await d.line(), /\(5 min ago\).*checked just now/); assert.doesNotMatch(await d.line(), collector); await d.done();
}
async function midRefresh(browser) { // the card is redrawn while new numbers are being unpacked
  const d = await card(browser, T0 - 26 * MIN), later = T0 + 30 * H, { page } = d;
  await d.back(later); d.hub.at = later - 5 * MIN;
  await page.evaluate(() => { const real = SubtleCrypto.prototype.decrypt, wait = new Promise((go) => { window.unpack = go; }); SubtleCrypto.prototype.decrypt = async function (...a) { window.held = true; await wait; return real.apply(this, a); }; });
  await d.hit('#usageRefresh'); await page.waitForFunction(() => window.held);
  await page.evaluate(() => { const el = document.documentElement; el.dataset.theme = el.dataset.theme === 'dark' ? 'light' : 'dark'; });
  assert.match(await d.line(), /^Checking GitHub….*\(30 h ago\).*checked 30 h ago/, 'the old numbers keep their own check'); assert.doesNotMatch(await d.line(), collector);
  await page.evaluate(() => window.unpack()); await page.waitForFunction(() => !document.querySelector('#usageRefresh').disabled);
  assert.match(await d.line(), /\(5 min ago\).*checked just now/); await d.done();
}
async function noCheckTime(browser) { // a damaged saved copy, and no connection: the reason, never "NaN days ago"
  const d = await card(browser, T0 - 26 * MIN), { page } = d; d.hub.down = true;
  await page.evaluate(() => { const k = 'aa-charts:usage-cache', c = JSON.parse(localStorage.getItem(k)); delete c.checked; localStorage.setItem(k, JSON.stringify(c)); });
  await d.hit('#usageRefresh'); await page.waitForFunction(() => !document.querySelector('#usageRefresh').disabled);
  assert.doesNotMatch(await d.line(), /NaN|undefined|copy from/); assert.match(await d.line(), /^Couldn't/); await d.done();
}
async function offline(browser) {
  const d = await card(browser, T0 - 26 * MIN); d.hub.down = true;
  await d.back(T0 + 5 * H); await d.refresh();
  assert.match(await d.line(), /checked 5 h ago.*Showing this device's copy from 5 h ago\./);
  await d.page.clock.fastForward(30 * H);
  assert.match(await d.line(), /checked 35 h ago.*Showing this device's copy from 35 h ago\./, 'both count together');
  assert.doesNotMatch(await d.line(), collector, 'no connection is not the collector\'s fault'); await d.done();
}
run([counting, daysLater, midRefresh, noCheckTime, offline], 'the usage card\'s ages keep counting');
