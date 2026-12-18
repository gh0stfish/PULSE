// Run: node pulse-test-beliefs.mjs   -> PULSE 3.0 step 2: beliefs and observe() (triples, source weights, locked facts, imply rules)
import { Pulse, PRESETS, createBridge, BeliefStore, BELIEF_SOURCES, BELIEF_LIMITS, sourceWeight, eventTriples, impliedBy, defineWorld, DEFAULT_IMPLIES,
  noticeChance, PERCEPTION } from './pulse-index.mjs';

let failures = 0, passed = 0;
const check = (ok, msg) => { if (ok) passed++; else { failures++; console.log('  FAIL:', msg); } };
const section = (t) => console.log(`\n== ${t} ==`);
const throwsMsg = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b, eps = 0.001) => Math.abs(a - b) <= eps;
const conf = (p, id, rel, obj, q = {}) => p.beliefs(id, { relation: rel, object: obj, ...q })[0]?.confidence ?? null;

const CAR = { text: 'The player drove into the park in a nice car', facts: { actor: 'player', act: 'arrive', object: 'car', place: 'park', tags: ['vehicle', 'expensive'] } };
const town = (extra = {}) => {
  const p = new Pulse({ seed: 'park', world: { setting: 'small town', rules: { canStartConversations: false } }, ...extra });
  p.registerNpc({ id: 'rose', personality: { sociability: 75, empathy: 40, confidence: 60, impulsiveness: 30 } });
  p.registerNpc({ id: 'bisi', people: { rose: { trust: 70, tie: 'friend' } } });
  return p;
};

section('B1. The update rules (spec, Update rules)');
{ const s = new BeliefStore(), t = { subject: 'player', relation: 'owns', object: 'car' };
  let r = s.evidence(t, { source: 'saw', weight: 0.9, now: 1 });
  check(r.change === 'new' && near(r.belief.confidence, 0.9), 'first sighting: c = w x strength = 0.9');
  r = s.evidence(t, { source: 'heard', weight: 0.28, now: 2 });
  check(r.change === 'stronger' && near(r.belief.confidence, 0.9 + 0.1 * 0.28), 'support: c <- c + (1 - c) x w x s');
  r = s.evidence(t, { source: 'heard', weight: 0.4, strength: 0.5, now: 3 });
  check(near(r.belief.confidence, 0.928 + 0.072 * 0.2), 'strength scales the evidence');
  const s2 = new BeliefStore(); s2.evidence(t, { source: 'saw', weight: 0.9 });
  r = s2.evidence({ ...t, negated: true }, { source: 'heard', weight: 0.28 });
  check(r.change === 'discounted' && near(s2.find(t).confidence, 0.9 * 0.72) && !s2.find({ ...t, negated: true }), 'contradiction: c <- c x (1 - w x s); a weaker rumour is discounted');
  const s3 = new BeliefStore(); s3.evidence(t, { source: 'heard', weight: 0.28 });
  r = s3.evidence({ ...t, negated: true }, { source: 'saw', weight: 0.9 });
  check(r.contradictions[0].effect === 'dropped' && !s3.find(t) && near(s3.find({ ...t, negated: true }).confidence, 0.9), 'below 0.1 the belief is dropped and seeing the truth takes its place');
  const s4 = new BeliefStore(); s4.evidence({ subject: 'mara', relation: 'lives_in', object: 'elm street' }, { source: 'heard', weight: 0.2 });
  s4.evidence({ subject: 'mara', relation: 'lives_in', object: 'oak lane' }, { source: 'saw', weight: 0.9 });
  check(!s4.find({ subject: 'mara', relation: 'lives_in', object: 'elm street' }) && s4.find({ subject: 'mara', relation: 'lives_in', object: 'oak lane' }), 'exclusive relations: a new object contradicts the old one');
  s4.evidence({ subject: 'mara', relation: 'owns', object: 'dog' }, { source: 'saw', weight: 0.9 }); s4.evidence({ subject: 'mara', relation: 'owns', object: 'cat' }, { source: 'saw', weight: 0.9 });
  check(s4.query({ relation: 'owns' }).length === 2, 'other relations hold many objects');
  check(new BeliefStore().evidence(t, { source: 'heard', weight: 0.005 }).change === 'ignored', 'evidence too faint to matter is ignored');
  const s5 = BeliefStore.restore(JSON.parse(JSON.stringify(s4.serialize())));
  check(same(s5.serialize(), s4.serialize()) && s5.evidence(t, { source: 'saw', weight: 0.9 }).belief.id === 'b' + (s4._next), 'serialize / restore, ids continue'); }

section('B2. Source weights: saw 0.9, told 0.6, heard 0.4 x trust, worked out 0.3');
{ check(same(BELIEF_SOURCES, { saw: 0.9, told: 0.6, heard: 0.4, inferred: 0.3, backstory: 1, system: 1 }), 'weights as in the spec (plus system: the game itself)');
  check(near(sourceWeight('heard', 70), 0.28) && near(sourceWeight('heard', 0), 0) && sourceWeight('saw', 0) === 0.9, 'trust only scales heard');
  check(throwsMsg(() => sourceWeight('dreamt'), /unknown source/), 'unknown source refused');
  const p = town();
  p.registerNpc({ id: 'kid', personality: { trust: 90 } });
  check(p.inform('bisi', { from: 'rose', subject: 'player', relation: 'is', object: 'nice' }, { now: 1 }).weight === 0.28, 'heard from Rose (trust 70): 0.28');
  check(p.inform('bisi', { from: 'rose', subject: 'rose', relation: 'works_as', object: 'snack seller' }, { now: 1 }).source === 'told', 'told by the person it is about: told (0.6)');
  check(near(p.inform('kid', { from: 'rose', subject: 'player', relation: 'is', object: 'nice' }, { now: 1 }).weight, 0.4 * 0.9), 'strangers are trusted by the trust slider');
  p.setRelationship('rose', 50, 25);
  check(near(p.inform('rose', { from: 'player', subject: 'mara', relation: 'is', object: 'odd' }, { now: 1 }).weight, 0.1), "the player's word is weighed by the NPC's trust in the player");
  check(near(p.inform('rose', { from: 'player', subject: 'player', relation: 'is', object: 'honest' }, { now: 1 }).weight, 0.6), 'the player telling about themselves: told'); }

section('B3. Worked example: the nice car at the park (spec p.8)');
{ const p = town();
  const r = p.observe({ ...CAR, witnesses: [{ id: 'rose', distance: 10 }] }, { now: 10 });
  const w = r.witnesses[0], b = (rel, obj) => w.beliefs.find(x => x.relation === rel && x.object === obj);
  check(r.understood && w.noticed && w.source === 'saw', 'Intake uses the facts; Rose notices');
  check(b('owns', 'car')?.confidence === 0.9 && b('owns', 'car').tags.includes('expensive'), '(player, owns, expensive car) from seeing: 0.90');
  check(b('is', 'rich')?.confidence === 0.27 && b('is', 'rich').source === 'inferred' && b('is', 'rich').rule === 'rich', '(player, is, rich) worked out: 0.27');
  const mem = p.recall('rose', { now: 10, kinds: ['episode'] })[0];
  check(mem && mem.data.source === 'saw' && mem.summary === CAR.text && mem.data.facts.object === 'car', 'episode stored with its source');
  check(w.memoryId === mem.id && b('owns', 'car').episodes.includes(mem.id), 'beliefs point back to the episode');
  const h = p.inform('bisi', { from: 'rose', subject: 'player', relation: 'owns', object: 'car', tags: ['vehicle', 'expensive'] }, { now: 11 });
  check(h.beliefs[0].confidence === 0.28 && h.beliefs[0].from === 'rose', 'Gossip: Bisi hears it from Rose: 0.4 x 0.7 = 0.28');
  check(p.recall('bisi', { now: 11, kinds: ['episode'] })[0].data.from === 'rose', 'second-hand memory tagged with who told her');
  // Each day Rose sees the player in something expensive, and tells Bisi the player is rich. Every telling rests on a new sighting.
  let days = 0; while (conf(p, 'bisi', 'is', 'rich') < 0.6 && days < 20) { days++;
    p.observe({ facts: { actor: 'player', act: 'wear', object: 'watch ' + days, tags: ['expensive'] }, witnesses: [{ id: 'rose', sure: true }] }, { now: 12 + days });
    p.inform('bisi', { from: 'rose', subject: 'player', relation: 'is', object: 'rich' }, { now: 12 + days }); }
  check(conf(p, 'bisi', 'is', 'rich') > 0.6 && days <= 7, `a week of the player flashing money: Bisi's (player, is, rich) climbs past 0.6 (${days} rumours)`);
  const said = conf(p, 'bisi', 'is', 'rich');
  for (let i = 0; i < 5; i++) check(p.inform('bisi', { from: 'rose', subject: 'player', relation: 'is', object: 'rich' }, { now: 30 + i }).beliefs[0].change === 'repeated', 'Rose saying it again with nothing new to go on is a repeat');
  check(conf(p, 'bisi', 'is', 'rich') === said, '...and repeats move nothing'); }

section('B4. Locked facts hold');
{ const p = town();
  p.registerNpc({ id: 'mara', beliefs: [{ subject: 'mara', relation: 'killed', object: 'victor', locked: true }, { subject: 'victor', relation: 'killed_by', object: 'mara', locked: true }] });
  const before = JSON.stringify(p.beliefs('mara', { lockedOnly: true }));
  let rng = 7; const rand = () => (rng = (rng * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let i = 0; i < 300; i++) {
    const from = rand() < 0.5 ? 'player' : 'rose';
    p.inform('mara', { from, subject: 'victor', relation: 'killed_by', object: ['bisi', 'the butler', 'rose'][i % 3] }, { now: i });
    p.inform('mara', { from, subject: 'mara', relation: 'killed', object: 'victor', negated: true }, { now: i });
    p.observe({ facts: { actor: 'bisi', act: 'killed', target: 'victor', tags: ['violence'] }, witnesses: ['mara'] }, { now: i + 0.5 });
  }
  check(JSON.stringify(p.beliefs('mara', { lockedOnly: true })) === before, '900 rumours and sightings never change a locked belief');
  check(!p.beliefs('mara', { relation: 'killed_by' }).some(b => b.object !== 'mara') && !p.beliefs('mara', { subject: 'mara', relation: 'killed', negated: true }).length, 'nothing contrary takes hold next to it');
  const r = p.inform('mara', { from: 'rose', subject: 'victor', relation: 'killed_by', object: 'bisi' }, { now: 999 });
  check(r.beliefs[0].change === 'discounted' && r.contradictions[0].effect === 'held' && r.contradictions[0].locked, 'evidence against a locked fact is discounted and reported as held');
  p.inform('rose', { from: 'bisi', subject: 'victor', relation: 'killed_by', object: 'bisi' }, { now: 1 });
  p.believe('rose', { subject: 'victor', relation: 'killed_by', object: 'mara', locked: true });
  check(p.beliefs('rose', { relation: 'killed_by' }).length === 1, 'locking a story fact clears what the NPC wrongly thought'); }

section('B5. Lies, canLie, and being cornered');
{ const truth = { subject: 'mara', relation: 'alibi', object: 'park', locked: true }, lie = { subject: 'mara', relation: 'alibi', object: 'library', isLie: true };
  const strict = new Pulse({ seed: 'lies' }); strict.registerNpc({ id: 'mara', beliefs: [truth] });
  check(throwsMsg(() => strict.believe('mara', lie), /rule:canLie/), 'without canLie, an NPC may not lie about a locked fact');
  check(throwsMsg(() => new Pulse({ seed: 'x' }).registerNpc({ id: 'm', beliefs: [lie, truth] }), /rule:canLie/), '...in either order');
  check(throwsMsg(() => strict.believe('mara', { ...lie, locked: true }), /cannot be a locked/), 'a lie cannot be locked');
  check(strict.believe('mara', { subject: 'mara', relation: 'owns', object: 'gun', negated: true, isLie: true }).isLie, 'lies about unlocked things need no rule');
  const p = new Pulse({ seed: 'lies', world: { rules: { canLie: true } } });
  p.registerNpc({ id: 'mara', beliefs: [truth, lie], personality: { emotionalControl: 30 } }); p.registerNpc({ id: 'rose' });
  check(p.beliefs('mara', { relation: 'alibi' }).length === 1 && p.beliefs('mara', { relation: 'alibi', includeLies: true }).length === 2, 'lies are hidden from beliefs() unless asked for');
  const anxious0 = p.getEmotion('mara', { now: 1 }).values.anxious;
  const r = p.inform('mara', { from: 'player', subject: 'mara', relation: 'alibi', object: 'park' }, { now: 1 });
  check(r.cornered && r.contradictions.some(c => c.ownLie && c.effect === 'weakened'), 'evidence against her own story corners her');
  check(p.getEmotion('mara', { now: 1 }).values.anxious > anxious0 + 5 && r.emotions.anxious > 0, 'cornered: anxious and stressed rise');
  check(p.beliefs('mara', { lockedOnly: true })[0].confidence === 1, 'the truth itself does not move');
  for (let i = 0; i < 6; i++) p.observe({ facts: { actor: 'mara', act: 'alibi', place: 'park' }, witnesses: [] }, { now: 2 }),
    p.inform('mara', { from: 'rose', subject: 'mara', relation: 'alibi', object: 'park', source: 'saw' }, { now: 2 + i });
  const l = p.beliefs('mara', { relation: 'alibi', includeLies: true }).find(b => b.isLie);
  check(l && l.exposed && l.confidence < 0.1, 'enough evidence exposes the lie; it is kept, marked exposed');
  check(p.inform('mara', { from: 'rose', subject: 'mara', relation: 'alibi', object: 'library' }, { now: 9 }).beliefs[0].change === 'discounted', 'hearing her own lie repeated changes nothing (she knows the truth)'); }

section('B6. Perception: distance and salience');
{ const p = town(); p.registerNpc({ id: 'mum' }); p.setPerson('mum', 'bisi', { tie: 'family' });
  const n = (id, d, facts = { actor: 'bisi', act: 'wave' }) => noticeChance(p.npcs.get(id), { tags: [], ...facts }, { distance: d });
  check(n('rose', 0) === 1 && n('rose', null) === 1, 'up close (or no distance given): always noticed');
  check(n('rose', 10) > n('rose', 30) && n('rose', 30) > n('rose', 200), 'further away, less likely');
  check(n('mum', 30) > n('rose', 30), 'family stands out more than a stranger at the same distance');
  check(n('rose', 500, { actor: 'bisi', act: 'hit', target: 'rose' }) === 1, 'it happened to them: always noticed');
  check(n('rose', 30, { actor: 'bisi', act: 'arrive', salience: 0.9 }) > n('rose', 30), 'rare sights (facts.salience) stand out');
  check(noticeChance(p.npcs.get('rose'), null, { distance: 500, sure: true }) === 1, 'sure: true forces it');
  let seen = 0; for (let i = 0; i < 200; i++) { const r = p.observe({ facts: { actor: 'bisi', act: 'wave' }, witnesses: [{ id: 'rose', distance: 30 }] }, { now: i }); if (r.witnesses[0].noticed) seen++; }
  const expected = n('rose', 30);
  check(Math.abs(seen / 200 - expected) < 0.1, `notice rate follows the chance (${seen}/200 vs ${expected.toFixed(2)})`);
  const q = town(); let unseenMem = 0, unseen = 0;
  for (let i = 0; i < 50; i++) { const r = q.observe({ facts: { actor: 'bisi', act: 'wave', place: 'pier' }, witnesses: [{ id: 'rose', distance: 38 }] }, { now: i }); if (!r.witnesses[0].noticed) { unseen++; check(!r.witnesses[0].memoryId, 'unnoticed: no memory'); } }
  check(unseen > 0 && q.recall('rose', { now: 60, kinds: ['episode'], subject: 'bisi', limit: 99 }).length === 50 - unseen, 'only noticed events become memories'); }

section('B7. Imply rules and relations from the world card');
{ check(eventTriples({ actor: 'player', act: 'arrive', object: 'car', place: 'park', tags: ['vehicle'] }, DEFAULT_IMPLIES).map(t => `${t.relation}:${t.object}`).join() === 'arrive:park,seen_at:park,owns:car', 'built-in event rules');
  check(impliedBy({ subject: 'x', relation: 'stole', object: 'wallet', negated: false, tags: ['crime', 'theft'] }, DEFAULT_IMPLIES).map(t => t.object).join() === 'thief,criminal', 'built-in belief rules');
  check(throwsMsg(() => defineWorld({ implies: [{ id: 'x', when: { act: 'hit' }, then: { subject: '$actor', relation: 'is' } }] }), /unknown condition "act"/), 'conditions are checked per rule kind');
  check(throwsMsg(() => defineWorld({ implies: [{ id: 'x', then: { subject: '$actor', relation: 'is' } }] }), /\$actor/), 'templates are checked per rule kind');
  check(throwsMsg(() => defineWorld({ relations: { alibi: { exclusive: 'yes' } } }), /exclusive/), 'relations checked');
  const p = new Pulse({ seed: 'rules', world: {
    relations: { mood: { exclusive: true } },
    implies: [{ id: 'rich', disabled: true },
      { id: 'event_gift', on: 'event', when: { act: 'give', has: ['target'] }, then: { subject: '$target', relation: 'owns', object: '$object' }, keepTags: true },
      { id: 'well_off', when: { relation: 'owns', anyTags: ['expensive'] }, then: { subject: '$subject', relation: 'is', object: 'well off' } },
      { id: 'liked', when: { relation: 'give' }, then: { subject: '$object', relation: 'likes', object: '$subject' } }] } });
  p.registerNpc({ id: 'rose' });
  p.observe({ facts: { actor: 'player', act: 'give', object: 'ring', target: 'rose', tags: ['expensive'] }, witnesses: ['rose'] }, { now: 1 });
  check(conf(p, 'rose', 'owns', 'ring') === 0.9 && !p.beliefs('rose', { object: 'rich' }).length, 'custom event rule added, built-in rule removed');
  check(conf(p, 'rose', 'is', 'well off') === 0.27 && p.beliefs('rose', { relation: 'likes', subject: 'rose' })[0]?.object === 'player', 'custom belief rules chain off it');
  p.inform('rose', { from: 'player', subject: 'player', relation: 'mood', object: 'happy' }, { now: 2 }); p.inform('rose', { from: 'player', subject: 'player', relation: 'mood', object: 'sad', source: 'saw' }, { now: 3 });
  check(p.beliefs('rose', { relation: 'mood' }).map(b => b.object).join() === 'sad', 'world relations can be exclusive'); }

section('B8. Intake: facts first, text as fallback, clear errors');
{ const p = town();
  check(throwsMsg(() => p.observe({ facts: { actor: 'player' }, witnesses: ['rose'] }, { now: 1 }), /facts\.act is required/), 'act required');
  check(throwsMsg(() => p.observe({ facts: { actor: 'player', act: 'x', colour: 'red' }, witnesses: ['rose'] }, { now: 1 }), /unknown fact "colour"/), 'unknown fact named');
  check(throwsMsg(() => p.observe({ facts: CAR.facts, witnesses: ['ghost'] }, { now: 1 }), /unknown witness ghost/), 'unknown witness');
  check(throwsMsg(() => p.observe({ witnesses: ['rose'] }, { now: 1 }), /facts/), 'something must be sent');
  check(throwsMsg(() => p.observe({ facts: CAR.facts, witnesses: ['rose'] }), /now/), 'now required');
  const t = p.observe({ text: 'Someone shouted near the fountain.', witnesses: ['rose', 'player'] }, { now: 2 });
  check(!t.understood && t.witnesses.length === 1 && t.witnesses[0].beliefs.length === 0, 'text alone: remembered, no beliefs yet (classifier comes in step 8); the player is not a witness');
  check(p.recall('rose', { now: 2, kinds: ['episode'], subject: 'world' })[0]?.summary === 'Someone shouted near the fountain.', 'text-only memory kept');
  check(throwsMsg(() => p.inform('rose', { from: 'ghost', subject: 'a', relation: 'b' }, { now: 1 }), /unknown teller/) && throwsMsg(() => p.inform('rose', { from: 'rose', subject: 'a', relation: 'b' }, { now: 1 }), /itself/), 'inform checks the teller');
  check(throwsMsg(() => p.believe('rose', { subject: 'a', relation: 'b', sure: true }), /unknown field "sure"/), 'believe checks fields');
  check(throwsMsg(() => p.setPerson('rose', 'bisi', { trust: 300 }), /0-100/) && throwsMsg(() => p.registerNpc({ id: 'z', people: { a: { fond: 1 } } }), /unknown field "fond"/), 'people checked'); }

section('B9. Surprise when a belief is knocked down');
{ const p = town();
  p.inform('rose', { from: 'bisi', subject: 'player', relation: 'owns', object: 'car' }, { now: 1 });
  const before = p.getEmotion('rose', { now: 2 }).values;
  const r = p.observe({ facts: { actor: 'player', act: 'sold', object: 'car' }, witnesses: ['rose'] }, { now: 2 });
  check(r.witnesses[0].contradictions.length === 0, 'unrelated facts are no contradiction');
  const r2 = p.inform('rose', { from: 'player', subject: 'player', relation: 'owns', object: 'car', negated: true, source: 'saw' }, { now: 3 });
  check(r2.contradictions[0]?.effect === 'dropped' && r2.surprise > 0 && !r2.cornered, 'seeing the truth overturns a rumour, with surprise');
  check(p.getEmotion('rose', { now: 3 }).values.excited > before.excited, 'surprise shows in her emotions'); }

section('B10. Saves and determinism');
{ const log = (p) => {
    p.observe({ ...CAR, witnesses: [{ id: 'rose', distance: 25 }, { id: 'bisi', distance: 35 }] }, { now: 1 });
    p.inform('bisi', { from: 'rose', subject: 'player', relation: 'owns', object: 'car', tags: ['expensive'] }, { now: 2 });
    for (let i = 0; i < 40; i++) p.observe({ facts: { actor: i % 2 ? 'rose' : 'player', act: ['wave', 'stole', 'helped'][i % 3], object: 'apple', place: 'market', tags: [['kindness'], ['crime', 'theft'], []][i % 3] }, witnesses: [{ id: 'rose', distance: i }, { id: 'bisi', distance: 40 - i }] }, { now: 3 + i });
    return p;
  };
  const a = log(town()), b = log(town());
  check(JSON.stringify(a.exportState()) === JSON.stringify(b.exportState()), 'same seed + same event log = the same town, byte for byte');
  const c = town(); c.importState(JSON.parse(JSON.stringify(a.exportState())));
  check(JSON.stringify(c.exportState()) === JSON.stringify(a.exportState()), 'beliefs, people and the event counter survive a save');
  log(a); log(c);
  check(JSON.stringify(c.exportState()) === JSON.stringify(a.exportState()), '...and keep going identically after loading');
  const plain = new Pulse({ seed: 'old' }); plain.registerNpc({ id: 'x' }); plain.interact('x', 'greet', { now: 1 });
  const rec = plain.exportNpc('x'), st = plain.exportState();
  check(!('beliefs' in rec) && !('people' in rec) && !('eventSeq' in st), 'a save that never used beliefs has no new fields (2.1 shape)');
  check(!('beliefCount' in plain.getNpc('x')) && a.getNpc('rose').beliefCount > 0 && !('beliefs' in a.getNpc('rose')), 'getNpc gives a belief count, not the beliefs');
  const big = new Pulse({ seed: 'cap' }); big.registerNpc({ id: 'x', beliefs: [{ subject: 'x', relation: 'is', object: 'mayor', locked: true }] });
  for (let i = 0; i < 400; i++) big.inform('x', { from: 'player', subject: 'p' + i, relation: 'is', object: 'here', strength: (i % 10 + 1) / 10 }, { now: i });
  check(big.beliefs('x').length === BELIEF_LIMITS.cap && big.beliefs('x', { lockedOnly: true }).length === 1, `capped at ${BELIEF_LIMITS.cap} beliefs; locked facts are never dropped for space`);
  check(big.recall('x', { now: 400, kinds: ['episode'], subject: null, limit: 999, minStrength: 0 }).length <= 200, 'episodes stay within the 200-memory cap'); }

section('B11. Bridge');
{ const bridge = createBridge(new Pulse({ seed: 'b' }));
  const res = bridge.handle([
    { id: 1, method: 'registerNpc', args: [{ id: 'rose' }] },
    { id: 2, method: 'registerNpc', args: [{ id: 'bisi', people: { rose: { trust: 70 } } }] },
    { id: 3, method: 'observe', args: [{ ...CAR, witnesses: ['rose'] }, { now: 1 }] },
    { id: 4, method: 'inform', args: ['bisi', { from: 'rose', subject: 'player', relation: 'owns', object: 'car' }, { now: 2 }] },
    { id: 5, method: 'beliefs', args: ['rose', { subject: 'player', minConfidence: 0.5 }] },
    { id: 6, method: 'believe', args: ['rose', { subject: 'rose', relation: 'works_as', object: 'snack seller', locked: true }] },
    { id: 7, method: 'setPerson', args: ['rose', 'bisi', { tie: 'friend', trust: 80 }] },
    { id: 8, method: 'people', args: ['rose'] },
    { id: 9, method: 'observe', args: [{ facts: { actor: 'x' }, witnesses: [] }, { now: 3 }] },
  ]);
  check(res.slice(0, 8).every(r => r.ok), 'all belief methods work over the bridge');
  check(res[2].result.witnesses[0].beliefs.length === 4 && res[3].result.weight === 0.28, 'observe / inform results are plain data');
  check(res[4].result.every(b => b.confidence >= 0.5) && res[5].result.locked && res[7].result.bisi.tie === 'friend', 'beliefs / believe / people');
  check(!res[8].ok && /facts\.act is required/.test(res[8].error), 'bad events are clean errors'); }

console.log(`\n${passed} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
