# Integrating PULSE into your game

PULSE is the *brain*; your game is the *body*. Your game owns the clock, the map, the UI, the economy and the save files. PULSE owns
what NPCs think, feel, remember, say and want, and tells your game about it through return values and **events**.

0. [Choose your depth](#0-choose-your-depth)
1. [Pick how your game talks to PULSE](#1-pick-how-your-game-talks-to-pulse)
2. [Feed it time](#2-feed-it-time)
3. [Register NPCs](#3-register-npcs)
4. [The game loop](#4-the-game-loop)
5. [Handle events](#5-handle-events)
6. [Make it fit your world: content packs](#6-make-it-fit-your-world-content-packs)
7. [Save and load](#7-save-and-load)
8. [Checklist](#8-checklist)

## 0. Choose your depth

PULSE scales with how much your NPCs need to do. Use only the layer your game needs; the others stay out of the way.

* **NPCs that fill the world** (a detective town, an open-world city): define your game's actions and call `react` / `reactAll` when the
  player does something. Use `lines: 0` to drive animations and AI, `lines: 1` for barks, `lines: 2-5` for the occasional comment.
  Keep reputation systems (town standing, faction rep, wanted levels) in your game and pass them in as `context`.
* **NPCs with relationships** (an RPG companion, a shopkeeper who remembers you): add `recordEvent` for gifts, promises and fights, and
  `interact` for invitations and favours.
* **NPCs you live with** (a life sim): add conversations, NPC-initiated messages and the time loop.

```js
// A world-filling game, the whole integration:
const pulse = new Pulse({ seed: 'my-game', packs: [myActions] });
for (const npc of townsfolk) pulse.registerNpc({ id: npc.id, presetId: npc.archetype });
function onPlayerAction(actionId, witnesses) {
  for (const r of pulse.reactAll(witnesses, actionId, { now: gameHours, lines: 1, context: (id) => ({ crowd: townStanding, selfStanding: standingOf(id) }) })) {
    playAnimation(r.npcId, r.behaviour);                // judge, laugh, flee, confront...
    if (r.lines.length) showBark(r.npcId, r.lines[0]);
  }
}
```

## 1. Pick how your game talks to PULSE

| Your game is... | Use |
|---|---|
| JavaScript or TypeScript (browser, Electron, Phaser, PixiJS, three.js, Node) | `import { Pulse } from './pulse-index.mjs'` directly. Copy the `pulse-*.mjs` files, `pulse-index.d.mts` (TypeScript types) and `packs/` if you want them into your project. |
| Godot | Run `bin/pulse-server.mjs` next to the game and use `examples/godot/pulse_client.gd` as an autoload. |
| Unity, Unreal, GameMaker, Defold, Love2D, Python, anything else | Run `bin/pulse-server.mjs` and send JSON over local HTTP (`POST /rpc`) or pipe JSON lines through `--stdio`. |

### The JSON protocol

Every SDK method is callable by name, with the same arguments as an array:

```json
{ "id": 7, "method": "interact", "args": ["ava", "hangout", { "now": 14, "activity": "coffee" }] }
```

The answer is `{ "id": 7, "ok": true, "result": { ... } }` or `{ "id": 7, "ok": false, "error": "Unknown NPC ava" }`. Send an array to
batch several calls in one round trip. `{ "method": "methods" }` lists everything callable; `{ "method": "ping" }` checks the connection.

```
node bin/pulse-server.mjs --port 7777 --seed my-game --pack ./my-pack.mjs     # HTTP on 127.0.0.1:7777
node bin/pulse-server.mjs --stdio --seed my-game                              # one JSON request per line on stdin
```

Options: `--port`, `--host` (default `127.0.0.1`), `--seed`, `--pack` (repeatable; a file path or a bundled pack name like `hyperton`),
`--hours-per-day`, `--load save.json`. The server keeps state in memory: call `exportState` and store the result with your own save system.
Ship Node with your game (or ask players to install it), and start the server as a child process when the game starts.

**Godot:**

```gdscript
var r = await Pulse.request("registerNpc", [{"id": "ava", "name": "Ava", "presetId": "social_butterfly"}])
var reply = await Pulse.request("interact", ["ava", "hangout", {"now": game_hours, "activity": "coffee"}])
if reply.ok:
    $Dialogue.text = reply.result.text
```

**Unity (C#)**, with any HTTP client:

```csharp
var body = "{\"id\":1,\"method\":\"interact\",\"args\":[\"ava\",\"greet\",{\"now\":14}]}";
using var req = new UnityWebRequest("http://127.0.0.1:7777/rpc", "POST");
req.uploadHandler = new UploadHandlerRaw(System.Text.Encoding.UTF8.GetBytes(body));
req.downloadHandler = new DownloadHandlerBuffer();
req.SetRequestHeader("Content-Type", "application/json");
yield return req.SendWebRequest();   // then parse req.downloadHandler.text
```

If you embed a JavaScript runtime instead of running a server, `createBridge(pulse).handleText(json)` gives you the same protocol with no
networking at all.

## 2. Feed it time

PULSE never reads the real clock. Every call takes `now`: a number of **game hours** since any starting point you like. It must never go
backwards. `day = floor(now / hoursPerDay) + 1`, unless you pass your own `day`.

Memories fade and emotions cool in game hours, so decide what an hour means in your game and stay consistent. If your days are not
24 hours long, or your "evening" starts at a different time, configure the clock:

```js
new Pulse({ time: {
  hoursPerDay: 20,
  slots: [{ id: 'morning', from: 4, to: 9 }, { id: 'afternoon', from: 9, to: 14 }, { id: 'evening', from: 14, to: 18 }],
  fallbackSlot: 'night',            // hours not covered by a slot
  quietSlots: ['night'],            // NPCs never message the player in these slots
} });
```

Keep the slot ids `morning`, `afternoon`, `evening`, `night` if you use the shipped conversation threads (they name those slots). You
can always pass `slot` or `hourOfDay` explicitly. `pulse.clockInfo({ now })` shows how PULSE reads a given time.

## 3. Register NPCs

```js
pulse.registerNpc({ id: 'ava', name: 'Ava', presetId: 'social_butterfly', relationship: 60 });   // from a preset
pulse.registerNpc({ id: 'npc_42' });                                                              // generated, stable from the id
pulse.registerNpc({ id: 'boss', personality: { assertiveness: 90, empathy: 20 }, traits: ['blunt', 'competitive'] });   // hand-authored
```

Presets: `social_butterfly, quiet_thinker, walking_commentary, gentle_giant, hustler, free_spirit, worrier, stoic_professional, hothead,
homebody_sweetheart` (plus any from your packs). Relationship is 0-100 with 50 neutral: map your own scale onto it, and either let
PULSE own it or set it with `setRelationship` whenever your game changes it.

## 4. The game loop

A typical frame of game *time* (not every rendered frame; once per game hour or per scene change is plenty):

```js
pulse.tickAll({ now });                                                         // loneliness grows, overdue promises expire
const contacts = pulse.pollInitiations({ now, availability: scheduleOf });     // NPCs who want to reach the player
for (const c of contacts) showMessage(c.npcId, c.preview.text);                // a text, a phone call, an NPC walking up: your choice
```

Availability is how your schedule system talks to PULSE: a string for everyone, a map `{ npcId: state }` or a function `(npc) => state`,
where state is `free | working | busy | sleeping`. Map your own states onto those four.

When the player does something:

| Player action | Call |
|---|---|
| Does something NPCs might see or hear about | `react(id, action, { now, lines, context })` or `reactAll(witnesses, ...)`, with `witnessed: false` for hearsay |
| Quick interaction (invite, ask a favour, greet, compliment, tease, apologise, ask advice) | `interact(id, intent, { now, ... })` |
| Opens a "talk about..." menu | `topics(id, { now })`, then `startConversation(id, { now, threadId })` |
| Picks a dialogue option | `chooseOption(id, optionId, { now })` until `ended` |
| Opens a message the NPC sent | `openInitiation(id, { now })` |
| Walks away mid-conversation | `endConversation(id, { now })` |
| Anything else that matters (gift, promise, fight, shared adventure) | `recordEvent(id, { type, ... }, { now })` |

And when the *game* needs to know what an NPC would do, without dialogue: `decide(id, 'risk' | 'disagreement' | 'pressure' | 'problem' |
'social_preference' | 'forgiveness', situation, { now })`.

## 5. Handle events

Everything PULSE wants your game to *do* comes back as an event. Events are returned from the call that caused them and also queued:

```js
for (const e of pulse.drainEvents()) {
  switch (e.type) {
    case 'plan_agreed':     calendar.add(e.npcId, e.activity, e.slot); break;     // you create the appointment
    case 'favour_granted':  quests.complete(e.npcId, e.size); break;              // you grant the favour
    case 'opportunity_accepted': jobs.unlock(e.detail); break;                    // e.detail = what you put in setCircumstances
    case 'promise_expired': ui.toast('You forgot your promise...'); break;
    case 'npc_initiated':   inbox.add(e.npcId, e.threadId); break;
  }
}
```

The full list is in [API.md](API.md#10-events-for-the-host-game). Circumstances let your game *cause* conversations:
`setCircumstances('theo', { hasOpportunity: { job: 'courier' } })` makes Theo likely to call about it; `badDay`, `goodNews` and
`needsFavour` work the same way. Clear them with `false`.

## 6. Make it fit your world: content packs

The core library is setting-neutral (coffee, walks, dinner, small talk, work, gossip). A **pack** is a plain object that adds, replaces or
removes content for one `Pulse` instance, without editing PULSE's files:

```js
import { definePack } from './pulse-index.mjs';

export default definePack({
  id: 'space-station',
  actions: {
    vented_airlock: { label: 'venting an airlock', tags: ['violence', 'daring'], morality: -70, severity: 80 },
    fixed_reactor:  { label: 'fixing the reactor', tags: ['hard_work'], morality: 50, severity: 60 },
  },
  reactionLinesByTag: { violence: { fearful: { neutral: ['Not the airlock, not the airlock...'] } } },
  activities: {
    zero_g:   { tags: ['active', 'adventure'], risk: 55, social: 40, phrase: 'float around in the zero-g lounge' },
    hydro:    { tags: ['outdoor', 'casual'], risk: 5, social: 45, phrase: 'walk through the hydroponics deck' },
  },
  removeActivities: ['hike', 'rooftop'],                        // also removes dialogue options that propose them
  stimuli: { hull_breach_alarm: { anxious: 30, stressed: 20 } }, // pulse.recordEvent(id, { type: 'hull_breach_alarm' }, { now })
  lines: { greet: { warm: { neutral: ['Hey! Good to see a friendly face on this rock.'] } } },
  timePhrases: { tonight: ['after shift change'] },
  presets: [{ id: 'grizzled_engineer', sliders: { discipline: 85, patience: 30, humour: 60 }, traits: ['blunt', 'work_focused'] }],
  traits: { claustrophobic: { category: 'Emotional', leans: { confidence: -.3 }, toneBoost: { shy: 8 } } },
  threads: [ /* conversation threads, same format as pulse-conversations.mjs */ ],
  threadPatches: { weekend_plans: { chain: { good: ['station_gossip'] } } },
  sharedNodes: { /* e.g. replace _make_plans so players propose your activities */ },
});
```

Use it with `new Pulse({ packs: [spaceStation] })`; several packs apply in order. `definePack` validates the pack and names the problem
if something is wrong (unknown emotion, missing phrase...), and `new Pulse` refuses broken conversation threads up front. A complete
example is [`examples/fantasy-tavern-pack.mjs`](examples/fantasy-tavern-pack.mjs); the original Hyperton setting is
[`packs/hyperton.mjs`](packs/hyperton.mjs). `pulse.describeContent()` lists what an instance has loaded.

Writing threads: each thread has `id`, `category`, `entry: { npc?, player? }` and `nodes`. A node has `say` (lines per tone; `neutral`
required) and `options`, or `end: true` with a `result`. Options have a `style` (one of the 11 in `pulse-styles.mjs`), and `next` is a node
id, or `{ good, neutral, bad }` by reaction, or for `intent` options `{ accept, decline, ..., default }`. Add `initiate` metadata to let NPCs
start the thread themselves, and `emit: { type: 'your_event' }` on a node or option to send your game an event. Shared nodes
(`_end_good`, `_make_plans`, ...) are available in every thread. Run `validateThreads(threads, sharedNodes, content)` while writing.

## 7. Save and load

```js
const save = pulse.exportState();                 // plain JSON-safe data
const pulse2 = new Pulse({ seed: 'my-game', packs: [myPack] });
pulse2.importState(save);
```

Store the result wherever your game stores saves. Construct the new instance with the same seed and packs; loading a save made with a
pack you did not load is refused with a clear message. Conversations in progress, pending messages and undelivered events are all saved.

## 8. Checklist

- [ ] `now` is passed on every call, in game hours, and never goes backwards.
- [ ] Your relationship scale is mapped onto 0-100 (50 neutral).
- [ ] Your schedule is mapped onto `free | working | busy | sleeping` for `pollInitiations`.
- [ ] Every event type your game cares about is handled; the rest are safely ignored.
- [ ] You call `tickAll` and `pollInitiations` as game time passes.
- [ ] Your content pack replaces anything that does not fit your setting, and `validateThreads` reports no errors.
- [ ] Saves store `exportState()` and the new instance uses the same seed and packs.
- [ ] `initiationRate` and `globalMaxPerDay` are tuned to your pacing.
