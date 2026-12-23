// Two devices and one shared copy: whatever order they save, delete, sync and reopen the page in, with or without a connection,
// no saved version of a set may disappear without a question, and opening the page never asks one. Closing a question decides
// nothing. The other device may save once more while a question is open. Runs the page's own merge and sync code through every
// order of up to five steps.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8'), from = src.indexOf('  function merge(remote'), to = src.indexOf('  function askToken()', from);
assert.ok(from > 0 && to > from, 'merge, useSets and sync are where this test looks for them');
const STEPS = Number(process.argv[2] || 5), copy = (o) => JSON.parse(JSON.stringify(o ?? {}));
// One device: that code with everything around it reduced to what it keeps: the sets, what they were at the last sync, and whether
// something couldn't be sent
const device = new Function('env', `
  let sets = {}, base = null, syncing = false, token = 'x', lastSyncOk = '', failed = '', kept = {};
  const S = { activeSet: '' }, BUILTIN_SETS = {}, SETS_KEY = 's', BASE_KEY = 'b', TOKEN_KEY = 't', SYNC_FILE = 'f', GROUP = 'Benchmarks: ', isGroup = (n) => n.startsWith(GROUP);
  const store = (k, v) => { kept[k] = v; }, readKey = (k) => kept[k] || '', save = () => {}, renderSetSelect = () => {}, refreshGroups = () => {}, sameRecipe = () => false, usesIt = () => false, recipeOf = () => ({}), alsoChanged = () => {}, stayInGroup = () => {}, saveSays = () => {}, followSet = () => false, setTimeout = () => {}, $ = () => ({ showPopover() {} });
  const setSync = (state, detail) => { failed = state === 'error' || state === 'offline' ? detail : ''; };
  const copy = (o) => JSON.parse(JSON.stringify(o ?? {})), same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const publicSets = copy, withLocalSubPlans = (remote) => remote, unsynced = () => !same(publicSets(sets), publicSets(base));
  const gist = async (method, body) => {
    if (method === 'PATCH') env.shared = JSON.parse(body.files[SYNC_FILE].content).sets;
    return { ok: true, status: 200, json: async () => ({ files: { [SYNC_FILE]: { content: JSON.stringify({ sets: env.shared }) } } }) };
  };
  ${src.slice(from, to)}
  choose = async () => env.answer();
  return { press: () => sync(true), open: catchUp, failed: () => failed, get: () => ({ sets: copy(sets), base: base && copy(base), unsent: readKey(UNSENT_KEY) }), put: (s) => { sets = copy(s.sets); base = s.base && copy(s.base); store(UNSENT_KEY, s.unsent); } };`);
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
  const begin = { devices: [0, 1].map(() => ({ sets: whole(), base: whole(), unsent: '' })), shared: whole(), deleted: [null, null], sharedDeleted: null, settled: [] };
  let checked = 0, questions = 0, left = 0, crossed = 0;
  // save and delete: without a connection. press: Save or "Sync now" with one, which sends everything. crossed: the same, and while it
  // asks, the other device saves something new and sends it. open: the page opens, or comes back
  async function every(state, more, log) {
    if (!more) return;
    for (const i of [0, 1]) for (const step of ['save', 'delete', 'press', 'crossed', 'open']) for (const answer of step === 'press' || step === 'crossed' ? ['mine', 'theirs', ''] : ['']) {
      const mine = id(state.devices[i].sets), shared = id(state.shared), next = structuredClone(state), kept = parents.length;
      const order = [...log, `${'AB'[i]} ${step}${(step === 'press' || step === 'crossed') && answer !== 'mine' ? ` (${answer || 'closed'})` : ''}`], say = order.join(', ');
      if (step === 'save') { next.devices[i].sets.mine = { v: version(mine ?? state.deleted[i]) }; next.devices[i].unsent = '1'; }
      else if (step === 'delete') { if (mine == null) continue; delete next.devices[i].sets.mine; next.deleted[i] = version(mine); next.devices[i].unsent = '1'; }
      else {
        // `before`: the shared version this device's last look found. about: the ones it asked about
        let asked = 0, before = shared; const about = [], ask = async () => { asked++; about.push(id(env.shared)); if (step === 'crossed' && asked === 1) await cross(); return answer; };
        const cross = async () => { // asked, the other device keeps its own
          const j = 1 - i, d = next.devices[j], there = id(env.shared), v = version(id(d.sets) ?? next.deleted[j]); let asks = 0; d.sets.mine = { v }; d.unsent = '1';
          env.answer = async () => { asks++; return 'mine'; }; devices[j].put(d); await devices[j].press(); env.answer = ask; next.devices[j] = devices[j].get(); before = id(env.shared); assert.equal(before, v, say);
          if (asks && there != null) next.settled.push([v, there]); if (there != null) assert.ok(knows(v, there, next.settled), `written over without a question by the other device: ${say}`);
        };
        env.shared = copy(state.shared); env.answer = ask;
        devices[i].put(state.devices[i]); await devices[i][step === 'crossed' ? 'press' : step](); assert.equal(devices[i].failed(), '', say);
        if (!asked && (step === 'crossed' || (step === 'press' && answer !== 'mine'))) continue; // nothing was asked, so there is no other answer to try, and nothing to cross
        if (step === 'crossed') crossed++;
        assert.ok(asked < (step === 'crossed' ? 3 : 2), `asked again: ${say}`); if (step === 'open') assert.equal(asked, 0, `opening the page asked something: ${say}`);
        const settled = asked > 0 && !!answer; questions += asked; if (asked && !answer) left++;
        next.devices[i] = devices[i].get(); next.shared = env.shared;
        const nowShared = id(next.shared), nowMine = id(next.devices[i].sets);
        if (asked && !answer) { assert.equal(nowShared, before, `closing the question changed the shared copy: ${say}`); assert.equal(nowMine, mine, `closing the question changed this device: ${say}`); }
        if (before != null && nowShared == null) next.sharedDeleted = settled ? version(before, mine ?? state.deleted[i]) : state.deleted[i];
        const inShared = nowShared ?? next.sharedDeleted; if (mine != null && nowMine == null) next.deleted[i] = inShared;
        const here = nowMine ?? next.deleted[i];
        if (settled) for (const v of [...about, mine]) if (v != null && here != null && v !== here) next.settled.push([here, v]);
        if (step !== 'open' && (!asked || answer)) assert.equal(nowShared, nowMine, `after a press both are the same: ${say}`);
        if (before != null && !(settled && about.includes(before))) assert.ok(inShared != null && knows(inShared, before, next.settled), `written over without a question: ${say}`);
        if (!settled && mine != null) assert.ok(here != null && knows(here, mine, next.settled), `this device's version was dropped without a question: ${say}`);
      }
      checked++; await every(next, more - 1, order); parents.length = kept;
    }
  }
  await every(begin, STEPS, []); assert.ok(questions > 0 && left > 0 && crossed > 0);
  console.log(`PASS every order of up to ${STEPS} steps on two devices (${checked} checked): no version of a set is lost without a question, not even one saved while a question is open (${crossed} times), and none is asked when the page opens`);
})().catch((e) => { console.error(e); process.exit(1); });
