// PULSE SDK: the one class a game talks to.
//
//   const pulse = new Pulse({ seed: 'my-game', packs: [myGamePack], time: { hoursPerDay: 24 } });
//   pulse.registerNpc({ id: 'ava', name: 'Ava' });                       // create (or adopt an existing PULSE 1 profile)
//   pulse.react('ava', 'stole_bread', { now, lines: 1 });                // -> how Ava reacts to something the player did (your game's actions)
//   pulse.interact('ava', 'hangout', { now, activity: 'coffee' });       // -> reply + events; PULSE remembers and feels
//   pulse.startConversation('ava', { now, threadId: 'rough_day' });      // -> node view; then chooseOption(...)
//   pulse.pollInitiations({ now, availability });                        // -> NPC-initiated contacts
//   const saved = pulse.exportState();  pulse.importState(saved);        // storage-independent save/load
//
// PULSE never touches the game: everything it wants the game to DO comes back as `events` (plain objects). `drainEvents()` returns
// everything not yet collected. All time is the host's `now` (game hours). All randomness is seeded. Every return value is plain,
// JSON-safe data, so the same API works over the JSON bridge (pulse-bridge.mjs) from any engine.

import { generateProfile, migrateProfile, validateLibrary, playerOptions, renderPlayerOption } from './pulse-engine.mjs';
import { createNpcState, serializeNpc, restoreNpc, STATE_VERSION } from './pulse-state.mjs';
import { EMOTIONS, stimulate, emotionValues, describe, moodOf, absence } from './pulse-emotions.mjs';
import { ConversationManager, buildThreadLibrary, validateThreads } from './pulse-conversation-manager.mjs';
import { InitiationPlanner } from './pulse-initiation.mjs';
import { decideInvitation, decideRequest, reactSocial, decideForgiveness, decideRisk, decideSocialPreference, decideDisagreement, decidePressure, decideProblem, speak, gather } from './pulse-decisions.mjs';
import { applyInteraction, applyApology, applyGameEvent, shiftRelationship, feel } from './pulse-effects.mjs';
import { createContent, resolveStimulus, describeContent } from './pulse-content.mjs';
import { makeClock } from './pulse-time.mjs';
import { evaluateReaction, opinionOf, attitudeToward, conformity } from './pulse-reactions.mjs';
import { applyReaction } from './pulse-effects.mjs';
import { observeEvent, informNpc, ensureBeliefState, viewBelief } from './pulse-observe.mjs';
import { normTriple, clashes } from './pulse-beliefs.mjs';
import { normPerson } from './pulse-state.mjs';
import { defineWorld, DEFAULT_WORLD, checkAction, fallbackAction, maskActions, checkLine, gateLine, describeWorld, excludedByRules } from './pulse-world.mjs';

export const PULSE_VERSION = '2.1.0';
const SOCIAL_INTENTS = ['greet', 'check_in', 'compliment', 'tease', 'ask_advice'];
const DECISIONS = { risk: decideRisk, social_preference: decideSocialPreference, disagreement: decideDisagreement, pressure: decidePressure, problem: decideProblem, forgiveness: decideForgiveness };
const json = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));

export class Pulse {
  // options: { seed, packs?, content?, time?: { hoursPerDay, slots, fallbackSlot, quietSlots }, threads?, excludeThreads?, excludeCategories?,
  //            globalMaxPerDay?, initiationRate?, unansweredLimit?, nudgeAfterHours?, endHooks?, world? }
  constructor(options = {}) {
    this.seed = options.seed ?? 'pulse';
    this.content = options.content ?? createContent(options.packs ?? []);
    if (options.threads) this.content = { ...this.content, threads: options.threads };
    this.clock = makeClock(options.time ?? {});
    this.npcs = new Map(); this.events = []; this.eventSeq = 0;
    this._exclude = { threads: options.excludeThreads ?? [], categories: options.excludeCategories ?? [] };   // the host's own exclusions
    this.conversations = new ConversationManager({ content: this.content, seed: this.seed, excludeThreads: options.excludeThreads, excludeCategories: options.excludeCategories, endHooks: options.endHooks });
    this.initiation = new InitiationPlanner({ content: this.content, clock: this.clock, seed: this.seed, globalMaxPerDay: options.globalMaxPerDay, rate: options.initiationRate,
      unansweredLimit: options.unansweredLimit, nudgeAfterHours: options.nudgeAfterHours, excludeThreads: options.excludeThreads, excludeCategories: options.excludeCategories });
    const errs = validateThreads(this.content.threads, this.content.sharedNodes, this.content).errors;
    if (errs.length) throw new Error('PULSE content has broken threads:\n  ' + errs.slice(0, 10).join('\n  '));
    this.setWorld(options.world ?? DEFAULT_WORLD);
  }

  // ---------- 0. world card and rules (PULSE 3.0) ----------
  // card: { id?, genre?, setting?, era?, tone?, description?, words?: { slot: [words] }, rules?: {...}, actionDefs?, moves? } (see pulse-world.mjs).
  // Send it once per game. The rules are a hard mask on what NPCs do and say, checked before anything goes out.
  // A world whose rules some NPC already breaks (canLie: false while an NPC lies about a locked fact) is refused, and nothing changes.
  setWorld(card) {
    const w = defineWorld(card ?? {}), bad = lieConflicts(w, this.npcs?.values() ?? []);
    if (bad.length) throw new Error(`setWorld: ${bad.join('; ')}`);
    return this._applyWorld(w);
  }
  _applyWorld(w) {
    this._world = w;
    // Every NPC line from a conversation passes the line rules on its way out.
    this.conversations.lineGate = this._world === DEFAULT_WORLD ? null : (text, meta) => gateLine(this._world, text, meta).text;
    // Threads the rules rule out are not offered at all (not run on fallback lines), on top of the host's own exclusions.
    const ex = excludedByRules(this._world);
    for (const part of [this.conversations, this.initiation]) {
      part.excludeThreads = new Set([...this._exclude.threads, ...ex.threads]); part.excludeCategories = new Set([...this._exclude.categories, ...ex.categories]);
    }
    return this.getWorld();
  }
  getWorld() { return describeWorld(this._world); }
  // action: an NPC action id ('tell', 'seek', ...) or { type, target? }; opts: { target? } ('player' or an NPC id). -> { ok, action, target, rule?, reason? }
  checkAction(action, opts = {}) { return checkAction(this._world, action, opts); }
  // opts: { target?, candidates? }. -> { allowed: [ids], blocked: [{ action, rule, reason }] }
  allowedActions(opts = {}) { return maskActions(this._world, opts.candidates, opts); }
  // line: a string or { text, tags?, move?, facts? }; opts: { speaker? } (an NPC id). -> { ok, rule?, reason?, match? }
  // With a speaker, the facts the line states are checked against what that NPC holds too: its secrets are never said, and a fact
  // that contradicts its locked story facts is a lie, which needs canLie.
  checkLine(line, opts = {}) {
    const c = checkLine(this._world, line);
    if (!c.ok || opts?.speaker == null) return c;
    return this._speakerFacts(this._npc(opts.speaker), (typeof line === 'object' && line?.facts) || []);
  }
  _speakerFacts(npc, facts) {
    if (!Array.isArray(facts)) throw new Error('checkLine: facts must be a list of { subject, relation, object?, negated? }');
    const rel = this._world.relations;
    for (const f of facts) {
      const t = normTriple(f), said = [t.subject, t.negated ? 'not' : null, t.relation, t.object].filter(Boolean).join(' ');
      const held = npc.beliefs?.all() ?? [];
      const secret = held.find(b => b.secret && !b.isLie && b.subject === t.subject && b.relation === t.relation && b.object === t.object && b.negated === t.negated);
      if (secret) return { ok: false, rule: 'secret', match: secret.id, reason: `${npc.id} keeps "${said}" secret` };
      const locked = held.find(b => b.locked && clashes(t, b, rel));
      if (locked && !this._world.rules.canLie) return { ok: false, rule: 'canLie', match: locked.id, reason: `"${said}" contradicts a locked story fact ${npc.id} knows, and the world's rules say canLie: false` };
    }
    return { ok: true };
  }
  _gate(text, blocked, what, meta) { const g = gateLine(this._world, text, meta); if (g.blocked) blocked.push({ what, ...g.blocked }); return g.text; }

  // ---------- 1/2. profiles and state ----------
  // spec: { id, name?, pulse? (existing PULSE profile), seed?, presetId?, personality?, traits?, communication?, relationship?, trust?, now?, flags?, circumstances? }
  registerNpc(spec) {
    if (this.npcs.has(String(spec?.id))) throw new Error(`NPC ${spec.id} is already registered`);
    const npc = createNpcState(spec, { content: this.content });
    if (spec.beliefs != null) {   // backstory beliefs, checked against the rules before the NPC exists
      if (!Array.isArray(spec.beliefs)) throw new Error(`NPC ${npc.id}: beliefs must be a list of { subject, relation, object, ... }`);
      for (const b of spec.beliefs) this._believe(npc, b, spec.now ?? 0);
    }
    this.npcs.set(npc.id, npc); return this.getNpc(npc.id);
  }
  removeNpc(id) { this._npc(id); this.npcs.delete(id); return true; }
  hasNpc(id) { return this.npcs.has(id); }
  npcIds() { return [...this.npcs.keys()]; }
  _npc(id) { const n = this.npcs.get(id); if (!n) throw new Error(`Unknown NPC ${id}`); return n; }
  // Read-only snapshot (a copy): profile, relationship, flags... Memories are available through recall().
  getNpc(id) { const n = this._npc(id); const { memory, beliefs, ...rest } = serializeNpc(n); return { ...rest, memoryCount: n.memory.all().length, ...(beliefs ? { beliefCount: n.beliefs.size } : {}) }; }
  // Host-owned values: set the relationship the way your game tracks it (PULSE then builds on it).
  setRelationship(id, value, trust) { const n = this._npc(id); n.relationship.value = Math.max(0, Math.min(100, value)); if (trust != null) n.relationship.trust = Math.max(0, Math.min(100, trust)); return { ...n.relationship }; }
  setCircumstances(id, flags) { const c = this._npc(id).circumstances; for (const [k, v] of Object.entries(flags)) { if (v === false || v == null) delete c[k]; else c[k] = v; } return { ...c }; }
  setFlags(id, flags) { Object.assign(this._npc(id).flags, flags); return { ...this._npc(id).flags }; }
  _env(opts = {}) {
    if (typeof opts?.now !== 'number' || !Number.isFinite(opts.now)) throw new Error('`now` (game hours, a number) is required');
    const env = { availabilityState: 'free', ...opts, content: this.content };
    env.day ??= this.clock.dayOf(env.now);
    env.slot ??= this.clock.slotOf(env.hourOfDay ?? this.clock.hourOf(env.now));
    return env;
  }
  _denv(env) { return { now: env.now, seed: this.seed, availability: env.availability, day: env.day, nonce: env.nonce, content: this.content }; }
  _emit(evts) { this.events.push(...evts); return evts; }
  drainEvents() { const e = this.events; this.events = []; return e; }

  // ---------- time and content ----------
  clockInfo(opts) { const env = this._env(opts); return { now: env.now, day: env.day, hour: this.clock.hourOf(env.now), slot: env.slot, quiet: this.clock.isQuiet(env.slot), hoursPerDay: this.clock.hoursPerDay }; }
  describeContent() { return describeContent(this.content); }
  playerOptions() { return playerOptions(this.content); }
  playerLine(intent, context = {}) { return renderPlayerOption(intent, { ...context, content: this.content }); }

  // ---------- reactions: how NPCs respond to what the player DOES ----------
  // action: an action id from your pack, or { type, label?, tags?, morality?, severity?, victim?, beneficiary? }
  // opts: { now, lines? (0-5, default 1), context? ({ crowd, selfStanding, victimRelation, danger } or (npcId) => {...}),
  //         witnessed? (default true), apply? (default true; false = preview), force?, playerName?, victimName?, nonce? }
  react(id, action, opts) {
    const npc = this._npc(id), env = this._env(opts);
    const ctx = typeof opts.context === 'function' ? opts.context(id) : (opts.context?.[id] && typeof opts.context[id] === 'object' && !('crowd' in opts.context) ? opts.context[id] : opts.context);
    const r = evaluateReaction(npc, action, { ...opts, now: env.now, context: ctx ?? {} }, { content: this.content, seed: this.seed });
    if (r.followUp && !this.conversations.eligibility(npc, r.followUp, env, 'npc').ok) r.followUp = null;
    // The rules mask: a behaviour the world forbids is not carried out, and unprompted remarks need canRemark.
    const blocked = [], act = checkAction(this._world, r.behaviour, { target: 'player' });
    if (!act.ok) { const instead = fallbackAction(this._world, r.behaviour, { target: 'player' }); blocked.push({ what: 'behaviour', value: r.behaviour, replacedBy: instead, rule: act.rule, reason: act.reason }); r.behaviour = instead; }
    if (r.lines.length && !this._world.rules.canRemark) { blocked.push({ what: 'lines', rule: 'canRemark', reason: 'NPCs may not speak to the player unprompted' }); r.lines = []; r.speaks = false; r.tone = null; }
    const said = act.ok ? r.behaviour : blocked[0].value;   // the line's move follows what the NPC meant to do
    const meta = { move: said === 'confront' ? 'confront' : said === 'thank' ? 'thank' : 'remark', tags: [r.tone && `tone:${r.tone}`, `reaction:${r.reaction}`].filter(Boolean) };
    r.lines = r.lines.map(l => this._gate(l, blocked, 'line', meta));
    if (r.followUp && !this._world.rules.canStartConversations) { blocked.push({ what: 'followUp', value: r.followUp, rule: 'canStartConversations', reason: 'NPCs may not start conversations with the player' }); r.followUp = null; }
    let effects = null;
    if (opts.apply !== false) {
      effects = applyReaction(npc, r, env.now);
      if (['confront', 'report', 'flee', 'thank'].includes(r.behaviour)) this._emit([{ type: 'npc_reaction', npcId: id, at: env.now, action: r.action, reaction: r.reaction, behaviour: r.behaviour, intensity: r.intensity, followUp: r.followUp }]);
    }
    return json({ ...r, effects: effects && { relationship: effects.relationshipDelta, trust: effects.trustDelta, emotions: effects.emotionChanges }, applied: !!effects, ...(blocked.length ? { blocked } : {}) });
  }
  // Several NPCs react to the same act (witnesses, a crowd, a whole town). ids: array of NPC ids, or 'all'.
  // `context` may be a function (npcId) => context, or a map { npcId: context }, so each NPC can have its own standing.
  reactAll(ids, action, opts) { return (ids === 'all' ? this.npcIds() : ids).map(id => this.react(id, action, opts)); }
  // How an NPC sees the player overall: { value 0-100, label hostile|cold|neutral|friendly|devoted, trust, sentiment, grievance, warmth }.
  opinionOf(id, opts) { return opinionOf(this._npc(id), this._env(opts).now); }
  // Per-NPC attitude overrides for action tags (-100..100), on top of what their personality implies. null removes one.
  setAttitudes(id, map) { const a = this._npc(id).attitudes; for (const [k, v] of Object.entries(map)) { if (v == null) delete a[k]; else a[k] = Math.max(-100, Math.min(100, v)); } return { ...a }; }
  // What this NPC thinks of each tag right now, and how much they follow the crowd (-1 contrarian .. 1 conformist).
  attitudes(id) { const npc = this._npc(id); return { conformity: Math.round(conformity(npc) * 100) / 100, tags: Object.fromEntries(Object.keys(this.content.tagAttitudes).concat(Object.keys(npc.attitudes)).map(t => [t, Math.round(attitudeToward(npc, t, this.content))])) }; }

  // ---------- 3. interactions ----------
  // intent: hangout | favour | greet | check_in | compliment | tease | ask_advice | apologise
  // opts: { now, activity?, size?, severity?, sincerity?, availability?, availabilityState?, day?, relationship? (host override) }
  interact(id, intent, opts) {
    const npc = this._npc(id), env = this._env(opts), denv = this._denv(env);
    if (typeof opts.relationship === 'number') npc.relationship.value = Math.max(0, Math.min(100, opts.relationship));
    this.initiation.markAnswered(npc);
    let closed = null;
    if (npc.conversation.active) { closed = this.conversations.abandon(npc, env); if (closed.ok) this._emit(closed.events); }   // a fresh direct interaction closes any open chat
    let result, effects, events = [];
    if (intent === 'hangout') result = decideInvitation(npc, { activity: opts.activity, availability: opts.availability }, denv);
    else if (intent === 'favour') result = decideRequest(npc, { size: opts.size ?? 'small', availability: opts.availability }, denv);
    else if (SOCIAL_INTENTS.includes(intent)) result = reactSocial(npc, intent, { availability: opts.availability }, denv);
    else if (intent === 'apologise') {
      const f = decideForgiveness(npc, { severity: opts.severity ?? 50, sincerity: opts.sincerity ?? 60, hoursSince: opts.hoursSince ?? 12, key: 'apology' }, denv);
      const outcome = { forgive: 'warm', partial: 'neutral', withhold: 'cold' }[f.choice];
      const line = speak(npc, 'apologise', outcome, {}, denv);
      result = { ...line, forgiveness: f }; effects = applyApology(npc, f.choice, opts.sincerity ?? 60, env.now);
    } else throw new Error(`Unknown intent ${intent}. Known: hangout, favour, ${SOCIAL_INTENTS.join(', ')}, apologise`);
    if (!effects) effects = applyInteraction(npc, intent, result, env.now);
    if (result.outcome === 'accept' && intent === 'hangout') events.push({ type: 'plan_agreed', npcId: id, at: env.now, activity: opts.activity ?? null, slot: opts.availability?.suggestedSlot ?? null });
    if (result.outcome === 'accept' && intent === 'favour') events.push({ type: 'favour_granted', npcId: id, at: env.now, size: opts.size ?? 'small' });
    if (result.outcome === 'counter' && result.altActivity) events.push({ type: 'activity_suggested', npcId: id, at: env.now, activity: result.altActivity });
    if (result.forgiveness?.choice === 'forgive') events.push({ type: 'apology_accepted', npcId: id, at: env.now });
    if (effects.reconciled) events.push({ type: 'conflict_resolved', npcId: id, at: env.now });
    this._emit(events);
    const blocked = []; if (result.text != null) result.text = this._gate(result.text, blocked, 'line', { move: intent === 'greet' ? 'greet' : 'answer', tags: [result.tone && `tone:${result.tone}`, `intent:${intent}`].filter(Boolean) });
    return json({ npcId: id, intent, outcome: result.outcome, tone: result.tone ?? null, text: result.text ?? null, altActivity: result.altActivity ?? null, ...(blocked.length ? { blocked } : {}),
      explanation: { score: result.debug?.score ?? null, gates: result.debug?.gates ?? [], bias: result.bias ?? null, forgiveness: result.forgiveness ?? null },
      effects: { relationship: Math.round(effects.relationshipDelta * 10) / 10, trust: effects.trustDelta, emotions: effects.emotionChanges },
      relationship: { ...npc.relationship }, emotion: describe(npc.emotions, npc.profile, env.now), events, closedConversation: closed?.ok ? closed.threadId : null });
  }

  // ---------- 4. decisions without dialogue ----------
  // kind: risk | social_preference | disagreement | pressure | problem | forgiveness (+ invitation | request via interact)
  decide(id, kind, situation = {}, opts) {
    const npc = this._npc(id), env = this._env(opts), fn = DECISIONS[kind]; if (!fn) throw new Error(`Unknown decision kind ${kind}. Known: ${Object.keys(DECISIONS).join(', ')}`);
    return json(fn(npc, situation, this._denv(env)));
  }

  // ---------- 5. conversations ----------
  topics(id, opts) { return this.conversations.topics(this._npc(id), this._env(opts)); }
  // opts: { now, threadId?, initiator? ('player' | 'npc'), availabilityState?, slot? }. Without threadId PULSE picks a fitting thread.
  startConversation(id, opts) {
    const npc = this._npc(id), env = this._env(opts);
    if ((opts.initiator ?? 'player') === 'npc' && !this._world.rules.canStartConversations) return { ok: false, reason: 'rule:canStartConversations' };
    this.initiation.markAnswered(npc);
    let threadId = opts.threadId;
    if (!threadId) { const ok = this.conversations.topics(npc, env).filter(t => t.ok); if (!ok.length) return { ok: false, reason: 'no_suitable_topic' }; threadId = ok[hash(`${this.seed}|${id}|${env.now}`) % ok.length].threadId; }
    return json(this.conversations.start(npc, threadId, env, { initiator: opts.initiator ?? 'player', fromInitiation: !!opts.fromInitiation }));
  }
  currentConversation(id) { return json(this._npc(id).conversation.active); }
  getConversationView(id, opts) { return json(this.conversations.render(this._npc(id), this._env(opts))); }
  chooseOption(id, optionId, opts) { const r = this.conversations.choose(this._npc(id), optionId, this._env(opts)); if (r.ok) this._emit(r.events); return json(r); }
  endConversation(id, opts) { const r = this.conversations.abandon(this._npc(id), this._env(opts)); if (r.ok) this._emit(r.events); return json(r); }

  // ---------- 6. emotions ----------
  // stimulus: { type, magnitude, effects? }. type is a built-in stimulus or one from a content pack; `effects` defines one inline.
  updateEmotion(id, stimulus, opts) { const npc = this._npc(id), env = this._env(opts); const r = stimulate(npc.emotions, npc.profile, resolveStimulus(this.content, stimulus), env.now); return { changes: r.changes, state: this.getEmotion(id, env) }; }
  getEmotion(id, opts) { const npc = this._npc(id), now = this._env(opts).now; return { values: emotionValues(npc.emotions, npc.profile, now), mood: moodOf(npc.emotions, npc.profile, now), ...describe(npc.emotions, npc.profile, now) }; }
  // Report a gameplay happening (gift, favour_done, promise_made/kept/broken, argument, apology, reconciliation, shared_activity, insult, ignored,
  // jealousy_trigger, good_news, bad_news, rest, learn_fact, custom, or a custom stimulus name from a pack).
  recordEvent(id, event, opts) {
    const npc = this._npc(id), env = this._env(opts), r = applyGameEvent(npc, event, env.now, { stimuli: this.content.stimuli });
    return json({ ...r, state: { relationship: { ...npc.relationship }, emotion: describe(npc.emotions, npc.profile, env.now) } });
  }
  // Call as game time passes: grows loneliness while the player is away and auto-breaks overdue promises. Cheap; safe to call often.
  tick(id, opts) {
    const npc = this._npc(id), env = this._env(opts), out = { brokenPromises: [] };
    if (npc.contact.lastAt != null) absence(npc.emotions, npc.profile, env.now - npc.contact.lastAt, env.now);
    for (const m of npc.memory.sweepPromises(env.now, opts.graceHours ?? 12)) {
      out.brokenPromises.push(m.id); this._emit([{ type: 'promise_expired', npcId: id, at: env.now, promiseId: m.data.promiseId }]);
      if (m.data.by === 'player') { shiftRelationship(npc, -m.importance / 18); feel(npc, 'promise_broken', m.importance * 0.6, env.now); }
    }
    return out;
  }
  tickAll(opts) { return Object.fromEntries(this.npcIds().map(id => [id, this.tick(id, opts)])); }

  // ---------- 7. initiation ----------
  // opts: { now, slot?, hourOfDay?, availability?, elapsedHours?, recentMessages? }. Returns [{ npcId, threadId, kind, slot, preview: {text,tone}, reasons, ... }]
  pollInitiations(opts) {
    const env = this._env(opts);
    if (!this._world.rules.canStartConversations) return [];   // the world's rules say NPCs never reach out first
    const npcs = [...this.npcs.values()], list = this.initiation.poll(npcs, env);
    for (const i of list) { const npc = this.npcs.get(i.npcId); i.preview = this.conversations.preview(npc, i.threadId, env); this._emit([{ type: 'npc_initiated', npcId: i.npcId, at: env.now, threadId: i.threadId, kind: i.kind }]); }
    return json(list);
  }
  // Ask one NPC without committing anything (for debugging and tooling): would they reach out now, and which threads are blocked and why?
  inspectInitiation(id, opts) {
    const npc = this._npc(id), env = this._env(opts), c = this.initiation.candidates(npc, env);
    return json({ limits: this.initiation.limits(npc), state: this.initiation.stateOf(npc, env), slot: env.slot, candidates: c.candidates, blocked: c.blocked,
      ...(this._world.rules.canStartConversations ? {} : { rule: 'canStartConversations' }) });   // the world's rules stop every candidate
  }
  // The player opened an NPC-initiated message: start that conversation (the NPC speaks first).
  openInitiation(id, opts) {
    const npc = this._npc(id), p = npc.initiation.pending, threadId = opts.threadId ?? p?.threadId;
    if (!threadId) return { ok: false, reason: 'nothing_pending' };
    return this.startConversation(id, { ...opts, threadId, initiator: 'npc', fromInitiation: true });
  }
  pendingInitiation(id) { return json(this._npc(id).initiation.pending); }

  // ---------- 15. beliefs and observe() (PULSE 3.0) ----------
  // Something happened in the game. event: { text?, facts?: { actor, act, target?, object?, place?, tags?, salience?, importance? },
  //   witnesses: [npcId | { id, distance?, sure?, strength? }] }. opts: { now }. Each witness may notice it, remembers it and updates beliefs.
  //   event.id (optional, your own id for the event): sending the same event again does not teach anyone twice.
  observe(event, opts) {
    const env = this._env(opts), id = eventIdOf(event?.id, 'observe');
    const r = observeEvent(event, { now: env.now, seed: this.seed, world: this._world, eventId: id ?? 'e' + (this.eventSeq + 1), npcs: this.npcs });
    if (!id) this.eventSeq++; return json(r);
  }
  // Someone tells an NPC something. fact: { from (NPC id or 'player'), subject, relation, object?, negated?, tags?, strength?, source? }
  //   fact.id (optional): as observe's event id. A teller who is an NPC must be allowed to say it: the 'tell' action, the world's
  //   forbidFacts, its own secrets and canLie are checked first; refused -> { ok: false, rule, reason } and the listener learns nothing.
  //   source: 'system' (and no `from`) is the game itself, for scripted events: weight 1, and no NPC's rules apply (locked facts still hold).
  //   A claim whose origins the listener has already counted is a repeat (change 'repeated') and moves nothing.
  inform(id, fact, opts) {
    const npc = this._npc(id), env = this._env(opts);
    const { id: own, ...rest } = fact && typeof fact === 'object' ? fact : { id: undefined };
    const eventId = eventIdOf(own, 'inform');
    if (rest.source === 'system' && rest.from != null) throw new Error("inform: source 'system' is the game itself and takes no `from` (an NPC or the player telling is not the system)");
    if (rest.from && rest.from !== 'player' && !this.npcs.has(rest.from)) throw new Error(`inform: unknown teller ${rest.from}`);
    if (eventId && hasEpisode(npc, eventId)) return { ok: true, eventId, npcId: id, from: rest.from, duplicate: true };
    let origins;
    if (rest.from && rest.from !== 'player' && rest.subject != null && rest.relation != null) {
      const teller = this.npcs.get(rest.from), fact3 = { subject: rest.subject, relation: rest.relation, object: rest.object, negated: rest.negated };
      let c = checkAction(this._world, 'tell', { target: id });
      if (c.ok) c = checkLine(this._world, { facts: [fact3] });
      if (c.ok) c = this._speakerFacts(teller, [fact3]);
      if (!c.ok) return { ok: false, npcId: id, from: rest.from, rule: c.rule, reason: c.reason };
      // What the teller's word rests on: the origins of its own belief (its sightings, who told it), or just itself.
      const held = teller.beliefs?.find(fact3);
      origins = held?.origins?.length ? [...held.origins] : [rest.from];
    }
    const r = informNpc(npc, fact == null || typeof fact !== 'object' ? fact : rest, { now: env.now, world: this._world, eventId: eventId ?? 'e' + (this.eventSeq + 1), origins });
    if (!eventId) this.eventSeq++; return json({ ok: true, ...r });
  }
  // Put a belief in directly: backstory, a story fact (locked), or a cover story (isLie). spec: { subject, relation, object?, negated?,
  //   confidence? (0-1, default 1), locked?, isLie?, secret?, tags? }. A locked fact cannot be unlocked or contradicted here: give a
  //   contradicting cover story as isLie (canLie decides whether that is allowed).
  believe(id, spec, opts = {}) { const npc = this._npc(id); return json(viewBelief(this._believe(npc, spec, opts.now ?? 0))); }
  _believe(npc, spec, now) {
    ensureBeliefState(npc);
    if (!spec || typeof spec !== 'object') throw new Error('believe: expected { subject, relation, object, ... }');
    for (const k of Object.keys(spec)) if (!['subject', 'relation', 'object', 'negated', 'confidence', 'locked', 'isLie', 'secret', 'tags'].includes(k)) throw new Error(`believe: unknown field "${k}"`);
    if (spec.locked && spec.isLie) throw new Error('believe: a lie cannot be a locked fact (lock the truth, and give the lie separately)');
    if (spec.secret != null && typeof spec.secret !== 'boolean') throw new Error('believe: secret must be true or false');
    if (spec.secret && spec.isLie) throw new Error('believe: a lie is told, not kept secret (mark the truth secret instead)');
    const t = normTriple(spec), rel = this._world.relations, what = [t.subject, t.negated ? 'not' : null, t.relation, t.object].filter(Boolean).join(' ');
    const against = npc.beliefs.all().filter(b => clashes(t, b, rel)), lockedAgainst = against.filter(b => b.locked);
    if (npc.beliefs.find(t, { lie: !!spec.isLie })?.locked && !spec.locked) throw new Error(`believe: "${what}" is a locked story fact for NPC ${npc.id}; it cannot be unlocked or overwritten`);
    if (spec.isLie && npc.beliefs.find(t)?.locked) throw new Error(`believe: NPC ${npc.id} knows "${what}" is true (a locked fact), so it is not a lie`);
    if (spec.locked && npc.beliefs.find(t, { lie: true })) throw new Error(`believe: NPC ${npc.id} tells "${what}" as a lie; a locked fact cannot be the same as its lie`);
    if (!spec.isLie && lockedAgainst.length) throw new Error(`believe: "${what}" contradicts a locked story fact NPC ${npc.id} holds (${lockedAgainst.map(b => b.id).join(', ')}); for a cover story pass isLie: true`);
    if (!this._world.rules.canLie) {
      if (spec.isLie && lockedAgainst.length) throw new Error(`rule:canLie: NPC ${npc.id} may not lie about a locked story fact (the world's rules say canLie: false)`);
      if (spec.locked && against.some(b => b.isLie)) throw new Error(`rule:canLie: NPC ${npc.id} already lies about this, and the world's rules say canLie: false`);
    }
    if (spec.locked) for (const b of against) if (!b.locked && !b.isLie) npc.beliefs.remove(b.id);   // a story fact settles what the NPC thought before
    return npc.beliefs.set({ ...spec, source: 'backstory' }, { now });
  }
  // query: { subject?, relation?, object?, negated?, minConfidence?, includeLies?, lockedOnly?, limit? } -> beliefs, most certain first
  beliefs(id, query = {}) { const npc = this._npc(id); return json((npc.beliefs?.query(query) ?? []).map(viewBelief)); }
  // Who this NPC knows: setPerson(id, otherId, { trust?, closeness?, tie? }) merges; null removes the person.
  setPerson(id, otherId, entry) {
    const npc = this._npc(id); ensureBeliefState(npc);
    if (typeof otherId !== 'string' || !otherId || otherId === id) throw new Error('setPerson: otherId must be another person\'s id');
    if (entry === null) { delete npc.people[otherId]; return null; }
    npc.people[otherId] = { ...(npc.people[otherId] ?? {}), ...normPerson(entry, `setPerson(${id}, ${otherId})`) };
    return { ...npc.people[otherId] };
  }
  people(id) { return json(this._npc(id).people ?? {}); }

  // ---------- 9. memories ----------
  // query: { now, tags?, kinds?, topic?, limit? }
  recall(id, query) { return json(this._npc(id).memory.recall(query).map(r => ({ id: r.memory.id, kind: r.memory.kind, summary: r.memory.summary, strength: r.strength, relevance: r.relevance, importance: r.memory.importance, tags: r.memory.tags, data: r.memory.data, at: r.memory.createdAt }))); }
  facts(id) { return this._npc(id).memory.facts(); }
  remember(id, spec) { return json(this._npc(id).memory.add(spec)); }
  memorySummary(id, opts) { return this._npc(id).memory.aggregate(this._env(opts).now); }
  explain(id, opts) { const npc = this._npc(id), now = this._env(opts).now, g = gather(npc, now); return json({ relationship: g.relationship, trust: g.trust, memory: g.mem, emotions: g.vals, modifiers: g.mods }); }

  // ---------- 8. save / restore ----------
  exportNpc(id) { return serializeNpc(this._npc(id)); }
  importNpc(data, { replace = false, now = 0 } = {}) {
    const npc = restoreNpc(data, { now, content: this.content });
    if (this.npcs.has(npc.id) && !replace) throw new Error(`NPC ${npc.id} already registered (pass { replace: true })`);
    const bad = lieConflicts(this._world, [npc]); if (bad.length) throw new Error(`importNpc: ${bad.join('; ')}`);   // a save cannot sneak past the rules
    this.npcs.set(npc.id, npc); return this.getNpc(npc.id);
  }
  exportState() {
    const s = { pulseVersion: PULSE_VERSION, stateVersion: STATE_VERSION, seed: this.seed, packs: [...this.content.packs], npcs: this.npcIds().map(id => this.exportNpc(id)), pendingEvents: json(this.events) };
    if (this._world !== DEFAULT_WORLD) s.world = json(this._world.card);   // saves made without a world card stay exactly as in 2.1
    if (this.eventSeq) s.eventSeq = this.eventSeq;
    return s;
  }
  importState(state, { now = 0 } = {}) {
    if (!state || !Array.isArray(state.npcs)) throw new Error('importState: not a PULSE state object');
    const missing = (state.packs ?? []).filter(p => !this.content.packs.includes(p));
    if (missing.length) throw new Error(`importState: this save was made with content pack(s) ${missing.join(', ')}; construct Pulse with the same packs`);
    const world = state.world != null ? defineWorld(state.world) : null;   // validate before changing anything
    const restored = state.npcs.map(rec => restoreNpc(rec, { now, content: this.content }));
    const ids = new Set(); for (const n of restored) { if (ids.has(n.id)) throw new Error(`importState: NPC ${n.id} appears twice`); ids.add(n.id); }
    const bad = lieConflicts(world ?? this._world, restored); if (bad.length) throw new Error(`importState: ${bad.join('; ')}`);
    if (world) this._applyWorld(world);
    this.eventSeq = Number.isInteger(state.eventSeq) ? state.eventSeq : 0;
    this.npcs.clear(); for (const npc of restored) this.npcs.set(npc.id, npc); this.events = json(state.pendingEvents ?? []);
    if (state.seed && state.seed !== this.seed) { this.seed = state.seed; this.conversations.seed = state.seed; this.initiation.seed = state.seed; }
    return this.npcIds();
  }
}
// NPCs whose lies the world's rules do not allow: under canLie: false, no lie may contradict the NPC's own locked facts,
// and under any rules a lie may not be the locked truth itself.
function lieConflicts(world, npcs) {
  const out = [];
  for (const npc of npcs) {
    const all = npc.beliefs?.all() ?? [], locked = all.filter(b => b.locked);
    for (const lie of all.filter(b => b.isLie)) {
      const what = [lie.subject, lie.negated ? 'not' : null, lie.relation, lie.object].filter(Boolean).join(' ');
      if (locked.some(l => l.subject === lie.subject && l.relation === lie.relation && l.object === lie.object && l.negated === lie.negated)) out.push(`NPC ${npc.id} lies that "${what}", which is its own locked fact`);
      else if (!world.rules.canLie && locked.some(l => clashes(lie, l, world.relations))) out.push(`rule:canLie: NPC ${npc.id} lies about a locked story fact ("${what}"), and the world's rules say canLie: false`);
    }
  }
  return out;
}
// The host's own id for an event: any non-empty string except PULSE's own form (e1, e2...).
function eventIdOf(id, what) {
  if (id == null) return null;
  if (typeof id !== 'string' || !id.trim()) throw new Error(`${what}: id must be a non-empty string`);
  if (/^e\d+$/.test(id)) throw new Error(`${what}: ids like "${id}" are PULSE's own; use another form (for example "ev-${id.slice(1)}")`);
  return id;
}
const hasEpisode = (npc, eventId) => npc.memory.all().some(m => m.kind === 'episode' && m.data?.eventId === eventId);
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

export { generateProfile, migrateProfile, validateLibrary, createNpcState, serializeNpc, restoreNpc, EMOTIONS, buildThreadLibrary };
