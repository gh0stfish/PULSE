// Example content pack for a fantasy village game. It shows every kind of thing a pack can do:
// add/remove activities, add a conversation thread, add a preset and a trait, define a custom emotional stimulus,
// and replace some reply lines so NPCs sound like they belong in the setting.
//
//   import tavern from './examples/fantasy-tavern-pack.mjs';
//   const pulse = new Pulse({ seed: 'my-rpg', packs: [tavern] });
import { definePack } from '../pulse-content.mjs';

export default definePack({
  id: 'fantasy-tavern',
  description: 'A small fantasy village: dice at the tavern, archery, harvest festivals, and the occasional dragon.',

  activities: {
    dice:    { tags: ['social', 'casual'], risk: 30, social: 70, phrase: 'play dice at the tavern' },
    archery: { tags: ['active', 'outdoor'], risk: 35, social: 40, phrase: 'practise archery by the river' },
    feast:   { tags: ['food', 'social', 'night'], risk: 15, social: 90, phrase: 'go to the feast in the great hall' },
  },
  removeActivities: ['rooftop', 'gaming', 'movie'],          // nothing in this world has rooftops worth sitting on, or screens

  traits: {
    superstitious: { category: 'Emotional', leans: { trust: -.3, riskTolerance: -.3 }, toneBoost: { shy: 5 } },
  },
  presets: [
    { id: 'grumpy_blacksmith', name: 'Grumpy Blacksmith', sliders: { sociability: 30, assertiveness: 70, empathy: 40, patience: 35, confidence: 70, trust: 40,
      ambition: 55, impulsiveness: 35, riskTolerance: 45, humour: 30, discipline: 80, emotionalControl: 45 }, traits: ['blunt', 'superstitious', 'work_focused'] },
  ],

  // Use with pulse.updateEmotion(id, { type: 'dragon_sighting', magnitude: 80 }, { now }) or recordEvent(id, { type: 'dragon_sighting' }, { now }).
  stimuli: {
    dragon_sighting: { anxious: 26, stressed: 14, excited: 6 },
    good_harvest:    { happy: 18, calm: 10 },
  },

  // Replace a few library cells (intent -> outcome -> tone -> lines). Every other line keeps the core wording.
  lines: {
    greet: { warm: { neutral: ['Well met, friend!', 'Ah, good to see you again!'], formal: ['Well met. I trust the road treated you kindly.'] } },
  },
  timePhrases: { tonight: ['after sundown'], tomorrow: ['at first light'] },

  // Replace the shared "what did you have in mind?" menu so the player proposes things that exist in this world.
  sharedNodes: {
    _make_plans: { say: { neutral: ['Aye, what did you have in mind?'], playful: ['Ooh, an adventure? Tell me!'], blunt: ['Fine. What are we doing?'] },
      options: [
        { id: 'a', text: ['Want to {activity}?'], style: 'charming', intent: 'hangout', activity: 'dice', next: { accept: '_plan_set', default: '_soft_end' } },
        { id: 'b', text: ['Want to {activity}?'], style: 'charming', intent: 'hangout', activity: 'archery', next: { accept: '_plan_set', default: '_soft_end' } },
        { id: 'c', text: ['Want to {activity}?'], style: 'charming', intent: 'hangout', activity: 'feast', next: { accept: '_plan_set', default: '_soft_end' } },
      ] },
  },

  threads: [
    { id: 'harvest_festival', category: 'small_talk',
      initiate: { weight: 2, minRel: 30, slots: ['afternoon', 'evening'], cooldownHours: 72 },
      affinity: { sociability: .4 },
      playerTopic: { label: 'Ask about the harvest festival', lines: ['Are you going to the harvest festival?'] },
      entry: { npc: 'open', player: 'open' },
      nodes: {
        open: { say: { neutral: ['The harvest festival is nearly here. Half the village is already drunk on cider.'], blunt: ['Festival soon. Too loud, too much cider.'], playful: ['Festival time! Cider, music, questionable dancing!'] },
          options: [
            { id: 'a', text: ['Fancy a game of dice there?'], style: 'charming', intent: 'hangout', activity: 'dice', next: { accept: 'agreed', default: '_soft_end' } },
            { id: 'b', text: ['I hear the dancing is the best part.'], style: 'funny', next: { good: '_end_good', neutral: '_end_neutral', bad: '_end_bad' } },
            { id: 'c', text: ['Festivals are a waste of good working days.'], style: 'blunt', next: { good: '_end_good', neutral: '_end_neutral', bad: '_end_bad' } },
          ] },
        agreed: { end: true, result: 'good', say: null, emit: { type: 'plan_agreed' } },
      } },
  ],
});
