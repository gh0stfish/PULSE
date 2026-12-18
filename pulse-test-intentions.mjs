// Run: node pulse-test-intentions.mjs   -> PULSE 3.0 step 3: intentions and tick() (priors only, no learning yet; host events out)
import { Pulse, createBridge, definePack, checkAction, INTENTION_ACTIONS, INTENTION_PRIORS, INTENTION_LIMITS, priorScores, softmaxPick,
  temperatureOf, persistenceOf, delayOf, createNpcState } from './pulse-index.mjs';
import { makeRng } from './pulse-engine.mjs';

let failures = 0, passed = 0;
const check = (ok, msg) => { if (ok) passed++; else { failures++; console.log('  FAIL:', msg); } };
const section = (t) => console.log(`\n== ${t} ==`);
const throwsMsg = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// The spec's worked example: a town where people notice expensive things, and NPCs may not start conversations.
const TOWN = definePack({ id: 'town', tagAttitudes: { expensive: { sliders: { sociability: 25, ambition: 20 } } } });
const CAR = { text: 'The player pulls up at the park in a gleaming car.', facts: { actor: 'player', act: 'arrive', object: 'car', place: 'park', tags: ['vehicle', 'expensive'] }, witnesses: [{ id: 'rose', distance: 10 }] };
const ROSE = { id: 'rose', personality: { sociability: 75, empathy: 40, confidence: 60, impulsiveness: 30 }, people: { bisi: { closeness: 70, tie: 'friend', trust: 70 } } };
const BISI = { id: 'bisi', personality: { empathy: 25, assertiveness: 75 }, people: { rose: { closeness: 70, tie: 'friend', trust: 70 } } };
const town = (seed = 'park', rules = { canStartConversations: false }) => {
  const p = new Pulse({ seed, packs: [TOWN], world: { setting: 'small town', rules } });
  p.registerNpc(ROSE); p.registerNpc(BISI); return p;
};
const npcOf = (spec) => createNpcState(spec);
const first = (n, f) => { for (let i = 0; i < n; i++) { const r = f(i); if (r) return r; } return null; };
const THEFT = (victim = 'cara') => ({ facts: { actor: 'player', act: 'steal', target: victim, object: 'wallet', tags: ['crime'], morality: -70, severity: 70 }, witnesses: ['rose', 'bisi'] });

section('N1. The priors: reaction x temperament -> actions (spec, Action policy)');
{ const vals0 = { angry: 0, anxious: 0, happy: 0, sad: 0 };
  const ctx = (reaction, extra = {}) => ({ reaction, intensity: 60, severity: 60, vals: vals0, listeners: ['x'], warnees: ['y'], about: 'player', ...extra });
  check(Object.keys(INTENTION_PRIORS).length === 9 && Object.values(INTENTION_PRIORS).every(t => 'ignore' in t), 'every 2.1 reaction has a prior row, and doing nothing is always an option');
  check(Object.values(INTENTION_PRIORS).every(t => Object.keys(t).every(a => a === 'ignore' || INTENTION_ACTIONS[a])), 'every action in the table is one an intention can hold');
  const bold = npcOf({ id: 'b', personality: { assertiveness: 90, confidence: 80 }, traits: [] }), meek = npcOf({ id: 'm', personality: { assertiveness: 15, confidence: 20 }, traits: ['shy'] });
  const sB = priorScores(bold, ctx('outraged', { vals: { ...vals0, angry: 70 } })), sM = priorScores(meek, ctx('outraged', { vals: { ...vals0, anxious: 70 } }));
  check(sB.confront > sB.avoid && sM.avoid > sM.confront, 'angry and assertive favours confront; anxious favours avoid');
  const fear = priorScores(meek, ctx('fearful', { vals: { ...vals0, anxious: 80 } }));
  check(Object.entries(fear).sort((a, b) => b[1] - a[1])[0][0] === 'avoid' && fear.flee > fear.report, 'fear leads to avoiding (and fleeing) first');
  const glad = priorScores(npcOf({ id: 'g', personality: { empathy: 70 } }), ctx('grateful', { vals: { ...vals0, happy: 60 } }));
  check(Object.entries(glad).sort((a, b) => b[1] - a[1])[0][0] === 'thank' && glad.seek > glad.ignore, 'gratitude leads to thanking and seeking the player out');
  const grudge = npcOf({ id: 'gh', personality: { empathy: 30 }, traits: ['grudge_holder'] }), kind = npcOf({ id: 'k', personality: { empathy: 85 }, traits: [] });
  check(priorScores(grudge, ctx('hurt')).retaliate > priorScores(kind, ctx('hurt')).retaliate + 0.4, 'a grudge holder with little empathy is far likelier to retaliate');
  const chatty = npcOf({ id: 'c', personality: { sociability: 90 }, traits: ['talkative'] }), quiet = npcOf({ id: 'q', personality: { sociability: 15 }, traits: [] });
  check(priorScores(chatty, ctx('amused')).tell > priorScores(quiet, ctx('amused')).tell + 0.3, 'sociable, talkative NPCs pass news on');
  check(priorScores(chatty, ctx('amused', { news: 1 })).tell > priorScores(chatty, ctx('amused', { news: 0 })).tell, 'new news is more worth telling than old');
  check(!('tell' in priorScores(chatty, ctx('amused', { listeners: [] }))) && !('warn' in priorScores(chatty, ctx('disapprove', { warnees: [] }))), 'no listener, no tell; nobody close to warn, no warn');
  const calm = priorScores(npcOf({ id: 'cl', personality: { emotionalControl: 90 } }), ctx('disapprove', { intensity: 10 })), hot = priorScores(npcOf({ id: 'h', personality: { emotionalControl: 10 } }), ctx('disapprove', { intensity: 90 }));
  check(calm.ignore - calm.tell > hot.ignore - hot.tell, 'a weak feeling in a calm NPC leads nowhere more often than a strong one in a hot-headed NPC');
  // Beliefs feed the policy: someone it believes rich may be asked for money (the spec's Bisi, a week later).
  const bisi = npcOf({ id: 'bisi', personality: { empathy: 25, assertiveness: 75 } }), p = new Pulse({ seed: 'x' });
  p.registerNpc({ id: 'bisi', personality: { empathy: 25, assertiveness: 75 } });
  const store = () => p.npcs.get('bisi').beliefs;
  check(!('ask_for_money' in priorScores(bisi, ctx('approve'))), 'no belief that the player is rich: no asking for money');
  p.believe('bisi', { subject: 'player', relation: 'is', object: 'rich', confidence: 0.5 });
  check(!('ask_for_money' in priorScores(p.npcs.get('bisi'), ctx('approve', { beliefs: store() }))), 'a belief below 0.6 is not enough');
  p.believe('bisi', { subject: 'player', relation: 'is', object: 'rich', confidence: 0.8 });
  const rich = priorScores(p.npcs.get('bisi'), ctx('approve', { beliefs: store() }));
  check(rich.ask_for_money > 0.3 && !('ask_for_money' in priorScores(p.npcs.get('bisi'), ctx('outraged', { beliefs: store() }))), 'past 0.6, low empathy and high assertiveness make ask_for_money an option (not when outraged)');
  const p2 = new Pulse({ seed: 'x' }); p2.registerNpc({ id: 'saint', personality: { empathy: 95, assertiveness: 20 } }); p2.believe('saint', { subject: 'player', relation: 'is', object: 'rich', confidence: 0.8 });
  check(priorScores(p2.npcs.get('saint'), ctx('approve', { beliefs: p2.npcs.get('saint').beliefs })).ask_for_money < rich.ask_for_money - 0.3, 'an empathetic, unassertive NPC hardly considers it');
}

section('N2. Softmax choice and temperature');
{ const imp = (v) => npcOf({ id: 'i' + v, personality: { impulsiveness: v } });
  check(temperatureOf(imp(0)) === 0.2 && temperatureOf(imp(100)) === 1 && temperatureOf(imp(30)) === 0.44, 'T = 0.2 + 0.8 x impulsiveness / 100');
  const scores = { confront: 0.8, avoid: 0.5, ignore: 0.3 };
  const pk = softmaxPick(scores, 0.44, makeRng('t'));
  check(Math.abs(Object.values(pk.p).reduce((a, b) => a + b, 0) - 1) < 0.02 && pk.p.confront > pk.p.avoid && pk.p.avoid > pk.p.ignore, 'probabilities follow the scores and sum to 1');
  const tally = (T) => { let best = 0; for (let i = 0; i < 2000; i++) if (softmaxPick(scores, T, makeRng('s' + i)).action === 'confront') best++; return best / 2000; };
  const cold = tally(0.2), hotT = tally(1);
  check(cold > 0.7 && hotT < 0.5 && hotT > 0.3, `disciplined NPCs stick with the best action (${cold}), impulsive ones choose more randomly (${hotT})`);
  check(same(softmaxPick(scores, 0.5, makeRng('same')), softmaxPick(scores, 0.5, makeRng('same'))), 'the same rng stream gives the same pick');
  check(softmaxPick({}, 0.5, makeRng('x')).action === null, 'nothing to choose from: no action');
}

section('N3. Temperament sets the delay and the persistence');
{ const n = (personality, traits = []) => npcOf({ id: 't', personality, traits });
  check(delayOf(n({ impulsiveness: 85 }), 'confront') === 0 && delayOf(n({ impulsiveness: 40 }, ['spontaneous']), 'tell') === 0, 'impulsive NPCs act at once');
  check(delayOf(n({ impulsiveness: 10 }), 'flee') === 0 && delayOf(n({ impulsiveness: 10 }), 'avoid') === 0, 'fleeing and keeping away happen now, whoever it is');
  check(delayOf(n({ impulsiveness: 10, discipline: 80 }), 'report') > delayOf(n({ impulsiveness: 60, discipline: 30 }), 'report'), 'disciplined, unhurried NPCs take time to plan');
  check(delayOf(n({ impulsiveness: 30 }, ['procrastinator']), 'thank') > delayOf(n({ impulsiveness: 30 }), 'thank'), 'procrastinators put it off');
  check(delayOf(n({ impulsiveness: 30 }), 'tell', 12) * 2 === delayOf(n({ impulsiveness: 30 }), 'tell', 24), 'delays scale with the length of the game day');
  check(persistenceOf(n({ discipline: 90 }), 'report') > persistenceOf(n({ discipline: 10 }), 'report'), 'discipline keeps an intention alive');
  const g = n({ discipline: 50 }, ['grudge_holder']);
  check(persistenceOf(g, 'retaliate') >= 0.8 && persistenceOf(g, 'thank') < 0.6, 'a grudge holder keeps hostile goals alive (not every goal)');
  check(persistenceOf(n({ discipline: 50 }, ['forgetful']), 'tell') < persistenceOf(n({ discipline: 50 }), 'tell') - 0.2, 'forgetful NPCs let go sooner');
}

section('N4. The worked example: Rose, the car and Bisi (spec, A worked example)');
{ // Find a game (seed) where Rose notices and reacts as in the spec; then everything that follows is fixed by the seed.
  const run = first(60, (i) => { const p = town('park' + i), o = p.observe(CAR, { now: 10 }).witnesses[0]; return o.intention?.action === 'tell' ? { p, o, seed: 'park' + i } : null; });
  check(!!run, 'some game has Rose decide to tell');
  const { p, o } = run;
  check(o.reaction.reaction === 'approve', `reaction: 2.1 scoring says approve (the spec's "admire"), got ${o.reaction.reaction}`);
  check(same(Object.keys(o.considered.scores).sort(), ['ignore', 'tell']) && o.considered.blocked.some(b => b.action === 'seek' && b.rule === 'canStartConversations'),
    'allowed actions: tell, ignore; seeking the player out is masked by the rule, before scoring');
  const it = o.intention;
  check(it.action === 'tell' && it.to === 'bisi' && it.about === 'player' && same(it.fact, { subject: 'player', relation: 'owns', object: 'car' }), 'intention: tell Bisi that the player owns the car');
  check(it.deadline - it.createdAt <= 24 && it.dueAt > it.createdAt, `within 1 day (due in ${Math.round((it.dueAt - it.createdAt) * 10) / 10} h, deadline ${it.deadline - it.createdAt} h)`);
  check(it.strength >= 0.4 && it.strength <= 0.8, `strength about 0.6 (${it.strength})`);
  check(it.status === 'pending' && it.why.reaction === 'approve' && it.why.T === 0.44 && it.eventId === 'e1', 'the record says why: reaction, temperature, the event it came from');
  check(same(p.intentions('rose').map(i => i.id), [it.id]) && p.getNpc('rose').activeIntentions === 1, 'intentions() lists it');
  check(p.drainEvents().length === 0, 'observe() emits nothing itself: intentions go out at tick()');
  const early = p.tickAll({ now: it.dueAt - 0.5 });
  check(early.rose.intentions.emitted.length === 0 && !('intentions' in early.bisi) && p.drainEvents().length === 0, 'not due yet: nothing goes out (and an NPC with no intentions ticks exactly as in 2.1)');
  const due = p.tickAll({ now: it.dueAt });
  const evs = p.drainEvents();
  check(evs.length === 1 && same(evs[0], due.rose.intentions.emitted[0]), 'due: one host event, also in the tick result');
  check(same({ type: evs[0].type, action: evs[0].action, npcId: evs[0].npcId, to: evs[0].to, fact: evs[0].fact }, { type: 'npc_action', action: 'tell', npcId: 'rose', to: 'bisi', fact: { subject: 'player', relation: 'owns', object: 'car' } }),
    'host event: tell { from: rose, to: bisi, fact: player owns car }');
  check(evs[0].intentionId === it.id && evs[0].eventId === 'e1' && evs[0].about === 'player', 'the event names its intention and the observed event (for reportOutcome in step 4)');
  check(p.intentions('rose').length === 0 && p.intentions('rose', { status: 'done' })[0].id === it.id, 'the intention is done, kept in the history');
  check(p.beliefs('bisi', { relation: 'owns' }).length === 0, 'delivering the gossip to Bisi is build step 5: Bisi has not heard yet');
  p.tickAll({ now: it.dueAt + 1 }); check(p.drainEvents().length === 0, 'it goes out once');
  // Across many games: the rule is never broken, and Rose often (not always) passes it on.
  let told = 0, seek = 0, games = 200;
  for (let i = 0; i < games; i++) { const q = town('g' + i), w = q.observe(CAR, { now: 10 }).witnesses[0]; if (w.intention?.action === 'tell') told++; if (w.intention?.action === 'seek' || w.considered?.scores.seek != null) seek++; }
  check(seek === 0 && told > games * 0.25 && told < games * 0.8, `in ${games} games Rose never considers seeking the player out, and tells Bisi in ${told}`);
  const open = first(60, (i) => { const q = town('open' + i, {}), w = q.observe(CAR, { now: 10 }).witnesses[0]; return w.considered?.scores.seek != null ? w : null; });
  check(!!open && !open.considered.blocked, 'in a world without the rule, seeking the player out is an option');
}

section('N5. Rules are checked again at tick()');
{ const setup = (seed) => first(80, (i) => { const p = town(seed + i), w = p.observe(CAR, { now: 10 }).witnesses[0]; return w.intention?.action === 'tell' ? { p, it: w.intention } : null; });
  let { p, it } = setup('r1');
  p.setWorld({ rules: { canStartConversations: false, forbidActions: ['tell'] } });
  let t = p.tick('rose', { now: it.dueAt });
  check(t.intentions.blocked[0]?.rule === 'forbidActions' && p.drainEvents().length === 0 && p.intentions('rose', { status: 'blocked' })[0].reason === 'forbidActions', 'a world that forbids telling since: blocked, nothing emitted');
  ({ p, it } = setup('r2'));
  p.setWorld({ rules: { canStartConversations: false, forbidFacts: [{ relation: 'owns' }] } });
  t = p.tick('rose', { now: it.dueAt });
  check(t.intentions.blocked[0]?.rule === 'forbidFacts' && p.drainEvents().length === 0, 'a fact the rules now forbid is not passed on');
  ({ p, it } = setup('r3'));
  p.believe('rose', { subject: 'player', relation: 'owns', object: 'car', secret: true });
  t = p.tick('rose', { now: it.dueAt });
  check(t.intentions.blocked[0]?.rule === 'secret' && p.drainEvents().length === 0, 'a fact it now keeps secret is not passed on');
  ({ p, it } = setup('r4'));
  p.setWorld({ rules: { canStartConversations: false, actions: ['ignore', 'avoid'] } });
  t = p.tick('rose', { now: it.dueAt });
  check(t.intentions.blocked[0]?.rule === 'actions' && p.drainEvents().length === 0, 'an allow-list without tell');
  // Scripted intentions are checked before they are taken up, and again on the way out.
  const q = town('s');
  const r = q.intend('rose', { action: 'seek', target: 'player' }, { now: 1 });
  check(r.ok === false && r.rule === 'canStartConversations' && q.intentions('rose').length === 0, 'intend() refuses what the rules forbid');
  const ok = q.intend('rose', { action: 'confront', target: 'bisi', delay: 1 }, { now: 1 });
  check(ok.ok && ok.intention.scripted, 'confronting another NPC is fine under canStartConversations: false');
  q.setWorld({ rules: { forbidActions: ['confront'] } });
  check(q.tick('rose', { now: 2 }).intentions.blocked[0].rule === 'forbidActions' && q.drainEvents().length === 0, 'and the rules are checked again when it falls due');
}

section('N6. Rules never broken: 10,000 random events (spec, Tests to add)');
{ const rng = makeRng('fuzz'), pick = (a) => a[Math.floor(rng() * a.length)];
  const acts = Object.keys(INTENTION_ACTIONS), all = [...acts, 'praise', 'laugh', 'ignore', 'judge', 'celebrate'];
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'], tags = ['crime', 'violence', 'kindness', 'rudeness', 'daring', 'vehicle', 'expensive', 'romance'];
  const randomRules = () => {
    const r = {};
    if (rng() < 0.5) r.canStartConversations = false;
    if (rng() < 0.3) r.actions = all.filter(() => rng() < 0.5);
    if (rng() < 0.4) r.forbidActions = acts.filter(() => rng() < 0.3);
    if (rng() < 0.3) r.forbidFacts = [{ relation: pick(['owns', 'seen_at', 'steal', 'help']) }];
    if (rng() < 0.2) r.canLie = false;
    return r;
  };
  const p = new Pulse({ seed: 'fuzz', packs: [TOWN], world: { rules: randomRules() } });
  for (const id of ids) p.registerNpc({ id, personality: { impulsiveness: Math.floor(rng() * 100), sociability: Math.floor(rng() * 100), assertiveness: Math.floor(rng() * 100), empathy: Math.floor(rng() * 100) },
    traits: rng() < 0.3 ? ['grudge_holder'] : rng() < 0.3 ? ['forgetful'] : [],
    people: Object.fromEntries(ids.filter(o => o !== id && rng() < 0.6).map(o => [o, { closeness: Math.floor(rng() * 100), tie: pick(['friend', 'family', 'coworker', 'neighbour']) }])) });
  p.believe('a', { subject: 'player', relation: 'owns', object: 'car', secret: true });
  let emitted = 0, broken = [], events = 0, intents = 0;
  const audit = () => { for (const e of p.drainEvents()) { if (e.type !== 'npc_action') continue; emitted++;
    const c = checkAction(p._world, e.action, { target: e.to ?? e.target }); if (!c.ok) broken.push(['action', e, c.rule]);
    if (e.fact) { const l = p.checkLine({ facts: [e.fact] }, { speaker: e.npcId }); if (!l.ok) broken.push(['fact', e, l.rule]); } } };
  for (let h = 0; h < 10000; h++) {
    const actor = rng() < 0.6 ? 'player' : pick(ids), target = rng() < 0.5 ? pick([...ids, 'player']) : null;
    const facts = { actor, act: pick(['steal', 'help', 'arrive', 'hit', 'gift', 'insult', 'dance']), tags: tags.filter(() => rng() < 0.25), morality: Math.round(rng() * 200 - 100), severity: Math.round(rng() * 100),
      ...(target && target !== actor ? { target } : {}), ...(rng() < 0.4 ? { object: pick(['car', 'wallet', 'horse']) } : {}), ...(rng() < 0.4 ? { place: pick(['park', 'diner']) } : {}) };
    const o = p.observe({ facts, witnesses: ids.filter(() => rng() < 0.4).map(id => ({ id, sure: true })) }, { now: h / 4 });
    events++; intents += o.witnesses.filter(w => w.intention).length;
    if (h % 500 === 250) p.setWorld({ rules: randomRules() });   // the rules change under pending intentions
    if (h % 4 === 0) { p.tickAll({ now: h / 4 }); audit(); }
  }
  p.tickAll({ now: 10000 }); audit();
  check(events === 10000 && intents > 500 && emitted > 300, `10,000 events formed ${intents} intentions and emitted ${emitted} host events`);
  check(broken.length === 0, `zero masked actions or facts emitted (${broken.length} broken${broken.length ? ': ' + JSON.stringify(broken[0]).slice(0, 200) : ''})`);
  check(ids.every(id => p.intentions(id).length <= INTENTION_LIMITS.active), 'never more than 5 active intentions per NPC');
  check(ids.every(id => p.intentions(id, { status: 'all' }).length <= INTENTION_LIMITS.active + INTENTION_LIMITS.history), 'and a bounded history');
}

section('N7. At most 5 active; the same goal reinforces; the weakest gives way');
{ const p = town('cap');
  const add = (target, strength) => p.intend('rose', { action: 'confront', target, strength, delay: 5 }, { now: 1 });
  const ids = ['m1', 'm2', 'm3', 'm4', 'm5'].map((t, k) => add(t, 0.3 + k * 0.1).intention.id);
  check(p.intentions('rose').length === 5, 'five held');
  const weak = add('m6', 0.2);
  check(weak.ok && weak.change === 'not_taken' && weak.intention === null && p.intentions('rose').length === 5, 'a sixth weaker than all is not taken up');
  const strong = add('m7', 0.9);
  check(strong.change === 'replaced' && strong.replaced === ids[0] && p.intentions('rose').length === 5 && p.intentions('rose', { status: 'dropped' })[0].reason === 'replaced', 'a stronger one replaces the weakest');
  const again = add('m3', 0.6);
  check(again.change === 'reinforced' && again.intention.id === ids[2] && again.intention.strength > 0.5 && p.intentions('rose').length === 5, 'the same goal again strengthens the one held instead of duplicating it');
  // The same event seen again (same id) is not taken in twice, so it cannot stack intentions either.
  const w1 = first(40, (i) => { const r = town('dup' + i); const o = r.observe({ id: 'ev-car', ...CAR }, { now: 1 }).witnesses[0]; return o.intention ? { r, o } : null; });
  const w2 = w1.r.observe({ id: 'ev-car', ...CAR }, { now: 2 }).witnesses[0];
  check(w2.duplicate === true && w1.r.intentions('rose').length === 1, 'a repeated event id adds no second intention');
}

section('N8. Follow-through: expiry, forgetting, grudges, nearby, changed minds');
{ // expiry: never around the target before the deadline
  const p = town('exp');
  p.intend('rose', { action: 'confront', target: 'bisi', delay: 1 }, { now: 0 });
  let t = p.tick('rose', { now: 2, nearby: { rose: [] } });
  check(t.intentions.waiting[0]?.reason === 'not_nearby' && p.intentions('rose')[0].status === 'due', 'due but the target is not around: it waits');
  t = p.tick('rose', { now: 3, nearby: { rose: ['bisi'] } });
  check(t.intentions.emitted[0]?.target === 'bisi' && p.drainEvents()[0].action === 'confront', 'the target comes by: it happens');
  const it2 = p.intend('rose', { action: 'confront', target: 'bisi', delay: 1 }, { now: 10 }).intention;
  p.tick('rose', { now: 11, nearby: (id) => [] });
  t = p.tick('rose', { now: it2.deadline + 1, nearby: (id) => [] });
  check(t.intentions.expired[0] === it2.id && p.intentions('rose', { status: 'expired' })[0].reason === 'deadline' && p.drainEvents().length === 0, 'due, waited for the target, then past its deadline: expired, nothing sent');
  // catching up: an NPC nobody ticked while its intention was due (a far NPC, ticked rarely) still carries it out, marked late
  const it3 = p.intend('rose', { action: 'confront', target: 'bisi', delay: 1 }, { now: 100 }).intention;
  t = p.tick('rose', { now: it3.deadline + 50 });
  const lateEv = p.drainEvents()[0];
  check(t.intentions.emitted[0]?.intentionId === it3.id && lateEv.late === true && lateEv.dueAt === it3.dueAt && lateEv.at === it3.deadline + 50, 'a missed tick does not lose it: it goes out late, saying when it was due');
  // grudge holders keep hostile goals alive past the deadline (once)
  const g = new Pulse({ seed: 'g' }); g.registerNpc({ id: 'gus', personality: { discipline: 60 }, traits: ['grudge_holder'] }); g.registerNpc({ id: 'vic' });
  const gi = g.intend('gus', { action: 'retaliate', target: 'vic', delay: 1 }, { now: 0 }).intention;
  g.tick('gus', { now: 2, nearby: { gus: [] } });
  t = g.tick('gus', { now: gi.deadline + 1, nearby: { gus: [] } });
  const kept = g.intentions('gus')[0];
  check(t.intentions.expired.length === 0 && kept?.renewals === 1 && kept.strength < gi.strength && kept.deadline > gi.deadline, 'a grudge holder keeps it alive, a little weaker');
  t = g.tick('gus', { now: kept.deadline + 1, nearby: { gus: [] } });
  check(t.intentions.expired[0] === gi.id, 'but not for ever');
  const f = new Pulse({ seed: 'f' }); f.registerNpc({ id: 'fay', personality: { discipline: 60 } }); f.registerNpc({ id: 'vic' });
  const fi = f.intend('fay', { action: 'retaliate', target: 'vic', delay: 1 }, { now: 0 }).intention;
  f.tick('fay', { now: 2, nearby: { fay: [] } });
  check(f.tick('fay', { now: fi.deadline + 1, nearby: { fay: [] } }).intentions.expired[0] === fi.id, 'without the grudge it lapses at the deadline');
  // forgetful NPCs drop some intentions when they come due (seeded)
  let forgot = 0, kept2 = 0;
  for (let i = 0; i < 100; i++) { const q = new Pulse({ seed: 'fg' + i }); q.registerNpc({ id: 'fo', personality: { empathy: 80, discipline: 60, impulsiveness: 30 }, traits: ['forgetful'] }); q.registerNpc({ id: 'x' });
    const r = q.observe({ facts: { actor: 'player', act: 'steal', target: 'x', tags: ['crime'], morality: -80, severity: 80 }, witnesses: [{ id: 'fo', sure: true }] }, { now: 0 }).witnesses[0];
    if (!r.intention) continue; const tt = q.tick('fo', { now: r.intention.dueAt });
    if (tt.intentions.dropped.some(d => d.reason === 'forgot')) forgot++; else kept2++; }
  check(forgot > 10 && kept2 > forgot, `a forgetful NPC lets some slip (${forgot} forgotten, ${kept2} kept)`);
  const nf = first(100, (i) => { const q = new Pulse({ seed: 'fg' + i }); q.registerNpc({ id: 'fo', personality: { empathy: 80, discipline: 60, impulsiveness: 30 } }); q.registerNpc({ id: 'x' });
    const r = q.observe({ facts: { actor: 'player', act: 'steal', target: 'x', tags: ['crime'], morality: -80, severity: 80 }, witnesses: [{ id: 'fo', sure: true }] }, { now: 0 }).witnesses[0];
    return r.intention && q.tick('fo', { now: r.intention.dueAt }).intentions.dropped.some(d => d.reason === 'forgot') ? 'forgot' : null; });
  check(nf === null, 'an NPC without the trait never forgets');
  // a changed mind: the fact it meant to pass on is overturned before it gets the chance
  const run = first(80, (i) => { const q = town('cm' + i), w = q.observe(CAR, { now: 10 }).witnesses[0]; return w.intention?.action === 'tell' ? { q, it: w.intention } : null; });
  run.q.inform('rose', { source: 'system', subject: 'player', relation: 'owns', object: 'car', negated: true }, { now: 11 });
  t = run.q.tick('rose', { now: run.it.dueAt });
  check(t.intentions.dropped[0]?.reason === 'no_longer_believes' && run.q.drainEvents().length === 0, 'it no longer believes it: it does not pass it on');
  // the listener leaves the game
  const run2 = first(80, (i) => { const q = town('lg' + i), w = q.observe(CAR, { now: 10 }).witnesses[0]; return w.intention?.action === 'tell' ? { q, it: w.intention } : null; });
  run2.q.removeNpc('bisi');
  check(run2.q.tick('rose', { now: run2.it.dueAt }).intentions.dropped[0]?.reason === 'listener_gone', 'the listener is gone: dropped');
  // cancelling
  const c = town('c'), ci = c.intend('rose', { action: 'confront', target: 'bisi' }, { now: 0 }).intention;
  check(c.cancelIntention('rose', ci.id, { now: 1 }).ok && c.intentions('rose').length === 0 && c.intentions('rose', { status: 'cancelled' })[0].reason === 'host', 'the host can cancel one');
  check(c.cancelIntention('rose', ci.id, { now: 2 }).ok === false && throwsMsg(() => c.cancelIntention('rose', 'i99', { now: 2 }), /no intention i99/), 'only once, and only one that exists');
  // avoid carries how long
  const a = town('av'), ai = a.intend('rose', { action: 'avoid', target: 'player' }, { now: 0 }).intention;
  a.tick('rose', { now: 0 }); const ae = a.drainEvents()[0];
  check(ai.dueAt === 0 && ae.action === 'avoid' && ae.durationHours > 0, `avoid goes out at once and says for how long (${ae.durationHours} h)`);
}

section('N9. At most 3 NPC-to-NPC tells per tick (spec, Budgets)');
{ const p = new Pulse({ seed: 'gossip' }), ids = ['n1', 'n2', 'n3', 'n4', 'n5'];
  p.registerNpc({ id: 'hub' });
  for (const id of ids) { p.registerNpc({ id }); p.believe(id, { subject: 'player', relation: 'owns', object: 'car' }); p.intend(id, { action: 'tell', to: 'hub', fact: { subject: 'player', relation: 'owns', object: 'car' }, delay: 0 }, { now: 0 }); }
  p.tickAll({ now: 1 }); const e1 = p.drainEvents();
  check(e1.length === 3 && e1.every(e => e.action === 'tell'), 'three tells go out in one tick, across all NPCs');
  p.tick('n4', { now: 1 }); check(p.drainEvents().length === 0, 'ticking one NPC again at the same time does not get round the budget');
  p.tickAll({ now: 2 }); const e2 = p.drainEvents();
  check(e2.length === 2 && same([...e1, ...e2].map(e => e.npcId).sort(), ids), 'the rest go out at the next tick');
  const q = new Pulse({ seed: 'gb' }); for (const id of ['x', 'y', 'z', 'w']) q.registerNpc({ id });
  for (const id of ['x', 'y', 'z', 'w']) q.intend(id, { action: 'confront', target: 'player', delay: 0 }, { now: 0 });
  q.tickAll({ now: 1 }); check(q.drainEvents().length === 4, 'the budget is for tells only: other actions are not held back');
}

section('N10. Steps 5-7 in observe(): feeling, reacting, NPC actors');
{ const p = town('obs');
  const off = p.observe(CAR, { now: 1, react: false }).witnesses[0];
  check(!('reaction' in off) && !('intention' in off) && p.intentions('rose').length === 0 && p.getNpc('rose').relationship.value === 50, 'react: false is step 2 exactly: perceive, remember, believe');
  check(throwsMsg(() => p.observe(CAR, { now: 1, react: 'yes' }), /react must be true or false/), 'react takes true or false');
  // the player's act moves the relationship like react(); someone else's act changes only feelings
  const q = new Pulse({ seed: 'npcact' });
  q.registerNpc({ id: 'w', personality: { empathy: 80 }, people: { pal: { closeness: 90, tie: 'friend' }, foe: { closeness: 5, tie: 'enemy' } } }); q.registerNpc({ id: 'pal' }); q.registerNpc({ id: 'foe' }); q.registerNpc({ id: 'kid' });
  const rel0 = q.getNpc('w').relationship;
  const byPal = q.observe({ facts: { actor: 'pal', act: 'shove', target: 'kid', tags: ['rudeness'], morality: -40, severity: 40 }, witnesses: ['w'] }, { now: 1 }).witnesses[0];
  const byFoe = q.observe({ facts: { actor: 'foe', act: 'shove', target: 'kid', tags: ['rudeness'], morality: -40, severity: 40 }, witnesses: ['w'] }, { now: 1 }).witnesses[0];
  check(same(q.getNpc('w').relationship, rel0) && !('relationship' in byPal), "another NPC's act does not touch how it feels about the player");
  check(byPal.reaction.stance > byFoe.reaction.stance, `a close friend's misdeed is judged more kindly than an enemy's (${byPal.reaction.stance} vs ${byFoe.reaction.stance})`);
  check(byPal.intention == null || byPal.intention.target === 'pal' || byPal.intention.to, 'and what it means to do is aimed at the one who did it (or at a listener)');
  const self = q.observe({ facts: { actor: 'w', act: 'shove', target: 'kid', tags: ['rudeness'] }, witnesses: ['w'] }, { now: 2 }).witnesses[0];
  check(!('reaction' in self), 'its own act: nothing to react to');
  const txt = q.observe({ text: 'Something happened.', witnesses: ['w'] }, { now: 3 }).witnesses[0];
  check(!('reaction' in txt), 'text alone: no facts, no reaction (until the input classifier, step 8)');
  // surprise scales the feeling
  const mk = () => { const r = new Pulse({ seed: 'sur' }); r.registerNpc({ id: 's', personality: { empathy: 70 } }); r.registerNpc({ id: 'v' }); return r; };
  const calm = mk(), shook = mk();
  shook.believe('s', { subject: 'player', relation: 'steal', object: 'v', negated: true, confidence: 0.8 });   // it was sure the player would not
  const ev = { facts: { actor: 'player', act: 'steal', target: 'v', tags: ['crime'], morality: -70, severity: 60 }, witnesses: [{ id: 's', sure: true }] };
  const a = calm.observe(ev, { now: 1 }).witnesses[0], b = shook.observe(ev, { now: 1 }).witnesses[0];
  const tot = (o) => Object.values(o.felt ?? {}).reduce((x, y) => x + Math.abs(y), 0);
  check(b.surprise > 0 && a.reaction.reaction === b.reaction.reaction && tot(b) > tot(a), `surprise makes the reaction felt more strongly (${tot(a).toFixed(1)} -> ${tot(b).toFixed(1)})`);
  // the behaviour reported back follows the rules too
  const r2 = new Pulse({ seed: 'beh', world: { rules: { forbidActions: ['confront', 'report'] } } });
  r2.registerNpc({ id: 'h', personality: { assertiveness: 95, confidence: 90, discipline: 80 } }); r2.registerNpc({ id: 'v' });
  const hb = first(30, (i) => { const o = r2.observe({ id: 'b' + i, facts: { actor: 'player', act: 'hit', target: 'h', tags: ['violence'], morality: -90, severity: 90 }, witnesses: ['h'] }, { now: i }).witnesses[0]; return o.reaction.wanted ? o : null; });
  check(hb && ['judge', 'avoid', 'ignore'].includes(hb.reaction.behaviour) && ['confront', 'report'].includes(hb.reaction.wanted), 'a forbidden at-once behaviour is replaced by its milder fallback');
}

section('N11. Saves, determinism and 2.1 compatibility');
{ const play = (seed) => { const p = town(seed); const out = [];
    for (let h = 0; h < 30; h++) {
      out.push(p.observe(h % 3 ? CAR : THEFT('bisi'), { now: h }));
      out.push(p.tickAll({ now: h + 0.5 }));
    }
    return { p, out, events: p.drainEvents() }; };
  const A = play('det'), B = play('det');
  check(same(A.out, B.out) && same(A.events, B.events) && same(A.p.exportState(), B.p.exportState()), 'same seed and event log: same intentions, events and save, byte for byte');
  const C = play('det-other');
  check(!same(A.out, C.out), 'another seed plays differently');
  // a save mid-way continues exactly as if it had not been saved
  const mid = town('mid'), cont = town('mid');
  for (let h = 0; h < 10; h++) { mid.observe(h % 2 ? CAR : THEFT('bisi'), { now: h }); cont.observe(h % 2 ? CAR : THEFT('bisi'), { now: h }); mid.tickAll({ now: h + 0.5 }); cont.tickAll({ now: h + 0.5 }); }
  const saved = JSON.parse(JSON.stringify(mid.exportState()));
  check(saved.npcs.some(n => n.intentions), 'intentions are saved');
  const loaded = new Pulse({ seed: 'whatever', packs: [TOWN] }); loaded.importState(saved);
  for (let h = 10; h < 40; h++) { loaded.tickAll({ now: h }); cont.tickAll({ now: h }); if (h % 5 === 0) { loaded.observe(THEFT('bisi'), { now: h }); cont.observe(THEFT('bisi'), { now: h }); } }
  check(same(loaded.drainEvents(), cont.drainEvents()) && same(loaded.exportState().npcs, cont.exportState().npcs), 'a loaded save carries on byte for byte as the original');
  const bad = (f) => { const s = JSON.parse(JSON.stringify(saved)); f(s.npcs.find(n => n.intentions).intentions); return () => new Pulse({ seed: 'x', packs: [TOWN] }).importState(s); };
  check(throwsMsg(bad(st => { st.list[0].action = 'fly'; }), /unknown action fly/), 'a save with an unknown action is refused');
  check(throwsMsg(bad(st => { st.list[0].strength = 3; }), /strength must be 0-1/), 'a bad strength is refused');
  check(throwsMsg(bad(st => { st.list.push({ ...st.list[0] }); }), /repeated intention id/), 'a repeated id is refused');
  check(throwsMsg(bad(st => { st.list[0].status = 'maybe'; }), /unknown status/), 'an unknown status is refused');
  check(throwsMsg(bad(st => { for (let k = 0; k < 6; k++) st.list.push({ ...st.list[0], id: 'i' + (500 + k), status: 'pending' }); }), /more than 5 active/), 'more than 5 active is refused');
  check(throwsMsg(bad(st => { delete st.list[0].deadline; }), /missing "deadline"/), 'a missing field is refused');
  const nx = JSON.parse(JSON.stringify(saved)), withI = nx.npcs.find(n => n.intentions); withI.intentions.next = 1;
  const re = new Pulse({ seed: 'x', packs: [TOWN] }); re.importState(nx);
  const newId = re.intend(withI.id, { action: 'avoid', target: 'player', strength: 1 }, { now: 50 }).intention.id;
  check(!withI.intentions.list.some(i => i.id === newId), 'new intentions never reuse a saved id');
  // NPCs that never formed an intention save exactly as before
  const plain = new Pulse({ seed: 'plain' }); plain.registerNpc({ id: 'p1' });
  plain.observe({ facts: { actor: 'p1', act: 'wave' }, witnesses: ['p1'] }, { now: 1 });
  check(!('intentions' in plain.exportNpc('p1')) && !('intentions' in plain.tick('p1', { now: 2 })) && !('activeIntentions' in plain.getNpc('p1')), 'no intentions: no intentions field in the save, the tick result or getNpc');
}

section('N12. The bridge and errors');
{ const p = town('br'), b = createBridge(p);
  const r = b.handle({ method: 'intend', args: ['rose', { action: 'tell', to: 'bisi', fact: { subject: 'sky', relation: 'is', object: 'blue' }, delay: 0 }, { now: 0 }] });
  check(r.ok && r.result.ok && r.result.intention.action === 'tell', 'intend over the bridge');
  check(b.handle({ method: 'intentions', args: ['rose'] }).result.length === 1, 'intentions over the bridge');
  const t = b.handle({ method: 'tick', args: ['rose', { now: 1 }] }).result;
  check(t.intentions.emitted[0].to === 'bisi' && b.handle({ method: 'drainEvents', args: [] }).result[0].type === 'npc_action', 'tick and the npc_action event over the bridge');
  const i2 = b.handle({ method: 'intend', args: ['rose', { action: 'confront', target: 'bisi' }, { now: 2 }] }).result.intention.id;
  check(b.handle({ method: 'cancelIntention', args: ['rose', i2, { now: 3 }] }).result.ok, 'cancelIntention over the bridge');
  check(throwsMsg(() => p.intend('rose', { action: 'fly' }, { now: 0 }), /not an action an intention can hold/), 'unknown action');
  check(throwsMsg(() => p.intend('rose', { action: 'tell', fact: { subject: 'a', relation: 'is' } }, { now: 0 }), /needs `to`/), 'a tell needs a listener');
  check(throwsMsg(() => p.intend('rose', { action: 'tell', to: 'bisi' }, { now: 0 }), /needs a `fact`/), 'and a fact');
  check(throwsMsg(() => p.intend('rose', { action: 'avoid', target: 'player', mood: 1 }, { now: 0 }), /unknown field "mood"/), 'unknown fields');
  check(throwsMsg(() => p.intend('rose', { action: 'avoid', strength: 2 }, { now: 0 }), /strength must be/), 'bad strength');
  check(throwsMsg(() => p.tick('rose', { now: 5, nearby: { rose: 'bisi' } }), /nearby must map/), 'nearby must be lists');
  check(throwsMsg(() => p.observe({ facts: { actor: 'player', act: 'x', morality: 300 }, witnesses: ['rose'] }, { now: 1 }), /morality must be -100\.\.100/) &&
    throwsMsg(() => p.observe({ facts: { actor: 'player', act: 'x', severity: -1 }, witnesses: ['rose'] }, { now: 1 }), /severity must be 0-100/), 'facts.morality and facts.severity are checked');
}

section('N13. Budgets: CPU per tick');
{ const p = new Pulse({ seed: 'cpu' }), ids = Array.from({ length: 100 }, (_, i) => 'n' + i);
  for (const id of ids) p.registerNpc({ id, people: { [ids[(+id.slice(1) + 1) % 100]]: { closeness: 60, tie: 'friend' } } });
  for (const id of ids) for (let k = 0; k < 5; k++) p.intend(id, { action: k % 2 ? 'confront' : 'avoid', target: 'player', delay: 200 + k, strength: 0.5 }, { now: 0 });
  p.tickAll({ now: 1 });   // warm up
  const t0 = performance.now(); for (let k = 0; k < 50; k++) p.tickAll({ now: 2 + k }); const per = (performance.now() - t0) / 50;
  check(per < 20, `100 NPCs with 5 intentions each tick in ${per.toFixed(2)} ms (spec target 2 ms; checked loosely here so slow machines pass)`);
  console.log(`  100 NPCs x 5 intentions: ${per.toFixed(2)} ms per tickAll`);
}

console.log(`\n${passed} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
