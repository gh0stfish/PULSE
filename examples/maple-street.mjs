// Maple Street: a tiny cozy-town "game" that uses PULSE only through the SDK and events.
// The game owns its clock, calendar, coins and inbox; PULSE only decides what the neighbours think, feel, say and want.
// Run: node examples/maple-street.mjs
import { Pulse, definePack } from '../pulse-index.mjs';

// ---------- the game's own content, as a PULSE pack ----------
const maple = definePack({
  id: 'maple-street',
  activities: {
    bakery:   { tags: ['food', 'casual'], risk: 5, social: 55, phrase: 'grab a cinnamon bun at the bakery' },
    gardening:{ tags: ['outdoor', 'home'], risk: 5, social: 30, phrase: 'do some gardening' },
  },
  stimuli: { rainy_day: { sad: 6, calm: 8, lonely: 4 }, street_fair: { excited: 20, happy: 12 } },
});

// ---------- the game's own systems ----------
const game = { hour: 7 * 24 + 8, coins: 20, calendar: [], inbox: [], log: [] };
const say = (s) => { game.log.push(`Day ${Math.floor(game.hour / 24)} ${String(Math.floor(game.hour % 24)).padStart(2, '0')}:00  ${s}`); };
const pulse = new Pulse({ seed: 'maple-street', packs: [maple], globalMaxPerDay: 4 });

const NEIGHBOURS = [
  { id: 'rosa', name: 'Rosa', presetId: 'homebody_sweetheart', relationship: 62 },
  { id: 'theo', name: 'Theo', presetId: 'hustler', relationship: 48 },
  { id: 'mina', name: 'Mina', presetId: 'social_butterfly', relationship: 70 },
  { id: 'old_ed', name: 'Old Ed', presetId: 'stoic_professional', relationship: 40 },
];
for (const n of NEIGHBOURS) pulse.registerNpc(n);
const nameOf = (id) => NEIGHBOURS.find(n => n.id === id).name;

// The game decides what PULSE's events mean.
function handleEvents() {
  for (const e of pulse.drainEvents()) {
    if (e.type === 'plan_agreed') { game.calendar.push({ with: e.npcId, activity: e.activity, day: Math.floor(game.hour / 24) + 1 }); say(`  [calendar] ${nameOf(e.npcId)}: ${e.activity ?? 'hang out'} tomorrow`); }
    else if (e.type === 'favour_granted') { game.coins += 5; say(`  [coins] ${nameOf(e.npcId)} helped out (+5, now ${game.coins})`); }
    else if (e.type === 'favour_requested_accepted') { game.coins -= 3; say(`  [coins] you agreed to help ${nameOf(e.npcId)} (-3 time cost, now ${game.coins})`); }
    else if (e.type === 'npc_initiated') game.inbox.push(e);
  }
}
// Schedules: the game maps its own world to PULSE's availability states.
const availability = (npc) => (npc.id === 'theo' && game.hour % 24 >= 9 && game.hour % 24 < 17 ? 'working' : undefined);

// A simple "player" policy: answer half the messages, kindly, and occasionally do things.
let turn = 0;
function playerTurn() {
  turn++;
  const msg = game.inbox.shift();
  if (msg && turn % 2 === 0) {
    let view = pulse.openInitiation(msg.npcId, { now: game.hour });
    if (view.ok) {
      say(`${nameOf(msg.npcId)}: "${view.npcText}"`);
      for (let i = 0; i < 6 && view && !view.ended; i++) {
        const pick = view.options.find(o => ['supportive', 'charming', 'curious', 'honest'].includes(o.style)) ?? view.options[0];
        say(`  You: "${pick.text}"`);
        const step = pulse.chooseOption(msg.npcId, pick.id, { now: game.hour });
        if (step.ended) { if (step.closingText) say(`${nameOf(msg.npcId)}: "${step.closingText}"  (${step.result})`); break; }
        view = step.view; if (view.npcText) say(`${nameOf(msg.npcId)}: "${view.npcText}"`);
      }
    }
  } else if (msg) say(`(you leave ${nameOf(msg.npcId)}'s message unread)`);
  if (turn % 5 === 0) {
    const r = pulse.interact('rosa', 'hangout', { now: game.hour, activity: 'bakery' });
    say(`You ask Rosa to grab a bun. Rosa (${r.outcome}): "${r.text ?? '...'}"`);
  }
  if (turn === 3) { pulse.recordEvent('old_ed', { type: 'gift', item: 'tomato seedlings', value: 'moderate' }, { now: game.hour }); say('You give Old Ed some tomato seedlings.'); }
  if (turn === 6) { const r = pulse.interact('theo', 'favour', { now: game.hour, size: 'medium' }); say(`You ask Theo for help moving a shelf. Theo (${r.outcome}): "${r.text ?? '...'}"`); }
}

// ---------- the main loop: the game advances its own clock ----------
const end = game.hour + 5 * 24;
pulse.setCircumstances('theo', { hasOpportunity: { kind: 'market_stall', cost: 10 } });
for (; game.hour < end; game.hour++) {
  const day = Math.floor(game.hour / 24);
  if (game.hour % 24 === 8 && day % 2 === 0) for (const n of NEIGHBOURS) pulse.updateEmotion(n.id, { type: 'rainy_day', magnitude: 50 }, { now: game.hour });
  pulse.tickAll({ now: game.hour });
  for (const c of pulse.pollInitiations({ now: game.hour, availability })) say(`[inbox] ${nameOf(c.npcId)}: "${c.preview?.text}"  (${c.threadId})`);
  handleEvents();
  if (game.hour % 24 === 12 || game.hour % 24 === 19) { playerTurn(); handleEvents(); }
}

console.log(game.log.join('\n'));
console.log(`\nAfter 5 days: ${game.coins} coins, ${game.calendar.length} plans on the calendar.`);
for (const n of NEIGHBOURS) { const s = pulse.getNpc(n.id), e = pulse.getEmotion(n.id, { now: game.hour }); console.log(`  ${n.name.padEnd(7)} relationship ${String(s.relationship.value).padStart(5)}  feeling ${e.label}`); }
