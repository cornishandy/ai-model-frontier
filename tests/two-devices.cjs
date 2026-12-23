// Two devices using the real page at random: editing, saving, replacing a group, Undo, deleting, importing older files, losing the
// connection, a slow one, sleeping in the middle of saving, reloading, answering a question late, never or while the other device goes on. Every saved change carries a mark of its
// own (a pinned id in a set, a ticked benchmark in a group), so a mark that vanishes without a decision about it is a lost change.
// Run with PLAYWRIGHT_PATH pointing to playwright. To look further: SEEDS=1-40 STEPS=150, and WK=1 for Safari's engine.
const { assert, cloud, base } = require('./helpers/average-page.cjs'), pw = require(process.env.PLAYWRIGHT_PATH);
const G = 'Benchmarks: Office', recipe = { basis: 'custom', customWeights: { briefcase: 1, hleDiamond: 1 }, customCover: 0.75, basisFill: true }, STEPS = +(process.env.STEPS || 90), [first, last] = (process.env.SEEDS || '1-6').split('-').map(Number);
const marks = (name, set) => !set ? [] : name === G ? Object.keys(set.customWeights || {}) : (set.pinned || []).filter((id) => /^mark/.test(id));
const inQuestion = (q) => [...q.matchAll(/(the group )?“([^”]+)”/gi)].map(([, group, name]) => group ? 'Benchmarks: ' + name : name);
async function play(browser, seed) {
  const log = []; try { return await steps(browser, seed, log); } catch (e) { throw /^seed/.test(e.message) ? e : new Error(`seed ${seed}: ${e.message.split('\n')[0]}\n  ${log.slice(-20).join('\n  ')}\n${e.stack.split('\n').filter((l) => l.includes('two-devices')).slice(0, 3).join('\n')}`); }
}
async function steps(browser, seed, log) {
  let state = seed * 7919 + 13; const rnd = () => (state = (state * 48271) % 2147483647) / 2147483647, any = (list) => list[Math.floor(rnd() * list.length)], settled = {}, files = []; let serial = 0;
  const github = cloud({ mine: { ...base, ...recipe, y: 'myIndex' }, other: { ...base, y: 'briefcase' }, [G]: recipe }), devices = [await github.device(browser), await github.device(browser)];
  if (seed % 3 === 0) { // the second one is new, and its first look at the shared copy fails
    await devices[1].close(); devices[1] = await github.device(browser, { set: '', down: true }); devices[1].link.down = true; }
  const settle = (name, set) => { settled[name] ??= new Set(); for (const m of marks(name, set)) settled[name].add(m); }, fail = (what) => { throw new Error(`seed ${seed}: ${what}\n  ${log.slice(-30).join('\n  ')}`); };
  const lost = (was, now) => Object.keys(was).flatMap((n) => { const kept = new Set(marks(n, now[n])); return marks(n, was[n]).filter((m) => !kept.has(m) && !settled[n]?.has(m)).map((m) => `${m} of ${n}`); });
  let broken = ''; github.wrote = (was, now) => { files.push(structuredClone(was)); if (files.length > 12) files.shift(); const gone = lost(was, now); if (gone.length) broken ||= `the shared copy lost ${gone.join(', ')} without a question`; };
  devices.forEach((d, i) => { d.tag = 'AB'[i]; d.page.on('dialog', async (q) => {
    d.boxes = (d.boxes || 0) + 1;
    if (q.type() === 'prompt') return rnd() < 0.15 ? (log.push(`   ${d.tag} leaves it unnamed`), q.dismiss()) : q.accept(d.newName); if (q.type() !== 'confirm') return q.accept();
    const yes = rnd() < 0.5; log.push(`   ${d.tag} "${q.message()}" ${yes ? 'yes' : 'no'}`); const [, n] = q.message().match(/^Overwrite "(.*)"\?$/); if (yes) for (const set of [d.was[n], d.link.read?.[n]]) settle(n, set); return yes ? q.accept() : q.dismiss();
  }); });
  // after one of the browser's own boxes the page waits a moment before it goes on
  const boxesDone = async (d) => { while (d.boxes) { d.boxes = 0; await d.page.waitForTimeout(90); } };
  const quiet = (d) => boxesDone(d).then(() => d.page.waitForFunction(() => window.__avg && (document.querySelector('#askBox').open || (!/ing…$/.test(document.querySelector('#saveWord').textContent) && !/Checking|Sending/.test(document.querySelector('#syncStatus').textContent))))).then(() => d.page.waitForTimeout(12));
  const press = (d, s) => d.page.evaluate((s) => { const e = document.querySelector(s); if (!e || e.disabled || e.hidden || !e.getClientRects().length) return false; e.click(); return true; }, s), menu = (d, s) => press(d, '#setMore').then(() => press(d, s));
  const average = (d) => d.page.evaluate(() => { const $ = (s) => document.querySelector(s); if ($('#menu').hidden) $('#ySel').click(); if ($('#menuTabs [data-v="avg"]').getAttribute('aria-pressed') !== 'true') $('#menuTabs [data-v="avg"]').click(); });
  const pending = async (d) => { // Save, with the answer still on its way
    let go; d.link.hold = new Promise((r) => { go = r; }); const n = d.link.asks; await does.save(d); for (let i = 0; i < 40 && d.link.asks === n; i++) await d.page.waitForTimeout(5); return () => { d.link.hold = null; go(); };
  };
  const does = {
    edit: (d) => { const m = `mark${++serial}`; log.push(`   ${m}`); return d.page.evaluate((m) => { __avg.S.pinned.add(m); document.querySelector('#xScale button[aria-pressed="false"]:not(:disabled), #xScale button:not(.on):not(:disabled)').click(); }, m); },
    save: async (d) => { d.newName = any(['mine', 'other', 'third']); await press(d, '#setUpdate'); },
    replace: async (d) => { await average(d); const n = await d.page.evaluate((r) => { const $ = (s) => document.querySelector(s), rows = [...document.querySelectorAll('#menuList .mi[aria-checked="false"]')], row = rows[Math.floor(r * rows.length)]; row?.click(); if (!$('#groupNew').getClientRects().length) return ''; $('#groupNew').click(); $('#groupName').value = 'Office'; $('#groupName').dispatchEvent(new Event('input')); const says = $('#groupSave').textContent; $('#groupForm').requestSubmit(); return `${says} with ${row?.dataset.k}`; }, rnd()); log.push(`   ${n || 'nothing to name'}`); if (n) { settle(G, d.was[G]); d.added = marks(G, await d.sets().then((s) => s[G])).filter((m) => !marks(G, d.was[G]).includes(m)); } },
    undo: async (d) => { if (/saved\./.test(await d.page.evaluate(() => document.querySelector('#avgStatus').textContent)) && !await d.page.isHidden('#menu')) { settle(G, { customWeights: Object.fromEntries((d.added || []).map((m) => [m, 1])) }); if (await press(d, '#avgStatus [data-undo]')) log.push('   took it back'); } },
    use: async (d) => { await average(d); await d.page.evaluate((v) => { const s = document.querySelector('#avgFrom'); if ([...s.options].some((o) => o.value === v)) { s.value = v; s.dispatchEvent(new Event('change')); } }, G); },
    ungroup: async (d) => { await average(d); await d.page.evaluate(() => { const s = document.querySelector('#avgFrom'); if ([...s.options].some((o) => o.value === 'delete')) { s.value = 'delete'; s.dispatchEvent(new Event('change')); } }); },
    choose: async (d) => { const own = Object.keys(d.was).filter((n) => n !== G); if (own.length) { const n = any(own); log.push(`   ${n}`); await d.page.selectOption('#setSelect', n); } },
    revert: (d) => menu(d, '#setRevert'), drop: (d) => menu(d, '#setDelete'), 'sync now': (d) => menu(d, '#syncNow'),
    'save as': async (d) => { d.newName = any(['mine', 'other', 'third']); log.push(`   ${d.newName}`); await menu(d, '#setSave'); },
    import: async (d) => { if (files.length) await d.page.setInputFiles('#importFile', { name: 'sets.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(any(files))) }); },
    // the answer from GitHub takes a while. Meanwhile you go on here, this page asks something, or it sleeps and the other device saves
    busy: async (d) => { const go = await pending(d); for (let i = 0; i < 3 && !await d.asked(); i++) { const what = any(['edit', 'save', 'replace', 'undo', 'use', 'choose', 'revert', 'drop', 'ungroup', 'save as', 'import']); log.push(`   ${d.tag} ${what} meanwhile`); await does[what](d); await d.page.waitForTimeout(5); } go(); },
    slow: async (d) => { const go = await pending(d); await menu(d, '#setDelete'); go(); },
    nap: async (d) => { const go = await pending(d), o = devices[1 - devices.indexOf(d)]; if (!await o.asked()) { log.push(`   ${o.tag} edits and saves meanwhile`); await does.edit(o); await does.save(o); await check(o); } await d.page.evaluate(() => { const now = Date.now; Date.now = () => now() + 6e4; }); go(); },
    offline: async (d) => { d.link.down = true; }, online: async (d) => { d.link.down = false; },
    reload: async (d) => { await d.page.reload(); await d.page.waitForFunction(() => window.__avg && document.querySelector('#ySel .pk-label')); await quiet(d); if (await d.asked()) fail(`${d.tag}: opening the page asked "${await d.asked()}"`); },
    back: async (d) => { await d.page.evaluate(() => { const hide = (v) => { Object.defineProperty(document, 'hidden', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, now = Date.now; hide(true); Date.now = () => now() + 3e5; hide(false); Date.now = now; delete document.hidden; }); await quiet(d); if (await d.asked()) fail(`${d.tag}: coming back asked "${await d.asked()}"`); },
  };
  const odds = { edit: 5, save: 5, replace: 4, undo: 2, use: 1.5, ungroup: 0.3, choose: 1, revert: 0.6, drop: 0.6, 'sync now': 1, 'save as': 0.6, import: 0.7, busy: 1.2, slow: 0.7, nap: 0.7, offline: 0.7, online: 1.5, reload: 1.2, back: 1.2 }, sum = Object.values(odds).reduce((a, b) => a + b);
  const count = { questions: 0 }, check = async (d) => {
    await quiet(d); const now = await d.sets(), gone = lost(d.was, now); if (broken) fail(broken); if (gone.length) fail(`${d.tag} lost ${gone.join(', ')} without a question`); if (d.errors.length) fail(`${d.tag}: ${d.errors[0]}`); d.was = now;
  };
  async function answer(d, how) {
    const q = await d.asked(), names = inQuestion(q); count.questions++; log.push(`${d.tag} answers "${q}" ${how || '(closed)'}`);
    for (const n of names) {
      if (/^Delete/.test(q)) { if (how === 'mine') settle(n, d.was[n]); } else if (/^That file/.test(q)) { if (how === 'theirs') settle(n, d.was[n]); }
      else if (/after you opened it here/.test(q)) { if (how === 'mine') settle(n, d.was[n]); }
      else if (how === 'mine') settle(n, d.link.read[n]); else if (how === 'theirs') settle(n, d.was[n]);
    }
    await d.answer(how); await check(d);
  }
  for (const d of devices) d.was = await d.sets(); await check(devices[1]);
  for (let step = 0; step < STEPS; step++) {
    let d = any(devices); if (await d.asked()) { if (rnd() < 0.5) { await answer(d, any(['mine', 'theirs', ''])); continue; } d = devices[1 - devices.indexOf(d)]; if (await d.asked()) { await answer(d, any(['mine', 'theirs', ''])); continue; } }
    let r = rnd() * sum, what = 'edit'; for (const [k, w] of Object.entries(odds)) if ((r -= w) < 0) { what = k; break; }
    log.push(`${d.tag} ${what}`); count[what] = (count[what] || 0) + 1; await does[what](d); await check(d);
  }
  // in the end both devices agree, once every question has an answer
  for (const d of devices) d.link.down = false;
  for (let round = 0; round < 3; round++) for (const d of devices) { log.push(`${d.tag} settles`); while (await d.asked()) await answer(d, 'mine'); await menu(d, '#syncNow'); await check(d); while (await d.asked()) await answer(d, 'mine'); }
  const sent = (sets) => Object.fromEntries(Object.entries(sets).sort(([a], [b]) => a < b ? -1 : 1).map(([n, { subPlans, ...set }]) => [n, set])), [a, b] = await Promise.all(devices.map((d) => d.sets().then(sent))); // your plans stay on the device
  assert.deepEqual(a, b, `seed ${seed}: the devices agree\n  ${log.slice(-30).join('\n  ')}`); assert.deepEqual(a, sent(github.sets), `seed ${seed}: and so does the shared copy`);
  for (const d of devices) await d.close(); return count;
}
(async () => {
  const engine = process.env.WK ? pw.webkit : pw.chromium, browser = await engine.launch(), queue = Array.from({ length: last - first + 1 }, (_, i) => first + i), total = {};
  try { await Promise.all([0, 1, 2].map(async () => { for (let seed; (seed = queue.shift());) for (const [k, n] of Object.entries(await play(browser, seed))) total[k] = (total[k] || 0) + n; })); } finally { await browser.close(); }
  const { questions, ...steps } = total; console.log(`PASS ${engine.name()}: ${Object.values(steps).reduce((a, b) => a + b)} random steps on two devices, ${questions} questions answered: no saved change is lost without a decision about it, opening the page never asks, and both devices end up the same`); if (process.env.SHOW) console.log(JSON.stringify(total));
})().catch((e) => { console.error(String(e.message || e).slice(0, 5000)); process.exit(1); });
