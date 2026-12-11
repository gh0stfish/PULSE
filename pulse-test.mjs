// Run: node pulse-test.mjs   -> checks library, generation, spread, invariants, slider sensitivity.
import { generateProfile, respond, validateLibrary, makeRng } from './pulse-engine.mjs';
import { INTENTS, SLIDER_IDS, ACTIVITIES } from './pulse-data.mjs';

const NAMES = 'Ava Ben Cara Dev Eli Fay Gus Hana Ivan Jade Kai Lena Milo Nia Omar Pia Quin Ravi Sara Theo Uma Vik Wren Xia Yara Zed Abe Bea Cal Dee Eve Finn Gia Hugo Ida Jax Kira Leo Mae Nate Opal Pax Rue Sol Tia Ugo Val Wes Yui Zoe'.split(' ');
const npcs = NAMES.map((name, i) => { const id = 'npc_' + String(i + 1).padStart(3, '0'); return { id, name, pulse: generateProfile({ seed: id }) }; });
const tally = (arr) => arr.reduce((m, k) => (m[k] = (m[k] || 0) + 1, m), {});
const fmt = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${Math.round(v / n * 100)}%`).join(', ');
let failures = 0;
const check = (ok, msg) => { if (!ok) { failures++; console.log('  FAIL:', msg); } };

console.log(`\n== 1. Library ==`);
const v = validateLibrary();
console.log(`${v.totalLines} lines, ${v.errors.length} errors`); v.errors.forEach(e => console.log('  ', e)); check(!v.errors.length, 'library errors');

console.log(`\n== 2. Population (${npcs.length} NPCs) ==`);
console.log('presets:', fmt(tally(npcs.map(n => n.pulse.presetId)), npcs.length));
console.log('top traits:', Object.entries(tally(npcs.flatMap(n => n.pulse.traits))).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k} ${v}`).join(', '));
console.log('slider spread (min-max):', SLIDER_IDS.map(s => { const vals = npcs.map(n => n.pulse.personality[s]); return `${s.slice(0, 4)} ${Math.min(...vals)}-${Math.max(...vals)}`; }).join(' | '));
const sig = new Set(npcs.map(n => SLIDER_IDS.map(s => n.pulse.personality[s]).join(',')));
check(sig.size === npcs.length, 'duplicate personalities');

console.log(`\n== 3. Same message, same context, ${npcs.length} NPCs (personality only) ==`);
const base = { relationship: 50, activity: 'coffee', favourSize: 'medium', day: 1 };
for (const intent of Object.keys(INTENTS)) {
  const rs = npcs.map(n => respond(n, intent, base));
  const texts = rs.filter(r => r.text).map(r => r.text);
  console.log(`${intent.padEnd(11)} ${fmt(tally(rs.map(r => r.outcome)), rs.length)}`);
  console.log(`${''.padEnd(11)} ${new Set(texts).size} distinct lines, ${new Set(rs.map(r => r.tone).filter(Boolean)).size} tones`);
}

console.log(`\n== 4. Hangout, varied relationship (30-80) and activity ==`);
{ const rng = makeRng('t4'); const acts = Object.keys(ACTIVITIES);
  const rs = []; for (let d = 1; d <= 6; d++) for (const n of npcs) rs.push(respond(n, 'hangout', { relationship: 30 + Math.floor(rng() * 51), activity: acts[Math.floor(rng() * acts.length)], day: d }));
  console.log(fmt(tally(rs.map(r => r.outcome)), rs.length)); }

console.log(`\n== 5. Invariants ==`);
let acceptsWhileBlocked = 0, repliesAsleep = 0;
for (const n of npcs) for (const intent of ['hangout', 'favour']) for (const act of [null, ...Object.keys(ACTIVITIES)]) for (const prox of ['working', 'sleeping', 'busy']) {
  const r = respond(n, intent, { relationship: 95, mood: 20, activity: act, availability: { proposed: prox } }); if (r.outcome === 'accept') acceptsWhileBlocked++; }
for (const n of npcs) for (const intent of Object.keys(INTENTS)) if (respond(n, intent, { availability: { now: 'sleeping' } }).text) repliesAsleep++;
check(acceptsWhileBlocked === 0, `accepted a conflicting plan ${acceptsWhileBlocked}x`); check(repliesAsleep === 0, 'replied while asleep');
console.log(`accepted while unavailable: ${acceptsWhileBlocked}, replied while asleep: ${repliesAsleep}`);
const again = npcs.every(n => JSON.stringify(generateProfile({ seed: n.id })) === JSON.stringify(n.pulse));
const roundTrip = npcs.every(n => JSON.stringify(JSON.parse(JSON.stringify(n.pulse))) === JSON.stringify(n.pulse));
check(again, 'regeneration differs'); check(roundTrip, 'save/load changes profile');
let rerolls = 0; for (const n of npcs) { const a = respond(n, 'hangout', { ...base, messageIndex: 0 }), b = respond(n, 'hangout', { ...base, messageIndex: 7 }); if (a.outcome !== b.outcome) rerolls++; }
check(rerolls === 0, 'outcome rerolls when re-asked'); console.log(`profiles stable: ${again && roundTrip}, outcome rerolls when re-asked: ${rerolls}`);
const custom = generateProfile({ seed: 'x', presetId: 'gentle_giant', personality: { empathy: 99 }, traits: ['loyal', 'protective'] });
check(custom.personality.empathy === 99 && custom.traits.join() === 'loyal,protective', 'custom override'); console.log('custom profile override ok:', custom.personality.empathy === 99);

console.log(`\n== 6. Slider sensitivity (outcomes that change when ONE slider goes 10 -> 90) ==`);
{ const rng = makeRng('t6'); const intents = Object.keys(INTENTS);
  const sits = []; for (let i = 0; i < 400; i++) sits.push({ intent: intents[i % intents.length], ctx: { relationship: 25 + Math.floor(rng() * 60), mood: Math.floor(rng() * 31) - 15, day: 1 + Math.floor(rng() * 30), activity: Object.keys(ACTIVITIES)[Math.floor(rng() * 11)], favourSize: ['small', 'medium', 'large'][Math.floor(rng() * 3)], recentSameIntent: Math.floor(rng() * 4) } });
  const rows = SLIDER_IDS.map(s => { let diff = 0; const pool = npcs.slice(0, 20);
    for (const n of pool) for (const { intent, ctx } of sits) {
      const lo = respond({ ...n, pulse: { ...n.pulse, personality: { ...n.pulse.personality, [s]: 10 } } }, intent, ctx).outcome;
      const hi = respond({ ...n, pulse: { ...n.pulse, personality: { ...n.pulse.personality, [s]: 90 } } }, intent, ctx).outcome; if (lo !== hi) diff++; }
    return [s, Math.round(diff / (20 * sits.length) * 100)]; });
  rows.forEach(([s, d]) => console.log(`${s.padEnd(17)} ${String(d).padStart(3)}% ${d < 3 ? '  <-- nearly dead' : ''}`)); }

console.log(`\n== 7. Sample: "Wanna ${'grab coffee'}?" to 8 NPCs ==`);
for (const n of npcs.slice(0, 8)) { const r = respond(n, 'hangout', base); console.log(`${n.name.padEnd(5)} [${n.pulse.presetId}, ${n.pulse.traits.join('/')}] -> ${r.outcome}/${r.tone}: ${r.text ?? '(no reply)'}`); }
console.log(failures ? `\n${failures} FAILURE(S)` : '\nAll checks passed');
if (failures) process.exit(1);
