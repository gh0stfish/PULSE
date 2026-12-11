// PULSE data tables: sliders, presets, traits, intents, activities, tuning.
// No dialogue text lives here (see pulse-library.mjs). No logic lives here (see pulse-engine.mjs).

export const SLIDER_IDS = ['sociability','assertiveness','empathy','patience','confidence','trust',
  'ambition','impulsiveness','riskTolerance','humour','discipline','emotionalControl'];

export const SLIDERS = {
  sociability:{low:'Reserved',high:'Outgoing'}, assertiveness:{low:'Accommodating',high:'Dominant'},
  empathy:{low:'Self-focused',high:'Considerate'}, patience:{low:'Impatient',high:'Patient'},
  confidence:{low:'Insecure',high:'Self-assured'}, trust:{low:'Suspicious',high:'Trusting'},
  ambition:{low:'Content',high:'Driven'}, impulsiveness:{low:'Calculated',high:'Impulsive'},
  riskTolerance:{low:'Cautious',high:'Adventurous'}, humour:{low:'Serious',high:'Playful'},
  discipline:{low:'Unstructured',high:'Organised'}, emotionalControl:{low:'Reactive',high:'Composed'},
};

export const BANDS = [[19,'Extremely low'],[39,'Low'],[60,'Balanced'],[80,'High'],[100,'Extremely high']];

export const COMM_IDS = ['messageLength','emojiUsage','formality','sarcasm','responseFrequency',
  'initiationFrequency','affectionExpression','directness'];

export const TONES = ['warm','shy','sarcastic','blunt','playful','formal','lazy','neutral'];

export const TUNING = {
  jitter: 12,            // slider variation applied to a preset (std dev)
  commJitter: 8,         // variation on derived communication values
  traitCount: [2, 3],
  toneSharpness: 3,      // higher = NPC sticks to its dominant tone more
  annoyedBase: 1, annoyedPerPatience: 1 / 34,   // repeats tolerated = base + patience * this
  busyBase: 0.35, busyPerDiscipline: 0.6,       // chance to send a "busy" reply when not free
  noReplyMax: 0.25,      // max chance to ignore a low-importance text (scaled by responseFrequency)
  moodScale: [1.5, 0.5], // mood multiplier at emotionalControl 0 -> 100
};

// outcomes: every outcome the library must be able to write for this intent.
// weights: slider id (or 'relationship') -> multiplier on (value - 50).
// bands: [minScore, outcome] checked in order (social intents).
export const INTENTS = {
  greet:      { kind:'social', ignorable:true,  noise:8, weights:{relationship:.5,sociability:.4,empathy:.1},
                bands:[[10,'warm'],[-10,'neutral'],[-Infinity,'cold']], joke:{from:['warm','neutral'],factor:.8},
                outcomes:['warm','neutral','cold','joke'] },
  check_in:   { kind:'social', ignorable:true,  noise:8, weights:{relationship:.45,empathy:.3,sociability:.25},
                bands:[[10,'warm'],[-10,'neutral'],[-Infinity,'cold']], joke:{from:['warm','neutral'],factor:.7},
                outcomes:['warm','neutral','cold','joke'] },
  compliment: { kind:'social', ignorable:false, noise:8, weights:{relationship:.4,trust:.35,confidence:.1},
                bands:[[5,'warm'],[-10,'neutral'],[-Infinity,'cold']], joke:{from:['warm'],factor:.7},
                outcomes:['warm','neutral','cold','joke'] },
  tease:      { kind:'social', ignorable:false, noise:8, weights:{relationship:.35,humour:.4,confidence:.2,emotionalControl:.15},
                flagWeights:{teaseSensitivity:-1}, bands:[[8,'joke'],[-6,'neutral'],[-Infinity,'cold']],
                outcomes:['joke','neutral','cold'] },
  apologise:  { kind:'social', ignorable:false, noise:8, weights:{empathy:.35,emotionalControl:.2,relationship:.2,patience:.15},
                flagWeights:{apologyPenalty:-1}, bands:[[8,'warm'],[-8,'neutral'],[-Infinity,'cold']],
                outcomes:['warm','neutral','cold'] },
  ask_advice: { kind:'social', ignorable:false, noise:8, weights:{empathy:.35,relationship:.3,patience:.2,confidence:.15},
                bands:[[8,'warm'],[-8,'ask_info'],[-Infinity,'cold']], outcomes:['warm','ask_info','cold'] },
  hangout:    { kind:'request', noise:8, accept:8, decline:-12,
                weights:{relationship:.7,sociability:.35,trust:.15,impulsiveness:.1,ambition:-.1,discipline:-.12},
                outcomes:['accept','decline','ask_info','reschedule','counter','joke'] },
  favour:     { kind:'request', noise:8, accept:6, decline:-10,
                weights:{relationship:.6,empathy:.35,trust:.2,patience:.15,ambition:-.05,assertiveness:-.12,discipline:.1},
                sizePenalty:{small:0,medium:-12,large:-28},
                outcomes:['accept','decline','ask_info','reschedule','counter','joke'] },
};
export const GENERAL_OUTCOMES = ['busy','annoyed'];   // available to every intent via _general

// Core activities (setting-neutral). Games add their own through content packs (see pulse-content.mjs).
// tags feed trait biases; risk/social are 0-100.
export const ACTIVITIES = {
  coffee:      { tags:['food','casual'],               risk:10, social:55 },
  movie:       { tags:['home','casual'],               risk:5,  social:35 },
  gym:         { tags:['active'],                      risk:25, social:35 },
  hike:        { tags:['active','outdoor'],            risk:45, social:45 },
  party:       { tags:['social','night'],              risk:50, social:95 },
  dinner:      { tags:['food','social'],               risk:15, social:60 },
  gaming:      { tags:['home'],                        risk:5,  social:40 },
  rooftop:     { tags:['outdoor','adventure','night'], risk:65, social:50 },
  walk:        { tags:['outdoor','casual'],            risk:10, social:50 },
};

export const SLOTS = ['later_today','tonight','tomorrow','weekend','next_week'];

export const DEFAULT_CONTEXT = {
  relationship: 50,   // 0-100, 50 neutral (map the host game's own relationship scale onto this)
  mood: 0,            // roughly -20..20
  day: 1, messageIndex: 0,
  activity: null,     // id from ACTIVITIES or null
  favourSize: 'small',
  recentSameIntent: 0,
  // availability comes from the host game's schedule system: 'free'|'working'|'busy'|'sleeping'
  availability: { now:'free', proposed:'free', suggestedSlot:'tomorrow' },
  scoreBias: 0,       // added to the decision score (supplied by the emotion/memory layers; 0 = no effect)
  toneBias: null,     // { tone: points } added to tone scores before a tone is picked (null = no effect)
  forceReply: false,  // true skips the "didn't bother replying" gate (e.g. a late reply that must say something)
};

const S = (a) => ({ sociability:a[0], assertiveness:a[1], empathy:a[2], patience:a[3], confidence:a[4], trust:a[5],
  ambition:a[6], impulsiveness:a[7], riskTolerance:a[8], humour:a[9], discipline:a[10], emotionalControl:a[11] });
//                                        soc ass emp pat con tru amb imp rsk hum dis emo
export const PRESETS = [
  { id:'social_butterfly',   name:'Social Butterfly',    sliders:S([85,55,65,50,75,75,45,70,65,80,35,45]), traits:['friendly','talkative','attention_seeker','optimistic'] },
  { id:'quiet_thinker',      name:'Quiet Thinker',       sliders:S([25,35,55,70,40,45,75,20,30,35,80,70]), traits:['shy','perfectionist','secretive','work_focused'] },
  { id:'walking_commentary', name:'Walking Commentary',  sliders:S([70,75,35,25,85,50,55,65,60,85,40,40]), traits:['sarcastic','blunt','competitive'] },
  { id:'gentle_giant',       name:'Gentle Giant',        sliders:S([45,30,85,85,60,70,35,25,25,45,55,85]), traits:['loyal','protective','homebody'] },
  { id:'hustler',            name:'Hustler',             sliders:S([60,80,35,35,80,35,95,45,70,45,75,60]), traits:['opportunistic','competitive','work_focused'] },
  { id:'free_spirit',        name:'Free Spirit',         sliders:S([65,40,60,55,60,70,25,90,85,70,15,40]), traits:['spontaneous','thrill_seeker','night_owl','forgetful'] },
  { id:'worrier',            name:'Worrier',             sliders:S([40,20,75,45,20,40,50,25,15,35,65,25]), traits:['sensitive','easily_embarrassed','shy','clingy'] },
  { id:'stoic_professional', name:'Stoic Professional',  sliders:S([30,60,45,65,75,40,85,15,35,25,90,90]), traits:['work_focused','perfectionist','independent','fitness_enthusiast'] },
  { id:'hothead',            name:'Hothead',             sliders:S([55,90,30,10,80,35,60,85,75,40,35,10]), traits:['blunt','grudge_holder','competitive','thrill_seeker'] },
  { id:'homebody_sweetheart',name:'Homebody Sweetheart', sliders:S([35,25,80,75,45,75,30,30,20,55,55,60]), traits:['homebody','loyal','friendly','procrastinator'] },
];

// leans: slider -> -1..1 (how well the trait fits a slider position). Used when generating.
// toneBoost / commBoost / intentBias / activityTags / flags are read by the engine.
export const TRAITS = {
  friendly:{category:'Social',leans:{sociability:1,empathy:.5},conflicts:['shy','independent'],toneBoost:{warm:25},intentBias:{hangout:6,greet:5}},
  shy:{category:'Social',leans:{sociability:-1,confidence:-1},conflicts:['friendly','attention_seeker','flirtatious'],toneBoost:{shy:35},intentBias:{hangout:-4},commBoost:{initiationFrequency:-20,messageLength:-10}},
  gossip_lover:{category:'Social',leans:{sociability:.7,trust:.3},toneBoost:{playful:10},intentBias:{check_in:5},commBoost:{messageLength:15}},
  attention_seeker:{category:'Social',leans:{sociability:.8,confidence:.5,emotionalControl:-.3},conflicts:['shy','independent'],toneBoost:{playful:15},intentBias:{compliment:8,hangout:5},commBoost:{emojiUsage:10,initiationFrequency:15}},
  independent:{category:'Social',leans:{sociability:-.5,assertiveness:.5},conflicts:['clingy','friendly','attention_seeker'],intentBias:{hangout:-6},commBoost:{initiationFrequency:-15,affectionExpression:-10}},
  sarcastic:{category:'Communication',leans:{humour:.7,empathy:-.3,assertiveness:.3},toneBoost:{sarcastic:40},commBoost:{sarcasm:35}},
  blunt:{category:'Communication',leans:{assertiveness:.7,empathy:-.5},conflicts:['secretive'],toneBoost:{blunt:40},commBoost:{directness:35,messageLength:-15}},
  talkative:{category:'Communication',leans:{sociability:.8,impulsiveness:.3},conflicts:['secretive'],toneBoost:{warm:8},commBoost:{messageLength:30,responseFrequency:15}},
  secretive:{category:'Communication',leans:{trust:-.7,sociability:-.3},conflicts:['blunt','talkative','gossip_lover'],intentBias:{check_in:-6,ask_advice:-6},commBoost:{directness:-25,messageLength:-15}},
  sensitive:{category:'Emotional',leans:{emotionalControl:-.8,empathy:.4},toneBoost:{shy:10},flags:{teaseSensitivity:25}},
  grudge_holder:{category:'Emotional',leans:{emotionalControl:-.3,trust:-.5,empathy:-.3},flags:{apologyPenalty:22}},
  easily_embarrassed:{category:'Emotional',leans:{confidence:-.8,emotionalControl:-.4},conflicts:['attention_seeker'],toneBoost:{shy:25},flags:{teaseSensitivity:8}},
  optimistic:{category:'Emotional',leans:{trust:.4,confidence:.4,riskTolerance:.2},toneBoost:{warm:15,playful:8},flags:{moodBonus:5}},
  forgetful:{category:'Behavioural',leans:{discipline:-.8},conflicts:['perfectionist'],toneBoost:{lazy:10},commBoost:{responseFrequency:-25}},
  spontaneous:{category:'Behavioural',leans:{impulsiveness:.8,riskTolerance:.4,discipline:-.3},toneBoost:{playful:15},intentBias:{hangout:8}},
  perfectionist:{category:'Behavioural',leans:{discipline:.8,ambition:.4,patience:-.3},conflicts:['procrastinator','forgetful'],toneBoost:{formal:20},intentBias:{favour:-3}},
  procrastinator:{category:'Behavioural',leans:{discipline:-.8,ambition:-.3},conflicts:['perfectionist','work_focused'],toneBoost:{lazy:30},intentBias:{favour:-5}},
  loyal:{category:'Relationship',leans:{trust:.5,empathy:.4},toneBoost:{warm:15},intentBias:{favour:6,hangout:3}},
  clingy:{category:'Relationship',leans:{sociability:.4,confidence:-.5,emotionalControl:-.4},conflicts:['independent'],intentBias:{hangout:10},commBoost:{initiationFrequency:25,affectionExpression:20,responseFrequency:15}},
  flirtatious:{category:'Relationship',leans:{confidence:.6,humour:.4,sociability:.4},conflicts:['shy'],toneBoost:{playful:20,warm:10},intentBias:{compliment:6},commBoost:{affectionExpression:20,emojiUsage:15}},
  protective:{category:'Relationship',leans:{empathy:.5,assertiveness:.4},toneBoost:{warm:10},intentBias:{favour:5,ask_advice:6}},
  opportunistic:{category:'Ambition',leans:{ambition:.6,trust:-.3,empathy:-.3},toneBoost:{blunt:10},intentBias:{favour:-3}},
  competitive:{category:'Ambition',leans:{ambition:.6,assertiveness:.5,riskTolerance:.3},toneBoost:{playful:10,blunt:10},activityTags:{active:8,adventure:6}},
  work_focused:{category:'Ambition',leans:{ambition:.8,discipline:.5,sociability:-.3},conflicts:['procrastinator'],toneBoost:{formal:15},intentBias:{hangout:-5}},
  night_owl:{category:'Lifestyle',leans:{discipline:-.3,impulsiveness:.2},activityTags:{night:10}},
  fitness_enthusiast:{category:'Lifestyle',leans:{discipline:.4,ambition:.3,riskTolerance:.2},toneBoost:{blunt:5},activityTags:{active:14}},
  homebody:{category:'Lifestyle',leans:{sociability:-.5,riskTolerance:-.6},conflicts:['thrill_seeker'],toneBoost:{lazy:20},intentBias:{hangout:-3},activityTags:{home:12,outdoor:-8,night:-6}},
  thrill_seeker:{category:'Lifestyle',leans:{riskTolerance:.9,impulsiveness:.5},conflicts:['homebody'],toneBoost:{playful:10},activityTags:{adventure:16,active:6,home:-8}},
};
