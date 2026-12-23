// Two devices and one shared copy: whatever order they save, delete, sync and reload in, no saved version of a set may
// disappear without a question. Runs the page's own merge and sync code through every order of up to five steps.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8'), from = src.indexOf('  function merge(remote'), to = src.indexOf('  function askToken()', from);
assert.ok(from > 0 && to > from, 'merge, useSets and sync are where this test looks for them');
const STEPS = Number(process.argv[2] || 5), copy = (o) => JSON.parse(JSON.stringify(o ?? {}));
// One device: that code with everything around it reduced to the two things it keeps, the sets and what they were at the last sync
const device = new Function('env', `
  let sets = {}, base = null, syncing = false, token = 'x', lastSyncOk = '', failed = '';
  const S = { activeSet: '' }, BUILTIN_SETS = {}, SETS_KEY = 's', BASE_KEY = 'b', TOKEN_KEY = 't', SYNC_FILE = 'f';
  const store = () => {}, save = () => {}, renderSetSelect = () => {}, followSet = () => false, setTimeout = () => {}, $ = () => ({ showPopover() {} });
  const setSync = (state, detail) => { failed = state === 'error' || state === 'offline' ? detail : ''; };
  const copy = (o) => JSON.parse(JSON.stringify(o ?? {})), same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const publicSets = copy, withLocalSubPlans = (remote) => remote, unsynced = () => !same(publicSets(sets), publicSets(base)), confirm = () => env.answer();
  const gist = async (method, body) => {
    if (method === 'PATCH') env.shared = JSON.parse(body.files[SYNC_FILE].content).sets;
    return { ok: true, status: 200, json: async () => ({ files: { [SYNC_FILE]: { content: JSON.stringify({ sets: env.shared }) } } }) };
  };
  ${src.slice(from, to)}
  return { sync, failed: () => failed, get: () => ({ sets: copy(sets), base: base && copy(base) }), put: (s) => { sets = copy(s.sets); base = s.base && copy(s.base); } };`);
(async () => {
  const env = { shared: {}, answer: null }, devices = [device(env), device(env)];
  // Every version of the set (a deletion too) knows which versions it was made from; an answered question settles both sides
  const parents = [], version = (...made) => parents.push(made.filter((v) => v != null)) - 1;
  const knows = (v, old, settled) => {
    const seen = new Set(), todo = [v];
    while (todo.length) { const c = todo.pop(); if (c === old) return true; if (seen.has(c)) continue; seen.add(c); todo.push(...parents[c], ...settled.filter(([a]) => a === c).map(([, b]) => b)); }
    return false;
  };
  const id = (sets) => sets.mine?.v ?? null, first = version(), whole = () => ({ mine: { v: first } });
  const begin = { devices: [0, 1].map(() => ({ sets: whole(), base: whole() })), shared: whole(), deleted: [null, null], sharedDeleted: null, settled: [] };
  let checked = 0, questions = 0;
  async function every(state, left, log) {
    if (!left) return;
    for (const i of [0, 1]) for (const step of ['save', 'delete', 'sync', 'reload']) for (const yes of step === 'sync' ? [true, false] : [true]) {
      const mine = id(state.devices[i].sets), shared = id(state.shared), next = structuredClone(state), kept = parents.length;
      const order = [...log, `${'AB'[i]} ${step}${step === 'sync' && !yes ? ' (cancel)' : ''}`], say = order.join(', ');
      if (step === 'save') next.devices[i].sets.mine = { v: version(mine ?? state.deleted[i]) };
      else if (step === 'delete') { if (mine == null) continue; delete next.devices[i].sets.mine; next.deleted[i] = version(mine); }
      else {
        let asked = 0; env.shared = copy(state.shared); env.answer = () => { asked++; return yes; };
        devices[i].put(state.devices[i]); await devices[i].sync(step === 'sync'); assert.equal(devices[i].failed(), '', say);
        if (!yes && !asked) continue; // nothing was asked, so there is no second answer to try
        next.devices[i] = devices[i].get(); next.shared = env.shared; questions += asked; assert.ok(asked < 2, `asked twice: ${say}`);
        const nowShared = id(next.shared), nowMine = id(next.devices[i].sets);
        if (shared != null && nowShared == null) next.sharedDeleted = asked ? version(shared, mine ?? state.deleted[i]) : state.deleted[i];
        const inShared = nowShared ?? next.sharedDeleted; if (mine != null && nowMine == null) next.deleted[i] = inShared;
        const here = nowMine ?? next.deleted[i];
        if (asked) for (const v of [shared, mine]) if (v != null && here != null && v !== here) next.settled.push([here, v]);
        if (step === 'reload') assert.equal(nowShared, shared, `opening the page changed the shared copy: ${say}`); else assert.equal(nowShared, nowMine, `after Sync both are the same: ${say}`);
        if (!asked && shared != null) assert.ok(inShared != null && knows(inShared, shared, next.settled), `written over without a question: ${say}`);
        if (!asked && mine != null) assert.ok(here != null && knows(here, mine, next.settled), `this device's version was dropped without a question: ${say}`);
      }
      checked++; await every(next, left - 1, order); parents.length = kept;
    }
  }
  await every(begin, STEPS, []); assert.ok(questions > 0);
  console.log(`PASS every order of up to ${STEPS} steps on two devices (${checked} checked): no version of a set is lost without a question`);
})().catch((e) => { console.error(e); process.exit(1); });
