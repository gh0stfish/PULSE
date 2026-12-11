# PULSE 2.1: a game-agnostic NPC brain

PULSE gives game NPCs personalities that drive **real decisions**, memories that last, emotions that rise and fade, structured
conversations, and the ability to contact the player on their own. It is plain JavaScript (ES modules), has **no dependencies**, needs **no AI
API**, and knows nothing about any particular game.

It plugs into **any game**:

* **JavaScript / TypeScript games** (browser, Electron, Phaser, PixiJS, three.js, Babylon, Node servers) import it directly.
* **Any other engine** (Godot, Unity, Unreal, GameMaker, Defold, Love2D, Python...) runs the bundled server and talks JSON over local HTTP
  or stdin/stdout. A ready-made Godot 4 client is included.
* **Any setting** (cozy town, fantasy RPG, sci-fi, superheroes...) supplies its own activities, dialogue, conversation threads, presets,
  traits and emotional events as a **content pack**. The core library is setting-neutral.
* **Any clock**: day length and time-of-day slots are configurable.

```
npm test                         # all suites + examples (Node 18+)
node examples/quickstart.mjs     # the whole API in ~40 lines
npm run example                  # "Maple Street", a tiny cozy-town game built on PULSE
npm run server -- --port 7777    # JSON server for non-JS engines
```

## The one rule

**PULSE decides; the game acts.** PULSE never touches a game's UI, economy, inventory, locations or jobs. It returns *decisions* and
*events* (plain objects such as `{ type: 'favour_granted', size: 'medium' }`) and the host game decides what those mean.
Time, availability and storage are all supplied by the host: PULSE never reads the real clock and never writes to disk.

## Five-minute tour

```js
import { Pulse } from './pulse-index.mjs';

const pulse = new Pulse({ seed: 'my-game' });
pulse.registerNpc({ id: 'ava', name: 'Ava', presetId: 'social_butterfly', relationship: 60 });

const reply = pulse.interact('ava', 'hangout', { now: 14, activity: 'coffee' });   // now = your clock, in game hours
// e.g. reply.outcome 'accept', reply.text "Yes! I'd love to grab coffee!", reply.events [{ type: 'plan_agreed', ... }]

pulse.recordEvent('ava', { type: 'gift', item: 'scarf', value: 'major' }, { now: 15 });   // she remembers, and feels it
const contacts = pulse.pollInitiations({ now: 40 });                                      // she may message you first
const save = pulse.exportState();                                                         // plain JSON; store it anywhere
```

Making it yours is one object:

```js
import { Pulse, definePack } from './pulse-index.mjs';

const myGame = definePack({
  id: 'my-rpg',
  activities: { dice: { tags: ['social'], risk: 30, social: 70, phrase: 'play dice at the tavern' } },
  stimuli: { dragon_sighting: { anxious: 26, stressed: 14 } },
  lines: { greet: { warm: { neutral: ['Well met, friend!'] } } },
});
const pulse = new Pulse({ seed: 'my-rpg', packs: [myGame], time: { hoursPerDay: 24 } });
```

**[INTEGRATING.md](INTEGRATING.md)** walks through integration for JS games and for other engines, writing packs, time, availability and
events. **[API.md](API.md)** is the full reference. **[MIGRATION.md](MIGRATION.md)** covers PULSE 1 data and the original Hyperton build.

## Architecture

```
                 ┌──────────────── pulse-sdk.mjs: class Pulse (the only thing most games import) ────────────────┐
                 │ registerNpc · interact · decide · start/chooseOption · recordEvent · tick · pollInitiations · save │
                 └──────┬──────────────────┬──────────────────┬─────────────────┬─────────────────┬──────────────┘
                        │                  │                  │                 │                 │
         pulse-conversation-manager  pulse-initiation    pulse-effects      pulse-state      pulse-bridge ── bin/pulse-server
         (threads, choices, remarks) (when/why NPCs      (the ONLY module   (NPC record,     (JSON in/out for
                        │             reach out)          that mutates NPCs) save/migration)  any engine)
                        └─────────┬────────┴─────────┬────────┘
                           pulse-decisions      pulse-styles
                                  │                  │
                   ┌──────────────┴───────┬──────────┘
            pulse-memory           pulse-emotions                 pulse-time (clock, slots)
                                  │
         pulse-content (per-instance content: core library + packs) ── packs/*.mjs, your own packs
                                  │
         pulse-engine · pulse-data · pulse-library · pulse-conversations(-extra)   ← PULSE 1 core, preserved
```

Dependencies only point downward; there are no cycles. Each layer can be used alone (for example `NpcMemory` or the emotion functions
need nothing else).

| Module | Responsibility |
|---|---|
| `pulse-engine.mjs`, `pulse-data.mjs`, `pulse-library.mjs` | PULSE 1: profiles (sliders, traits, presets), tone scoring, `respond()`, the reply library. |
| `pulse-conversations.mjs` | The core, setting-neutral conversation threads. |
| `pulse-conversations-extra.mjs` | Three threads for initiation (`miss_you`, `npc_apology`, `opportunity`) and extra initiation metadata. |
| `pulse-content.mjs` | Content packs: merges the core library with a game's own activities, threads, lines, presets, traits and stimuli, per `Pulse` instance. |
| `pulse-time.mjs` | The clock: day length, time-of-day slots, quiet hours. |
| `pulse-memory.mjs` | Typed memories with importance, strength, decay, relevance retrieval, promises, conflicts, topic cooldowns, facts. |
| `pulse-emotions.mjs` | Twelve emotions with intensity, per-emotion duration, transitions, personality-dependent expression, custom stimuli. |
| `pulse-decisions.mjs` | Personality + emotion + memory + relationship → probabilistic decisions. |
| `pulse-styles.mjs` | Compatibility layer between conversation **styles** and engine **tones / communication tendencies**. |
| `pulse-effects.mjs` | Turns outcomes and host-reported events into lasting memory, emotion, relationship and trust changes. |
| `pulse-conversation-manager.mjs` | Runs authored threads against a live NPC. |
| `pulse-initiation.mjs` | Decides when NPCs contact the player, with cooldowns, caps and scheduling rules. |
| `pulse-state.mjs` | The serialisable per-NPC record; migration of PULSE 1 NPCs and older saves. |
| `pulse-sdk.mjs` / `pulse-index.mjs` | The public interface (`Pulse`) and the package entry point. |
| `pulse-bridge.mjs`, `bin/pulse-server.mjs` | JSON request/response layer and a ready-made HTTP + stdio server. |
| `packs/hyperton.mjs` | The original build's setting content (heroes, villains, sparring, patrols), now an optional pack. |
| `examples/` | `quickstart.mjs`, `maple-street.mjs`, `fantasy-tavern-pack.mjs`, `godot/pulse_client.gd`. |

## Core concepts

**Personality is permanent; emotion is temporary; memory is history.** The personality profile (PULSE 1 format) is never modified by
emotion or memory. Decisions use a short-lived *effective* copy: earned trust blends into the trust slider, bad feelings shorten
patience, emotions shift communication. The stored profile is untouched.

**Tendencies, not rules.** Every decision is a probability or a weighted choice, clamped so nothing is ever certain. An introvert usually
declines a party but sometimes goes; a hothead usually confronts but sometimes backs down. A seeded daily "whim" keeps even extreme
personalities from becoming predictable. The same NPC, the same day and the same situation always give the same answer, so re-asking
cannot re-roll.

**Memory.** 13 kinds: conversation, topic, positive, negative, promise, promise kept/broken, gift, favour, shared experience, conflict,
apology, reconciliation. Each memory has an importance (trivial 10 … core 95) and a strength that decays lazily with game time; important
memories last longer and keep a floor, so a betrayal never fully fades while trivia disappears. Breaking a major promise is a *betrayal*
that costs far more trust than a forgotten minor promise; losing trust is always faster than earning it. Player facts are stored too.

**Emotions.** happy, sad, angry, anxious, excited, embarrassed, jealous, stressed, lonely, frustrated, calm, disappointed. Each has its own
half-life, decays toward a personality-specific baseline, pushes opposing emotions down and can spill into related ones. Personality
decides intensity, duration and how an emotion is *shown*: the same anger is an outburst for a hothead, masked and formal for a stoic,
withdrawn for a worrier. Games add their own emotional events (`dragon_sighting`, `lost_the_match`) as named stimuli in a pack or inline.

**Styles ⇄ tones.** Conversation options carry 11 *styles*; the engine speaks in 8 *tones*. The styles layer maps between them and scores
how an NPC *receives* a style from personality, communication habits, current emotion, relationship, trust and memory. A tease lands well
on a playful NPC and badly on a sensitive one; a joke lands worse on an angry NPC; pushiness is tolerated more from friends.

**Conversations.** Picks threads, renders each node in a tone that fits personality *and* mood, can mention a relevant memory ("thanks
again for the scarf"), evaluates choices, follows branches, applies consequences and returns events. All progress lives on the NPC record,
so a save in the middle of a conversation resumes exactly.

**Initiation.** Scores every thread with initiation metadata and multiplies in emotion, memory, circumstances and recent contact. A lonely
NPC misses the player; an angry one with a fresh argument confronts; an empathic one may apologise first; an ambitious one with an
opportunity (set by the host) calls about it.

## Safeguards against excessive or inappropriate behaviour

* Per-thread cooldowns; a minimum gap between any two messages from one NPC; a per-NPC daily cap (1-3) and a global daily cap.
* Unanswered messages: one nudge after a delay, then silence. After two ignored conversations an NPC stops reaching out until the player responds.
* Sleeping or busy NPCs, and quiet slots (night by default), never initiate. Thread metadata restricts topics to time slots.
* The player being recently in touch lowers the chance of a check-in.
* A topic discussed recently is unavailable for a window, independent of memory strength.
* Light chatter is blocked while the NPC is furious or holds a strong grievance.
* Conversations are capped at 24 steps; loops end neutrally.

## Determinism

All randomness comes from seeded generators keyed on the engine seed, NPC id, decision kind, situation and game day. The same state,
inputs, seed and packs give identical results, including after a save/load round trip. Hosts may pass `day` (their own calendar) or
`nonce` to control which "roll" is used. Nothing uses `Math.random` or the real clock.

## Design notes and honest limits

* **One player.** Memories and relationships are NPC-to-player. NPC-to-NPC relationships are not implemented.
* **English only.** The shipped dialogue is English. Packs can replace any line, so a translated pack is possible, but nothing is
  localised out of the box.
* **Intents are fixed.** The eight player intents (hangout, favour, greet, check_in, compliment, tease, apologise, ask_advice) are built in.
  Games describe anything else through conversation threads (which can carry any `emit` event) and `recordEvent`.
* **The server has no authentication.** It binds to `127.0.0.1` and is meant to run next to the game, not on a public network.
* **The Godot client is a thin, untested-in-CI script.** It only wraps HTTP calls; everything it calls is covered by the bridge tests.
* **Tuning.** Numbers (decay rates, thresholds, initiation rate) are chosen to produce plausible behaviour in the tests and examples, not
  calibrated against real players. Expect to tune `initiationRate` and `globalMaxPerDay` for your game's pacing.

## Tests

`npm test` runs the original PULSE 1 suite plus memory, emotions, decisions/styles/effects, conversation manager, initiation,
SDK/persistence/migration, content packs/clock/bridge/server, and documentation checks, then both examples. They cover personality-dependent
decisions (archetypes in identical scenarios, asserting behaviour genuinely differs without any outcome being impossible), emotional
transitions, conversation branching and repetition prevention, initiation caps and time slots on custom clocks, pack validation,
determinism, save/load, and compatibility with PULSE 1 profiles. With the Hyperton pack loaded, the engine reproduces the original
build's replies exactly (apart from one capitalisation fix: "Not then. Tomorrow works.").
