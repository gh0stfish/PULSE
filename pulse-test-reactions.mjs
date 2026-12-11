// Run: node pulse-test-reactions.mjs   -> reactions to player actions: per-NPC variety, context, depth of output, effects, packs
import { Pulse, definePack, createContent, createNpcState, evaluateReaction, conformity, REACTIONS, REACTION_LINES } from './pulse-index.mjs';
import { PRESETS } from './pulse-data.mjs';

let failures = 0, passed = 0;
const check = (ok, msg) => { if (ok) passed++; else { failures++; console.log('  FAIL:', msg); } };
const section = (t) => console.log(`\n== ${t} ==`);
const throws = (fn, re = /./) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };

const town = definePack({ id: 'town',
  actions: {
    stole_bread:     { label: 'stealing bread', tags: ['crime'], morality: -50, severity: 35 },
    smashed_window:  { label: 'smashing a window', tags: ['crime', 'violence'], morality: -60, severity: 60 },
    helped_neighbour:{ label: 'helping out', tags: ['kindness'], morality: 60, severity: 30 },
    punched:         { label: 'throwing a punch', tags: ['violence'], morality: -70, severity: 70 },
  },
  reactionLinesByAction: { stole_bread: { disapprove: { neutral: ['That baker works hard, you know.'] } } },
  reactionLinesByTag: { crime: { outraged: { neutral: ['Someone call the sheriff!'] } } },
});
const mkPulse = (extra = {}) => { const p = new Pulse({ seed: 'react', packs: [town], ...extra }); PRESETS.forEach(pr => p.registerNpc({ id: pr.id, presetId: pr.id })); return p; };

section('R1. The same act, different NPCs');
{ const p = mkPulse(), seen = new Set(), stances = [];
  for (const act of ['stole_bread', 'smashed_window', 'helped_neighbour', 'punched']) for (let h = 0; h < 6; h++)
    for (const r of p.reactAll('all', act, { now: 14 + h * 24, apply: false, lines: 0 })) { seen.add(r.reaction); stances.push(r.stance); }
  check(seen.size >= 6, `many different reactions across NPCs and acts (${[...seen].join(', ')})`);
  check(Math.max(...stances) - Math.min(...stances) > 60, 'stances spread widely');
  const theft = p.reactAll('all', 'stole_bread', { now: 14, apply: false, lines: 0 });
  check(new Set(theft.map(r => r.reaction)).size >= 2, `one theft, several reactions (${[...new Set(theft.map(r => r.reaction))].join(', ')})`);
  const kind = p.reactAll('all', 'helped_neighbour', { now: 14, apply: false, lines: 0 }), bad = p.reactAll('all', 'punched', { now: 14, apply: false, lines: 0 });
  const avg = (rs) => rs.reduce((s, r) => s + r.stance, 0) / rs.length;
  check(avg(kind) > avg(theft) && avg(theft) > avg(bad), 'on average kindness > theft > violence');
  const gentle = theft.find(r => r.npcId === 'gentle_giant'), hothead = bad.find(r => r.npcId === 'hothead'), gentleBad = bad.find(r => r.npcId === 'gentle_giant');
  check(gentleBad.stance < hothead.stance, 'a gentle NPC minds violence more than a hothead');
  check(REACTIONS.includes(gentle.reaction) && typeof gentle.behaviour === 'string' && gentle.factors.length > 0, 'result explains itself'); }

section('R2. Context the game supplies');
{ const n = () => createNpcState({ id: 'x', presetId: 'social_butterfly' }), C = createContent([town]);
  const ev = (npc, ctx, extra = {}) => evaluateReaction(npc, 'stole_bread', { now: 14, lines: 0, context: ctx, ...extra }, { content: C, seed: 's' });
  const a = n(); check(conformity(a) > 0, 'a social butterfly follows the crowd');
  check(ev(a, { crowd: -80 }).stance < ev(a, { crowd: 80 }).stance, 'a conformist judges the player more harshly when the town hates them');
  const contrarian = createNpcState({ id: 'c', presetId: 'stoic_professional', traits: ['independent', 'sarcastic'] });
  check(conformity(contrarian) < 0, 'an independent, sarcastic NPC is contrarian');
  check(ev(contrarian, { crowd: -80 }).stance > ev(contrarian, { crowd: 80 }).stance, 'a contrarian warms to the player the town hates');
  const outcast = createNpcState({ id: 'o', presetId: 'hustler' });
  const g = ev(outcast, { crowd: -90, selfStanding: -40 }), noG = ev(outcast, { crowd: -90, selfStanding: 30 });
  check(g.reaction === 'gleeful' && g.factors.some(([k]) => k === 'schadenfreude'), `a disliked NPC is glad someone is hated more (${g.reaction})`);
  check(noG.reaction !== 'gleeful', 'a well-liked NPC is not');
  check(ev(a, { victimRelation: -90 }).stance > ev(a, { victimRelation: 90 }).stance, 'robbing someone they dislike bothers them less');
  const victim = ev(a, {}, {}); const self = evaluateReaction(n(), { type: 'stole_bread', victim: 'x' }, { now: 14, lines: 0 }, { content: C, seed: 's' });
  check(self.stance < victim.stance && ['hurt', 'outraged'].includes(self.reaction) && self.personal === 'victim', 'being the victim is personal');
  const gift = evaluateReaction(n(), { type: 'helped_neighbour', beneficiary: 'x' }, { now: 14, lines: 0 }, { content: C, seed: 's' });
  check(gift.reaction === 'grateful', 'the beneficiary is grateful');
  const friend = createNpcState({ id: 'f', presetId: 'social_butterfly', relationship: 95 }), stranger = createNpcState({ id: 'f', presetId: 'social_butterfly', relationship: 10 });
  check(ev(friend, {}).stance > ev(stranger, {}).stance, 'friends give the benefit of the doubt'); }

section('R3. Depth: no text, a bark, or a short comment');
{ const p = mkPulse();
  const r0 = p.react('stoic_professional', 'stole_bread', { now: 14, lines: 0, apply: false, force: true }); check(r0.lines.length === 0 && r0.reaction, 'lines: 0 -> reaction only');
  const r1 = p.react('stoic_professional', 'stole_bread', { now: 14, lines: 1, apply: false, force: true }); check(r1.lines.length === 1, 'lines: 1 -> a bark');
  const r3 = p.react('stoic_professional', 'stole_bread', { now: 14, lines: 3, apply: false, force: true });
  check(r3.lines.length === 3 && new Set(r3.lines).size === 3, `lines: 3 -> three distinct lines (${r3.lines.join(' / ')})`);
  check(r3.lines.every(l => !/[{}]/.test(l) && /^[A-Z"']/.test(l)), 'placeholders filled, sentences capitalised');
  const r5 = p.react('worrier', 'helped_neighbour', { now: 14, lines: 5, apply: false, force: true }); check(r5.lines.length === 5, 'up to five lines');
  let spoke = 0, total = 0; for (let h = 0; h < 10; h++) for (const r of p.reactAll('all', 'smashed_window', { now: 14 + h * 24, apply: false })) { total++; if (r.speaks) spoke++; }
  check(spoke > total * 0.2 && spoke < total * 0.95, `some NPCs comment, some stay quiet (${spoke}/${total})`);
  let specific = false, tagLine = false;
  for (let h = 0; h < 30; h++) for (const r of p.reactAll('all', 'stole_bread', { now: 14 + h, apply: false, lines: 5, force: true })) {
    if (r.lines.includes('That baker works hard, you know.')) specific = true; if (r.lines.includes('Someone call the sheriff!')) tagLine = true; }
  check(specific, 'action-specific lines are used'); check(tagLine, 'tag-specific lines are used');
  const plain = new Pulse({ seed: 'r' }); plain.registerNpc({ id: 'a', presetId: 'gentle_giant' });
  const inline = plain.react('a', { type: 'kicked_dog', tags: ['violence'], morality: -80, severity: 60 }, { now: 1, lines: 2, force: true, apply: false });
  check(inline.lines.length === 2 && inline.stance < 0, 'inline actions work without a pack, using generic lines'); }

section('R4. Effects make reactions stick (or not)');
{ const p = mkPulse();
  const before = p.getNpc('gentle_giant').relationship.value;
  const prev = p.react('gentle_giant', 'punched', { now: 14, apply: false }); check(!prev.applied && p.getNpc('gentle_giant').relationship.value === before && p.getNpc('gentle_giant').memoryCount === 0, 'apply: false changes nothing');
  const r = p.react('gentle_giant', 'punched', { now: 14 }); check(r.applied && p.getNpc('gentle_giant').relationship.value < before, 'a bad act lowers the relationship');
  check(p.recall('gentle_giant', { now: 15, tags: ['punched'] }).length === 1, 'it is remembered');
  const again = p.react('gentle_giant', 'punched', { now: 40, apply: false }); check(again.seenBefore === 1, 'seenBefore counts repeats');
  check(again.stance <= r.stance + 5, 'history makes the next reaction no kinder');
  const heard = p.react('worrier', 'punched', { now: 14, witnessed: false });
  check(p.recall('worrier', { now: 15, tags: ['hearsay'] }).length <= 1 && heard.intensity <= p.react('quiet_thinker', 'punched', { now: 14, apply: false }).intensity + 40, 'hearsay is weaker than witnessing');
  const out = p.drainEvents(); check(out.every(e => e.type === 'npc_reaction' && e.behaviour), 'behaviours that need the game arrive as npc_reaction events');
  const opinion = p.opinionOf('gentle_giant', { now: 50 }); check(['hostile', 'cold', 'neutral', 'friendly', 'devoted'].includes(opinion.label) && typeof opinion.value === 'number', 'opinionOf gives a value and label'); }

section('R5. Per-NPC attitudes and save/load');
{ const p = mkPulse();
  const base = p.react('gentle_giant', 'stole_bread', { now: 14, apply: false, lines: 0 }).stance;
  p.setAttitudes('gentle_giant', { crime: 80 }); const fan = p.react('gentle_giant', 'stole_bread', { now: 14, apply: false, lines: 0 }).stance;
  check(fan > base + 20, `a per-NPC attitude override shifts the reaction (${base} -> ${fan})`);
  check(p.attitudes('gentle_giant').tags.crime > 40, 'attitudes() reports it');
  p.setAttitudes('gentle_giant', { crime: null }); check(p.react('gentle_giant', 'stole_bread', { now: 14, apply: false, lines: 0 }).stance === base, 'and null removes it');
  p.setAttitudes('hothead', { crime: -50 }); p.react('hothead', 'punched', { now: 20 });
  const q = new Pulse({ seed: 'react', packs: [town] }); q.importState(JSON.parse(JSON.stringify(p.exportState())));
  check(JSON.stringify(q.react('hothead', 'stole_bread', { now: 30, lines: 2, apply: false })) === JSON.stringify(p.react('hothead', 'stole_bread', { now: 30, lines: 2, apply: false })), 'identical after save/load, attitudes included'); }

section('R6. Follow-up conversations for dialogue-heavy games');
{ const pack = { id: 'talky', actions: { insulted_mayor: { label: 'insulting the mayor', tags: ['rudeness'], morality: -40, severity: 50 } }, reactionFollowUps: { outraged: 'confront', disapprove: 'confront' } };
  const p = new Pulse({ seed: 'fu', packs: [pack] }); p.registerNpc({ id: 'joe', presetId: 'hothead', relationship: 30 });
  let r = null; for (let h = 0; h < 20 && !r?.followUp; h++) r = p.react('joe', 'insulted_mayor', { now: 14 + h * 24, apply: false });
  check(r.followUp === 'confront', 'a reaction can point to a conversation thread');
  const v = p.startConversation('joe', { now: 500, threadId: r.followUp, initiator: 'npc' }); check(v.ok, 'which the game can start'); }

section('R7. Validation and determinism');
{ check(throws(() => definePack({ id: 'x', reactionLines: { smug: { neutral: ['heh'] } } }), /unknown reaction "smug"/), 'unknown reaction rejected');
  check(throws(() => definePack({ id: 'x', actions: { a: { morality: 500 } } }), /morality/), 'bad morality rejected');
  check(throws(() => definePack({ id: 'x', tagAttitudes: { crime: { sliders: { charisma: 10 } } } }), /unknown slider/), 'bad tag attitude rejected');
  const p = mkPulse(); check(throws(() => p.react('worrier', 'flew_away', { now: 1 }), /Unknown action flew_away/), 'unknown action id names itself');
  check(Object.values(REACTION_LINES).every(r => r.neutral?.length >= 3), 'every core reaction has neutral lines');
  const run = () => { const q = mkPulse(); const out = []; for (let h = 0; h < 5; h++) out.push(q.reactAll('all', ['stole_bread', 'punched'][h % 2], { now: h * 10, lines: 2, context: { crowd: -40 + h * 20 } })); return JSON.stringify(out); };
  check(run() === run(), 'same seed and inputs -> same reactions'); }

console.log(`\n${passed} passed, ${failures} failed`);
if (failures) process.exit(1);
