// Run with node tests/pinned-areas.cjs while this worktree is served (FRONTIER_URL, default port 8780).
// Covers "1.0 =" a model (lists, URL, saved sets, right-click, off-chart), Guides → Pinned area, Good zone None and
// colours, and Values → frontier only. PLAYWRIGHT_PATH can point at another Playwright installation.
const { chromium } = require(process.env.PLAYWRIGHT_PATH || '/tmp/pw/node_modules/playwright');
const assert = require('node:assert/strict');
const origin = process.env.FRONTIER_URL || 'http://localhost:8780/index.html';
const hook = 'window.__t = {S, render, snapshot, applySet, fixAxes, syncControls, ALL: () => ALL, get geom(){return lastGeom}, get points(){return lastPoints}, get ghosts(){return lastGhosts}};';
const OPUS = 'model:claude-opus-5-5:xhigh';

(async () => {
  const browser = await chromium.launch({ headless: true });
  const passed = [];
  async function scenario(name, query, run, { viewport = { width: 1280, height: 900 }, modelsPatch = null } = {}) {
    const context = await browser.newContext({ viewport });
    await context.route('https://api.github.com/gists/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"files":{}}' }));
    await context.addInitScript(() => { if (!localStorage.getItem('aa-charts:collapsed-groups')) localStorage.setItem('aa-charts:collapsed-groups', '{}'); });
    if (modelsPatch) {
      await context.route('**/data/models.js*', async (route) => {
        const response = await route.fetch();
        const raw = await response.text();
        const data = JSON.parse(raw.replace(/^\s*window\.AA_DATA\s*=\s*/, '').replace(/;\s*$/, ''));
        modelsPatch(data);
        await route.fulfill({ response, body: `window.AA_DATA = ${JSON.stringify(data)};\n` });
      });
    }
    await context.route('**/index.html*', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace('  // ---------- boot ----------', hook + '\n  // ---------- boot ----------') });
    });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(origin + query + (query.includes('?') ? '&' : '?') + 'noAutoUpdate&opts=1');
    await page.waitForFunction(() => window.__t?.geom);
    await run(page);
    assert.deepEqual(errors, [], `${name}: no page or console errors`);
    passed.push(name); console.log('PASS', name);
    await context.close();
  }
  const ev = (page, fn, arg) => page.evaluate(fn, arg);
  // The chart can sit below the fold, so scroll it into view before aiming at a dot.
  const dotXY = (page, id) => ev(page, (id) => { const c = document.querySelector('#chart'); c.scrollIntoView({ block: 'center' });
    const box = c.getBoundingClientRect(), p = __t.points.find((q) => q.m.id === id); return [box.left + p.px, box.top + p.py]; }, id);
  // A reasoning model from another lab than Opus that is on the chart, as [id, family, effort]. It is picked from the
  // page's current data rather than by name, so a model leaving the data can't break a check.
  const otherDot = (page) => ev(page, () => { const opus = __t.points.find((q) => q.m.family === 'claude-opus-5-5');
    const p = __t.points.find((q) => q.m.creator !== opus.m.creator && q.m.effort !== 'non-reasoning'); return [p.m.id, p.m.family, p.m.effort]; });

  await scenario('1.0 = a model from the URL, both axes', `?theme=light&xRel=${OPUS}&yRel=${OPUS}`, async (page) => {
    const r = await ev(page, () => ({ x: __t.geom.X.ref, y: __t.geom.Y.ref, title: document.querySelector('#chartTitle').textContent,
      note: document.querySelector('#relativeNote').textContent, sel: document.querySelector('#xRel').value,
      groups: [...document.querySelectorAll('#xRel optgroup')].map((g) => g.label), ring: document.querySelectorAll('.reference-dot').length }));
    assert.equal(r.x.key, 'model'); assert.equal(r.y.key, 'model'); assert.equal(r.sel, 'model:claude-opus-5-5:xhigh');
    assert.match(r.title, /× Claude Opus 5\.5 xhigh/); assert.match(r.note, /X: 1\.0 = Claude Opus 5\.5 xhigh \(\$/);
    assert.deepEqual(r.groups, ['A model on the chart']); assert.equal(r.ring, 1);
    const p = await ev(page, () => { const p = __t.points.find((q) => q.m.family === 'claude-opus-5-5' && q.m.effort === 'xhigh'); return [p.xv, p.yv]; });
    assert.ok(Math.abs(p[0] - 1) < 1e-9 && Math.abs(p[1] - 1) < 1e-9, 'the reference dot sits at 1.0 on both axes');
  });

  await scenario('saved sets and pins keep a model reference; the compare tooltip names it', `?theme=light&xRel=${OPUS}`, async (page) => {
    const r = await ev(page, () => {
      const snap = JSON.parse(JSON.stringify(__t.snapshot())); __t.S.xRel = 'off'; __t.render(); const off = __t.geom.X.ref;
      __t.applySet(snap); return { snapRel: snap.xRel, off, after: __t.geom.X.ref?.key, sel: document.querySelector('#xRel').value };
    });
    assert.equal(r.snapRel, OPUS); assert.equal(r.off, undefined); assert.equal(r.after, 'model'); assert.equal(r.sel, OPUS);
    // pin one dot, hover another: the tooltip's ratio line names the reference model
    const [a, b] = await ev(page, () => { const by = new Map(); for (const p of __t.points) if (p.m.family !== 'claude-opus-5-5') by.set(p.m.family, [...(by.get(p.m.family) || []), p.m.id]);
      return [...by.values()].find((ids) => ids.length >= 2).slice(0, 2); }); // two dots of one family, from the current data
    await page.mouse.click(...(await dotXY(page, a))); await page.mouse.move(...(await dotXY(page, b))); await page.waitForTimeout(150);
    const tip = await ev(page, () => document.querySelector('#tooltip').textContent);
    assert.match(tip, /of Claude Opus 5\.5 xhigh/);
  });

  await scenario('a reference that leaves the chart keeps its value and says so', `?theme=light&xRel=${OPUS}&yRel=${OPUS}`, async (page) => {
    const before = await ev(page, () => __t.geom.X.ref.value);
    const r = await ev(page, () => { for (const id of [...__t.S.selected]) if (id && __t.points.find((p) => p.m.id === id)?.m.family === 'claude-opus-5-5') __t.S.selected.delete(id); __t.render();
      return { ref: __t.geom.X.ref, note: document.querySelector('#relativeNote').textContent, groups: [...document.querySelectorAll('#xRel optgroup')].map((g) => g.label), sel: document.querySelector('#xRel').value, ring: document.querySelectorAll('.reference-dot').length }; });
    assert.equal(r.ref.value, before); assert.equal(r.ref.offChart, true); assert.match(r.note, /isn’t on the chart/);
    assert.ok(r.groups.includes('Not on the chart')); assert.equal(r.sel, OPUS); assert.equal(r.ring, 0);
  });

  await scenario('off-chart reference on "Your index" cost', `?theme=light&basis=B&x=myCost&xRel=${OPUS}`, async (page) => {
    const r = await ev(page, () => { const k = __t.S.x; for (const id of [...__t.S.selected]) if (__t.points.find((p) => p.m.id === id)?.m.family === 'claude-opus-5-5') __t.S.selected.delete(id); __t.render();
      return { k, ref: __t.geom.X.ref, note: document.querySelector('#relativeNote').textContent }; });
    if (r.ref) { assert.equal(r.ref.offChart, true); assert.ok(r.ref.value > 0); }
    else assert.match(r.note, /Original units shown|no .* data/);
  });

  await scenario('a model that left the data falls back to Off', '?theme=light&xRel=model:no-such-family:high', async (page) => {
    assert.equal(await ev(page, () => __t.S.xRel), 'off');
  });

  await scenario('right-click a dot: use it as 1.0, then stop', '?theme=light', async (page) => {
    const [id, fam, eff] = await otherDot(page);
    await page.mouse.click(...(await dotXY(page, id)), { button: 'right' });
    await page.locator('.ctx-item', { hasText: 'Use as 1.0 on X' }).click();
    const r = await ev(page, (id) => ({ x: __t.S.xRel, y: __t.S.yRel, key: __t.geom.X.ref?.key, v: __t.points.find((q) => q.m.id === id)?.xv }), id);
    assert.ok(r.x === `model:${fam}:${eff}` || r.x.startsWith(`model:${fam}:${eff}:`), r.x); assert.equal(r.y, 'off'); assert.equal(r.key, 'model');
    assert.ok(Math.abs(r.v - 1) < 1e-9, 'the clicked dot sits at 1.0');
    await page.mouse.click(...(await dotXY(page, id)), { button: 'right' });
    await page.locator('.ctx-item', { hasText: 'Stop using as 1.0' }).click();
    assert.equal(await ev(page, () => __t.S.xRel), 'off');
  });

  await scenario('model list right-click: any effort as 1.0 on both axes', '?theme=light&price=api', async (page) => {
    await page.locator('#modelList .fam-name[data-fam="claude-fable-5-1"]').first().click({ button: 'right' });
    const items = await page.locator('.ctx-item').allTextContents();
    assert.ok(items.some((t) => /^Use .+ as 1\.0 on both axes$/.test(t)), items.join(' | '));
    await page.locator('.ctx-item', { hasText: /as 1\.0 on both axes/ }).first().click();
    const r = await ev(page, () => [__t.S.xRel, __t.S.yRel, __t.geom.X.ref?.key]);
    assert.ok(r[0].startsWith('model:claude-fable-5-1:') && r[0] === r[1] && r[2] === 'model', r.join());
  });

  await scenario('Pinned area: tint, hatch, gradient and none, in model colour or grey', '?theme=light&guides=pinned&pin=claude-opus-5-5:xhigh', async (page) => {
    const area = () => ev(page, () => [...document.querySelectorAll('#guideLayer polygon')].map((p) => [p.getAttribute('fill'), p.getAttribute('fill-opacity')]));
    const set = (k, v) => ev(page, ([k, v]) => { __t.S[k] = v; __t.render(); }, [k, v]);
    const opus = await ev(page, () => __t.points.find((p) => p.m.family === 'claude-opus-5-5' && p.m.effort === 'xhigh').color);
    let a = await area(); assert.equal(a.length, 1); assert.equal(a[0][0], opus);
    await set('guideBox', 'hatch'); a = await area(); assert.match(a[0][0], /^url\(#guideArea\d+\)$/);
    await set('guideBox', 'gradient'); a = await area(); assert.match(a[0][0], /^url\(#guideArea\d+\)$/);
    await set('guideBoxColor', 'grey'); await set('guideBox', 'tint'); a = await area(); assert.notEqual(a[0][0], opus);
    await set('guideBox', 'none'); a = await area(); assert.equal(a.length, 0);
    assert.ok(await ev(page, () => document.querySelectorAll('#guideLayer line').length) >= 2, 'the guide lines stay');
    // hovering a dot follows the same setting
    await page.mouse.move(...(await dotXY(page, (await otherDot(page))[0]))); await page.waitForTimeout(150);
    assert.equal(await ev(page, () => document.querySelectorAll('#hoverLayer polygon').length), 0);
    // the control hides when guides run to one axis
    await page.locator('#guideAxisSeg [data-v="x"]').click();
    assert.equal(await page.locator('.group[data-g="guideBox"]').isVisible(), false);
  });

  await scenario('Good zone None draws no area; Beats pinned keeps its lines; Model colour per pin', '?theme=light&zone=beats&pin=claude-opus-5-5:xhigh', async (page) => {
    // the second pin is a model from another lab, picked from the current data, and still set through the URL
    const [, fam, eff] = await otherDot(page);
    await page.goto(origin + `?noAutoUpdate&opts=1&theme=light&zone=beats&pin=claude-opus-5-5:xhigh,${fam}:${eff}`); await page.waitForFunction(() => window.__t?.geom);
    assert.equal(await ev(page, () => __t.S.pinned.size), 2, 'both pins from the URL');
    const set = (k, v) => ev(page, ([k, v]) => { __t.S[k] = v; __t.render(); }, [k, v]);
    await set('zoneStyle', 'none');
    let r = await ev(page, () => ({ polys: document.querySelectorAll('#chart .zone-layer polygon, #chart .zone-layer circle[r="30"]').length, legend: document.querySelector('#legend').textContent, sw: document.querySelector('.legend i.zone-sw')?.getAttribute('style') }));
    assert.match(r.legend, /better than a pinned model/); assert.match(r.sw, /repeating-linear-gradient/);
    assert.equal(r.polys, 0, 'None draws no zone area');
    const lines = await ev(page, () => [...document.querySelectorAll('line[stroke-dasharray="3 4"]')].length);
    assert.ok(lines >= 4, `two lines per pin (${lines})`);
    for (const z of ['quadrant', 'near', 'top', 'knee', 'diagonal']) {
      await set('zone', z); const r2 = await ev(page, () => ({ html: document.querySelector('#chart').innerHTML, polys: document.querySelectorAll('#chart .zone-layer polygon, #chart .zone-layer circle[r="30"]').length }));
      assert.ok(!/fill="undefined"|style="undefined"/.test(r2.html), z); assert.equal(r2.polys, 0, `${z}: no area under None`);
    }
    await set('zone', 'beats'); await set('zoneStyle', 'hatch'); await set('zoneColor', 'model');
    r = await ev(page, () => [...document.querySelectorAll('pattern[id^="zoneHatch"]')].map((p) => p.firstChild.getAttribute('stroke')));
    assert.equal(r.length, 2); assert.notEqual(r[0], r[1]);
    assert.equal(await page.locator('#zoneColorSeg [data-v="model"]').isDisabled(), false);
    await page.locator('#zoneSeg [data-v="quadrant"]').click();
    assert.equal(await page.locator('#zoneColorSeg [data-v="model"]').isDisabled(), true);
  });

  await scenario('Values: frontier only', '?theme=light&valueLabels=y', async (page) => {
    // a value is a label of its own ("59", "L · 35") or, when there is room, a tspan after the model's name ("GPT-6 Luna 28")
    const count = () => ev(page, () => [...document.querySelectorAll('#chart text[data-fam]')].filter((t) => /^\d+(\.\d)?$/.test(t.textContent.trim().split(' · ').pop()) || (t.lastElementChild?.tagName === 'tspan' && /^\d+(\.\d)?$/.test(t.lastElementChild.textContent.trim()))).length);
    const all = await count();
    await page.locator('#valueFront').check();
    const front = await count(), size = null;
    assert.ok(front > 0 && front < all, `${front} of ${all}`);
    // every value label sits on a family with a Pareto-frontier dot (cost low, score high), and never on a faint dot
    const check = () => ev(page, () => {
      const ps = __t.points, front = ps.filter((p) => !ps.some((q) => q !== p && q.xv <= p.xv && q.yv >= p.yv && (q.xv < p.xv || q.yv > p.yv)));
      const fams = new Set(front.map((p) => p.m.family)), ghostOnly = new Set(__t.ghosts.map((p) => p.m.family).filter((f) => !ps.some((p) => p.m.family === f)));
      const labels = [...document.querySelectorAll('#chart text[data-fam]')].filter((t) => /^\d+(\.\d)?$/.test(t.textContent.trim().split(' · ').pop()) || (t.lastElementChild?.tagName === 'tspan' && /^\d+(\.\d)?$/.test(t.lastElementChild.textContent.trim()))).map((t) => t.getAttribute('data-fam'));
      return { labels: labels.length, bad: labels.filter((f) => !fams.has(f) || ghostOnly.has(f)) };
    });
    let c = await check(); assert.deepEqual(c.bad, []); assert.ok(c.labels > 0);
    await ev(page, () => { __t.S.fullFrontier = true; __t.render(); });
    c = await check(); assert.deepEqual(c.bad, [], 'with all models, still only shown frontier dots');
    await ev(page, () => { __t.S.fullFrontier = false; __t.render(); });
    await page.locator('#paretoSeg [data-v="off"]').click();
    assert.equal(await count(), front, 'with Pareto off, values follow the shown models\' frontier');
    await page.locator('#valueSeg [data-v="off"]').click();
    assert.equal(await page.locator('#valueFrontLabel').isVisible(), false);
    void size;
  });

  await scenario('two models with the same family and effort are told apart', '?theme=light&x=priceBlended&y=intelligence', async (page) => {
    const r = await ev(page, () => {
      const pair = __t.ALL().filter((m) => m.family === 'claude-sonnet-4-6' && m.effort === 'non-reasoning' && m.intelligence != null && m.priceBlended != null);
      if (pair.length < 2) return { count: pair.length };
      __t.S.showDeprecated = true; for (const m of pair) __t.S.selected.add(m.id); __t.render();
      const opts = [...document.querySelectorAll('#yRel option')].filter((o) => o.value.startsWith('model:claude-sonnet-4-6:non-reasoning'));
      const out = {};
      for (const o of opts) { __t.S.yRel = o.value; __t.render(); const m = pair.find((x) => o.value.endsWith(':' + x.slug)); const p = __t.points.find((q) => q.m === m); out[o.textContent] = p ? p.yv : null; }
      return { count: pair.length, opts: opts.map((o) => o.value), out };
    });
    assert.ok(r.count >= 2, `Expected >=2 claude-sonnet-4-6 non-reasoning models, got ${r.count}`);
    assert.equal(r.opts.length, 2); assert.notEqual(r.opts[0], r.opts[1]);
    for (const [name, v] of Object.entries(r.out)) assert.ok(Math.abs(v - 1) < 1e-9, `${name} is 1.0 when picked (${v})`);
  }, {
    modelsPatch: (data) => {
      const existing = data.models.filter((m) => m.family === 'claude-sonnet-4-6' && m.effort === 'non-reasoning' && m.intelligence != null && m.priceBlended != null);
      if (existing.length < 2) {
        const tmpl = data.models.find((m) => m.family === 'claude-sonnet-4-6') || data.models[0];
        data.models = data.models.filter((m) => !(m.family === 'claude-sonnet-4-6' && m.effort === 'non-reasoning'));
        data.models.push(
          { ...tmpl, id: 'syn-sonnet46-nr-high', slug: 'claude-sonnet-4-6-nr-high', name: 'Claude Sonnet 4.6 (Non-reasoning, High)', shortName: 'Claude Sonnet 4.6 (non-reasoning, high)', family: 'claude-sonnet-4-6', familyName: 'Claude Sonnet 4.6', effort: 'non-reasoning', effortLevel: 0, isReasoning: false, deprecated: true, priceBlended: 6, intelligence: 48.2 },
          { ...tmpl, id: 'syn-sonnet46-nr-low', slug: 'claude-sonnet-4-6-nr-low', name: 'Claude Sonnet 4.6 (Non-reasoning, Low)', shortName: 'Claude Sonnet 4.6 (non-reasoning, low)', family: 'claude-sonnet-4-6', familyName: 'Claude Sonnet 4.6', effort: 'non-reasoning', effortLevel: 0, isReasoning: false, deprecated: true, priceBlended: 6, intelligence: 45.6 }
        );
      }
    },
  });

  await scenario('an update that drops the reference model falls back to Off', `?theme=light&xRel=${OPUS}`, async (page) => {
    await ev(page, () => {
      const next = JSON.parse(JSON.stringify(window.AA_DATA));
      // the whole family: one missing effort of a family still on AA comes back as an estimated variant when an
      // independent benchmark lists it (joinExternal), so that reference would rightly stay
      next.models = next.models.filter((m) => m.family !== 'claude-opus-5-5');
      next.scrapedAt = new Date().toISOString();
      window.AAData.scrape = async () => next;
    });
    await page.locator('#updateData').click();
    await page.waitForFunction(() => !document.querySelector('#updateData').disabled);
    const r = await ev(page, () => ({ rel: __t.S.xRel, kids: document.querySelector('#chart').childElementCount, ref: __t.geom?.X.ref }));
    assert.equal(r.rel, 'off'); assert.ok(r.kids > 0); assert.equal(r.ref, undefined);
  });

  await scenario('a faint frontier dot can be 1.0 and counts as on the chart', '?theme=light&fullFrontier=1&xScale=log', async (page) => {
    const r = await ev(page, () => {
      const g = __t.ghosts[0]; if (!g) return { hasGhost: false };
      const ref = [...document.querySelectorAll('#xRel optgroup[label="A model on the chart"] option')].find((o) => o.textContent === g.m.label.replace(/ \((.+)\)$/, ' $1'))?.value;
      __t.S.xRel = ref; __t.render();
      return { hasGhost: true, ref, key: __t.geom.X.ref?.key, off: __t.geom.X.ref?.offChart, note: document.querySelector('#relativeNote').textContent, x: __t.ghosts.find((p) => p.m === g.m)?.xv };
    });
    assert.ok(r.hasGhost, 'expected at least one faint frontier ghost dot');
    assert.ok(r.ref, 'the faint dot is listed'); assert.equal(r.key, 'model'); assert.ok(!r.off); assert.doesNotMatch(r.note, /isn’t on the chart/);
    assert.ok(Math.abs(r.x - 1) < 1e-9);
  });

  await scenario('phone: the 1.0 list shows a model name', `?theme=dark&xRel=${OPUS}`, async (page) => {
    await page.locator('#optsBtn, [aria-controls="opts"], .opts-btn').first().click().catch(() => {});
    const r = await ev(page, () => { const s = document.querySelector('#xRel'); return { w: s.getBoundingClientRect().width, text: s.selectedOptions[0].textContent, inMobile: !!s.closest('#relativeMobile') }; });
    assert.equal(r.inMobile, true); assert.equal(r.text, 'Claude Opus 5.5 xhigh');
  }, { viewport: { width: 390, height: 844 } });

  await browser.close();
  console.log(`${passed.length} scenarios passed`);
})().catch((e) => { console.error(e); process.exit(1); });
