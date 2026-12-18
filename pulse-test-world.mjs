// Run: node pulse-test-world.mjs   -> PULSE 3.0 step 1: world card and rules mask (setWorld, rule checks on actions and lines)
import { Pulse, PRESETS, createBridge, defineWorld, DEFAULT_WORLD, NPC_ACTIONS, checkAction, fallbackAction, maskActions, checkMove, checkLine,
  gateLine, wordsFor, describeWorld } from './pulse-index.mjs';

let failures = 0, passed = 0;
const check = (ok, msg) => { if (ok) passed++; else { failures++; console.log('  FAIL:', msg); } };
const section = (t) => console.log(`\n== ${t} ==`);
const throwsMsg = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const DETECTIVE = { id: 'dullsville', genre: 'mystery', setting: 'small town', era: 'modern', tone: 'cosy',
  description: 'a detective game in a small town',
  words: { places: ['park', 'diner', 'library'], vehicles: ['car', 'bike'], Money: 'dollars' },
  rules: { canStartConversations: false } };
const stealing = { type: 'stole_wallet', label: 'stealing a wallet', tags: ['crime'], morality: -80, severity: 80 };
const helping = { type: 'carried_shopping', label: 'carrying shopping', tags: ['kindness'], morality: 60, severity: 50 };

section('W1. defineWorld validates the card and gives clear errors');
{ check(throwsMsg(() => defineWorld({ colour: 'red' }), /unknown field "colour"/), 'unknown field named');
  check(throwsMsg(() => defineWorld({ rules: { canFly: true } }), /unknown rule "canFly"/), 'unknown rule named');
  check(throwsMsg(() => defineWorld({ rules: { actions: ['tell', 'teleport'] } }), /unknown action "teleport"/), 'unknown action in allow-list');
  check(throwsMsg(() => defineWorld({ rules: { forbidMoves: ['juggle'] } }), /unknown move "juggle"/), 'unknown move');
  check(throwsMsg(() => defineWorld({ rules: { canStartConversations: 'no' } }), /true or false/), 'booleans checked');
  check(throwsMsg(() => defineWorld({ words: { vehicles: [1] } }), /words\.vehicles/), 'word lists checked');
  check(throwsMsg(() => defineWorld({ rules: { maxLineLength: -3 } }), /positive whole number/), 'maxLineLength checked');
  check(throwsMsg(() => defineWorld({ actionDefs: { Arrest: {} } }), /lower-case/), 'custom action ids checked');
  check(throwsMsg(() => defineWorld([]), /must be an object/), 'card must be an object');
  const w = defineWorld(DETECTIVE);
  check(Object.isFrozen(w) && Object.isFrozen(w.rules) && Object.isFrozen(w.words.places), 'world is frozen');
  check(same(w.words.money, ['dollars']) && same(w.words.vehicles, ['car', 'bike']), 'word slots normalised (lower-case key, string -> list)');
  check(w.rules.canStartConversations === false && w.rules.canRemark === false, 'canRemark follows canStartConversations by default');
  check(defineWorld({ rules: { canStartConversations: false, canRemark: true } }).rules.canRemark === true, 'canRemark can be set separately');
  check(w.rules.canLie === false && DEFAULT_WORLD.rules.canLie === false, 'lying about locked facts is off unless allowed');
  check(same(defineWorld(w.card), w) && defineWorld(w) === w, 'defineWorld(world.card) rebuilds the same world; a world passes through');
  check(same(JSON.parse(JSON.stringify(w.card)), w.card), 'card is JSON-safe');
  check(same(wordsFor(w, 'vehicles'), ['car', 'bike']) && same(wordsFor(w, 'jobs'), []), 'wordsFor');
  check(DEFAULT_WORLD.rules.canStartConversations === true && DEFAULT_WORLD.rules.actions === null, 'empty card: everything allowed'); }

section('W2. checkAction: allow-list, forbid-list, canStartConversations, custom actions');
{ const w = defineWorld({ rules: { actions: ['tell', 'report', 'avoid', 'seek', 'ignore'], forbidActions: ['report'], canStartConversations: false },
    actionDefs: { arrest: { startsConversation: false, label: 'arrest the target' } } });
  check(checkAction(w, 'tell', { target: 'bisi' }).ok, 'allowed action passes');
  check(checkAction(w, 'confront').rule === 'actions', 'action outside the allow-list blocked');
  check(checkAction(w, 'report').rule === 'forbidActions', 'forbidden action blocked even when listed');
  check(checkAction(w, 'seek', { target: 'player' }).rule === 'canStartConversations', 'seeking the player out blocked by canStartConversations');
  check(checkAction(w, 'seek', { target: 'bisi' }).ok, '...but seeking another NPC is fine');
  check(checkAction(w, { type: 'seek', target: 'player' }).ok === false, 'target can ride on the action object');
  check(checkAction(w, 'teleport').rule === 'unknownAction' && checkAction(w, null).rule === 'unknownAction', 'unknown actions never pass');
  check(checkAction(w, 'arrest').rule === 'actions' && checkAction(defineWorld({ actionDefs: { arrest: {} } }), 'arrest').ok, 'custom actions are known, still masked by the allow-list');
  const m = maskActions(w, ['tell', 'seek', 'confront', 'report'], { target: 'player' });
  check(same(m.allowed, ['tell']) && same(m.blocked.map(b => b.rule), ['canStartConversations', 'actions', 'forbidActions']), 'maskActions splits and explains');
  check(same(maskActions(w, null, { target: 'player' }).allowed, ['ignore', 'avoid', 'tell']), 'every action allowed toward the player');
  check(fallbackAction(DEFAULT_WORLD, 'confront') === 'confront', 'fallback: allowed action stays');
  check(fallbackAction(defineWorld({ rules: { forbidActions: ['confront'] } }), 'confront') === 'judge', 'fallback: confront -> judge');
  check(fallbackAction(defineWorld({ rules: { actions: ['avoid'] } }), 'confront') === 'avoid', 'fallback: never escalates, picks the nearest allowed');
  check(fallbackAction(defineWorld({ rules: { actions: ['tell'] } }), 'flee') === null, 'fallback: nothing allowed -> null');
  check(Object.keys(NPC_ACTIONS).length >= 15, 'built-in action vocabulary'); }

section('W3. Worked example: Rose at the park (spec p.8)');
{ const world = defineWorld({ ...DETECTIVE, rules: { canStartConversations: false } });
  // Reaction "admire" offers tell, ignore and seek; seeking the player out is masked by the rule.
  const m = maskActions(world, [{ type: 'tell', target: 'bisi' }, 'ignore', { type: 'seek', target: 'player' }]);
  check(same(m.allowed, ['tell', 'ignore']), 'Rose may tell Bisi or ignore it');
  check(m.blocked.length === 1 && m.blocked[0].action === 'seek' && m.blocked[0].rule === 'canStartConversations', 'seek is masked by canStartConversations');
  // When the player walks up, a conversation opens: her lines still have to pass the line rules.
  check(checkLine(world, "Nice car. You don't see cars like this round here.").ok, 'her line passes'); }

section('W4. checkLine and gateLine: words, phrases, tags, moves, length');
{ const w = defineWorld({ rules: { forbidWords: ['ass', 'Bloody Hell', 'café'], forbidLineTags: ['crude'], forbidMoves: ['confess'], moves: ['greet', 'answer', 'confess', 'remark'], maxLineLength: 40 } });
  check(checkLine(w, 'What an ass.').rule === 'forbidWords', 'forbidden word found');
  check(checkLine(w, 'ASS!').match === 'ass', 'case ignored');
  check(checkLine(w, 'A first-class pass.').ok, 'whole words only: class, pass are fine');
  check(checkLine(w, 'Bloody   hell, mate.').match === 'bloody hell', 'phrases match across spacing');
  check(checkLine(w, 'Meet me at the Café.').match === 'café' && checkLine(w, 'cafés').ok, 'accented words, whole-word');
  check(checkLine(w, { text: 'Hi.', tags: ['crude'] }).rule === 'forbidLineTags', 'forbidden tag');
  check(checkLine(w, { text: 'It was me.', move: 'confess' }).rule === 'forbidMoves', 'forbidden move');
  check(checkLine(w, { text: 'Bye.', move: 'farewell' }).rule === 'moves', 'move outside the allow-list');
  check(checkLine(w, { text: 'Hi.', move: 'dance' }).rule === 'unknownMove', 'unknown move');
  check(checkLine(w, 'x'.repeat(41)).rule === 'maxLineLength' && checkLine(w, 'x'.repeat(40)).ok, 'length limit');
  check(checkMove(w, 'greet').ok && !checkMove(w, 'farewell').ok, 'checkMove');
  const g = gateLine(w, 'You ass.');
  check(g.text === '...' && g.blocked.rule === 'forbidWords', 'gateLine swaps in the fallback line');
  check(gateLine(defineWorld({ rules: { forbidWords: ['ass'], fallbackLine: 'Hmph.' } }), 'ass').text === 'Hmph.', 'custom fallback line');
  check(same(gateLine(w, 'Hello.'), { text: 'Hello.', blocked: null }), 'clean lines pass untouched');
  const d = describeWorld(defineWorld(DETECTIVE));
  check(d.allowedActionsTowardPlayer.includes('tell') && !d.allowedActionsTowardPlayer.includes('seek') && d.allowedActions.includes('seek'), 'describeWorld lists what is allowed'); }

section('W5. No world card = PULSE 2.1, byte for byte');
{ const run = (opts) => {
    const p = new Pulse({ seed: 'same', ...opts }); PRESETS.forEach(pr => p.registerNpc({ id: pr.id, presetId: pr.id }));
    const out = [];
    for (let h = 0; h < 30; h++) for (const id of p.npcIds()) {
      out.push(p.react(id, h % 2 ? stealing : helping, { now: h, lines: 2, nonce: h }));
      if (h % 5 === 0) out.push(p.interact(id, ['greet', 'compliment', 'tease', 'hangout'][h % 4], { now: h, activity: 'coffee' }));
    }
    out.push(p.pollInitiations({ now: 40 }), p.drainEvents());
    const s = p.exportState(); return { out, s };
  };
  const a = run({}), b = run({ world: {} }), c = run({ world: DEFAULT_WORLD }), d = run({ world: { rules: {}, words: {} } });
  check(same(a.out, b.out) && same(a.out, c.out) && same(a.out, d.out), 'empty world card changes no output');
  check(same(a.s, b.s) && same(a.s, d.s) && !('world' in a.s), 'saves without rules have no world field (same as 2.1)');
  check(defineWorld({ rules: {} }) === DEFAULT_WORLD && defineWorld({ rules: { canStartConversations: true } }) === DEFAULT_WORLD, 'equivalent empty cards are the default world');
  check(a.out.every(r => !r || !('blocked' in r)), 'no blocked field without rules'); }

section('W6. canStartConversations: false keeps NPCs from reaching out');
{ const p = new Pulse({ seed: 'quiet', world: DETECTIVE, initiationRate: 1, globalMaxPerDay: 99 });
  PRESETS.forEach(pr => p.registerNpc({ id: pr.id, presetId: pr.id, relationship: 80 }));
  let polled = 0; for (let h = 0; h < 24 * 7; h++) polled += p.pollInitiations({ now: h }).length;
  check(polled === 0, 'no NPC-initiated contact in a week');
  const free = new Pulse({ seed: 'quiet', initiationRate: 1, globalMaxPerDay: 99 }); PRESETS.forEach(pr => free.registerNpc({ id: pr.id, presetId: pr.id, relationship: 80 }));
  let freePolled = 0; for (let h = 0; h < 24 * 7; h++) freePolled += free.pollInitiations({ now: h }).length;
  check(freePolled > 0, '...while the same town without the rule does reach out');
  const id = PRESETS[0].id;
  check(p.startConversation(id, { now: 200, initiator: 'npc', threadId: 'rough_day' }).reason === 'rule:canStartConversations', 'NPC-initiated start refused');
  check(p.openInitiation(id, { now: 200, threadId: 'rough_day' }).reason === 'rule:canStartConversations', 'openInitiation refused');
  const started = p.startConversation(PRESETS[1].id, { now: 210 });
  check(started.ok === true && started.initiator === 'player' && typeof started.npcText === 'string', 'player walking up still opens a conversation');
  // Reactions: confront and thank go up to the player, so they are replaced; unprompted lines are dropped.
  let confronts = 0, thanks = 0, lines = 0, replaced = 0;
  for (let i = 0; i < 40; i++) for (const nid of p.npcIds()) {
    for (const act of [stealing, helping]) {
      const r = p.react(nid, act, { now: 300 + i, lines: 3, force: true, nonce: i });
      if (r.behaviour === 'confront') confronts++; if (r.behaviour === 'thank') thanks++; lines += r.lines.length;
      if (r.blocked?.some(b => b.what === 'behaviour')) { replaced++; check(['judge', 'avoid', 'praise', 'ignore'].includes(r.behaviour), `blocked behaviour replaced by a milder one (${r.blocked[0].value} -> ${r.behaviour})`); }
    }
  }
  check(confronts === 0 && thanks === 0, 'no confront or thank toward the player');
  check(replaced > 0, 'some behaviours were replaced (the scene does produce them)');
  check(lines === 0, 'no unprompted lines');
  check(!p.drainEvents().some(e => e.type === 'npc_reaction' && ['confront', 'thank'].includes(e.behaviour)), 'no npc_reaction event for a masked behaviour');
  const chatty = new Pulse({ seed: 'quiet', world: { rules: { canStartConversations: false, canRemark: true } } }); chatty.registerNpc({ id: 'x', presetId: PRESETS[0].id });
  check(chatty.react('x', stealing, { now: 1, lines: 2, force: true }).lines.length > 0, 'canRemark: true lets them mutter while staying put'); }

section('W7. Line rules gate interact, react and conversation lines');
{ // Find words PULSE actually says, then forbid them.
  const probe = new Pulse({ seed: 'gate' }); probe.registerNpc({ id: 'ava', presetId: 'social_butterfly', relationship: 70 });
  const said = probe.interact('ava', 'greet', { now: 10 }).text;
  const word = said.toLowerCase().match(/\p{L}{3,}/u)[0];
  const p = new Pulse({ seed: 'gate', world: { rules: { forbidWords: [word], fallbackLine: '*nods*' } } }); p.registerNpc({ id: 'ava', presetId: 'social_butterfly', relationship: 70 });
  const r = p.interact('ava', 'greet', { now: 10 });
  check(r.text === '*nods*' && r.blocked?.[0]?.match === word, `interact line with "${word}" replaced and explained`);
  const probe2 = new Pulse({ seed: 'gate' }); probe2.registerNpc({ id: 'ava', presetId: 'social_butterfly', relationship: 70 });
  const r0 = probe2.interact('ava', 'greet', { now: 10 });
  check(r.outcome === r0.outcome && r.tone === r0.tone && same(r.effects, r0.effects), 'decision and effects unchanged by the line gate');
  // Conversation: forbid a word from the first NPC line of a thread.
  const c0 = new Pulse({ seed: 'gate' }); c0.registerNpc({ id: 'b', presetId: 'social_butterfly', relationship: 70 });
  const v0 = c0.startConversation('b', { now: 20 });
  const cw = v0.npcText.toLowerCase().match(/\p{L}{4,}/u)[0];
  const c1 = new Pulse({ seed: 'gate', world: { rules: { forbidWords: cw ? [cw] : [] } } }); c1.registerNpc({ id: 'b', presetId: 'social_butterfly', relationship: 70 });
  const v1 = c1.startConversation('b', { now: 20 });
  check(v1.ok && v1.npcText === '...' && v1.threadId === v0.threadId, `conversation NPC line with "${cw}" replaced by the fallback`);
  check(same(v1.options, v0.options) && v1.playerLine === v0.playerLine, "the player's own lines are not NPC speech and pass untouched");
  const v2 = c1.chooseOption('b', v1.options[0].id, { now: 20.2 }), v2ref = c0.chooseOption('b', v0.options[0].id, { now: 20.2 });
  check(v2.ok && v2.threadId === v2ref.threadId, 'conversation continues normally after a gated line'); }

section('W8. Rules never broken: 3,000 random reactions');
{ const banned = ['report', 'confront', 'flee'];
  const p = new Pulse({ seed: 'fuzz', world: { rules: { forbidActions: banned, canStartConversations: false, canRemark: true, forbidWords: ['you', 'I'] } } });
  PRESETS.forEach(pr => p.registerNpc({ id: pr.id, presetId: pr.id }));
  let rng = 12345; const rand = () => (rng = (rng * 1103515245 + 12345) % 2147483648) / 2147483648;
  let bad = 0, n = 0;
  for (let i = 0; i < 3000; i++) {
    const id = PRESETS[Math.floor(rand() * PRESETS.length)].id;
    const act = { type: 'act' + (i % 7), tags: [['crime', 'violence', 'kindness', 'daring'][i % 4]], morality: Math.round(rand() * 200 - 100), severity: Math.round(rand() * 100) };
    const r = p.react(id, act, { now: i / 10, lines: 2, force: true, nonce: i }); n++;
    if (banned.includes(r.behaviour) || r.behaviour === 'thank') bad++;
    if (r.lines.some(l => /(?<![\p{L}\p{N}])(you|i)(?![\p{L}\p{N}])/iu.test(l))) bad++;
  }
  check(n === 3000 && bad === 0, `zero masked behaviours or lines in ${n} reactions`);
  check(!p.drainEvents().some(e => e.type === 'npc_reaction' && (banned.includes(e.behaviour) || e.behaviour === 'thank')), 'zero masked events'); }

section('W9. The world card lives in the save and travels over the bridge');
{ const p = new Pulse({ seed: 'save', world: DETECTIVE }); p.registerNpc({ id: 'rose' });
  const saved = JSON.parse(JSON.stringify(p.exportState()));
  check(saved.world && saved.world.rules.canStartConversations === false, 'exportState includes the world card');
  const q = new Pulse({ seed: 'save' }); q.importState(saved);
  check(same(q.getWorld(), p.getWorld()), 'importState restores the world');
  check(throwsMsg(() => q.importState({ ...saved, world: { rules: { nope: 1 } } }), /unknown rule/) && same(q.getWorld(), p.getWorld()), 'bad world in a save refused before anything changes');
  const r = new Pulse({ seed: 'save', world: DETECTIVE }); r.importState({ ...saved, world: undefined });
  check(r.getWorld().rules.canStartConversations === false, 'a save without a world keeps the current one');
  const bridge = createBridge(new Pulse({ seed: 'b' }));
  const res = bridge.handle([
    { id: 1, method: 'setWorld', args: [DETECTIVE] },
    { id: 2, method: 'checkAction', args: ['seek', { target: 'player' }] },
    { id: 3, method: 'allowedActions', args: [{ target: 'player', candidates: ['tell', 'seek'] }] },
    { id: 4, method: 'checkLine', args: ['Nice car.'] },
    { id: 5, method: 'getWorld', args: [] },
    { id: 6, method: 'setWorld', args: [{ rules: { canFly: true } }] },
  ]);
  check(res[0].ok && res[0].result.setting === 'small town', 'bridge: setWorld');
  check(res[1].ok && res[1].result.rule === 'canStartConversations', 'bridge: checkAction');
  check(res[2].ok && same(res[2].result.allowed, ['tell']), 'bridge: allowedActions');
  check(res[3].ok && res[3].result.ok === true, 'bridge: checkLine');
  check(res[4].ok && res[4].result.genre[0] === 'mystery', 'bridge: getWorld');
  check(!res[5].ok && /unknown rule "canFly"/.test(res[5].error), 'bridge: bad card is a clean error'); }

section('W10. Line rules see each line\'s move and tags, everywhere NPC lines are made (audit)');
{ const mk = (world, seed = 'gate') => { const p = new Pulse({ seed, world }); p.registerNpc({ id: 'b', presetId: 'social_butterfly', relationship: 70 }); return p; };
  // The NPC's answer to a hang-out request inside a conversation comes from the decision layer, not a thread line. It must be gated too.
  const plain = mk(undefined), v0 = plain.startConversation('b', { now: 20, threadId: 'plans' }), c0 = plain.chooseOption('b', v0.options[0].id, { now: 20.2 });
  check(/coffee/i.test(c0.closingText), 'probe: the reply mentions coffee');
  const gated = mk({ rules: { forbidWords: ['coffee'] } }), v1 = gated.startConversation('b', { now: 20, threadId: 'plans' }), c1 = gated.chooseOption('b', v1.options[0].id, { now: 20.2 });
  check(c1.closingText === '...' && c1.choice.outcome === c0.choice.outcome && same(c1.events, c0.events), 'decision replies in conversations pass the line rules; the decision itself is unchanged');
  // Tags: tone, intent, reaction, category, thread.
  const tone = plain.interact('b', 'greet', { now: 30 }).tone;
  const t1 = mk({ rules: { forbidLineTags: [`tone:${tone}`] } }).interact('b', 'greet', { now: 30 });
  check(t1.text === '...' && t1.blocked[0].rule === 'forbidLineTags' && t1.blocked[0].match === `tone:${tone}`, 'interact lines carry their tone tag');
  check(mk({ rules: { forbidLineTags: ['intent:tease'] } }).interact('b', 'tease', { now: 30 }).text === '...', 'interact lines carry their intent tag');
  check(mk({ rules: { forbidMoves: ['greet'] } }).interact('b', 'greet', { now: 30 }).blocked?.[0].rule === 'forbidMoves', 'greeting replies are the greet move');
  const r = mk({ rules: { forbidLineTags: ['reaction:outraged', 'reaction:disapprove', 'reaction:fearful', 'reaction:hurt'] } });
  const rr = r.react('b', stealing, { now: 1, lines: 2, force: true });
  check(rr.lines.length > 0 && rr.lines.every(l => l === '...'), 'reaction lines carry their reaction tag');
  // Conversations: a forbidden move or category closes whole threads instead of running them on fallback lines.
  const noConflict = new Pulse({ seed: 'gate', world: { rules: { forbidMoves: ['confront'] } } }); noConflict.registerNpc({ id: 'b', relationship: 70 });
  const freeConflict = new Pulse({ seed: 'gate' }); freeConflict.registerNpc({ id: 'b', relationship: 70 }); freeConflict.recordEvent('b', { type: 'argument' }, { now: 0 }); noConflict.recordEvent('b', { type: 'argument' }, { now: 0 });
  check(freeConflict.startConversation('b', { now: 1, threadId: 'confront', initiator: 'npc' }).ok === true, 'probe: without the rule an NPC can open the confront thread');
  check(noConflict.startConversation('b', { now: 1, threadId: 'confront', initiator: 'npc' }).reason === 'unknown_or_excluded_thread', "forbidding the 'confront' move closes conflict threads");
  check(!('confront' in (noConflict.inspectInitiation('b', { now: 30 }).blocked ?? {})) && noConflict.initiation.excludeCategories.has('conflict'), '...for initiation too');
  const noAff = new Pulse({ seed: 'gate', world: { rules: { forbidLineTags: ['category:affection', 'thread:plans'] } }, excludeThreads: ['rough_day'] }); noAff.registerNpc({ id: 'b' });
  const ids = noAff.topics('b', { now: 1 }).map(t => t.threadId);
  check(!ids.includes('plans') && !ids.includes('rough_day') && !noAff.topics('b', { now: 1 }).some(t => t.category === 'affection'), "category:/thread: tags close threads, on top of the host's own exclusions");
  const conv = mk({ rules: { forbidLineTags: ['category:plans'] } }); conv.setWorld({ rules: { forbidLineTags: ['tone:playful'] } });
  check(conv.topics('b', { now: 1 }).some(t => t.threadId === 'plans'), 'setWorld again recomputes the exclusions');
  // Slot facts.
  const f = defineWorld({ rules: { forbidFacts: [{ subject: 'mara', relation: 'killed' }, { object: 'secret passage' }] } });
  check(checkLine(f, { text: 'It was Mara.', facts: [{ subject: 'mara', relation: 'killed', object: 'victor' }] }).rule === 'forbidFacts', 'a line stating a forbidden fact is blocked');
  check(checkLine(f, { text: 'Hm.', facts: [{ subject: 'bisi', relation: 'found', object: 'secret passage' }] }).rule === 'forbidFacts' && checkLine(f, { text: 'Hm.', facts: [{ subject: 'mara', relation: 'saw', object: 'victor' }] }).ok, 'patterns match on the fields they give');
  check(throwsMsg(() => defineWorld({ rules: { forbidFacts: [{}] } }), /forbidFacts\[0\]/) && throwsMsg(() => defineWorld({ rules: { forbidFacts: [{ who: 'x' }] } }), /forbidFacts/), 'forbidFacts checked');
  check(gateLine(f, 'It was Mara.', { facts: [{ subject: 'mara', relation: 'killed', object: 'victor' }] }).text === '...', 'gateLine takes the same metadata');
  const q = new Pulse({ seed: 'q', world: { rules: { canStartConversations: false } } }); q.registerNpc({ id: 'b' });
  check(q.inspectInitiation('b', { now: 10 }).rule === 'canStartConversations', 'inspectInitiation says the rules stop initiation'); }

console.log(`\n${passed} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
