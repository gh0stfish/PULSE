// PULSE in about 40 lines. Run: node examples/quickstart.mjs
import { Pulse } from '../pulse-index.mjs';

const pulse = new Pulse({ seed: 'quickstart' });                       // same seed + same inputs = same behaviour
pulse.registerNpc({ id: 'ava', name: 'Ava', presetId: 'social_butterfly', relationship: 60 });
pulse.registerNpc({ id: 'joe', name: 'Joe', presetId: 'hothead' });

let now = 14;                                                            // your game's clock, in game hours

// 1. The player asks something. PULSE decides; the game acts on the events.
const reply = pulse.interact('ava', 'hangout', { now, activity: 'coffee' });
console.log(`Ava (${reply.outcome}): ${reply.text}`);
for (const e of reply.events) console.log('  game event ->', e.type, e.activity ?? '');

// 2. Tell PULSE what happened in your game. It remembers and feels.
pulse.recordEvent('joe', { type: 'argument', topic: 'the fence', severity: 'major' }, { now });
console.log('Joe feels:', pulse.getEmotion('joe', { now }).label);

// 3. A structured conversation.
let view = pulse.startConversation('ava', { now, threadId: 'rough_day' });
console.log(`\nYou: ${view.playerLine}\nAva: ${view.npcText}`);
while (view && !view.ended) {
  const pick = view.options[0];                                          // a real game shows these to the player
  console.log(`You: ${pick.text}  [${pick.style}]`);
  const step = pulse.chooseOption('ava', pick.id, { now });
  if (step.ended) { console.log(`Ava: ${step.closingText ?? ''}\n(conversation ${step.result})`); break; }
  view = step.view; console.log(`Ava: ${view.npcText}`);
}

// 4. Let time pass. NPCs may reach out on their own.
for (now = 15; now < 15 + 72; now++) {
  pulse.tickAll({ now });
  for (const c of pulse.pollInitiations({ now })) console.log(`\n[hour ${now}] ${c.npcId} messages you: "${c.preview?.text}"  (${c.threadId})`);
}

// 5. Save anywhere, load later.
const save = JSON.stringify(pulse.exportState());
const again = new Pulse({ seed: 'quickstart' }); again.importState(JSON.parse(save));
console.log(`\nSaved ${save.length} bytes; reloaded NPCs: ${again.npcIds().join(', ')}`);
