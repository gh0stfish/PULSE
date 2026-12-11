// Run: node pulse-test-conversation.mjs   -> conversation manager: library validity, branching, consequences, repetition, save/resume
import { ConversationManager, validateThreads, MAX_STEPS } from './pulse-conversation-manager.mjs';
import { createNpcState, serializeNpc, restoreNpc } from './pulse-state.mjs';
import { createContent, BASE_CONTENT } from './pulse-content.mjs';
import { stimulate } from './pulse-emotions.mjs';
import hyperton from './packs/hyperton.mjs';

let failures = 0, passed = 0;
const check = (ok, msg) => { if (ok) passed++; else { failures++; console.log('  FAIL:', msg); } };
const section = (t) => console.log(`\n== ${t} ==`);
const cm = new ConversationManager({ seed: 'conv' });
const mk = (id, presetId = 'social_butterfly', rel = 60) => createNpcState({ id, presetId, relationship: rel });
const E = (now, extra = {}) => ({ now, slot: 'afternoon', ...extra });

section('C1. Library is valid');
{ const v = validateThreads(BASE_CONTENT.threads, BASE_CONTENT.sharedNodes, BASE_CONTENT); v.errors.forEach(e => console.log('   ', e));
  check(v.errors.length === 0, 'core threads validate');
  const H = createContent([hyperton]); check(validateThreads(H.threads, H.sharedNodes, H).errors.length === 0, 'core + hyperton pack validate');
  check(!BASE_CONTENT.threads.hero_news && H.threads.hero_news, 'setting-specific thread only exists with its pack');
  check(H.threads.weekend_plans.chain.good.includes('hero_news') && !BASE_CONTENT.threads.weekend_plans.chain.good.includes('hero_news'), 'pack patches chains on a copy');
  const text = JSON.stringify(BASE_CONTENT.threads) + JSON.stringify(BASE_CONTENT.sharedNodes);
  check(!/hero|villain|sparring|patrol/i.test(text.replace(/my hero/gi, '')), 'core content carries no setting-specific references');
  const bad = { x: { id: 'x', entry: { npc: 'a' }, nodes: { a: { say: { neutral: ['hi'] }, options: [{ id: '1', text: ['?'], style: 'yodel', next: 'nowhere' }] } } } };
  check(validateThreads(bad).errors.length === 2, 'validator catches bad style and missing target'); }

section('C2. Start, render, choose, end');
{ const n = mk('ava'); const v = cm.start(n, 'rough_day', E(10));
  check(v.ok && v.npcText && v.options.length === 4 && v.playerLine, 'player-started thread renders NPC text, options and player line');
  check(v.options.every(o => o.style && o.text), 'options carry style and text');
  const s1 = cm.choose(n, 'a', E(10)); check(s1.ok && !s1.ended && s1.view.nodeId === 'vent', 'supportive choice moves to vent');
  check(s1.choice.reaction && typeof s1.choice.score === 'number', 'choice reports reaction and score');
  const s2 = cm.choose(n, 'a', E(10)); check(s2.view.nodeId === 'relief' && n.flags.opened_up === true, 'option `set` writes a flag');
  check(n.memory.getFact('opened_up') === true, 'flag also learned as a fact');
  const s3 = cm.choose(n, 'b', E(10)); check(s3.ended && s3.result === 'good' && s3.closingText, 'conversation ends well');
  check(s3.events.some(e => e.type === 'conversation_ended'), 'conversation_ended event');
  check(n.conversation.active === null && n.conversation.log.length === 1, 'log updated, nothing active');
  check(cm.choose(n, 'a', E(10)).reason === 'no_active_conversation', 'cannot choose without a conversation');
  check(cm.start(mk('x'), 'nope', E(1)).reason === 'unknown_or_excluded_thread', 'unknown thread refused'); }

section('C3. Branching depends on who you talk to');
{ let teaseGood = 0, teaseBad = 0;
  for (let i = 0; i < 25; i++) {
    const a = mk('play' + i, 'walking_commentary'), b = mk('sens' + i, 'worrier');
    for (const [n, tally] of [[a, 'g'], [b, 'b']]) { cm.start(n, 'good_news', E(10), { initiator: 'npc' }); const r = cm.choose(n, 'b', E(10)); if (tally === 'g' && r.choice.reaction === 'good') teaseGood++; if (tally === 'b' && r.choice.reaction === 'good') teaseBad++; }
  }
  check(teaseGood > teaseBad, `teasing lands better with a playful NPC (${teaseGood} vs ${teaseBad} of 25)`); }

section('C4. Intent options run real decisions and emit events');
{ let plans = 0, other = 0;
  for (let i = 0; i < 20; i++) { const n = mk('p' + i, 'social_butterfly', 85); cm.start(n, 'plans', E(10)); const r = cm.choose(n, 'a', E(10));
    if (r.ended && r.events.some(e => e.type === 'plan_agreed' && e.activity === 'coffee')) plans++; else other++; }
  check(plans > 0, `friendly NPCs agree plans (${plans}/20) with the activity in the event`);
  const n = mk('f1', 'gentle_giant', 90); cm.start(n, 'ask_favour', E(10)); const r = cm.choose(n, 'a', E(10));
  check(r.choice.outcome && (r.ended ? r.events.length >= 1 : true), 'favour request decided'); }

section('C5. Repetition and appropriateness');
{ const n = mk('rep'); cm.start(n, 'food_talk', E(10)); cm.abandon(n, E(10));
  check(cm.eligibility(n, 'food_talk', E(12)).reason === 'recently_discussed', 'same topic blocked right after');
  check(cm.eligibility(n, 'food_talk', E(60)).ok, 'allowed again after the window');
  const angry = mk('ang'); stimulate(angry.emotions, angry.profile, { type: 'insulted', magnitude: 100 }, 0); stimulate(angry.emotions, angry.profile, { type: 'insulted', magnitude: 100 }, 0);
  check(cm.eligibility(angry, 'weekend_plans', E(0)).reason === 'inappropriate_now', 'no small talk while furious');
  check(cm.eligibility(angry, 'rough_day', E(0)).ok, 'feelings talk still allowed');
  check(cm.eligibility(mk('sl'), 'food_talk', E(0, { availabilityState: 'sleeping' })).reason === 'npc_unavailable', 'sleeping NPC unavailable');
  const low = mk('low', 'social_butterfly', 5); check(cm.eligibility(low, 'gossip', E(0)).reason === 'relationship_too_low', 'relationship gates topics');
  check(cm.topics(mk('tp'), E(0)).some(t => t.threadId === 'plans' && t.ok), 'topics menu lists player topics'); }

section('C6. Consequences, end hooks and remarks');
{ const n = mk('cf', 'hothead', 30); n.memory.recordConflict({ topic: 'x', now: 0 });
  cm.start(n, 'confront', E(5), { initiator: 'npc' }); cm.choose(n, 'a', E(5)); const r = cm.choose(n, 'a', E(5));
  check(r.ended && r.result === 'good' && n.memory.unresolvedConflicts().length === 0, 'good confront ending reconciles');
  check(r.events.some(e => e.type === 'conflict_resolved'), 'and emits conflict_resolved');
  const m = mk('rm', 'social_butterfly'); m.profile.communication.messageLength = 100; m.memory.recordGift({ item: 'scarf', value: 'major', now: 0 });
  let remark = null; for (let i = 0; i < 12 && !remark; i++) { const v = cm.start(m, ['food_talk', 'work_talk', 'weekend_plans', 'good_news', 'rough_day', 'gossip'][i % 6], E(100 + i * 80)); remark = v.remark; cm.abandon(m, E(100 + i * 80)); }
  check(remark && /scarf/.test(remark.text), 'NPC can mention a remembered gift');
  const w = mk('walk'); cm.start(w, 'thinking_of_you', E(5), { initiator: 'npc' }); const ab = cm.abandon(w, E(5));
  check(ab.result === 'abandoned' && ab.consequences.relationshipDelta < 0, 'walking out on an NPC-started talk stings');
  const z = mk('loop'); z.conversation.active = { id: 'loop#1', threadId: 'bored', nodeId: 'open', initiator: 'npc', startedAt: 0, step: MAX_STEPS - 1, history: [], vars: {}, lastReply: null, remarked: true };
  const lr = cm.choose(z, 'a', E(1)); check(lr.ended, 'step cap ends long conversations'); }

section('C7. Save and resume mid-conversation');
{ const n = mk('sv'); cm.start(n, 'rough_day', E(10)); cm.choose(n, 'a', E(10));
  const back = restoreNpc(JSON.parse(JSON.stringify(serializeNpc(n))));
  const a = cm.choose(n, 'a', E(11)), b = cm.choose(back, 'a', E(11));
  check(JSON.stringify(a) === JSON.stringify(b), 'resumed conversation continues identically');
  const gone = mk('gone'); gone.conversation.active = { id: 'g#1', threadId: 'removed_thread', nodeId: 'open', step: 0, vars: {} };
  check(cm.render(gone, E(1)).ok === false && gone.conversation.active === null, 'a saved conversation whose thread no longer exists is dropped safely'); }

section('C8. Packs, exclusions and custom content');
{ const H = createContent([hyperton]), hm = new ConversationManager({ content: H, seed: 'conv' });
  const n = mk('hy'); const v = hm.start(n, 'hero_news', E(10)); check(v.ok && /fight|hero/i.test(v.playerLine) && v.options.length === 4, 'pack thread runs');
  const ex = new ConversationManager({ content: H, excludeCategories: ['hyperton'] }); check(!ex.thread('hero_news'), 'categories can be excluded');
  const pack = { id: 'tavern', activities: { dice: { tags: ['social', 'casual'], risk: 30, social: 70, phrase: 'play dice at the tavern' } },
    threads: [{ id: 'harvest', category: 'small_talk', playerTopic: { label: 'Ask about the harvest', lines: ['How was the harvest?'] }, entry: { player: 'open' },
      nodes: { open: { say: { neutral: ['Best harvest in years. Fancy a game of dice to celebrate?'] }, options: [{ id: 'a', text: ['Sure!'], style: 'supportive', next: '_plan', intent: 'hangout', activity: 'dice' }, { id: 'b', text: ['Maybe later.'], style: 'honest', next: '_end_neutral' }] }, _plan: { end: true, result: 'good', say: null, emit: { type: 'plan_agreed' } } } }] };
  const T = createContent([pack]); check(validateThreads(T.threads, T.sharedNodes, T).errors.length === 0, 'custom pack validates');
  const tm = new ConversationManager({ content: T, seed: 'conv' }); let ok = 0;
  for (let i = 0; i < 10; i++) { const p = mk('t' + i, 'social_butterfly', 85); tm.start(p, 'harvest', E(10)); const r = tm.choose(p, 'a', E(10)); if (r.events.some(e => e.type === 'plan_agreed' && e.activity === 'dice')) ok++; }
  check(ok > 0, `custom activity flows through a custom thread into plan_agreed (${ok}/10)`); }

section('C9. Determinism');
{ const run = () => { const n = mk('det', 'free_spirit'); const out = []; for (const t of ['weekend_plans', 'rough_day', 'good_news', 'gossip']) { out.push(cm.start(n, t, E(10))); for (let i = 0; i < 4 && n.conversation.active; i++) out.push(cm.choose(n, cm.render(n, E(10)).options[0].id, E(10))); if (n.conversation.active) cm.abandon(n, E(10)); } return JSON.stringify(out); };
  check(run() === run(), 'same inputs -> identical conversations'); }

console.log(`\n${passed} passed, ${failures} failed`);
if (failures) process.exit(1);
