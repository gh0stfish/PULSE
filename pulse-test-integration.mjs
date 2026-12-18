// Run: node pulse-test-integration.mjs   -> PULSE 3.0 steps 1 + 2 working together: the world card's rules and the belief system,
// end to end through the SDK (and the JSON bridge), with saves, determinism, edge cases and a performance budget.
// Each scenario drives the public API the way a game would; none of them calls a module function directly to prove a point.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Pulse, createBridge } from './pulse-index.mjs';

let failures = 0, passed = 0;
const check = (ok, msg) => { if (ok) passed++; else { failures++; console.log('  FAIL:', msg); } };
const section = (t) => console.log(`\n== ${t} ==`);
const throwsMsg = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b, eps = 0.001) => Math.abs(a - b) <= eps;
const dir = dirname(fileURLToPath(import.meta.url));

const stealing = { type: 'stole_wallet', label: 'stealing a wallet', tags: ['crime'], morality: -80, severity: 80 };
const MURDER = { id: 'ev-murder', text: 'Bob strikes Mara down behind the inn', facts: { actor: 'bob', act: 'killed', target: 'mara', place: 'inn', tags: ['violence', 'crime'] } };
const said = (subject, relation, object, negated = false) => ({ subject, relation, object, ...(negated ? { negated } : {}) });
const episodes = (p, id) => p.recall(id, { now: 0, kinds: ['episode'], subject: null, minStrength: 0, limit: 1e4 });
const belief = (p, id, s, r, o, q = {}) => p.beliefs(id, { subject: s, relation: r, object: o, ...q })[0] ?? null;
const first = (n, f) => { for (let i = 0; i < n; i++) { const r = f(i); if (r) return r; } return null; };
const town = (world, seed = 'town') => {
  const p = new Pulse({ seed, world });
  p.registerNpc({ id: 'rose', personality: { sociability: 70, empathy: 50 } });
  p.registerNpc({ id: 'bisi', people: { rose: { trust: 90, tie: 'friend' }, carl: { trust: 10 } } });
  p.registerNpc({ id: 'carl', people: { rose: { trust: 20 } } });
  return p;
};

section('I1. A witness the rules forbid to talk about what it saw');
{ const p = town({ rules: { forbidFacts: [{ relation: 'killed' }], forbidWords: ['murder'] } });
  const o = p.observe({ ...MURDER, witnesses: [{ id: 'rose', sure: true }] }, { now: 10 });
  check(o.witnesses[0].noticed && belief(p, 'rose', 'bob', 'killed', 'mara')?.confidence >= 0.9, 'rose saw it and believes it (the rules do not stop knowing)');
  check(p.checkLine({ text: 'Bob did it.', facts: [said('bob', 'killed', 'mara')] }, { speaker: 'rose' }).rule === 'forbidFacts', 'a line stating it is blocked by forbidFacts');
  check(p.checkLine('It was a murder.', { speaker: 'rose' }).rule === 'forbidWords', 'and by the forbidden words, with or without a speaker');
  const told = p.inform('bisi', { from: 'rose', ...said('bob', 'killed', 'mara') }, { now: 11 });
  check(told.ok === false && told.rule === 'forbidFacts', 'rose telling bisi is refused by the same rule');
  check(p.beliefs('bisi').length === 0 && episodes(p, 'bisi').length === 0, 'bisi learns nothing and remembers nothing from the refused telling');
  const fromPlayer = p.inform('bisi', { from: 'player', ...said('bob', 'killed', 'mara') }, { now: 12 });
  check(fromPlayer.ok && belief(p, 'bisi', 'bob', 'killed', 'mara'), 'the player is not an NPC: what the player says is heard (the rules bind NPCs)');
  const viaBridge = createBridge(p).handle({ method: 'inform', args: ['carl', { from: 'rose', ...said('bob', 'killed', 'mara') }, { now: 13 }] });
  check(viaBridge.ok && viaBridge.result.ok === false && viaBridge.result.rule === 'forbidFacts', 'the JSON bridge goes through the same checks');
  const r = p.react('rose', stealing, { now: 14, lines: 2, force: true });
  check(r.lines.every(l => !/murder/i.test(l)), 'reaction lines still pass the word rules');
}

section('I2. A rumour, then evidence against it');
{ const p = town();
  p.inform('bisi', { from: 'rose', ...said('mara', 'lives_in', 'elm street') }, { now: 1 });
  const rumour = belief(p, 'bisi', 'mara', 'lives_in', 'elm street');
  check(rumour && rumour.source === 'heard' && near(rumour.confidence, 0.4 * 0.9), 'heard from a friend trusted at 90: 0.4 x 0.9');
  const before = p.exportNpc('bisi').emotions.v;
  const o = p.observe({ facts: { actor: 'mara', act: 'lives_in', place: 'oak lane' }, witnesses: [{ id: 'bisi', sure: true }] }, { now: 2 });
  const w = o.witnesses[0];
  check(w.contradictions.some(c => c.object === 'elm street' && c.effect === 'dropped'), 'seeing otherwise drops the rumour');
  check(!belief(p, 'bisi', 'mara', 'lives_in', 'elm street') && near(belief(p, 'bisi', 'mara', 'lives_in', 'oak lane').confidence, 0.9), 'and the seen fact takes its place');
  check(w.surprise > 0 && Object.keys(w.emotions).length > 0 && !same(before, p.exportNpc('bisi').emotions.v), 'the contradiction surprises bisi (emotions move)');
  const weak = p.inform('bisi', { from: 'carl', ...said('mara', 'lives_in', 'elm street') }, { now: 3 });
  check(weak.ok && weak.beliefs[0].change === 'discounted' && !belief(p, 'bisi', 'mara', 'lives_in', 'elm street'), 'a later rumour from someone bisi barely trusts is discounted');
}

section('I3. A locked story fact the NPC may not reveal');
{ const p = town();
  p.believe('rose', { ...said('mara', 'killed_by', 'bob'), locked: true, secret: true });
  check(belief(p, 'rose', 'mara', 'killed_by', 'bob').secret === true && belief(p, 'rose', 'mara', 'killed_by', 'bob').locked, 'rose knows the truth, locked and secret');
  const line = p.checkLine({ text: 'It was Bob.', facts: [said('mara', 'killed_by', 'bob')] }, { speaker: 'rose' });
  check(line.ok === false && line.rule === 'secret', 'a line in which rose states it is blocked (rule: secret)');
  check(p.checkLine({ text: 'It was Bob.', facts: [said('mara', 'killed_by', 'bob')] }).ok, 'without a speaker only the world rules apply (the world does not forbid it)');
  const told = p.inform('bisi', { from: 'rose', ...said('mara', 'killed_by', 'bob') }, { now: 1 });
  check(told.ok === false && told.rule === 'secret' && !belief(p, 'bisi', 'mara', 'killed_by', 'bob'), 'rose cannot tell bisi either');
  const lieLine = p.checkLine({ text: 'Carl did it.', facts: [said('mara', 'killed_by', 'carl')] }, { speaker: 'rose' });
  check(lieLine.rule === 'canLie', 'naming someone else would be a lie about a locked fact: blocked while canLie is false');
  const r = p.inform('rose', { from: 'bisi', ...said('mara', 'killed_by', 'carl') }, { now: 2 });
  check(r.beliefs[0].change === 'discounted' && r.contradictions[0].effect === 'held', 'a rumour cannot move the locked fact');
  p.observe({ facts: { actor: 'mara', act: 'killed_by', target: 'carl' }, witnesses: [{ id: 'rose', sure: true }] }, { now: 3 });   // (mara, killed_by, carl)
  check(belief(p, 'rose', 'mara', 'killed_by', 'bob').confidence === 1 && !belief(p, 'rose', 'mara', 'killed_by', 'carl'), '...and neither can anything rose observes');
  check(throwsMsg(() => p.believe('rose', said('mara', 'killed_by', 'bob')), /locked story fact.*cannot be unlocked/), 'believe() cannot quietly unlock it');
  check(throwsMsg(() => p.believe('rose', said('mara', 'killed_by', 'carl')), /contradicts a locked story fact.*isLie/), 'believe() cannot add an ordinary belief against it');
  check(throwsMsg(() => p.believe('rose', { ...said('mara', 'killed_by', 'bob'), isLie: true }), /not a lie/), 'a "lie" that is the locked truth is refused');
  check(belief(p, 'rose', 'mara', 'killed_by', 'bob').locked && p.beliefs('rose', { includeLies: true }).length === 1, 'after all that, rose holds exactly the one locked fact');
}

section('I4. Lying, when the world card allows it (and only then)');
{ const p = town({ rules: { canLie: true } });
  p.believe('rose', { ...said('rose', 'alibi', 'docks'), locked: true });
  const lie = p.believe('rose', { ...said('rose', 'alibi', 'library'), isLie: true });
  check(lie.isLie && !lie.locked, 'canLie: true lets rose hold a cover story against her locked fact');
  check(p.checkLine({ text: 'I was at the library.', facts: [said('rose', 'alibi', 'library')] }, { speaker: 'rose' }).ok, 'and say it');
  const t = p.inform('bisi', { from: 'rose', ...said('rose', 'alibi', 'library') }, { now: 1 });
  check(t.ok && t.source === 'told' && near(belief(p, 'bisi', 'rose', 'alibi', 'library').confidence, 0.6), 'bisi believes her: told by the person it is about, 0.6');
  const pushed = p.inform('rose', { from: 'bisi', ...said('rose', 'alibi', 'docks'), strength: 1 }, { now: 2 });
  check(pushed.contradictions.some(c => c.ownLie && c.effect === 'weakened') && pushed.cornered, 'evidence against her story wears it down and corners her');
  check(throwsMsg(() => p.setWorld({ rules: { canLie: false } }), /rule:canLie: NPC rose lies/) && p.getWorld().rules.canLie === true, 'switching to canLie: false while she lies is refused; the world is unchanged');
  const save = p.exportState(), npcSave = p.exportNpc('rose');
  const strict = town({ rules: { canLie: false } }, 'strict');
  check(throwsMsg(() => strict.importNpc(npcSave, { replace: true }), /importNpc: rule:canLie/) && !strict.beliefs('rose', { includeLies: true }).length, 'importNpc cannot bring a forbidden lie in');
  const strictState = strict.exportState();
  check(throwsMsg(() => strict.importState({ ...save, world: { rules: { canLie: false } } }), /importState: rule:canLie/) && same(strict.exportState(), strictState), 'importState under canLie: false is refused, and nothing changes');
  const loose = new Pulse({ seed: 'town' }); loose.importState(save);
  check(loose.getWorld().rules.canLie === true && loose.beliefs('rose', { includeLies: true }).some(b => b.isLie), 'the save carries its own world card, so it loads where the rules travel with it');
  const no = town();
  no.believe('rose', { ...said('rose', 'alibi', 'docks'), locked: true });
  check(throwsMsg(() => no.believe('rose', { ...said('rose', 'alibi', 'library'), isLie: true }), /rule:canLie/), 'the default world (canLie: false) refuses the lie');
  check(no.checkLine({ text: 'I was at the library.', facts: [said('rose', 'alibi', 'library')] }, { speaker: 'rose' }).rule === 'canLie', '...and the line');
  check(no.inform('bisi', { from: 'rose', ...said('rose', 'alibi', 'library') }, { now: 1 }).rule === 'canLie', '...and telling it');
}

section('I5. Failed perception leaves no memory and no belief');
{ const p = town();
  const results = [];
  for (let i = 0; i < 12; i++) results.push(p.observe({ id: `ev-far-${i}`, facts: { actor: 'stranger', act: 'drop', object: 'coin' + i }, witnesses: [{ id: 'carl', distance: 40 }] }, { now: i }).witnesses[0]);
  const missed = results.filter(w => !w.noticed), seen = results.filter(w => w.noticed);
  check(missed.length > 0 && missed.every(w => w.chance < 0.2), 'at the edge of range a stranger is mostly missed');
  check(episodes(p, 'carl').length === seen.length && p.beliefs('carl').length === seen.length * 1, 'only noticed events become memories and beliefs');
  for (const w of missed) check(!w.memoryId && !w.beliefs, 'a missed event reports no memory and no beliefs');
  const q = town(); const again = []; for (let i = 0; i < 12; i++) again.push(q.observe({ id: `ev-far-${i}`, facts: { actor: 'stranger', act: 'drop', object: 'coin' + i }, witnesses: [{ id: 'carl', distance: 40 }] }, { now: i }).witnesses[0].noticed);
  check(same(again, results.map(w => w.noticed)), 'which events are missed is seeded: the same in another run');
  const r2 = p.observe({ id: 'ev-far-0', facts: { actor: 'stranger', act: 'drop', object: 'coin0' }, witnesses: [{ id: 'carl', distance: 40 }] }, { now: 99 });
  check(r2.witnesses[0].noticed === results[0].noticed, 'sending a missed event again does not give a second chance to notice it');
}

section('I6. Two NPCs given different information believe different things');
{ const p = town();
  p.observe({ id: 'ev-car', facts: { actor: 'player', act: 'arrive', object: 'car', place: 'park', tags: ['vehicle', 'expensive'] }, witnesses: [{ id: 'rose', sure: true }] }, { now: 1 });
  p.inform('bisi', { from: 'rose', ...said('player', 'owns', 'car') }, { now: 2 });
  const r = belief(p, 'rose', 'player', 'owns', 'car'), b = belief(p, 'bisi', 'player', 'owns', 'car');
  check(r.source === 'saw' && b.source === 'heard' && r.confidence > b.confidence, 'the witness is surer than the one who heard about it');
  check(belief(p, 'rose', 'player', 'is', 'rich') && !belief(p, 'bisi', 'player', 'is', 'rich'), 'rose worked out the player is rich (expensive car); bisi was only told about a car');
  check(p.beliefs('carl').length === 0, 'carl, told nothing, believes nothing');
  check(belief(p, 'rose', 'player', 'seen_at', 'park') && !belief(p, 'bisi', 'player', 'seen_at', 'park'), 'only the witness knows where it happened');
}

section('I7. A belief changes after news from a trusted source');
{ const p = town();
  p.inform('bisi', { from: 'carl', ...said('ben', 'works_at', 'mill') }, { now: 1 });
  const low = belief(p, 'bisi', 'ben', 'works_at', 'mill').confidence;
  check(near(low, 0.04), 'from carl (trust 10): 0.4 x 0.1');
  const r = p.inform('bisi', { from: 'rose', ...said('ben', 'works_at', 'bakery') }, { now: 2 });
  check(r.contradictions[0].effect === 'dropped' && near(belief(p, 'bisi', 'ben', 'works_at', 'bakery').confidence, 0.36), 'rose (trust 90) says otherwise: the weak rumour is dropped, hers replaces it');
  p.setPerson('bisi', 'carl', { trust: 100 });
  check(p.inform('bisi', { from: 'carl', ...said('ben', 'works_at', 'mill') }, { now: 3 }).beliefs[0].change === 'repeated' && near(belief(p, 'bisi', 'ben', 'works_at', 'bakery').confidence, 0.36),
    'carl repeating his overturned claim, with nothing new, is a repeat: trusting him more does not revive it');
  p.observe({ facts: { actor: 'ben', act: 'works_at', place: 'mill' }, witnesses: [{ id: 'carl', sure: true }] }, { now: 3.5 });   // carl sees for himself
  p.inform('bisi', { from: 'carl', ...said('ben', 'works_at', 'mill') }, { now: 4 });
  const both = p.beliefs('bisi', { subject: 'ben', relation: 'works_at' });
  check(both.find(b => b.object === 'bakery').confidence < 0.36 && both.some(b => b.object === 'mill' && near(b.confidence, 0.4)), 'once carl has new grounds, his word (now trusted fully) counts and casts doubt on the bakery');
  check(near(p.inform('bisi', { from: 'rose', ...said('ben', 'owns', 'dog') }, { now: 4 }).weight, 0.36), 'the weight is reported on every telling');
}

section('I7b. Repeated claims are not corroboration (decision 3)');
{ const p = town();
  p.registerNpc({ id: 'dan', people: { rose: { trust: 90 }, bisi: { trust: 90 }, carl: { trust: 90 } } });
  p.observe({ facts: { actor: 'ben', act: 'owns', object: 'boat' }, witnesses: [{ id: 'rose', sure: true }] }, { now: 1 });
  const first = p.inform('dan', { from: 'rose', ...said('ben', 'owns', 'boat') }, { now: 2 });
  check(first.beliefs[0].change === 'new' && near(first.beliefs[0].confidence, 0.36), 'rose, who saw it, tells dan: 0.4 x 0.9');
  check(p.inform('dan', { from: 'rose', ...said('ben', 'owns', 'boat') }, { now: 3 }).beliefs[0].change === 'repeated', 'rose telling dan again is a repeat');
  p.inform('bisi', { from: 'rose', ...said('ben', 'owns', 'boat') }, { now: 4 });
  const echo = p.inform('dan', { from: 'bisi', ...said('ben', 'owns', 'boat') }, { now: 5 });
  check(echo.beliefs[0].change === 'repeated' && near(belief(p, 'dan', 'ben', 'owns', 'boat').confidence, 0.36), "bisi passing on rose's story is the same origin coming round: no corroboration");
  check(p.inform('rose', { from: 'dan', ...said('ben', 'owns', 'boat') }, { now: 6 }).beliefs[0].change === 'repeated', "and telling rose her own story back is a repeat for her too");
  p.observe({ facts: { actor: 'ben', act: 'owns', object: 'boat' }, witnesses: [{ id: 'carl', sure: true }] }, { now: 7 });
  const indep = p.inform('dan', { from: 'carl', ...said('ben', 'owns', 'boat') }, { now: 8 });
  check(indep.beliefs[0].change === 'stronger' && near(belief(p, 'dan', 'ben', 'owns', 'boat').confidence, 0.36 + 0.64 * 0.36), 'carl, who saw it himself, is independent corroboration');
  p.observe({ facts: { actor: 'ben', act: 'owns', object: 'boat' }, witnesses: [{ id: 'rose', sure: true }] }, { now: 9 });
  check(p.inform('dan', { from: 'rose', ...said('ben', 'owns', 'boat') }, { now: 10 }).beliefs[0].change === 'stronger', 'rose seeing it again gives her something new to say, and it counts');
  check(p.inform('dan', { from: 'rose', ...said('ben', 'owns', 'boat', true) }, { now: 11 }).ok && p.inform('dan', { from: 'player', ...said('ben', 'owns', 'boat', true) }, { now: 12 }).beliefs[0].change !== 'repeated',
    'a different claim, or a different teller, is not a repeat');
  const c1 = belief(p, 'dan', 'ben', 'owns', 'boat').confidence;
  check(p.inform('dan', { from: 'player', ...said('ben', 'owns', 'boat', true) }, { now: 13 }).beliefs[0].change === 'repeated' && belief(p, 'dan', 'ben', 'owns', 'boat').confidence === c1, 'a repeated denial adds no new doubt either');
  const v = belief(p, 'dan', 'ben', 'owns', 'boat');
  check(Array.isArray(v.origins) && v.origins.some(k => k.startsWith('rose:')) && v.origins.some(k => k.startsWith('carl:')), 'beliefs() shows the origins a belief rests on');
  const q = new Pulse({ seed: 'x' }); q.importState(p.exportState());
  check(q.inform('dan', { from: 'carl', ...said('ben', 'owns', 'boat') }, { now: 14 }).beliefs[0].change === 'repeated', 'origins are kept in the save');
}

section('I7c. The game itself can establish facts (decision 4)');
{ const p = town({ rules: { forbidActions: ['tell'], forbidFacts: [{ relation: 'killed_by' }] } });
  p.believe('rose', { ...said('mara', 'alive', null, false), locked: true });
  check(p.inform('bisi', { from: 'rose', ...said('mara', 'killed_by', 'bob') }, { now: 1 }).ok === false, 'an NPC passing it on is still bound by the rules');
  const sys = p.inform('bisi', { source: 'system', ...said('mara', 'killed_by', 'bob') }, { now: 2 });
  check(sys.ok && sys.source === 'system' && sys.from === null && belief(p, 'bisi', 'mara', 'killed_by', 'bob').confidence === 1, "source: 'system' (the game) establishes it at weight 1, past the NPC communication rules");
  check(episodes(p, 'bisi').some(e => e.data.source === 'system' && e.summary === 'known: mara killed_by bob'), 'it is remembered as something the NPC simply knows');
  p.inform('bisi', { from: 'player', ...said('mara', 'killed_by', 'carl') }, { now: 3 });
  check(p.inform('bisi', { source: 'system', ...said('mara', 'killed_by', 'bob') }, { now: 4 }).beliefs[0].change !== 'repeated' && belief(p, 'bisi', 'mara', 'killed_by', 'bob').confidence > 0.9, "the game's word is never a repeat: it re-establishes the fact");
  check(p.inform('rose', { source: 'system', ...said('mara', 'alive', null, true) }, { now: 5 }).contradictions[0].effect === 'held', 'it still cannot move a locked story fact');
  check(throwsMsg(() => p.inform('bisi', { source: 'system', from: 'rose', ...said('a', 'b', 'c') }, { now: 6 }), /takes no `from`/), "an NPC cannot claim to be the system");
  check(throwsMsg(() => p.inform('bisi', { ...said('a', 'b', 'c') }, { now: 6 }), /source: 'system'/), 'with no teller and no system source, inform says what it needs');
}

section('I8. A forbidden action is blocked wherever it would happen');
{ const banned = ['report', 'confront', 'flee'];
  const p = town({ rules: { forbidActions: banned } });
  check(banned.every(a => p.checkAction(a, { target: 'player' }).ok === false), 'checkAction refuses them');
  check(banned.every(a => p.allowedActions({ target: 'player' }).blocked.some(b => b.action === a)), 'allowedActions lists them as blocked');
  let seen = 0;
  for (let i = 0; i < 30; i++) for (const id of ['rose', 'bisi', 'carl']) {
    const r = p.react(id, { ...stealing, severity: 50 + i }, { now: i, force: true });
    check(!banned.includes(r.behaviour), `react never carries out ${r.behaviour}`);
    if (r.blocked?.some(b => b.what === 'behaviour')) seen++;
  }
  check(seen > 0, 'probe: some reactions wanted a forbidden behaviour and were redirected');
  check(p.drainEvents().every(e => e.type !== 'npc_reaction' || !banned.includes(e.behaviour)), 'no event announces a forbidden behaviour');
  const q = town({ rules: { forbidActions: ['tell'] } });
  check(q.inform('bisi', { from: 'rose', ...said('ben', 'owns', 'dog') }, { now: 1 }).rule === 'forbidActions' && !q.beliefs('bisi').length, "forbidding 'tell' stops NPCs passing news on through inform()");
}

section('I9. A restricted world cannot be talked around');
{ const world = { rules: { canStartConversations: false, canRemark: false, forbidWords: ['you'], forbidActions: ['report'] } };
  const p = town(world);
  const r = p.react('rose', stealing, { now: 1, lines: 2, force: true });
  check(r.lines.length === 0 && r.followUp == null && r.blocked.some(b => b.rule === 'canRemark'), 'no remark and no follow-up conversation');
  check(p.startConversation('rose', { now: 2, initiator: 'npc', threadId: 'rough_day' }).reason === 'rule:canStartConversations', 'NPCs cannot open a conversation');
  check(p.pollInitiations({ now: 50 }).length === 0 && p.inspectInitiation('rose', { now: 50 }).rule === 'canStartConversations', 'nor reach out on their own');
  const v = p.startConversation('rose', { now: 3 });
  const lines = [v.npcText, ...(v.ok === false ? [] : [p.chooseOption('rose', v.options[0].id, { now: 3.2 })].flatMap(c => [c.npcText, c.closingText]))].filter(Boolean);
  check(lines.length > 0 && lines.every(l => l === '...' || !/\byou\b/i.test(l)), 'every NPC line in a player-started conversation passes the word rules');
  const i = p.interact('rose', 'greet', { now: 4 });
  check(i.text === '...' || !/\byou\b/i.test(i.text), 'interact lines too');
  const o = p.observe({ facts: { actor: 'player', act: 'steal', object: 'wallet', tags: ['theft'] }, witnesses: ['rose'] }, { now: 5 });
  check(!('lines' in o.witnesses[0]) && !('text' in o.witnesses[0]) && p.drainEvents().every(e => e.type !== 'npc_reaction'), 'observe() says nothing and emits nothing on its own (no lines, no npc_reaction events): it cannot leak around the rules');
  const b = createBridge(p);
  check(b.handle({ method: 'checkLine', args: [{ text: 'I saw you.' }, { speaker: 'rose' }] }).result.rule === 'forbidWords', 'bridge checkLine takes the speaker option');
  check(b.handle({ method: 'setWorld', args: [{ rules: { canLie: 'yes' } }] }).ok === false && p.getWorld().rules.canStartConversations === false, 'a bad card over the bridge is refused and the rules stay');
}

section('I10. Old saves keep working');
{ const fixture = JSON.parse(readFileSync(join(dir, 'test-fixtures', 'save-2.1.json'), 'utf8')).state;
  const p = new Pulse({ seed: 'anything' });
  check(same(p.importState(fixture), ['ava', 'ben']), 'a save made by PULSE 2.1 loads');
  check(same(p.exportState(), fixture), 'and saves again byte for byte the same (no 3.0 fields appear until 3.0 is used)');
  check(p.getWorld().rules.canStartConversations === true && p.beliefs('ava').length === 0 && !('beliefCount' in p.getNpc('ava')), 'it runs in the default world with no beliefs');
  p.observe({ facts: { actor: 'player', act: 'help', target: 'ben', tags: ['kindness'] }, witnesses: ['ava', 'ben'] }, { now: 40, react: false });
  const after = p.exportState();
  check(after.npcs.every(n => n.beliefs) && after.eventSeq === 1 && after.npcs[0].memory.memories.length > fixture.npcs[0].memory.memories.length, '3.0 features work on the old NPCs');
  check(after.npcs.every((n, k) => same(n.profile, fixture.npcs[k].profile) && same(n.relationship, fixture.npcs[k].relationship)), 'their 2.1 state is untouched');
  // Step 3: by default a witness also reacts, and the player's act moves the relationship exactly as react() would for that NPC.
  const qa = new Pulse({ seed: 'anything' }), qb = new Pulse({ seed: 'anything' }); qa.importState(fixture); qb.importState(fixture);
  const seen = qa.observe({ id: 'ev-help', facts: { actor: 'player', act: 'help', target: 'ben', tags: ['kindness'] }, witnesses: ['ava'] }, { now: 40 }).witnesses[0];
  const direct = qb.react('ava', { type: 'help', tags: ['kindness'] }, { now: 40, lines: 0, nonce: 'ev-help' });
  check(seen.reaction.reaction === direct.reaction && seen.reaction.stance === direct.stance && same(qa.getNpc('ava').relationship, qb.getNpc('ava').relationship) && same(qa.getNpc('ava').profile, fixture.npcs[0].profile),
    'with reactions on, the relationship moves as react() moves it, and the profile stays untouched');
  const q = new Pulse({ seed: 'x' }); q.importState(after);
  check(same(q.exportState(), after), 'the upgraded save round-trips');
  const one = new Pulse({ seed: 'x' }); one.importNpc(fixture.npcs[1]);
  check(same(one.exportNpc('ben'), fixture.npcs[1]), 'importNpc of a 2.1 NPC record works the same way');
  // A belief store saved in the full (version 1) form, as the first step-2 builds wrote it.
  const v1 = { ...after.npcs[0], beliefs: { version: 1, cap: 300, next: 3, beliefs: [
    { id: 'b1', subject: 'player', relation: 'owns', object: 'car', negated: false, confidence: 0.9, source: 'saw', from: null, locked: false, isLie: false, tags: ['vehicle'], firstAt: 1, updatedAt: 1, evidence: 1, episodes: ['m1'], rule: 'event_owns_vehicle' },
    { id: 'b2', subject: 'player', relation: 'is', object: 'rich', negated: false, confidence: 0.27, source: 'inferred', from: null, locked: false, isLie: false, tags: [], firstAt: 1, updatedAt: 1, evidence: 1, episodes: [], rule: 'rich' }] } };
  const r = new Pulse({ seed: 'x' }); r.importNpc(v1);
  check(r.beliefs('ava').length === 2 && near(belief(r, 'ava', 'player', 'owns', 'car').confidence, 0.9) && r.exportNpc('ava').beliefs.version === 2, 'version 1 belief records restore and are saved in the compact form');
  const legacy = new Pulse({ seed: 'x' }); legacy.importNpc({ id: 'old', name: 'Old', pulse: fixture.npcs[0].profile });
  check(legacy.getNpc('old').name === 'Old' && legacy.observe({ facts: { actor: 'player', act: 'wave' }, witnesses: ['old'] }, { now: 1 }).witnesses[0].noticed, 'a PULSE 1 record still loads and can observe');
}

section('I11. Save contents: beliefs, people and episodes survive a round trip');
{ const p = town({ rules: { canLie: true } });
  p.believe('rose', { ...said('rose', 'alibi', 'docks'), locked: true, secret: true }); p.believe('rose', { ...said('rose', 'alibi', 'library'), isLie: true });
  p.observe({ ...MURDER, witnesses: ['rose', 'bisi', { id: 'carl', distance: 30 }] }, { now: 5 });
  p.inform('carl', { from: 'bisi', ...said('mara', 'lives_in', 'oak lane'), id: 'ev-news' }, { now: 6 });
  p.setPerson('rose', 'mara', { tie: 'family', closeness: 90 });
  const before = { s: p.exportState(), b: ['rose', 'bisi', 'carl'].map(id => p.beliefs(id, { includeLies: true })), e: ['rose', 'bisi', 'carl'].map(id => episodes(p, id)), pe: p.people('rose') };
  const q = new Pulse({ seed: 'other' }); q.importState(JSON.parse(JSON.stringify(before.s)));
  check(same(['rose', 'bisi', 'carl'].map(id => q.beliefs(id, { includeLies: true })), before.b), 'beliefs (locked, secret, lies, learned) come back exactly');
  check(same(['rose', 'bisi', 'carl'].map(id => episodes(q, id)), before.e), 'episodes come back exactly (compact in the save, whole in memory)');
  check(same(q.people('rose'), before.pe) && q.eventSeq === p.eventSeq, 'people and the event counter come back');
  const next = (x) => x.observe({ facts: { actor: 'bob', act: 'flee', place: 'docks' }, witnesses: [{ id: 'carl', distance: 20 }, 'rose'] }, { now: 7 });
  check(same(next(p), next(q)) && same(p.exportState(), q.exportState()), 'and the restored game carries on exactly as the original');
  check(q.inform('carl', { from: 'bisi', ...said('mara', 'lives_in', 'oak lane'), id: 'ev-news' }, { now: 8 }).duplicate === true, 'event ids are remembered across a save');
  const bad = (mut) => { const s = JSON.parse(JSON.stringify(before.s)); mut(s.npcs[0].beliefs.beliefs); return s; };
  const cur = q.exportState();
  check(throwsMsg(() => q.importState(bad(l => { l[0].confidence = 2; })), /confidence must be 0-1/) && same(q.exportState(), cur), 'a damaged belief (confidence 2) is refused and nothing changes');
  check(throwsMsg(() => q.importState(bad(l => { l.push({ ...l[0] }); })), /appears twice/), 'a duplicated belief id is refused');
  check(throwsMsg(() => q.importState(bad(l => { l[0].locked = true; l[0].isLie = true; })), /both locked and a lie/), 'a belief that is locked and a lie is refused');
  check(throwsMsg(() => q.importState(bad(l => { l[0].relation = ''; })), /relation/), 'a belief with no relation is refused');
  check(throwsMsg(() => q.importState({ ...before.s, npcs: [before.s.npcs[0], before.s.npcs[0]] }), /appears twice/), 'two NPCs with one id are refused');
}

section('I12. Edge cases');
{ const p = town();
  // Repeated observations without an id are new evidence each time; with an id they are the same event.
  const ev = { facts: { actor: 'player', act: 'wave', target: 'rose' }, witnesses: ['rose'] };
  p.observe(ev, { now: 1 }); p.observe(ev, { now: 2 });
  const twice = belief(p, 'rose', 'player', 'wave', 'rose');
  check(twice.evidence === 2 && twice.confidence > 0.9 && episodes(p, 'rose').length === 2, 'the same thing seen twice is two sightings');
  const seq = p.eventSeq;
  const a = p.observe({ ...ev, id: 'ev-wave' }, { now: 3 }), b = p.observe({ ...ev, id: 'ev-wave' }, { now: 4 });
  check(a.witnesses[0].noticed && b.witnesses[0].duplicate === true && belief(p, 'rose', 'player', 'wave', 'rose').evidence === 3 && episodes(p, 'rose').length === 3, 'an event sent twice with its id teaches once');
  check(p.eventSeq === seq && a.eventId === 'ev-wave', "the host's ids are used as given and do not use up PULSE's numbering");
  check(throwsMsg(() => p.observe({ ...ev, id: 'e7' }, { now: 5 }), /PULSE's own/) && throwsMsg(() => p.observe({ ...ev, id: '' }, { now: 5 }), /non-empty/), "an id in PULSE's own form, or an empty one, is refused");
  // Duplicate witnesses in one event.
  const d = p.observe({ facts: { actor: 'player', act: 'jump' }, witnesses: ['bisi', { id: 'bisi', distance: 5 }, 'bisi'] }, { now: 6 });
  check(d.witnesses.length === 1 && episodes(p, 'bisi').length === 1, 'a witness listed three times takes the event in once');
  const m = p.observe({ id: 'ev-m', facts: { actor: 'stranger', act: 'sing' }, witnesses: [{ id: 'carl', distance: 39 }, { id: 'carl', sure: true }] }, { now: 6 });
  check(m.witnesses[0].noticed && m.witnesses[0].chance === 1, '...at its best: sure if either listing was');
  // Missing information.
  check(throwsMsg(() => p.observe({ witnesses: ['rose'] }, { now: 7 }), /send facts/), 'an event with neither facts nor text is refused');
  check(throwsMsg(() => p.observe({ facts: { act: 'run' }, witnesses: ['rose'] }, { now: 7 }), /actor is required/), 'facts need an actor');
  check(throwsMsg(() => p.observe({ facts: { actor: 'x' }, witnesses: ['rose'] }, { now: 7 }), /act is required/), '...and an act');
  check(throwsMsg(() => p.observe({ facts: { actor: 'x', act: 'y', mood: 'odd' }, witnesses: ['rose'] }, { now: 7 }), /unknown fact "mood"/), 'unknown facts are refused, not ignored');
  const before = p.exportState();
  check(throwsMsg(() => p.observe({ facts: { actor: 'x', act: 'y' }, witnesses: ['rose', 'ghost'] }, { now: 7 }), /unknown witness ghost/) && same(p.exportState(), before), 'an unknown witness is refused before anyone takes anything in');
  check(throwsMsg(() => p.observe({ facts: { actor: 'x', act: 'y' }, witnesses: 'rose' }, { now: 7 }), /witnesses must be a list/), 'witnesses must be a list');
  check(throwsMsg(() => p.observe({ facts: { actor: 'x', act: 'y' }, witnesses: ['rose'] }), /`now`/), '`now` is required');
  const t = p.observe({ text: 'Thunder over the hills', witnesses: ['carl'] }, { now: 8 });
  check(t.understood === false && t.witnesses[0].beliefs.length === 0 && episodes(p, 'carl').some(e => e.summary === 'Thunder over the hills'), 'text alone is remembered but teaches nothing');
  check(p.observe({ facts: { actor: 'x', act: 'y' }, witnesses: [] }, { now: 9 }).witnesses.length === 0, 'an event nobody witnesses is fine');
  check(p.observe({ facts: { actor: 'x', act: 'y' }, witnesses: ['player'] }, { now: 9 }).witnesses.length === 0, 'the player is not an NPC witness');
  check(throwsMsg(() => p.inform('rose', { ...said('a', 'b', 'c') }, { now: 9 }), /`from`/) && throwsMsg(() => p.inform('rose', { from: 'ghost', ...said('a', 'b', 'c') }, { now: 9 }), /unknown teller/), 'inform needs a known teller');
  check(throwsMsg(() => p.inform('rose', { from: 'rose', ...said('a', 'b', 'c') }, { now: 9 }), /cannot tell itself/), 'an NPC cannot tell itself');
  // Contradictory evidence, both ways round.
  p.observe({ facts: { actor: 'ben', act: 'owns', object: 'boat' }, witnesses: [{ id: 'carl', sure: true }] }, { now: 10 });
  const neg = p.inform('carl', { from: 'rose', ...said('ben', 'owns', 'boat', true) }, { now: 11 });
  check(neg.beliefs[0].change === 'discounted' && belief(p, 'carl', 'ben', 'owns', 'boat'), 'a weak denial of something seen is discounted');
  // Invalid rules.
  const w = p.getWorld();
  for (const [card, re] of [[{ rules: { canLie: 'yes' } }, /canLie/], [{ rules: { forbidFacts: [{ who: 'x' }] } }, /forbidFacts/], [{ rules: { forbidActions: ['dance'] } }, /dance/],
    [{ implies: [{ id: 'r', then: { subject: '$nobody', relation: 'is' } }] }, /\$nobody/], [{ relations: { 'Bad Id': { exclusive: true } } }, /relation id/], [{ rules: { mystery: true } }, /mystery/]])
    check(throwsMsg(() => p.setWorld(card), re), `invalid card refused: ${JSON.stringify(card)}`);
  check(same(p.getWorld(), w), 'after every refused card the world is as it was');
  // NPCs with no beliefs.
  p.registerNpc({ id: 'dee' });
  check(p.beliefs('dee').length === 0 && p.people('dee') && !('beliefs' in p.exportNpc('dee')) && !('beliefCount' in p.getNpc('dee')), 'an NPC with no beliefs saves no belief store');
  check(p.checkLine({ text: 'Hello.', facts: [said('x', 'is', 'y')] }, { speaker: 'dee' }).ok, 'it can speak; nothing it holds stops it');
  check(p.inform('rose', { from: 'dee', ...said('x', 'is', 'y') }, { now: 12 }).ok, 'it can tell others things');
  check(throwsMsg(() => p.checkLine('Hi', { speaker: 'ghost' }), /Unknown NPC ghost/), 'an unknown speaker is an error, not a pass');
  check(throwsMsg(() => p.believe('dee', { ...said('a', 'b', 'c'), secret: 'yes' }), /secret must be/) && throwsMsg(() => p.believe('dee', { ...said('a', 'b', 'c'), secret: true, isLie: true }), /not kept secret/), 'secret is checked');
  check(throwsMsg(() => p.believe('dee', { ...said('a', 'b', 'c'), locked: true, isLie: true }), /cannot be a locked fact/), 'a lie cannot be locked');
}

section('I13. Episodes have their own cap and never push out relationship memories');
{ const p = new Pulse({ seed: 'cap' }); p.registerNpc({ id: 'ava' });
  p.react('ava', stealing, { now: 0 }); p.interact('ava', 'greet', { now: 0.5 });
  const rel = p.recall('ava', { now: 1, subject: null, minStrength: 0, limit: 1e4 }).filter(m => m.kind !== 'episode').map(m => m.id);
  for (let i = 0; i < 260; i++) p.observe({ facts: { actor: 'stranger' + (i % 9), act: 'pass', place: 'square' }, witnesses: [{ id: 'ava', sure: true }] }, { now: 1 + i });
  const all = p.recall('ava', { now: 300, subject: null, minStrength: 0, limit: 1e4 });
  check(all.filter(m => m.kind === 'episode').length === 200, 'episodes stop at 200 (spec cap)');
  check(rel.length > 0 && rel.every(id => all.some(m => m.id === id)), "a busy world does not push out 2.1 relationship memories");
  const small = new Pulse({ seed: 'cap' }); small.registerNpc({ id: 'b', maxEpisodes: 5 });
  for (let i = 0; i < 9; i++) small.observe({ facts: { actor: 'x', act: 'y' + i }, witnesses: ['b'] }, { now: i });
  check(episodes(small, 'b').length === 5 && small.exportNpc('b').memory.maxEpisodes === 5, 'maxEpisodes is per NPC and saved when not the default');
  check(throwsMsg(() => small.registerNpc({ id: 'c', maxEpisodes: 0 }), /maxEpisodes/), 'a bad maxEpisodes is refused');
}

section('I14. Determinism, through the SDK and the bridge');
{ const run = (viaBridge) => {
    const p = town({ rules: { canLie: true, forbidActions: ['report'] } }, 'det'), b = createBridge(p);
    const call = (method, ...args) => viaBridge ? b.handle({ method, args: JSON.parse(JSON.stringify(args)) }).result : p[method](...args);
    call('believe', 'rose', { ...said('rose', 'alibi', 'docks'), locked: true });
    call('believe', 'rose', { ...said('rose', 'alibi', 'library'), isLie: true });
    const out = [];
    for (let i = 0; i < 40; i++) {
      out.push(call('observe', { facts: { actor: ['player', 'bob', 'rose'][i % 3], act: ['steal', 'help', 'arrive'][i % 3], object: i % 2 ? 'car' : undefined, place: 'park', tags: i % 3 ? ['vehicle', 'expensive'] : ['theft'] },
        witnesses: [{ id: 'rose', distance: i % 50 }, { id: 'bisi', distance: (i * 7) % 60 }, { id: 'carl', distance: 35 }] }, { now: i }));
      out.push(call('inform', 'carl', { from: 'bisi', ...said('rose', 'alibi', i % 2 ? 'docks' : 'library') }, { now: i + 0.5 }));
      out.push(call('react', 'bisi', stealing, { now: i + 0.6 }));
    }
    return JSON.stringify([out, call('exportState')]);
  };
  const a = run(false);
  check(a === run(false), 'same seed and same calls -> the same results and the same save');
  check(a === run(true), 'the JSON bridge gives exactly what the SDK gives');
}

section('I15. Performance and save size (budgets, not micro-benchmarks)');
{ const p = new Pulse({ seed: 'perf' }), ids = Array.from({ length: 100 }, (_, i) => 'n' + i);
  for (const id of ids) p.registerNpc({ id });
  let t0 = performance.now();
  for (let i = 0; i < 300; i++) p.observe({ facts: { actor: ids[i % 100], act: ['buy', 'steal', 'help', 'visit'][i % 4], object: 'thing' + (i % 40), place: 'p' + (i % 8), tags: i % 5 ? ['expensive'] : ['theft'] },
    witnesses: Array.from({ length: 20 }, (_, k) => ({ id: ids[(i + k * 5) % 100], distance: k })) }, { now: i });
  const observeMs = performance.now() - t0;
  t0 = performance.now(); const s = p.exportState(), text = JSON.stringify(s); const q = new Pulse({ seed: 'perf' }); q.importState(JSON.parse(text)); const saveMs = performance.now() - t0;
  const perNpc = Math.round(text.length / 100);
  console.log(`  300 events x 20 witnesses: ${Math.round(observeMs)} ms; save + load of 100 NPCs: ${Math.round(saveMs)} ms, ${Math.round(text.length / 1024)} KB (${Math.round(perNpc / 1024 * 10) / 10} KB per NPC)`);
  check(observeMs < 4000, 'observe stays well inside budget (6,000 witness-events in under 4 s)');
  check(saveMs < 2000, 'save and load of 100 NPCs in under 2 s');
  check(same(q.exportState(), s), 'the big save round-trips');
}

section('I16. Step 3 with steps 1 and 2: intentions obey the rules and the beliefs');
{ const CARX = { facts: { actor: 'player', act: 'arrive', object: 'car', place: 'park', tags: ['vehicle', 'expensive'], morality: 30 }, witnesses: [{ id: 'rose', sure: true }] };
  const mk = (seed, world = {}, rose = {}) => { const p = new Pulse({ seed, world });
    p.registerNpc({ id: 'rose', personality: { sociability: 90, impulsiveness: 30, empathy: 40 }, traits: ['talkative'], people: { bisi: { closeness: 80, tie: 'friend' } }, ...rose });
    p.registerNpc({ id: 'bisi' }); return p; };
  const tells = (p) => p.intentions('rose', { status: 'all' }).filter(i => i.action === 'tell');
  const ownsCar = (i) => i.fact?.relation === 'owns' && i.fact?.object === 'car';
  // A locked story fact holds: the sighting is discounted, so the NPC has nothing new to pass on about it.
  let held = 0, toldAgainst = 0;
  for (let k = 0; k < 40; k++) { const p = mk('lk' + k, {}, { beliefs: [{ subject: 'player', relation: 'owns', object: 'car', negated: true, locked: true }] });
    const w = p.observe(CARX, { now: 1 }).witnesses[0]; if (w.contradictions.some(c => c.effect === 'held')) held++; if (tells(p).some(ownsCar)) toldAgainst++; }
  check(held === 40 && toldAgainst === 0, 'a locked fact holds against the sighting, and no intention ever passes the contradicted fact on');
  // A secret is never chosen as the thing to tell, and its keeper knows it already (no news).
  let secretTold = 0, otherTold = 0;
  for (let k = 0; k < 40; k++) { const p = mk('sc' + k, {}, { beliefs: [{ subject: 'player', relation: 'owns', object: 'car', secret: true, confidence: 0.5 }] });
    p.observe(CARX, { now: 1 }); if (tells(p).some(ownsCar)) secretTold++; if (tells(p).length) otherTold++; }
  check(secretTold === 0 && otherTold > 0, `a secret is never what an NPC means to tell (it told other things in ${otherTold} of 40 games)`);
  // forbidFacts masks the fact before scoring: the NPC picks another fact or has nothing to tell.
  let forbidden = 0;
  for (let k = 0; k < 40; k++) { const p = mk('ff' + k, { rules: { forbidFacts: [{ relation: 'owns' }] } }); p.observe(CARX, { now: 1 }); if (tells(p).some(i => i.fact?.relation === 'owns')) forbidden++; }
  check(forbidden === 0, 'a fact the rules forbid is never the one chosen');
  // A save made under loose rules, loaded into stricter ones: the pending intentions are blocked at the next tick, not sent.
  const loose = first(60, (k) => { const p = mk('sv' + k); p.observe(CARX, { now: 1 }); return tells(p).length ? p : null; });
  const saved = JSON.parse(JSON.stringify(loose.exportState())); saved.world = { rules: { forbidActions: ['tell'] } };
  const strict = new Pulse({ seed: 'x' }); strict.importState(saved);
  const t = strict.tickAll({ now: 100 });
  check(t.rose.intentions.blocked.length === 1 && t.rose.intentions.blocked[0].rule === 'forbidActions' && strict.drainEvents().length === 0, "a save's pending tell is checked against the card it is loaded with");
  // Intentions do not depend on the episode they came from: a tiny episode cap prunes it, and the intention still goes out.
  const small = first(60, (k) => { const p = mk('ep' + k, {}, { maxEpisodes: 2 }); p.observe(CARX, { now: 1 }); return tells(p).length ? p : null; });
  for (let h = 2; h < 8; h++) small.observe({ facts: { actor: 'bisi', act: 'wave' }, witnesses: [{ id: 'rose', sure: true }] }, { now: 1 + h / 100, react: false });
  const tid = tells(small)[0].id;
  check(episodes(small, 'rose').length === 2 && small.tickAll({ now: 30 }).rose.intentions.emitted.some(e => e.intentionId === tid), 'the episode is pruned (cap 2), the intention still goes out');
  // canStartConversations: false masks every conversation-starting intention toward the player, scripted or chosen.
  const shy = mk('cs', { rules: { canStartConversations: false } });
  check(['seek', 'thank', 'confront', 'ask_for_money'].every(a => shy.intend('rose', { action: a, target: 'player' }, { now: 1 }).rule === 'canStartConversations') &&
    shy.intend('rose', { action: 'warn', to: 'bisi', fact: { subject: 'player', relation: 'is', object: 'armed' } }, { now: 1 }).ok, 'conversation-starting actions toward the player are refused; warning another NPC is not');
  // The game's word (system source) settles a fact an NPC meant to pass on: it changes its mind and keeps quiet.
  const sys = first(60, (k) => { const p = mk('sy' + k); p.observe(CARX, { now: 1 }); return tells(p).some(ownsCar) ? p : null; });
  sys.inform('rose', { source: 'system', subject: 'player', relation: 'owns', object: 'car', negated: true }, { now: 2 });
  const st = sys.tickAll({ now: 40 });
  check(st.rose.intentions.dropped.some(d => d.reason === 'no_longer_believes') && !sys.drainEvents().some(e => e.fact && e.fact.relation === 'owns'), 'a system fact overturns the belief, and the tell is dropped');
  // Save size: a full set of intentions (5 active + 10 finished) per NPC.
  const big = mk('size');
  for (let k = 0; k < 15; k++) { big.intend('rose', { action: 'confront', target: 'n' + k, delay: 0, strength: 0.5 }, { now: k }); if (k < 10) big.tickAll({ now: k + 0.1 }); }
  const bytes = JSON.stringify(big.exportNpc('rose').intentions).length;
  check(big.intentions('rose').length === 5 && big.intentions('rose', { status: 'all' }).length === 15 && bytes < 6000, `5 active + 10 finished intentions save in ${bytes} bytes`);
  console.log(`  intentions in a save: ${bytes} bytes for 5 active + 10 finished`);
}

section('I17. Step 4 with steps 1-3: learning inside the rules');
{ let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, pick = (a) => a[Math.floor(rnd() * a.length)];
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const rules = () => ({ ...(rnd() < 0.5 ? { canStartConversations: false } : {}), ...(rnd() < 0.5 ? { forbidActions: ['confront', 'report', 'retaliate', 'seek', 'tell'].filter(() => rnd() < 0.4) } : {}),
    ...(rnd() < 0.3 ? { forbidFacts: [{ relation: pick(['owns', 'steal', 'help']) }] } : {}) });
  const p = new Pulse({ seed: 'learn-fuzz', world: { rules: rules() } });
  for (const id of ids) p.registerNpc({ id, personality: { impulsiveness: Math.floor(rnd() * 100), assertiveness: Math.floor(rnd() * 100) }, people: Object.fromEntries(ids.filter(o => o !== id).map(o => [o, { closeness: Math.floor(rnd() * 100), tie: pick(['friend', 'coworker']) }])) });
  let emitted = 0, reported = 0, broken = 0, overCap = 0, considered = 0;
  for (let h = 0; h < 4000; h++) {
    const o = p.observe({ facts: { actor: rnd() < 0.7 ? 'player' : pick(ids), act: pick(['steal', 'help', 'shove', 'arrive']), tags: ['crime', 'kindness', 'rudeness', 'vehicle', 'expensive'].filter(() => rnd() < 0.3),
      morality: Math.round(rnd() * 200 - 100), severity: Math.round(rnd() * 100), ...(rnd() < 0.5 ? { target: pick(ids) } : {}), ...(rnd() < 0.4 ? { object: 'car' } : {}) }, witnesses: ids.filter(() => rnd() < 0.5) }, { now: h / 2 });
    for (const w of o.witnesses) { const c = w.considered; if (!c) continue; considered++;
      for (const [a, l] of Object.entries(c.learned ?? {})) if (Math.abs(l) > 0.3 * Math.abs(c.prior[a]) + 1e-9) overCap++; }
    if (h % 600 === 300) p.setWorld({ rules: rules() });
    if (h % 2 === 0) { p.tickAll({ now: h / 2 });
      for (const e of p.drainEvents()) { if (e.type !== 'npc_action') continue; emitted++;
        if (!p.checkAction(e.action, { target: e.to ?? e.target }).ok || (e.fact && !p.checkLine({ facts: [e.fact] }, { speaker: e.npcId }).ok)) broken++;
        if (rnd() < 0.7) { const r = p.reportOutcome(e.npcId, e.intentionId, { outcome: Math.round((rnd() * 2 - 1) * 100) / 100, relationship: Math.round(rnd() * 10 - 5) }, { now: h / 2 + 0.1 }); if (r.ok) reported++; } } }
  }
  const weightsOk = ids.every(id => Object.values(p.npcs.get(id).learning?.w ?? {}).every(w => w.every(v => v >= -1 && v <= 1)));
  const driftOk = ids.every(id => Object.values(p.learning(id)?.drift ?? {}).every(v => Math.abs(v) <= 10));
  check(emitted > 200 && reported > 100 && considered > 2000, `4,000 events: ${considered} choices scored, ${emitted} actions emitted, ${reported} outcomes learned from`);
  check(broken === 0 && overCap === 0, `zero masked actions or facts emitted (${broken}), the learned part never past 30% of the prior (${overCap})`);
  check(weightsOk && driftOk, 'every weight stays in -1..1 and no temperament moves more than 10 from birth');
  const saved = JSON.parse(JSON.stringify(p.exportState())), q = new Pulse({ seed: 'x' }); q.importState(saved);
  check(same(q.exportState(), saved), 'the whole learned town saves and loads byte for byte');
  const per = ids.map(id => JSON.stringify(p.exportNpc(id).learning).length);
  console.log(`  learning state per NPC after 4,000 events: ${Math.min(...per)}-${Math.max(...per)} bytes`);
  check(Math.max(...per) < 8000, 'the learning state of a busy NPC stays under 8 KB');
}

section('I18. One act, one reaction: observe() and react() for the same event');
{ // A player theft in front of ana; the game may want both the 3.0 path (beliefs, intention) and react()'s spoken line.
  const THEFT = (id) => ({ ...(id ? { id } : {}), facts: { actor: 'player', act: 'stole_wallet', target: 'vic', tags: ['crime'], morality: -80, severity: 80 }, witnesses: [{ id: 'ana', sure: true }] });
  const town = () => { const p = new Pulse({ seed: 'once' }); p.registerNpc({ id: 'ana', relationship: 60, personality: { empathy: 85, discipline: 80, emotionalControl: 30 }, traits: [], people: { vic: { closeness: 70, tie: 'friend' } } });
    p.setAttitudes('ana', { crime: -80 }); p.registerNpc({ id: 'vic' }); return p; };
  const state = (p) => { const n = p.npcs.get('ana'); return { rel: n.relationship.value, trust: n.relationship.trust, emo: JSON.stringify(n.emotions), mem: n.memory.all().filter(m => m.kind !== 'episode').length }; };
  // The hazard (kept for 2.1 and step 3 compatibility): with no shared id, PULSE cannot tell the two calls are one act.
  { const p = town(); p.observe(THEFT(), { now: 5 }); const once = state(p).rel; p.react('ana', stealing, { now: 5 });
    check(state(p).rel < once, 'no shared id: observe() then react() counts the act twice (two relationship changes): pass eventId, as below'); }
  // (1) observe() first, then react() with observe's event id: nothing moves a second time.
  { const p = town(), o = p.observe(THEFT('ev-theft'), { now: 5 }), after = state(p);
    const ref = town(); ref.observe(THEFT('ev-theft'), { now: 5 });
    p.drainEvents(); const r = p.react('ana', stealing, { now: 5, eventId: o.eventId, lines: 1 });
    check(o.eventId === 'ev-theft' && r.duplicate === true && r.applied === false && r.reactedBy === 'observe' && r.reaction === o.witnesses[0].reaction.reaction && r.lines.length === 0, '(1) observe() then react(eventId): reported as a duplicate of the reaction observe() applied');
    check(same(state(p), after) && same(state(p), state(ref)) && p.drainEvents().length === 0, '(1) the relationship, trust, feelings and memories are exactly as after observe() alone, and no npc_reaction event');
    const auto = town(), oa = auto.observe(THEFT(), { now: 5 }), sa = state(auto);
    check(auto.react('ana', stealing, { now: 5, eventId: oa.eventId }).duplicate === true && same(state(auto), sa), "(1) works with observe()'s own ids (e1, e2, ...) too"); }
  // (2) react() first (for the spoken line), then observe() with the same id: beliefs and the intention, nothing felt twice.
  { const p = town(), r = p.react('ana', stealing, { now: 5, eventId: 'ev-theft', lines: 1, force: true }), after = state(p);
    const ref = town(); ref.react('ana', stealing, { now: 5, lines: 1, force: true });
    const o = p.observe(THEFT('ev-theft'), { now: 5 }), w = o.witnesses[0];
    check(r.applied === true && r.lines.length === 1 && same(after, state(ref)), '(2) react(eventId) first: a normal 2.1 reaction, with its line');
    check(w.reactedBy === 'react' && same(w.felt, {}) && w.relationship === 0 && w.reaction.reaction === r.reaction, "(2) observe() after it: the witness is not moved again, and uses react()'s reaction");
    const n = p.npcs.get('ana');
    check(same({ ...state(p), mem: state(p).mem }, after) && n.beliefs.find({ subject: 'player', relation: 'stole_wallet', object: 'vic' }) && episodes(p, 'ana').length === 1, '(2) feelings and relationship as after react() alone; the episode and the belief are recorded');
    check(w.considered && 'intention' in w, '(2) and it may still mean to do something about it (the action policy ran on that reaction)'); }
  // (3) observe(react: false) records only what was seen: react(eventId) after it is the reaction, applied once.
  { const p = town(); p.observe(THEFT('ev-theft'), { now: 5, react: false }); const before = state(p);
    const r = p.react('ana', stealing, { now: 5, eventId: 'ev-theft' });
    check(r.applied === true && !r.duplicate && state(p).rel < before.rel, '(3) observe(react: false), then react(eventId): applied (the NPC had not reacted yet)'); }
  // (4) reactAll: the witnesses observe() already moved are skipped; someone who only heard of it reacts.
  { const p = town(); p.registerNpc({ id: 'bob' }); const o = p.observe(THEFT('ev-theft'), { now: 5 });
    const rs = p.reactAll(['ana', 'bob'], stealing, { now: 5, eventId: o.eventId });
    check(rs[0].duplicate === true && rs[1].applied === true && !rs[1].duplicate, '(4) reactAll(eventId): ana (a witness who reacted) is skipped, bob reacts'); }
  // (5) The note survives a save, and lasts a game day: a repeat a day later is a new act.
  { const p = town(); p.react('ana', stealing, { now: 5, eventId: 'ev-theft' });
    const q = town(); q.importState(JSON.parse(JSON.stringify(p.exportState()))); const before = state(q);
    q.observe(THEFT('ev-theft'), { now: 6 });
    check(JSON.stringify(p.exportState()).includes('"appraised"') && q.npcs.get('ana').appraised?.[0]?.[0] === 'ev-theft', '(5) the note is saved and loaded');
    const q2 = town(); q2.importState(JSON.parse(JSON.stringify(p.exportState()))); q2.observe(THEFT('ev-theft'), { now: 6 });
    check(same(state(q2).rel, before.rel), '(5) after a save and load, observe() still does not move the NPC again');
    p.tick('ana', { now: 5 + 25 });
    check(!JSON.stringify(p.exportState()).includes('"appraised"') && p.react('ana', stealing, { now: 30, eventId: 'ev-theft' }).applied === true, '(5) a day later the note is gone (not kept in the save) and the id is a new act');
    check(!JSON.stringify((() => { const t = town(); t.react('ana', stealing, { now: 5 }); return t.exportState(); })()).includes('appraised'), '(5) react() without an eventId stores nothing new (2.1 saves unchanged)'); }
  check(throwsMsg(() => town().react('ana', stealing, { now: 5, eventId: 42 }), /eventId must be a non-empty string/), 'a bad eventId is a clean error');
  { const p = town(); p.observe({ id: 'ev-npc', facts: { actor: 'vic', act: 'stole_wallet', target: 'bob', tags: ['crime'], morality: -80, severity: 80 }, witnesses: [{ id: 'ana', sure: true }] }, { now: 5 });
    check(!p.npcs.get('ana').appraised, "an NPC's act leaves no note (react() is only for the player's acts), so saves do not grow with them");
    const bad = JSON.parse(JSON.stringify(p.exportNpc('ana'))); bad.appraised = [['ev-1', 'shout', 'outraged', 1, 1, 1, 1]];
    check(throwsMsg(() => town().importNpc(bad), /appraised must be a list/), 'a damaged note in a save is a clean error'); }
  // Through the bridge, as a server game would.
  { const p = town(), b = createBridge(p); const o = b.handle({ method: 'observe', args: [THEFT('ev-b'), { now: 5 }] });
    const r = b.handle({ method: 'react', args: ['ana', stealing, { now: 5, eventId: 'ev-b' }] });
    check(o.ok && r.ok && r.result.duplicate === true, 'the bridge passes eventId through'); }
}

console.log(`\n${passed} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
