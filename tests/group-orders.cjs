// A benchmark group and a saved set that uses it, on two devices: whatever order they replace the group (which changes the set too),
// change the set by itself, save, sync and reopen the page in, neither may lose a version without a question, one question covers both
// when they changed together, and after a press both devices agree. That holds too when the other device saves while a question is open.
// And a set that uses the group still does afterwards, wherever each of them was changed, while another set, which holds the picks the group
// sometimes gets by chance, never changes.
// Runs the page's own code through every order of up to four steps.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8'), from = src.indexOf('  function merge(remote'), to = src.indexOf('  function askToken()', from);
const STEPS = Number(process.argv[2] || 4), copy = (o) => JSON.parse(JSON.stringify(o ?? {})), G = 'Benchmarks: Office';
const device = new Function('env', `
  let sets = {}, base = null, syncing = false, token = 'x', lastSyncOk = '', failed = '', kept = {};
  const S = { activeSet: '' }, BUILTIN_SETS = {}, SETS_KEY = 's', BASE_KEY = 'b', TOKEN_KEY = 't', SYNC_FILE = 'f', GROUP = 'Benchmarks: ', isGroup = (n) => n.startsWith(GROUP);
  const store = (k, v) => { kept[k] = v; }, readKey = (k) => kept[k] || '', save = () => {}, renderSetSelect = () => {}, refreshGroups = () => {}, saveSays = () => {}, followSet = () => false, setTimeout = () => {}, $ = () => ({ showPopover() {} });
  const setSync = (state, detail) => { failed = state === 'error' || state === 'offline' ? detail : ''; };
  const copy = (o) => JSON.parse(JSON.stringify(o ?? {})), same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null), sameRecipe = (a, b) => same(a.customWeights, b.customWeights), usesIt = sameRecipe, recipeOf = ({ customWeights }) => ({ customWeights }), alsoChanged = () => {}, stayInGroup = () => {};
  const publicSets = copy, withLocalSubPlans = (remote) => remote, unsynced = () => !same(publicSets(sets), publicSets(base));
  const gist = async (method, body) => {
    if (method === 'PATCH') env.shared = JSON.parse(body.files[SYNC_FILE].content).sets;
    return { ok: true, status: 200, json: async () => ({ files: { [SYNC_FILE]: { content: JSON.stringify({ sets: env.shared }) } } }) };
  };
  ${src.slice(from, to)}
  choose = async (question) => env.answer(question);
  return { press: () => sync(true), open: catchUp, failed: () => failed, get: () => ({ sets: copy(sets), base: copy(base), unsent: readKey(UNSENT_KEY) }), put: (s) => { sets = copy(s.sets); base = copy(s.base); store(UNSENT_KEY, s.unsent); } };`);
(async () => {
  const env = { shared: {}, answer: null }, devices = [device(env), device(env)]; let serial = 0;
  // A version is what is in it: every change writes a number never used before. Each knows what it was made from
  const parents = new Map(), key = (name, v) => `${name} ${JSON.stringify(v)}`, trail = [], made = (name, v, ...before) => { const k = key(name, v), old = parents.get(k); trail.push([k, old]); parents.set(k, [...(old || []), ...before.map((b) => key(name, b))]); return v; },
    forget = (mark) => { while (trail.length > mark) { const [k, old] = trail.pop(); if (old) parents.set(k, old); else parents.delete(k); } }; // what one order of steps made is unknown in the next
  const knows = (name, v, old, settled) => { const seen = new Set(), todo = [key(name, v)], goal = key(name, old); while (todo.length) { const c = todo.pop(); if (c === goal) return true; if (seen.has(c)) continue; seen.add(c); todo.push(...(parents.get(c) || []), ...settled.filter(([a]) => a === c).map(([, b]) => b)); } return false; };
  const first = { [G]: made(G, { customWeights: { r: 0 } }), mine: made('mine', { customWeights: { r: 0 }, look: 0 }), other: { customWeights: { r: -1 }, look: 0 } };
  let checked = 0, together = 0, crossed = 0, followed = 0;
  // Without a connection. replace: the group, and the set if it uses it. match: the same, with the picks of the other set. change: something else in the set. repick: other benchmarks in the
  // set, away from the group. use: the group in the set. back: the picks everything started with, in the set
  const apart = new Set(), uses = (sets) => sets.mine.customWeights.r === sets[G].customWeights.r; // apart: versions of the set with picks of their own
  function alter(d, how) {
    const { [G]: group, mine, other } = d.sets, r = how === 'match' ? other.customWeights.r : ++serial; d.unsent = '1';
    if (how === 'back') { if (mine.customWeights.r === 0) return false; d.sets = { [G]: group, mine: made('mine', { ...mine, customWeights: { r: 0 } }, mine), other }; return true; }
    if (how === 'match' && group.customWeights.r === r) return false;
    const used = uses(d.sets), own = (v) => { const now = made('mine', v, mine); if (how === 'repick' || (how === 'change' && !used)) apart.add(key('mine', now)); return now; };
    d.sets = { other, [G]: how === 'replace' || how === 'match' ? made(G, { customWeights: { r } }, group) : group,
      mine: how === 'change' ? own({ ...mine, look: r }) : how === 'use' ? own({ ...mine, look: r, customWeights: group.customWeights }) : how === 'repick' || used ? own({ ...mine, customWeights: { r } }) : mine };
  }
  const about = (q, n) => n === G ? /group “Office”/.test(q) : /“mine”/.test(q);
  const settle = (next, n, here, ...others) => { for (const v of others) if (key(n, v) !== key(n, here)) next.settled.push([key(n, here), key(n, v)]); };
  // press (…): how each question is answered. A second word: while the first question is open, the other device does that and saves
  const steps = [['replace'], ['match'], ['change'], ['repick'], ['use'], ['back'], ...[['mine', 'mine'], ['theirs', 'theirs'], ['mine', 'theirs'], ['theirs', 'mine'], ['', '']].map((a) => ['press', a]), ...['replace', 'change'].flatMap((how) => ['mine', 'theirs', ''].map((a) => ['press', [a, a], how])), ['open']];
  async function every(state, more, log) {
    if (!more) return;
    for (const i of [0, 1]) for (const [step, answers, meanwhile] of steps) {
      const mark = trail.length, next = structuredClone(state), own = state.devices[i].sets, order = [...log, `${'AB'[i]} ${step}${answers ? ` (${answers.join('/') || 'closed'}${meanwhile ? `, meanwhile ${'BA'[i]} ${meanwhile}` : ''})` : ''}`], say = order.join(', ');
      if (step !== 'press' && step !== 'open') { if (alter(next.devices[i], step) === false) continue; if (step === 'back') next.back = true; }
      else {
        const asked = []; let before = copy(state.shared); // before: the shared copy as this device's last look found it
        const reply = async (q) => { asked.push([q, copy(env.shared)]); if (meanwhile && asked.length === 1) await cross(); return answers?.[asked.length - 1] ?? answers?.[1]; };
        const cross = async () => { // asked, the other device keeps its own
          const j = 1 - i, d = next.devices[j], there = copy(env.shared), asks = []; alter(d, meanwhile); const theirs = copy(d.sets);
          env.answer = async (q) => { asks.push(q); return 'mine'; }; devices[j].put(d); await devices[j].press(); env.answer = reply; next.devices[j] = devices[j].get(); before = copy(env.shared);
          for (const n of [G, 'mine']) { if (asks.some((q) => about(q, n))) settle(next, n, before[n], there[n], theirs[n]); assert.ok(knows(n, before[n], there[n], next.settled), `${n} was written over by the other device: ${say}`); }
        };
        env.shared = copy(state.shared); env.answer = reply; devices[i].put(state.devices[i]); await devices[i][step](); assert.equal(devices[i].failed(), '', say); if (step === 'open') assert.equal(asked.length, 0, `opening asked: ${say}`);
        if (step === 'press' && ((!asked.length && (meanwhile || answers[0] !== 'mine')) || (answers[0] !== answers[1] && asked.length < 2))) continue; // no such answer to give, or nothing to cross
        assert.ok(asked.length <= (meanwhile ? 4 : 2), `asked ${asked.length} times: ${say}`); if (meanwhile) crossed++; else if (asked.some(([q]) => /, with “mine”,/.test(q))) { together++; assert.equal(asked.length, 1, `asked about the set again: ${say}`); }
        next.devices[i] = devices[i].get(); next.shared = env.shared; const closed = asked.length > 0 && !answers[0], here = next.devices[i].sets;
        for (const place of [here, next.shared]) if (![own.mine, before.mine].some((v) => key('mine', v) === key('mine', place.mine))) { // it moved with its group: the rest of it is one of the two versions there were
          const from = [own, before].filter((v) => uses(v) && v.mine.look === place.mine.look).map((v) => v.mine); assert.ok(from.length && uses(place), `a set was changed for no reason: ${say}`); made('mine', place.mine, ...from); followed++;
        }
        // unless the question about the group itself is still open
        if (step === 'press' && !(closed && asked.some(([q]) => about(q, G)))) for (const place of [here, next.shared]) if (!apart.has(key('mine', place.mine)) && !(next.back && place.mine.customWeights.r === 0)) assert.ok(uses(place), `the set no longer uses its group: ${say}`);
        for (const at of [here, next.shared]) assert.deepEqual(at.other, first.other, `a set that has nothing to do with it was changed: ${say}`);
        for (const n of [G, 'mine']) {
          const now = next.shared[n], here = next.devices[i].sets[n]; assert.ok(now && here, `${n} is gone: ${say}`);
          if (!closed) for (const [q, was] of asked) if (about(q, n)) settle(next, n, here, was[n], own[n]);
          assert.ok(knows(n, now, before[n], next.settled), `${n} was written over without a question: ${say}`); assert.ok(knows(n, here, own[n], next.settled), `this device's ${n} was dropped without a question: ${say}`);
          if (step === 'press' && !closed) assert.deepEqual(now, here, `after a press both are the same: ${say}`);
        }
      }
      checked++; await every(next, more - 1, order); forget(mark);
    }
  }
  await every({ devices: [0, 1].map(() => ({ sets: copy(first), base: copy(first), unsent: '' })), shared: copy(first), settled: [] }, STEPS, []); assert.ok(together > 0 && crossed > 0 && followed > 0);
  console.log(`PASS a group and the set that uses it, in every order of up to ${STEPS} steps on two devices (${checked} checked): nothing lost without a question, also not while one is open (${crossed} times), one question for both (${together} times), the set stays with its group (it moved along ${followed} times), and one that matches by chance is left alone`);
})().catch((e) => { console.error(e); process.exit(1); });
