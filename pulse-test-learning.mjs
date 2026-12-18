// Run: node pulse-test-learning.mjs   -> PULSE 3.0 step 4: action learning (features, bandit update, reportOutcome(), daily consolidation)
import { Pulse, createBridge, definePack, FEATURES, LEARNING, features, learnedTerm, rewardOf, banditUpdate, consolidate, createNpcState } from './pulse-index.mjs';
import { etaFor, tagSlot, ensureLearning, expectSurprise, countExpect } from './pulse-learning.mjs';

let failures = 0, passed = 0;
const check = (ok, msg) => { if (ok) { passed++; if (process.env.VERBOSE) console.log('  ok:', msg); } else { failures++; console.log('  FAIL:', msg); } };
const section = (t) => console.log(`\n== ${t} ==`);
const throwsMsg = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const softmax = (scores, T) => { const top = Math.max(...Object.values(scores)), e = Object.fromEntries(Object.entries(scores).map(([a, s]) => [a, Math.exp((s - top) / T)])), t = Object.values(e).reduce((x, y) => x + y, 0); return Object.fromEntries(Object.entries(e).map(([a, v]) => [a, v / t])); };

// The spec's toy scene: Bo sees the player shove his friend Carl, again and again, three days apart (feelings settle in between).
const SHOVE = (k) => ({ id: 'shove' + k, facts: { actor: 'player', act: 'shove', target: 'carl', tags: ['rudeness', 'violence'], morality: -80, severity: 70 }, witnesses: [{ id: 'bo', sure: true }] });
const toy = (seed = 'toy') => { const p = new Pulse({ seed });
  p.registerNpc({ id: 'bo', personality: { assertiveness: 90, confidence: 85, impulsiveness: 10, empathy: 60, discipline: 30 }, traits: [], people: { carl: { closeness: 80, tie: 'friend' } } });
  p.registerNpc({ id: 'carl' }); return p; };
// Play the toy scene: every confrontation is reported with `outcome`. -> [{ k, p, considered, intention }]
function playToy(p, outcome, { events = 40, tries = 10 } = {}) {
  const log = []; let n = 0;
  for (let k = 0; k < events && n < tries; k++) {
    const now = k * 72, w = p.observe(SHOVE(k), { now }).witnesses[0];
    log.push({ k, considered: w.considered, intention: w.intention });
    const it = w.intention; if (!it) continue;
    p.tickAll({ now: Math.max(now, it.dueAt) });
    if (it.action === 'confront' && p.drainEvents().some(e => e.intentionId === it.id)) { n++; p.reportOutcome('bo', it.id, outcome, { now: it.dueAt + 0.5 }); }
    else p.drainEvents();
  }
  return log;
}

section('L1. The feature vector x (spec, Action policy)');
{ check(FEATURES.length === 50 && FEATURES[0] === 'bias' && FEATURES.filter(f => f.startsWith('emotion:')).length === 12 && FEATURES.filter(f => f.startsWith('trait:')).length === 8 &&
    FEATURES.filter(f => f.startsWith('tags')).length === 16 && FEATURES.includes('relationship') && FEATURES.includes('belief3'), '50 numbers: bias, 12 emotions, 8 personality values, relationship, top 3 beliefs, reaction, 16 tag slots');
  const p = new Pulse({ seed: 'f' }); p.registerNpc({ id: 'a', personality: { sociability: 100, empathy: 0 }, people: { b: { closeness: 90 } } }); p.registerNpc({ id: 'b' });
  p.believe('a', { subject: 'b', relation: 'is', object: 'kind', confidence: 0.8 }); p.believe('a', { subject: 'b', relation: 'owns', object: 'cart', confidence: 0.4 });
  const npc = p.npcs.get('a'), x = features(npc, { now: 0, reaction: 'outraged', target: 'b', tags: ['steal', 'crime'] });
  check(x.length === 50 && x.every(v => v >= -1 && v <= 1), 'every feature is in -1..1');
  check(x[FEATURES.indexOf('trait:sociability')] === 1 && x[FEATURES.indexOf('trait:empathy')] === -1, 'personality values centred: 100 -> 1, 0 -> -1');
  check(x[FEATURES.indexOf('relationship')] === 0.8 && x[FEATURES.indexOf('belief1')] === 0.8 && x[FEATURES.indexOf('belief2')] === 0.4 && x[FEATURES.indexOf('belief3')] === 0, 'relationship to the target (closeness 90) and the confidence of its top beliefs about them');
  check(x[FEATURES.indexOf('reaction:outraged')] === 1 && FEATURES.filter(f => f.startsWith('reaction:')).every(f => f === 'reaction:outraged' || x[FEATURES.indexOf(f)] === 0), 'the reaction, one-hot');
  check(x[FEATURES.indexOf('tags' + tagSlot('crime'))] === 1 && x[FEATURES.indexOf('tags' + tagSlot('steal'))] === 1 && tagSlot('crime') === tagSlot('crime'), 'the act and its tags, hashed into 16 slots (the same tag, the same slot)');
  const xp = features(npc, { now: 0, reaction: 'approve', target: 'player', tags: [] });
  check(xp[FEATURES.indexOf('relationship')] === (npc.relationship.value - 50) / 50, 'toward the player: the 2.1 relationship');
}

section('L2. The reward (spec, Reward for the action policy)');
{ check(near(rewardOf({ game: -1, mood: -0.2, goal: 0 }), -0.56) && near(rewardOf({ game: 1, mood: 0.5, goal: 1 }), 0.85), 'r = 0.5 x outcome + 0.3 x mood change + 0.2 x goal met');
  check(near(rewardOf({ game: null, mood: 0.5, goal: 1 }), 0.7) && near(rewardOf({ game: null, mood: -0.5, goal: 0 }), -0.3), 'no outcome from the game: its share goes to the other two (0.6 mood + 0.4 goal)');
  check(rewardOf({ game: 1, mood: 1, goal: 1 }) === 1 && rewardOf({ game: -1, mood: -1, goal: 0 }) === -0.8, 'it stays in -1..1');
  check(near(rewardOf({ game: 1, mood: 0, goal: null }), 0.625) && near(rewardOf({ game: -1, mood: 0.2, goal: null }), -0.55), 'goal not known: left out, outcome and mood share its weight (0.625 / 0.375)');
  check(near(rewardOf({ game: null, mood: 0.5, goal: null }), 0.5) && near(rewardOf({ game: null, mood: -0.3 }), -0.3), 'neither outcome nor goal known: the change in mood alone');
  check(rewardOf({ game: 0, mood: 0, goal: null }) === 0 && rewardOf({ game: 0, mood: 0, goal: 1 }) === 0.2 && rewardOf({ game: 0, mood: 0, goal: 0 }) === 0, 'a neutral outcome is not a met goal: unknown stays 0, only a goal the game says was met adds');
  // The spec's example: confronting the player, who shouts back and the relationship drops 10, gives about -0.6.
  const p = toy('ex'); let r = null;
  for (let k = 0; k < 30 && !r; k++) { const w = p.observe(SHOVE(k), { now: k * 72 }).witnesses[0];
    if (w.intention?.action === 'confront') { p.tickAll({ now: w.intention.dueAt }); p.drainEvents(); r = p.reportOutcome('bo', w.intention.id, { outcome: 'failure', relationship: -10 }, { now: w.intention.dueAt + 0.5 }); } }
  check(r && r.ok && r.reward.r <= -0.45 && r.reward.r >= -0.75 && r.relationship.player === -10, `confront, the player shouts back, relationship -10: reward ${r?.reward.r} (spec: about -0.6)`);
  check(r.felt.frustrated > 0 && r.felt.angry > 0 && r.reward.mood < 0, 'it feels the failure (frustrated, angry after a fight), so its mood falls');
}

section('L3. The bandit update (spec, Update rules)');
{ const L = { w: {}, rbar: 0, outcomes: 0 }, x = new Array(50).fill(0); x[0] = 1; x[5] = 0.5;
  const u = banditUpdate(L, 'confront', x, -0.6, 0.05);
  check(near(L.w.confront[0], 0.05 * -0.6 * 1) && near(L.w.confront[5], 0.05 * -0.6 * 0.5) && L.w.confront[1] === 0, 'w_a <- w_a + eta (r - rbar) x');
  check(near(L.rbar, 0.1 * -0.6) && near(u.after, 0.05 * -0.6 * 1.25, 1e-4), 'rbar <- 0.9 rbar + 0.1 r');
  banditUpdate(L, 'confront', x, -0.06, 0.05);
  check(near(L.w.confront[0], -0.03), 'a result no better or worse than usual (r = rbar) moves nothing');
  check(near(etaFor(0), 0.025) && near(etaFor(100), 0.1) && near(etaFor(50), 0.0625), 'eta = 0.05 x 0.5..2 by how strong the top emotion was: big moments teach more');
  for (let i = 0; i < 400; i++) banditUpdate(L, 'avoid', x, i % 2 ? 1 : -1, 0.1);
  check(L.w.avoid.every(v => v >= -1 && v <= 1) && L.rbar >= -1 && L.rbar <= 1, 'each weight is clamped to -1..1');
}

section('L4. Learning nudges, it does not rule: the 30% cap');
{ const L = { w: { confront: new Array(50).fill(1), avoid: new Array(50).fill(-1) } }, x = new Array(50).fill(1);
  check(learnedTerm(L, 'confront', x, 0.8) === 0.24 && learnedTerm(L, 'avoid', x, 0.8) === -0.24, 'saturated weights add at most 30% of the prior, either way');
  check(learnedTerm(L, 'avoid', x, -0.5) === -0.15 && learnedTerm(L, 'confront', x, 0) === 0, 'the cap follows the size of the prior; a zero prior learns nothing');
  check(learnedTerm(L, 'report', x, 1) === 0 && learnedTerm(null, 'confront', x, 1) === 0, 'cold start: no weights, no learned part');
}

section('L5. Learning works (spec, Tests to add): confronting always goes badly');
{ const log = playToy(toy('toy'), { outcome: 'failure', relationship: -10 }, { tries: 10 });
  const chances = log.filter(l => l.considered?.p?.confront != null).map(l => l.considered.p.confront);
  const tries = log.filter(l => l.intention?.action === 'confront').length;
  check(tries >= 2 && tries <= 10, `the NPC confronted ${tries} times before it learned`);
  check(chances[chances.length - 1] <= chances[0] / 2, `the chance of confronting halves within 10 tries (${chances[0]} -> ${chances[chances.length - 1]})`);
  // never below what the 30% cap allows: the learned part never exceeds 0.3 |prior|, and the chance never drops under the floor that gives
  let floorOk = true, capOk = true;
  for (const { considered: c } of log) {
    if (!c?.prior?.confront) continue;
    const cap = LEARNING.share * Math.abs(c.prior.confront);
    if ((c.learned?.confront ?? 0) < -cap - 1e-9) capOk = false;
    const floor = softmax({ ...c.scores, confront: c.prior.confront - cap }, c.T).confront;
    if (c.p.confront < floor - 0.011) floorOk = false;   // p is rounded to 2 places
  }
  check(capOk && floorOk, 'and never goes below what the 30% cap allows');
  // the control: the same scene with neutral outcomes keeps confronting
  const ctl = playToy(toy('toy'), 'neutral', { tries: 10 }).filter(l => l.considered?.p?.confront != null).map(l => l.considered.p.confront);
  check(ctl.slice(0, chances.length).every(v => v > chances[0] * 0.6), 'with neutral outcomes the chance stays where it was (the control)');
  // when it goes well, it confronts more (up to the cap)
  const good = playToy(toy('toy'), 'success', { tries: 10 }).filter(l => l.considered?.p?.confront != null).map(l => l.considered.p.confront);
  check(good[good.length - 1] > chances[0], `when confronting works, the chance rises (${chances[0]} -> ${good[good.length - 1]})`);
}

section('L6. What is learned depends on the context (spec, worked example: Bisi and ask_for_money)');
{ const p = new Pulse({ seed: 'bisi', packs: [definePack({ id: 'town', tagAttitudes: { expensive: { sliders: { sociability: 25, ambition: 20 } } } })] });
  p.registerNpc({ id: 'bisi', personality: { empathy: 25, assertiveness: 75, impulsiveness: 30 } });
  p.believe('bisi', { subject: 'player', relation: 'is', object: 'rich', confidence: 0.8 });
  const npc = p.npcs.get('bisi');
  const ask = p.intend('bisi', { action: 'ask_for_money', target: 'player', delay: 0 }, { now: 0 });
  check(ask.ok, 'Bisi means to ask the rich player for money');
  // a chosen (not scripted) one: let the policy pick it from a flashy event, then report a rude refusal
  let it = null;
  for (let k = 0; k < 60 && !it; k++) { const w = p.observe({ id: 'flash' + k, facts: { actor: 'player', act: 'wear', object: 'watch', tags: ['expensive', 'luxury'], morality: 10 }, witnesses: [{ id: 'bisi', sure: true }] }, { now: 10 + k * 48 }).witnesses[0];
    if (w.intention?.action === 'ask_for_money') it = w.intention; }
  check(!!it, 'the policy itself picks ask_for_money once she believes the player is rich');
  const ctx = (tags) => features(npc, { now: it.createdAt, reaction: 'approve', target: 'player', tags });
  const before = { rich: learnedTerm(npc.learning, 'ask_for_money', ctx(['wear', 'expensive', 'luxury']), 1), plain: learnedTerm(npc.learning, 'ask_for_money', ctx(['greet']), 1) };
  p.tickAll({ now: it.dueAt }); p.drainEvents();
  const r = p.reportOutcome('bisi', it.id, { outcome: -1, relationship: -5 }, { now: it.dueAt + 0.5 });
  const after = { rich: learnedTerm(npc.learning, 'ask_for_money', ctx(['wear', 'expensive', 'luxury']), 1), plain: learnedTerm(npc.learning, 'ask_for_money', ctx(['greet']), 1) };
  check(r.reward.r < 0 && after.rich < before.rich, `the player refuses rudely: negative reward (${r.reward.r}), and asking scores lower in flashy contexts (${before.rich} -> ${after.rich})`);
  check(after.rich - before.rich < after.plain - before.plain, 'more so for contexts tagged expensive than for others');
  // a different save, the same seed, a different player: different weights
  const other = new Pulse({ seed: 'toy' }); other.registerNpc({ id: 'bo', personality: { assertiveness: 90, confidence: 85, impulsiveness: 10, empathy: 60, discipline: 30 }, traits: [], people: { carl: { closeness: 80, tie: 'friend' } } }); other.registerNpc({ id: 'carl' });
  const a = toy('toy'); playToy(a, 'failure', { tries: 4 }); playToy(other, 'success', { tries: 4 });
  check(!same(a.learning('bo').actions, other.learning('bo').actions), 'the same seed with a different player ends with different weights');
}

section('L7. Outcomes the game does not report, and what teaches nothing');
{ // no report: learned at the deadline from mood and goal
  const p = toy('nr'); let w = null;
  for (let k = 0; k < 30 && !w; k++) { const o = p.observe(SHOVE(k), { now: k * 72 }).witnesses[0]; if (o.intention && o.intention.action !== 'avoid' && o.intention.dueAt < o.intention.deadline) w = o.intention; }
  p.tickAll({ now: w.dueAt });
  const mid = p.tickAll({ now: w.dueAt + 1 });
  check(!mid.bo.learning.learned.some(l => l.id === w.id) || w.deadline <= w.dueAt + 1, 'not before its deadline (and a quarter day after acting)');
  const t = p.tickAll({ now: w.deadline + 7 });
  const l = t.bo.learning.learned.find(x => x.id === w.id), rec = p.intentions('bo', { status: 'done' }).find(i => i.id === w.id);
  check(l && rec.outcome.game === null && rec.outcome.goal === null && near(l.r, rec.outcome.mood, 1e-3), 'carried out, no report: neither outcome nor goal is known, so r = the change in mood alone (never assumed a success)');
  check(p.reportOutcome('bo', w.id, 'success', { now: w.deadline + 8 }).reason.includes('already learned'), 'a report after that is too late');
  // expired: the goal was not met
  const q = toy('ex2'); let e = null;
  for (let k = 0; k < 30 && !e; k++) { const o = q.observe(SHOVE(k), { now: k * 72 }).witnesses[0]; if (o.intention && o.intention.action !== 'avoid' && o.intention.action !== 'flee') e = o.intention; }
  q.tickAll({ now: e.dueAt, nearby: { bo: [] } });
  const te = q.tickAll({ now: e.deadline + 30, nearby: { bo: [] } });
  const le = te.bo.learning.learned.find(x => x.id === e.id);
  const er = q.intentions('bo', { status: 'expired' })[0];
  check(te.bo.intentions.expired.includes(e.id) && !le && !er.outcome && er.cause === 'target_unavailable' && te.bo.learning.skipped.some(x => x.id === e.id && x.cause === 'target_unavailable'),
    'expired because its target was never around: nothing learned (it never had the chance), listed as skipped with the cause');
  // blocked by the rules, cancelled, forgotten: nothing learned
  const b = toy('bl'); let bi = null;
  for (let k = 0; k < 30 && !bi; k++) { const o = b.observe(SHOVE(k), { now: k * 72 }).witnesses[0]; if (o.intention && o.intention.dueAt > k * 72) bi = o.intention; }
  b.setWorld({ rules: { forbidActions: [bi.action] } });
  const before = JSON.stringify(b.npcs.get('bo').learning.w);
  b.tickAll({ now: bi.dueAt }); b.tickAll({ now: bi.deadline + 50 });
  const blockedRec = b.intentions('bo', { status: 'blocked' }).find(i => i.id === bi.id);
  check(blockedRec && !blockedRec.outcome && JSON.stringify(b.npcs.get('bo').learning.w) === before, 'blocked by the rules: nothing learned (the rules stopped it, not the choice)');
  // scripted: the game chose it, so no weights move; the outcome is still felt
  const s = toy('sc'); const si = s.intend('bo', { action: 'confront', target: 'player', delay: 0 }, { now: 0 }).intention;
  s.tickAll({ now: 0 }); s.drainEvents();
  const sr = s.reportOutcome('bo', si.id, 'failure', { now: 1 });
  check(sr.ok && sr.learned === null && sr.felt.frustrated > 0 && Object.keys(s.npcs.get('bo').learning?.w ?? {}).length === 0, 'a scripted intention: felt, recorded, but no weights move');
  // errors
  check(throwsMsg(() => s.reportOutcome('bo', 'i99', 1, { now: 2 }), /no intention i99/), 'unknown intention');
  const pend = s.intend('bo', { action: 'avoid', target: 'player', delay: 5 }, { now: 2 }).intention;
  check(s.reportOutcome('bo', pend.id, 1, { now: 2 }).reason.includes('not carried out'), 'not yet carried out: refused');
  check(s.reportOutcome('bo', si.id, 1, { now: 2 }).reason === 'already reported', 'reported twice: refused');
  check(throwsMsg(() => s.reportOutcome('bo', pend.id, 5, { now: 2 }), /outcome must be -1\.\.1/) && throwsMsg(() => s.reportOutcome('bo', pend.id, 'great', { now: 2 }), /outcome must be/) &&
    throwsMsg(() => s.reportOutcome('bo', pend.id, { outcome: 1, mood: 3 }, { now: 2 }), /unknown field "mood"/) && throwsMsg(() => s.reportOutcome('bo', pend.id, { outcome: 1, relationship: 500 }, { now: 2 }), /relationship must be/), 'bad results are clean errors');
}

section('L8. Daily consolidation (spec, Daily consolidation)');
{ const p = toy('cons'); playToy(p, 'failure', { tries: 3 });
  const npc = p.npcs.get('bo'), L = npc.learning, day = p.clock.dayOf(400 * 24);
  p.tickAll({ now: (L.day) * 24 - 1 });   // settle the current day
  const w0 = JSON.parse(JSON.stringify(L.w)), e0 = JSON.parse(JSON.stringify(L.expect)), d0 = L.day;
  p.tickAll({ now: d0 * 24 + 1 });   // the next day
  const a = Object.keys(w0)[0], i = w0[a].findIndex(v => v !== 0);
  check(L.day === d0 + 1 && near(L.w[a][i], Math.round(w0[a][i] * 0.99 * 1e4) / 1e4), 'weights shrink 1% toward 0 once a day: old lessons fade unless repeated');
  const k = Object.keys(e0.counts)[0];
  check(near(L.expect.counts[k], Math.round(e0.counts[k] * 0.95 * 1000) / 1000) && near(L.expect.total, Math.round(e0.total * 0.95 * 1000) / 1000), 'expectation counts shrink 5%');
  const w1 = JSON.stringify(L.w); p.tickAll({ now: d0 * 24 + 5 });
  check(JSON.stringify(L.w) === w1, 'only once per game day');
  const fake = { learning: { w: { confront: [0.5, ...new Array(49).fill(0)] }, expect: { counts: { walk: 10 }, total: 10 }, pending: [], birth: {} }, profile: { personality: {} } };
  consolidate(fake, 10, { now: 0 });
  check(near(fake.learning.w.confront[0], Math.round(0.5 * 0.99 ** 10 * 1e4) / 1e4) && near(fake.learning.expect.counts.walk, Math.round(10 * 0.95 ** 10 * 1000) / 1000), 'a ten-day gap catches up in one pass');
  void day;
  // beliefs drift 2% toward 0.5 unless refreshed; locked facts and lies never move
  const q = new Pulse({ seed: 'drift' }); q.registerNpc({ id: 'm' });
  q.believe('m', { subject: 'sky', relation: 'is', object: 'blue', confidence: 0.9 });
  q.believe('m', { subject: 'moon', relation: 'is', object: 'cheese', confidence: 0.3 });
  q.believe('m', { subject: 'victor', relation: 'killed_by', object: 'mara', locked: true });
  q.believe('m', { subject: 'm', relation: 'works_at', object: 'bank', isLie: true, confidence: 0.8 });
  q.tick('m', { now: 1 }); q.tick('m', { now: 49 });
  const c = (rel, obj, opt = {}) => q.beliefs('m', { relation: rel, object: obj, ...opt })[0].confidence;
  check(near(c('is', 'blue'), 0.5 + 0.4 * 0.98 ** 2, 1e-3), 'an unrefreshed belief drifts 2% a day toward 0.5');
  check(c('is', 'cheese') === 0.3, 'an unsure belief does not grow surer by being left alone (drift only from above)');
  check(c('killed_by', 'mara') === 1 && c('works_at', 'bank', { includeLies: true }) === 0.8, 'locked story facts and lies never move');
  q.inform('m', { source: 'system', subject: 'sky', relation: 'is', object: 'blue' }, { now: 60 }); const fresh = c('is', 'blue');
  q.tick('m', { now: 73 });
  check(c('is', 'blue') === fresh, 'a belief refreshed within the day does not drift');
}

section('L9. Locked facts hold (spec, Tests to add): rumours and decay never change a locked belief');
{ const p = new Pulse({ seed: 'locked' }), ids = ['t1', 't2', 't3', 't4'];
  p.registerNpc({ id: 'mara', beliefs: [{ subject: 'victor', relation: 'killed_by', object: 'mara', locked: true }] });
  for (const id of ids) p.registerNpc({ id });
  const locked = () => p.beliefs('mara', { lockedOnly: true });
  const start = JSON.stringify(locked());
  for (let d = 0; d < 365; d++) {
    const h = d * 24;
    p.inform('mara', { from: ids[d % 4], subject: 'victor', relation: 'killed_by', object: ids[(d + 1) % 4] }, { now: h + 1 });
    if (d % 7 === 0) p.inform('mara', { source: 'system', subject: 'victor', relation: 'killed_by', object: 'mara', negated: true }, { now: h + 2 });
    if (d % 3 === 0) p.observe({ facts: { actor: 't1', act: 'killed', target: 'victor', tags: ['violence'] }, witnesses: ['mara'] }, { now: h + 3 });
    p.tickAll({ now: h + 12 });
  }
  check(JSON.stringify(locked()) === start, 'a year of rumours, contradicting system facts, sightings and daily decay: the locked fact is exactly as it was');
}

section('L10. Player expectations: surprise at what the player rarely does');
{ const L = { expect: { counts: {}, total: 0 } };
  check(expectSurprise(L, ['arrive', 'vehicle']) === 0, 'nothing seen yet: nothing expected, no surprise');
  for (let i = 0; i < 8; i++) countExpect(L, ['walk']);
  countExpect(L, ['arrive']);
  check(expectSurprise(L, ['walk']) < 0.3 && near(expectSurprise(L, ['arrive']), Math.log2(9), 1e-3) && expectSurprise(L, ['arrive', 'vehicle']) === 4, 'surprise = -log2(count / total), capped at 4, for the rarest tag');
  // it scales the reaction's feelings, up to x1.5
  const used = new Pulse({ seed: 'exp' }), fresh = new Pulse({ seed: 'exp' });
  for (const q of [used, fresh]) q.registerNpc({ id: 'r', personality: { empathy: 70 } });
  for (let i = 0; i < 6; i++) used.observe({ facts: { actor: 'player', act: 'walk', tags: ['ordinary'] }, witnesses: ['r'] }, { now: i });
  used.tick('r', { now: 30 }); fresh.tick('r', { now: 30 });
  const ev = { facts: { actor: 'player', act: 'steal', target: 'x', tags: ['crime'], morality: -70, severity: 60 }, witnesses: [{ id: 'r', sure: true }] };
  const a = used.observe(ev, { now: 200 }).witnesses[0], b = fresh.observe(ev, { now: 200 }).witnesses[0];
  const tot = (o) => Object.values(o.felt ?? {}).reduce((x, y) => x + Math.abs(y), 0);
  check(a.expected.surprise === 4 && b.expected.surprise === 0, 'an act never seen from this player is as surprising as it gets');
  check(a.expected.scale === 1.5 && b.expected.scale === 1 && tot(a) > tot(b), `and the reaction's feelings are scaled x1.5 (felt ${tot(b).toFixed(1)} -> ${tot(a).toFixed(1)}, with a slightly stronger reaction too)`);
const n = used.npcs.get('r'); check(n.learning.expect.counts.steal === 1 && n.learning.expect.total > 6, 'the act is counted after it is judged');
  for (let i = 0; i < 3; i++) used.observe({ facts: { actor: 'player', act: 'steal', target: 'x', tags: ['crime'], morality: -70, severity: 60 }, witnesses: [{ id: 'r', sure: true }] }, { now: 300 + i * 50 });
  const c = used.observe(ev, { now: 600 }).witnesses[0];
  check(c.expected.surprise < 2 && c.expected.scale < 1.25, `seen a few times, it surprises less (surprise ${c.expected.surprise}, x${c.expected.scale})`);

}

section('L11. Temperament drift: slow, believable change');
{ const p = toy('drift'); const birth = { ...p.npcs.get('bo').profile.personality };
  for (let k = 0; k < 40; k++) { p.observe(SHOVE(k), { now: k * 24 + 1, react: true }); p.tickAll({ now: k * 24 + 12 }); }
  const now = p.npcs.get('bo').profile.personality, d = p.learning('bo').drift;
  check(Object.keys(d).length > 0 && Object.entries(d).every(([s, v]) => Math.abs(v) <= LEARNING.driftMax && near(now[s] - birth[s], v, 0.05)), `repeated outrage drifts the temperament (${JSON.stringify(d)})`);
  check(Object.values(d).every(v => Math.abs(v) <= 10), 'never more than 10 from its birth values');
  const one = toy('one'); one.observe(SHOVE(0), { now: 1 }); const L = one.npcs.get('bo').learning;
  const pend = L.pending.length; one.tickAll({ now: 30 });
  const dd = one.learning('bo').drift;
  check(Object.values(dd).every(v => Math.abs(v) <= 0.5) && (pend === 0 || Object.keys(dd).length > 0), 'at most 0.5 points per strong event, applied in the daily pass');
  check(same(Object.keys(p.npcs.get('bo').learning.birth), Object.keys(birth)) && p.npcs.get('bo').learning.birth.patience === birth.patience, 'birth values are kept for the limit');
}

section('L12. Rules beat learning');
{ const p = new Pulse({ seed: 'rules', world: { rules: { forbidActions: ['confront'] } } });
  p.registerNpc({ id: 'bo', personality: { assertiveness: 95, confidence: 90, impulsiveness: 10 }, people: { carl: { closeness: 80, tie: 'friend' } } }); p.registerNpc({ id: 'carl' });
  const L = ensureLearning(p.npcs.get('bo'), 1); L.w.confront = new Array(50).fill(1);   // as if it had learned to love confronting
  let chosen = 0;
  for (let k = 0; k < 200; k++) { const w = p.observe(SHOVE(k), { now: k * 5 }).witnesses[0]; if (w.intention?.action === 'confront' || w.considered?.scores?.confront != null) chosen++; p.tickAll({ now: k * 5 + 4 }); }
  check(chosen === 0 && !p.drainEvents().some(e => e.action === 'confront'), 'a masked action is never scored, whatever the weights say');
}

section('L13. Determinism, saves and 2.1 compatibility');
{ const a = toy('det'), b = toy('det');
  playToy(a, 'failure', { tries: 5 }); playToy(b, 'failure', { tries: 5 });
  check(same(a.exportState(), b.exportState()) && same(a.learning('bo'), b.learning('bo')), 'same seed, events and outcomes: same weights, byte for byte');
  // save mid-way, carry on: the same as never saving
  const s = toy('mid'), c = toy('mid'); playToy(s, 'failure', { tries: 3 }); playToy(c, 'failure', { tries: 3 });
  const saved = JSON.parse(JSON.stringify(s.exportState()));
  check(saved.npcs.find(n => n.id === 'bo').learning?.w && saved.npcs.find(n => n.id === 'bo').intentions, 'weights, expectations and outcomes are in the save');
  const l = new Pulse({ seed: 'zz' }); l.importState(saved);
  for (let k = 50; k < 70; k++) { for (const q of [l, c]) { const w = q.observe(SHOVE(k), { now: k * 72 }).witnesses[0]; if (w.intention) { q.tickAll({ now: w.intention.dueAt }); const ev = q.drainEvents().find(e => e.intentionId === w.intention.id); if (ev) q.reportOutcome('bo', w.intention.id, 'failure', { now: w.intention.dueAt + 1 }); } } }
  check(same(l.exportState().npcs, c.exportState().npcs), 'a loaded save keeps learning exactly as the original');
  const bad = (f) => { const x = JSON.parse(JSON.stringify(saved)); f(x.npcs.find(n => n.id === 'bo').learning); return () => new Pulse({ seed: 'x' }).importState(x); };
  check(throwsMsg(bad(L => { L.w.confront = [1, 2]; }), /must be 50 numbers in -1\.\.1/), 'damaged weights are refused');
  check(throwsMsg(bad(L => { L.rbar = 3; }), /rbar must be/) && throwsMsg(bad(L => { delete L.birth.trust; }), /birth must hold/) && throwsMsg(bad(L => { L.pending = [['luck', 1]]; }), /pending must be/), 'and the rest of the learning state is checked too');
  // 2.1 games never get learning state
  const old = new Pulse({ seed: 'old' }); old.registerNpc({ id: 'ava' }); old.react('ava', { type: 'x', tags: ['crime'], morality: -50 }, { now: 1 });
  const t = old.tickAll({ now: 100 });
  check(!('learning' in t.ava) && !('learning' in old.exportNpc('ava')) && !('learning' in old.getNpc('ava')), 'a 2.1 game: no learning in tick results or saves');
}

section('L14. The bridge, and budgets');
{ const p = toy('br'), b = createBridge(p); let it = null;
  for (let k = 0; k < 30 && !it; k++) { const w = b.handle({ method: 'observe', args: [SHOVE(k), { now: k * 72 }] }).result.witnesses[0]; if (w.intention) it = w.intention; }
  b.handle({ method: 'tickAll', args: [{ now: it.dueAt }] });
  const r = b.handle({ method: 'reportOutcome', args: ['bo', it.id, { outcome: 'failure' }, { now: it.dueAt + 0.5 }] });
  check(r.ok && r.result.ok && r.result.reward.r < 0, 'reportOutcome over the bridge');
  check(b.handle({ method: 'learning', args: ['bo'] }).result.outcomes >= 1, 'learning over the bridge');
  check(!('x' in p.intentions('bo', { status: 'all' })[0]), 'intentions() does not show the feature vector');
  // CPU and save size with learning
  const q = new Pulse({ seed: 'cpu' }), ids = Array.from({ length: 100 }, (_, i) => 'n' + i);
  for (const id of ids) q.registerNpc({ id, people: { [ids[(+id.slice(1) + 1) % 100]]: { closeness: 60, tie: 'friend' } } });
  for (let k = 0; k < 30; k++) q.observe({ facts: { actor: 'player', act: 'shove', target: ids[k % 100], tags: ['rudeness'], morality: -60, severity: 60 }, witnesses: ids.slice((k * 7) % 90, (k * 7) % 90 + 10) }, { now: k });
  q.tickAll({ now: 31 });
  const t0 = performance.now(); for (let k = 0; k < 50; k++) q.tickAll({ now: 32 + k * 0.1 }); const per = (performance.now() - t0) / 50;
  check(per < 20, `100 NPCs tick in ${per.toFixed(2)} ms with learning (spec target 2 ms; checked loosely)`);
  console.log(`  100 NPCs with learning: ${per.toFixed(2)} ms per tickAll`);
  const bo = p.exportNpc('bo'), lb = JSON.stringify(bo.learning).length;
  check(lb < 8000, `the learning state of an NPC that has learned ${Object.keys(bo.learning.w).length} actions saves in ${lb} bytes`);
  console.log(`  learning state: ${lb} bytes for ${Object.keys(bo.learning.w).length} actions`);
  void consolidate; void createNpcState;
}

section('L15. The game sees intentions, not the learning kept inside them; nudges wait in a bounded queue');
{ const p = toy('view'); let w;
  for (let k = 0; k < 10 && !w; k++) w = p.observe(SHOVE(k), { now: k * 72 }).witnesses[0].intention;
  const raw = p.npcs.get('bo').intentions.list.find(i => i.id === w.id);
  check(Array.isArray(raw.x) && raw.moodAt != null && raw.peak != null, 'inside, an intention keeps its context x, mood and top feeling for learning');
  check(!('x' in w) && !('moodAt' in w) && !('peak' in w) && p.intentions('bo').every(i => !('x' in i) && !('moodAt' in i) && !('peak' in i)), 'observe() and intentions() show none of them');
  const L = ensureLearning(p.npcs.get('bo'), 0); L.pending = [];
  for (let k = 0; k < 200; k++) p.observe(SHOVE(100 + k), { now: 5 });   // a crowd of strong moments within one day, no tick in between
  check(L.pending.length > 0 && L.pending.length <= LEARNING.pendingMax, `at most ${LEARNING.pendingMax} temperament nudges wait for the daily pass (${L.pending.length})`); }

section('L16. Belief decay follows each belief: how long it has gone unrefreshed, not how long since the last pass');
{ const D = 24, T = 20 * D, drift = (c, d) => Math.round((0.5 + (c - 0.5) * 0.98 ** d) * 1e6) / 1e6;
  const town = () => { const q = new Pulse({ seed: 'stale' }); q.registerNpc({ id: 'm' });
    q.believe('m', { subject: 'well', relation: 'is', object: 'dry', confidence: 0.9 }, { now: 0 });                 // never refreshed
    q.believe('m', { subject: 'mill', relation: 'is', object: 'closed', confidence: 0.9 }, { now: 0 });
    q.believe('m', { subject: 'mill', relation: 'is', object: 'closed', confidence: 0.9 }, { now: T - 5 * D });       // refreshed halfway
    q.believe('m', { subject: 'inn', relation: 'is', object: 'full', confidence: 0.9 }, { now: 0 });
    q.believe('m', { subject: 'inn', relation: 'is', object: 'full', confidence: 0.9 }, { now: T - 6 });              // refreshed just before
    q.believe('m', { subject: 'victor', relation: 'killed_by', object: 'mara', locked: true }, { now: 0 });
    q.believe('m', { subject: 'm', relation: 'works_at', object: 'bank', isLie: true, confidence: 0.8 }, { now: 0 });
    return q; };
  const conf = (q, rel, obj, opt = {}) => q.beliefs('m', { relation: rel, object: obj, ...opt })[0].confidence;
  // One pass covering the last 10 days (the NPC was last consolidated at day 10).
  const q = town(); ensureLearning(q.npcs.get('m'), 10); const out = consolidate(q.npcs.get('m'), 10, { now: T, hoursPerDay: D });
  check(conf(q, 'is', 'dry') === Math.round(drift(0.9, 10) * 1e3) / 1e3, `stale for the whole interval: fades all 10 days (${conf(q, 'is', 'dry')})`);
  check(conf(q, 'is', 'closed') === Math.round(drift(0.9, 5) * 1e3) / 1e3, `refreshed halfway: fades only the 5 days since (${conf(q, 'is', 'closed')}, not ${Math.round(drift(0.9, 10) * 1e3) / 1e3})`);
  check(conf(q, 'is', 'full') === 0.9, 'refreshed 6 hours before the pass: does not fade');
  check(conf(q, 'killed_by', 'mara') === 1 && conf(q, 'works_at', 'bank', { includeLies: true }) === 0.8, 'locked facts and lies are unchanged');
  check(out.beliefs === 2, 'the pass reports the two beliefs that faded');
  // Never more days than the pass covers: a belief stale for 20 days, in a pass covering 3, fades 3 (the earlier passes faded the rest).
  const r = town(); ensureLearning(r.npcs.get('m'), 17); consolidate(r.npcs.get('m'), 3, { now: T, hoursPerDay: D });
  check(conf(r, 'is', 'dry') === Math.round(drift(0.9, 3) * 1e3) / 1e3, 'a pass never fades a belief for more days than it covers');
  // Through tick(): a game ticked every day and one ticked once after a long gap agree, belief by belief.
  const play = (daily) => { const g = new Pulse({ seed: 'gap' }); g.registerNpc({ id: 'm' });
    g.believe('m', { subject: 'well', relation: 'is', object: 'dry', confidence: 0.9 }, { now: 1 });
    g.believe('m', { subject: 'mill', relation: 'is', object: 'closed', confidence: 0.9 }, { now: 1 });
    g.believe('m', { subject: 'inn', relation: 'is', object: 'full', confidence: 0.9 }, { now: 1 });
    g.tick('m', { now: 2 });
    for (let d = 1; d <= 12; d++) {
      if (d === 6) g.believe('m', { subject: 'mill', relation: 'is', object: 'closed', confidence: 0.9 }, { now: d * D + 1 });
      if (d === 12) g.inform('m', { source: 'system', subject: 'inn', relation: 'is', object: 'full' }, { now: d * D - 3 });
      if (daily || d === 12) g.tick('m', { now: d * D + 2 });
    }
    return JSON.stringify(g.beliefs('m').map(b => [b.object, b.confidence]).sort()); };
  check(play(true) === play(false), `daily ticks and one tick after 12 days give the same beliefs: ${play(false)}`);
  const first = new Pulse({ seed: 'gap0' }); first.registerNpc({ id: 'm' });
  first.believe('m', { subject: 'well', relation: 'is', object: 'dry', confidence: 0.9 }, { now: 1 });
  const t1 = first.tick('m', { now: 30 * D });
  check(t1.learning.consolidated == null && first.beliefs('m')[0].confidence === 0.9, 'the very first tick only starts the clock: nothing fades for days before the NPC was ever consolidated');
}

section('L17. Only what the NPC actually tried teaches it: one case each');
{ // Find the first intention bo chooses itself that passes `ok`, in a fresh toy town.
  const first = (seed, ok) => { const p = toy(seed); let it = null;
    for (let k = 0; k < 40 && !it; k++) { const o = p.observe(SHOVE(k), { now: k * 72 }).witnesses[0].intention; if (o && ok(o)) it = o; else if (o) { p.tickAll({ now: k * 72 + 70 }); p.drainEvents(); } }
    return { p, it, w: () => p.npcs.get('bo').learning?.outcomes ?? 0 }; };   // w(): how many outcomes it has learned from
  const tried = (o) => o.action === 'confront';
  // (a) It tried and it failed: the game says so, and it learns that.
  { const { p, it } = first('case-a', tried); p.tickAll({ now: it.dueAt }); p.drainEvents();
    const before = p.npcs.get('bo').learning.w.confront ? 1 : 0;
    const r = p.reportOutcome('bo', it.id, { outcome: 'failure', goalMet: false }, { now: it.dueAt + 0.5 });
    check(r.ok && r.reward.goal === 0 && r.reward.r < -0.4 && r.learned.after < r.learned.before && before === 0, `(a) attempted and failed: learned, r = ${r.reward.r} (confronting scores lower in this context)`); }
  // (b) Its target was never around before the deadline: the action never went out.
  { const { p, it, w } = first('case-b', (o) => o.target === 'player' && o.action !== 'avoid' && o.action !== 'flee');
    p.tickAll({ now: it.dueAt, nearby: { bo: [] } }); const w0 = w();
    const t = p.tickAll({ now: it.deadline + 1, nearby: { bo: [] } }), rec = p.intentions('bo', { status: 'all' }).find(i => i.id === it.id);
    check(rec.status === 'expired' && rec.cause === 'target_unavailable' && rec.reason === 'deadline' && !rec.outcome && w() === w0 && !t.bo.learning.learned.length && t.bo.learning.skipped.some(x => x.id === it.id),
      '(b) target unavailable until its deadline: expired (cause target_unavailable), no weights move');
    check(p.reportOutcome('bo', it.id, 'failure', { now: it.deadline + 2 }).ok === false, '(b) and the game cannot report a failure for it'); }
  // (b2) It went out, but the game could not play it out (the target had gone by then): the game says not_attempted.
  { const { p, it, w } = first('case-b2', tried); p.tickAll({ now: it.dueAt }); p.drainEvents(); const w0 = w(), ws0 = JSON.stringify(p.npcs.get('bo').learning.w), e0 = JSON.stringify(p.npcs.get('bo').emotions), rel0 = p.npcs.get('bo').relationship.value;
    const r = p.reportOutcome('bo', it.id, 'not_attempted', { now: it.dueAt + 0.5 }), rec = p.intentions('bo', { status: 'done' }).find(i => i.id === it.id);
    check(r.ok && r.attempted === false && r.learned === null && rec.outcome.attempted === false && rec.outcome.r === null, "(b2) reported 'not_attempted': recorded as not attempted");
    check(w() === w0 && JSON.stringify(p.npcs.get('bo').learning.w) === ws0 && JSON.stringify(p.npcs.get('bo').emotions) === e0 && p.npcs.get('bo').relationship.value === rel0, '(b2) no weights move, no feelings, no relationship change');
    const t = p.tickAll({ now: it.deadline + 30 });
    check(!t.bo.learning.learned.some(x => x.id === it.id) && p.reportOutcome('bo', it.id, 'failure', { now: it.deadline + 31 }).reason === 'already reported', '(b2) and nothing is learned from it at its deadline either');
    check(throwsMsg(() => p.reportOutcome('bo', it.id, { attempted: false, outcome: 'failure' }, { now: 1 }), /not attempted has no outcome/), '(b2) not attempted with an outcome is an error'); }
  // (c) The simulation held it back (the gossip budget was used every tick) until its deadline.
  { const { p, it, w } = first('case-c', (o) => o.action === 'tell');
    p._tells = { at: it.dueAt, used: 3 };   // as if other NPCs had already used this tick's 3 tells
    const t0 = p.tickAll({ now: it.dueAt }), w0 = w();   // (counted after this tick: older intentions may learn in it)
    check(t0.bo.intentions.waiting.some(x => x.id === it.id && x.reason === 'gossip_budget'), '(c) due, but held back by the gossip budget');
    const t = p.tickAll({ now: it.deadline + 1 }), rec = p.intentions('bo', { status: 'all' }).find(i => i.id === it.id);
    check(rec.status === 'expired' && rec.cause === 'delayed' && w() === w0 && t.bo.learning.skipped.some(x => x.id === it.id && x.cause === 'delayed'), '(c) delayed by the simulation past its deadline: expired (cause delayed), nothing learned'); }
  // (c2) Delayed because nobody ticked the NPC: it catches up late, really goes out, and then teaches as usual.
  { const { p, it } = first('case-c2', tried); const t = p.tickAll({ now: it.deadline + 1 }), ev = p.drainEvents().find(e => e.intentionId === it.id);
    check(ev?.late === true && t.bo.intentions.emitted.some(e => e.intentionId === it.id), '(c2) missed ticks: it goes out late');
    const r = p.reportOutcome('bo', it.id, 'success', { now: it.deadline + 2 });
    check(r.ok && r.learned.after > r.learned.before, '(c2) it was tried, so its outcome teaches'); }
  // (d) The rules forbid it by the time it falls due.
  { const { p, it, w } = first('case-d', (o) => o.dueAt > o.createdAt && o.action !== 'avoid'), w0 = w();
    p.setWorld({ rules: { forbidActions: [it.action] } });
    const t = p.tickAll({ now: it.dueAt }), rec = p.intentions('bo', { status: 'all' }).find(i => i.id === it.id);
    check(rec.status === 'blocked' && w() === w0 && t.bo.learning.skipped.some(x => x.id === it.id && x.status === 'blocked' && x.reason === 'forbidActions'), '(d) blocked by the world rules: nothing learned, skipped with the rule');
    check(p.reportOutcome('bo', it.id, 'failure', { now: it.dueAt + 1 }).ok === false, '(d) and the game cannot report a failure for it'); }
  // (e) Goal and outcome are separate: a neutral or good outcome says nothing about the goal unless the game says so.
  { const r = (goalMet, outcome = 'success') => { const { p, it } = first('case-e', tried); p.tickAll({ now: it.dueAt }); p.drainEvents();
      return p.reportOutcome('bo', it.id, goalMet === undefined ? outcome : { outcome, goalMet }, { now: it.dueAt + 0.5 }).reward; };
    const unknown = r(undefined), met = r(true), missed = r(false), neutral = r(undefined, 'neutral');
    check(unknown.goal === null && neutral.goal === null && met.goal === 1 && missed.goal === 0, 'goalMet left out: the goal is not known (null), for a success or a neutral outcome alike');
    check(met.r > unknown.r && unknown.r > missed.r, `success with the goal met ${met.r} > goal unknown ${unknown.r} > goal missed ${missed.r}`);
    check(near(neutral.r, rewardOf({ game: 0, mood: neutral.mood, goal: null }), 1e-3), 'a neutral outcome, goal unknown: only the mood counts, never a met goal');
    const { p } = first('case-e2', tried);
    check(throwsMsg(() => p.reportOutcome('bo', 'i1', { outcome: 1, goalMet: 'yes' }, { now: 1 }), /goalMet must be true, false/), 'goalMet must be true or false (or left out)'); }
}

console.log(`\n${passed} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
