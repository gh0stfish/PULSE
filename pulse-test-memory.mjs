// Run: node pulse-test-memory.mjs   -> Stage 1 tests for pulse-memory.mjs
import { NpcMemory, strengthAt, IMPORTANCE } from './pulse-memory.mjs';

let failures = 0, passed = 0;
const check = (ok, msg) => { if (ok) passed++; else { failures++; console.log('  FAIL:', msg); } };
const section = (t) => console.log(`\n== ${t} ==`);
const H = 24; // hours per day

section('M1. Creation and retrieval');
{ const m = new NpcMemory();
  const a = m.recordConversation({ threadId: 'food_talk', now: 0, result: 'good' });
  const b = m.recordGift({ item: 'flowers', value: 'moderate', now: 1 });
  const c = m.recordFavour({ direction: 'player_did', size: 'large', now: 2 });
  const d = m.recordSharedExperience({ activity: 'hike', now: 3 });
  const e = m.recordInteraction({ intent: 'compliment', outcome: 'warm', now: 4 });
  check(m.all().length === 5, 'five memories stored');
  check(new Set(m.all().map(x => x.id)).size === 5, 'unique ids');
  check(m.recall({ now: 5, tags: ['gift'] })[0].memory.id === b.id, 'recall by tag finds the gift');
  check(m.recall({ now: 5, topic: 'hike' })[0].memory.id === d.id, 'recall by topic finds the shared hike');
  check(m.recall({ now: 5, kinds: ['favour'] }).length === 1, 'recall by kind');
  check(m.recall({ now: 5, tags: ['nonexistent'] }).length === 0, 'unmatched tags return nothing');
  m.learnFact('favourite_food', 'ramen', 5); m.learnFact('job', 'courier', 5);
  check(m.getFact('favourite_food') === 'ramen' && Object.keys(m.facts()).length === 2, 'player facts stored');
  const c1 = m.learnFact('favourite_food', 'ramen', 9).confidence;
  check(c1 > 80, 'repeating a fact raises confidence');
  check(m.recall({ now: 5, kinds: ['favour'] })[0].memory.importance >= IMPORTANCE.major, 'large favour is major importance');
}

section('M2. Importance, strength and decay');
{ const m = new NpcMemory();
  const minor = m.add({ kind: 'positive', now: 0, importance: 'trivial', valence: 20 });
  const major = m.add({ kind: 'negative', now: 0, importance: 'core', valence: -80 });
  const mid = m.add({ kind: 'positive', now: 0, importance: 'moderate', valence: 20 });
  const at = (x, days) => strengthAt(x, days * H);
  check(at(minor, 0) === 100, 'starts at full strength');
  check(at(minor, 30) < 5, `trivial memory fades (30d: ${at(minor, 30).toFixed(1)})`);
  check(at(mid, 30) < at(mid, 10) && at(mid, 10) < at(mid, 1), 'monotonic decay');
  check(at(major, 365) >= 28, `core memory persists (365d: ${at(major, 365).toFixed(1)})`);
  check(at(major, 30) > at(minor, 30) * 5, 'important memory outlasts minor memory');
  check(at(minor, 5) < at(major, 5), 'importance slows decay');
  m.reinforce(mid.id, 10 * H, 20);
  check(strengthAt(mid, 10 * H) > at(mid, 10) - 1 && mid.recalls === 1, 'recall reinforces');
  const rows = m.recall({ now: 30 * H, limit: 10, minStrength: 5 });
  check(!rows.find(r => r.memory.id === minor.id), 'faded memory drops out of recall');
  check(rows[0].memory.id === major.id, 'strong important memory ranks first');
  const removed = m.compact(60 * H); check(removed >= 1 && m.get(minor.id) === null && m.get(major.id) !== null, 'compact drops faded trivia, keeps core');
}

section('M3. Relevance ranking');
{ const m = new NpcMemory();
  const old = m.add({ kind: 'positive', now: 0, importance: 'moderate', tags: ['music'], topic: 'music' });
  const fresh = m.add({ kind: 'positive', now: 9 * H, importance: 'moderate', tags: ['music'], topic: 'music' });
  const other = m.add({ kind: 'positive', now: 9 * H, importance: 'moderate', tags: ['food'] });
  const r = m.recall({ now: 10 * H, tags: ['music'] });
  check(r[0].memory.id === fresh.id && r[1].memory.id === old.id, 'fresher matching memory outranks older');
  check(!r.find(x => x.memory.id === other.id), 'non-matching memory excluded');
  const r2 = m.recall({ now: 10 * H, tags: ['music', 'food'] });
  check(r2.length === 3, 'partial tag overlap still retrievable');
  const t = m.recall({ now: 10 * H, topic: 'music', touch: true });
  check(t[0].memory.recalls === 1, 'touch option reinforces recalled memories');
}

section('M4. Promises: kept, forgotten, betrayed');
{ const base = () => new NpcMemory();
  // minor promise forgotten
  const a = base(); const pa = a.makePromise({ text: 'bring snacks', dueAt: 10, importance: 'minor', now: 0 });
  check(a.sweepPromises(5).length === 0, 'not overdue yet');
  check(a.sweepPromises(30).length === 1 && a.openPromises().length === 0, 'overdue promise auto-broken after grace');
  const ta = a.aggregate(30).trust;
  // major promise betrayed
  const b = base(); const pb = b.makePromise({ text: 'keep my secret', importance: 'major', now: 0 });
  const br = b.breakPromise(pb.id, 30); const tb = b.aggregate(30).trust;
  check(br.data.betrayal && br.tags.includes('betrayal'), 'major promise break is tagged a betrayal');
  check(tb < ta * 3 && tb < -30, `betrayal (${tb}) hurts far more than a forgotten minor promise (${ta})`);
  check(b.aggregate(30).betrayals === 1, 'betrayal counted');
  // keeping promises builds trust, but less than breaking destroys it
  const c = base(); const pc = c.makePromise({ text: 'keep my secret', importance: 'major', now: 0 }); c.keepPromise(pc.id, 5);
  const tc = c.aggregate(5).trust;
  check(tc > 0 && tc < Math.abs(tb), `kept promise trust (${tc}) smaller in size than betrayal (${tb})`);
  let threw = false; try { c.breakPromise(pc.id, 6); } catch { threw = true; }
  check(threw, 'cannot resolve a promise twice');
  check(b.recall({ now: 100 * H, kinds: ['promise_broken'] }).length === 1, 'betrayal still recalled 100 days later');
}

section('M5. Conflict, apology, reconciliation');
{ const m = new NpcMemory();
  const c = m.recordConflict({ topic: 'money', severity: 'major', now: 0 });
  const g0 = m.aggregate(1).grievance;
  check(g0 > 20 && m.unresolvedConflicts().length === 1, `unresolved conflict creates grievance (${g0})`);
  m.recordApology({ conflictId: c.id, now: 2, sincerity: 80 });
  const g1 = m.aggregate(3).grievance;
  check(g1 < g0, `apology softens grievance (${g0} -> ${g1})`);
  m.recordReconciliation({ conflictId: c.id, now: 4 });
  const g2 = m.aggregate(5).grievance;
  check(m.unresolvedConflicts().length === 0 && g2 < g1, `reconciliation resolves it (${g1} -> ${g2})`);
  check(m.aggregate(5).warmth > 0, 'reconciliation adds warmth');
}

section('M6. Repetition prevention');
{ const m = new NpcMemory();
  m.recordConversation({ threadId: 'food_talk', topic: 'food', now: 10 });
  check(m.topicRecent('food', 20, 48), 'topic recent within window');
  check(!m.topicRecent('food', 10 + 49, 48), 'topic no longer recent after window');
  check(!m.topicRecent('gossip', 20, 48), 'untouched topic is not recent');
  check(m.lastTopicAt('food') === 10 && m.topicCount('food', 20) === 1, 'topic bookkeeping');
}

section('M7. Aggregate sentiment');
{ const nice = new NpcMemory(), mean = new NpcMemory();
  for (let i = 0; i < 4; i++) { nice.recordFavour({ direction: 'player_did', size: 'medium', now: i }); mean.recordInteraction({ intent: 'tease', outcome: 'cold', now: i }); }
  check(nice.aggregate(5).sentiment > 30 && nice.aggregate(5).warmth > 20, 'good history -> positive sentiment/warmth');
  check(mean.aggregate(5).sentiment < -10, 'bad history -> negative sentiment');
  check(new NpcMemory().aggregate(0).sentiment === 0, 'empty memory is neutral');
}

section('M8. Capacity and pruning');
{ const m = new NpcMemory({ maxMemories: 30 });
  const keep = m.add({ kind: 'negative', now: 0, importance: 'core', valence: -90, summary: 'betrayal' });
  const open = m.makePromise({ text: 'p', importance: 'minor', now: 0 });
  for (let i = 0; i < 100; i++) m.add({ kind: 'conversation', now: i, importance: 'trivial', topic: 't' + i });
  check(m.all().length <= 30, 'respects maxMemories');
  check(m.get(keep.id) && m.get(open.id), 'core memory and open promise survive pruning');
}

section('M9. Persistence (save / load)');
{ const m = new NpcMemory();
  m.recordConversation({ threadId: 'x', topic: 'x', now: 1, result: 'good' }); m.recordGift({ item: 'book', now: 2 });
  const p = m.makePromise({ text: 'call me', dueAt: 20, importance: 'moderate', now: 3 });
  m.recordConflict({ topic: 'late', now: 4 }); m.learnFact('hobby', 'chess', 5);
  const json = JSON.stringify(m.serialize());
  const r = NpcMemory.restore(JSON.parse(json));
  check(JSON.stringify(r.serialize()) === json, 'round trip is lossless');
  const q = { now: 50, limit: 10 };
  check(JSON.stringify(m.recall(q)) === JSON.stringify(r.recall(q)), 'recall identical after restore');
  check(JSON.stringify(m.aggregate(50)) === JSON.stringify(r.aggregate(50)), 'aggregate identical after restore');
  check(r.getFact('hobby') === 'chess' && r.openPromises().length === 1, 'facts and open promises restored');
  const n = r.add({ kind: 'positive', now: 60 }); check(n.id === 'm' + (m._nextId), 'ids continue after restore');
  check(new Set(r.all().map(x => x.id)).size === r.all().length, 'no id collisions after restore');
  check(r.keepPromise(p.id, 10).kind === 'promise_kept', 'restored promise can still be resolved');
  const e = NpcMemory.restore(null); check(e.all().length === 0, 'restore(null) gives an empty store');
}

section('M10. Determinism');
{ const run = () => { const m = new NpcMemory(); for (let i = 0; i < 20; i++) { m.recordConversation({ threadId: 't' + (i % 4), topic: 't' + (i % 4), now: i * 3, result: i % 3 ? 'good' : 'bad' }); if (i % 5 === 0) m.recordGift({ item: 'g' + i, now: i * 3 }); }
    return JSON.stringify([m.serialize(), m.recall({ now: 100, limit: 8 }), m.aggregate(100)]); };
  check(run() === run(), 'same inputs -> identical state and results');
}

console.log(`\n${passed} passed, ${failures} failed`);
if (failures) process.exit(1);
