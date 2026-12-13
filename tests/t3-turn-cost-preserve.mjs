import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const preserveSrc = html.slice(html.indexOf('function preserveT3TurnCosts('), html.indexOf('  let DATA ='));
const fillSrc = html.slice(html.indexOf('function fillPartial('), html.indexOf('  // auto: the automatic refresh'));
const preserveT3TurnCosts = vm.runInNewContext(`(${preserveSrc})`);
const fillPartial = vm.runInNewContext(`(${fillSrc})`);

const serverData = {
  scrapedAt: '2026-12-13T03:20:00.000Z',
  t3CostMeta: { date: '2026-12-12', sourceUrl: 'https://mypriors.com', matched: 2, stale: false },
  models: [
    { id: 'm1', slug: 'claude-opus-5-5-high', family: 'claude-opus-5-5', effort: 'high', t3CostPerTurn: 1.06, t3CostUsers: 500, t3CostTurns: 12000 },
    { id: 'm2', slug: 'gpt-6-3-astra-persistent', family: 'gpt-6-3-astra', effort: 'persistent', t3CostPerTurn: 6.31, t3CostUsers: 200, t3CostTurns: 1500 },
    { id: 'm3', slug: 'demo-no-t3', family: 'demo', effort: 'default' },
  ],
};

// 1. Clean (non-partial) browser Update data strips nothing when preserveT3TurnCosts runs after fillPartial.
const cleanBrowserScrape = {
  scrapedAt: '2026-12-13T06:00:00.000Z',
  partial: false,
  models: [
    { id: 'm1', slug: 'claude-opus-5-5-high', family: 'claude-opus-5-5', effort: 'high', intelligence: 58 },
    { id: 'm2', slug: 'gpt-6-3-astra-persistent', family: 'gpt-6-3-astra', effort: 'persistent', intelligence: 63 },
    { id: 'm4', slug: 'brand-new', family: 'brand-new', effort: 'default', intelligence: 50 },
  ],
};
const afterClean = preserveT3TurnCosts(fillPartial(cleanBrowserScrape, serverData), serverData, serverData);
assert.equal(afterClean.models.length, 3, 'does not resurrect dropped models');
assert.equal(afterClean.models[0].t3CostPerTurn, 1.06);
assert.equal(afterClean.models[0].t3CostUsers, 500);
assert.equal(afterClean.models[0].t3CostTurns, 12000);
assert.equal(afterClean.models[1].t3CostPerTurn, 6.31);
assert.equal(afterClean.models[2].t3CostPerTurn, undefined);
assert.deepEqual({ ...afterClean.t3CostMeta }, {
  date: '2026-12-12',
  sourceUrl: 'https://mypriors.com',
  matched: 2,
  stale: false,
  fetchedAt: '2026-12-13T03:20:00.000Z',
});
assert.equal(cleanBrowserScrape.models[0].t3CostPerTurn, undefined, 'does not mutate input scrape');

// 2. Partial browser scrape: fillPartial copies t3CostPerTurn without t3CostMeta; preserveT3TurnCosts restores t3CostMeta.
const partialScrape = {
  scrapedAt: '2026-12-13T06:30:00.000Z',
  partial: true,
  models: [{ id: 'm1', slug: 'claude-opus-5-5-high', family: 'claude-opus-5-5', effort: 'high' }],
};
const afterPartial = preserveT3TurnCosts(fillPartial(partialScrape, serverData), serverData);
assert.equal(afterPartial.models[0].t3CostPerTurn, 1.06);
assert.equal(afterPartial.t3CostMeta?.date, '2026-12-12');

// 3. Startup healing: poisoned newer localStorage copy (0 t3CostPerTurn) is healed from window.AA_DATA.
const poisonedCache = {
  scrapedAt: '2026-12-13T05:00:00.000Z',
  models: [
    { id: 'm1', slug: 'claude-opus-5-5-high', family: 'claude-opus-5-5', effort: 'high' },
    { id: 'm2', slug: 'gpt-6-3-astra-persistent', family: 'gpt-6-3-astra', effort: 'persistent' },
  ],
};
const healed = preserveT3TurnCosts(poisonedCache, serverData);
assert.equal(healed.models[0].t3CostPerTurn, 1.06);
assert.equal(healed.models[1].t3CostPerTurn, 6.31);
assert.equal(healed.t3CostMeta?.matched, 2);

// 4. Monotonicity: newer cached T3 date is never rolled back by an older page copy,
//    while a newer page T3 date upgrades an older cached copy.
const olderCachedT3 = {
  scrapedAt: '2026-12-13T05:00:00.000Z',
  t3CostMeta: { date: '2026-12-10', sourceUrl: 'https://mypriors.com', matched: 1, stale: false },
  models: [
    { id: 'm1', slug: 'claude-opus-5-5-high', family: 'claude-opus-5-5', effort: 'high', t3CostPerTurn: 0.99 },
    { id: 'm3', slug: 'demo-no-t3', family: 'demo', effort: 'default', t3CostPerTurn: 0.5 },
  ],
};
const upgraded = preserveT3TurnCosts(olderCachedT3, serverData);
assert.equal(upgraded.t3CostMeta.date, '2026-12-12');
assert.equal(upgraded.models[0].t3CostPerTurn, 1.06);
assert.equal(upgraded.models[1].t3CostPerTurn, undefined, 'stale T3 value absent from newer snapshot is cleared');

const newerCachedT3 = {
  scrapedAt: '2026-12-13T05:00:00.000Z',
  t3CostMeta: { date: '2026-12-14', sourceUrl: 'https://mypriors.com', matched: 1, stale: false },
  models: [{ id: 'm1', slug: 'claude-opus-5-5-high', family: 'claude-opus-5-5', effort: 'high', t3CostPerTurn: 1.11 }],
};
const keptNewer = preserveT3TurnCosts(newerCachedT3, serverData);
assert.equal(keptNewer, newerCachedT3);
assert.equal(keptNewer.models[0].t3CostPerTurn, 1.11);

// 5. Stale metadata beats missing metadata on a partial refresh even when undated.
const undatedStale = {
  scrapedAt: '2026-12-13T03:00:00.000Z',
  t3CostMeta: { date: null, sourceUrl: 'https://mypriors.com', matched: 1, stale: true },
  models: [{ id: 'm1', slug: 'claude-opus-5-5-high', family: 'claude-opus-5-5', effort: 'high', t3CostPerTurn: 1.06 }],
};
const partialUndated = preserveT3TurnCosts(fillPartial(partialScrape, undatedStale), undatedStale);
assert.equal(partialUndated.t3CostMeta?.stale, true);

// 6. Family+effort fallback prefers active (non-deprecated) model over deprecated one.
const dupFamilySource = {
  scrapedAt: '2026-12-13T03:00:00.000Z',
  t3CostMeta: { date: '2026-12-12', sourceUrl: 'https://mypriors.com', matched: 2, stale: false },
  models: [
    { id: 'old-id', slug: 'old-slug', family: 'fam-a', effort: 'high', deprecated: false, t3CostPerTurn: 2.5 },
    { id: 'dep-id', slug: 'dep-slug', family: 'fam-a', effort: 'high', deprecated: true, t3CostPerTurn: 9.9 },
  ],
};
const renamedModel = {
  scrapedAt: '2026-12-13T05:00:00.000Z',
  models: [{ id: 'new-id', slug: 'new-slug', family: 'fam-a', effort: 'high' }],
};
const fallbackHit = preserveT3TurnCosts(renamedModel, dupFamilySource);
assert.equal(fallbackHit.models[0].t3CostPerTurn, 2.5);

// 7. Same-day deploy beats an older carried-forward browser refresh (even with a newer scrapedAt).
const earlyDeploy = {
  scrapedAt: '2026-12-13T01:00:00.000Z',
  t3CostMeta: { date: '2026-12-13', sourceUrl: 'https://mypriors.com', matched: 1, stale: false },
  models: [
    { id: 'm1', slug: 'claude-opus-5-5-high', family: 'claude-opus-5-5', effort: 'high', t3CostPerTurn: 1.0 },
    { id: 'm2', slug: 'gpt-6-3-astra-persistent', family: 'gpt-6-3-astra', effort: 'persistent' },
  ],
};
const browserRefreshAt03 = preserveT3TurnCosts({
  scrapedAt: '2026-12-13T03:00:00.000Z',
  models: [
    { id: 'm1', slug: 'claude-opus-5-5-high', family: 'claude-opus-5-5', effort: 'high' },
    { id: 'm2', slug: 'gpt-6-3-astra-persistent', family: 'gpt-6-3-astra', effort: 'persistent' },
  ],
}, earlyDeploy);
assert.equal(browserRefreshAt03.t3CostMeta.fetchedAt, '2026-12-13T01:00:00.000Z', 'carry-forward pins original T3 fetch timestamp');
const sameDayDeployAt02 = {
  scrapedAt: '2026-12-13T02:00:00.000Z',
  t3CostMeta: { date: '2026-12-13', sourceUrl: 'https://mypriors.com', matched: 2, stale: false },
  models: [
    { id: 'm1', slug: 'claude-opus-5-5-high', family: 'claude-opus-5-5', effort: 'high', t3CostPerTurn: 2.0 },
    { id: 'm2', slug: 'gpt-6-3-astra-persistent', family: 'gpt-6-3-astra', effort: 'persistent', t3CostPerTurn: 6.31 },
  ],
};
const afterReloadWithSameDayDeploy = preserveT3TurnCosts(browserRefreshAt03, sameDayDeployAt02);
assert.equal(afterReloadWithSameDayDeploy.models[0].t3CostPerTurn, 2.0, 'same-day deploy updates cached T3 price');
assert.equal(afterReloadWithSameDayDeploy.models[1].t3CostPerTurn, 6.31, 'same-day deploy populates newly mapped persistent effort');
assert.equal(afterReloadWithSameDayDeploy.t3CostMeta.fetchedAt, '2026-12-13T02:00:00.000Z');

// A subsequent browser refresh keeps fetchedAt pinned to 02:00Z (never advancing to 04:00Z).
const browserRefreshAt04 = preserveT3TurnCosts({
  scrapedAt: '2026-12-13T04:00:00.000Z',
  models: [
    { id: 'm1', slug: 'claude-opus-5-5-high', family: 'claude-opus-5-5', effort: 'high' },
    { id: 'm2', slug: 'gpt-6-3-astra-persistent', family: 'gpt-6-3-astra', effort: 'persistent' },
  ],
}, afterReloadWithSameDayDeploy, sameDayDeployAt02);
assert.equal(browserRefreshAt04.t3CostMeta.fetchedAt, '2026-12-13T02:00:00.000Z');

// 8. Wiring assertions in index.html: startup and updateData both call preserveT3TurnCosts.
assert.match(html, /DATA = preserveT3TurnCosts\(DATA, window\.AA_DATA\);/);
assert.match(html, /d = fillPartial\(d, DATA\);\s*\n\s*d = preserveT3TurnCosts\(d, DATA, window\.AA_DATA\);/);

console.log('PASS preserveT3TurnCosts: clean update, partial update, startup healing, monotonicity, stale-meta retention, active family fallback');
