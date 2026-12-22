import { personalKnowledge, theoriesOf, visibleTurns } from '@engine/state'
import { knows, writerStage } from '@engine/codex'
import { textureAt } from '@engine/world'
import { firstName, passageText, quotedIn, type Prompt } from '@engine/core'
import { characterById, knowerOf, locationById, type Pack } from '@engine/pack'
import { intensityOn, knownByName, secretById, secretKnowers, seenAs, type GameState, type Scene } from '@engine/state'
import { dayOf } from '@engine/time'
import { type ParsedReply } from './beats'
import { type Problem } from './checks'
import { claimLines, cutIn, historyLines, whereSceneStands } from './context'
import { canSay, sceneFacts } from './facts'
import { termLines } from './terms'
import { feelingsNow, feltWords, shown, shownWords } from './feelings'
import { tellApplies } from './gather'
import { failedLie } from './plan'
import { childGuard } from './guard'
import { type Approach, type LivePressure, type PlannedCheck, type TurnPlan } from './planShape'
import { RECENT_USE_TURNS, recentlyUsed } from './repeats'
import { FUNCTION_WORDS, OWNED_PHRASE_WORDS, plainWords, runs, wholeWords } from './phrases'
import { OVERUSED_PHRASES, SCENE_LENGTH } from './style'
import { knowledgeLines, speakerTies, voiceCard } from './writerParts'
import { deflections, keptAbout, scrubbed } from './deflection'
import { reportNotes } from './retrieval'
import { RECENT_TURNS, listed, presentCast, turnText } from './sceneText'
import { arrivalText, nowText, premiseOf, whyHereLines } from './when'
import { outsideNow, settingOffText } from './travel'
import { inRoomLines, loggedLines, scheduleLines } from './room'

/**
 * The `scene` pipeline's writer: the scene's author (scene system redesign §4, §6; Milestone 5 plan, task 3). It writes
 * the turn as one continuous short scene in a light script form, from the people present, each one's moment, what
 * presses on them as undercurrent, the facts they may draw on and what is at stake. It is free in order, length within
 * the budget, interruptions and silences; it is bound by who knows what, the check results, and never acting for the
 * player. It writes one beat per line (since 2026-11-24: a paragraph form, cut into beats by code, guessed at subjects
 * and grammar); `parseReply` still cuts a line that mixes speech and action.
 */

/**
 * How the scene should read (redesign §6.3): a few principles and short examples with made-up people, as engine text must.
 * Milestone 6.5 task 5 (2026-12-08, after a replay of 78 drafts against the old text; preset research): what each person
 * chooses to do comes first; a reply in this speaker's words to this listener, which may be a fragment or a word turned
 * back, where it once had to be complete, plain sentences with no echo; a place detail when it changes what someone hears,
 * notices or does. A rule giving a second speaker an opening was tried and left out: people outside the moment spoke in
 * 15 of 39 drafts against 9. Open questions stay open (2026-12-08): asked what a badge meant, the writer made it a
 * sister's, a Grid inspector's and a failed run's in turn; asked what a case looked like, a "Grid's mark" on it.
 * Milestone 6.5 revision 1A (2026-12-11; findings §7 items 1, 4, 5; director writer §5): play showed the licence to be
 * oblique bring back lines the player couldn't follow, with examples that taught hints in place of answers. Conduct still
 * comes first; clarity to a player who never saw the brief now comes before the voice's devices, a question is visibly
 * answered, refused or dodged, and what someone chooses to tell comes out whole. People may tell unrecorded history
 * within what is established, keeping event, opinion and guess apart, and notice things only for a reason.
 */
export const SCENE_STYLE = `How it should read:
- One scene, one story. Everything the scene has established stays true until a line on screen changes it: where people are and who is with whom; what they hold, ordered or put down; what was asked, offered, agreed or refused, and at what price; names given; what each person knows; how each feels and how they are getting on. "Where the scene stands", "How the scene opened", "Earlier in the scene" and "Last turns" are the story so far: only what they show has happened here, and nobody refers back to anything else.
- What happened before tonight starts from their cards and what they know. Asked about their past, or with a reason in the conversation, someone may tell something the cards don't say, as long as it fits what is established; nobody has to. A fact keeps its event: it can gain a detail, never become a different event. A past shared with someone here is one both would recognize: they may remember it differently or disagree about why, but not about what happened. Once someone has told what happened, later lines keep to it. Keep apart what happened ("You fell asleep on the tram"), what someone thinks of it ("You were worn out") and a guess ("You'd had a few, I'd say").
- Write the exchange from inside the conversation, starting with the person the player addressed. For each person in the moment, two things: what they understood (whom they heard, and what that person meant), and what they choose to do about it: answer, pick up on an implication, press after a refusal, visibly dodge, step in, carry on with their work, wait, or let the moment pass. Their habits and what they are to the listener can change either. Show what the player sees and hears; narration can connect a reply to something someone did or noticed.
- People mean what they said: a later line agrees with their earlier ones, or shows them changing their mind and why.
- What someone says and does comes from what just happened to them: what was said, who is there, how it lands. What presses on them is an undercurrent: it shows in what they choose, avoid or notice, rarely in what they say outright. Someone keeping a confidence can seem entirely at ease; a tell shows when this turn's brief or a roll calls for it. The tell itself can show to anyone; who recognizes it, and who knows what lies under it, are separate.
- Someone notices a thing when they have a reason to: it bears on what they are doing, it is new or out of place to them, or it has changed. Something a person always wears or does can pick them out, but it means nothing on its own. A conclusion someone draws rests on what they saw or know, is theirs, and can be wrong.
- Let the listener's situation shape the wording. Someone warning a friend tells them what they need to know to decide what to do. When someone presses after a refusal, let the listener hear that the refusal registered. A private motive can stay private.
- Write for a player who has heard the conversation and never seen the brief: each line makes sense to them the first time they hear it. Within that, give a reply the words this speaker would use with this listener: a plain answer, a fragment, a joke, sarcasm, a challenge, a lie or a pointed dodge, each when the player can tell what it means. Read it back with only the exchange on screen in mind: can the player catch the joke, understand the warning, or tell what was asked and what was answered? If it needs the brief to make sense, try again. No sayings, maxims, riddles or figures of speech a stranger couldn't follow; when a short line could be taken several ways (dry, offended, joking), the words or a few words of narration make plain how it's meant.
- A question is answered, refused or dodged, and the player can tell which. A refusal can be plain while what lies behind it stays hidden. What someone chooses to tell comes out whole: a price, a name, a place or a warning is said, not hinted at.
- Back and forth, comments and asides between the people in the moment are welcome; each line stops once it has said its piece, and once a remark has landed, let it land: someone else can answer, the player can act, or the turn can end there. Every sentence adds something: none tacked on that only adds a warning, a reason nobody asked for, a joke on top or the same point again.
- The player knows only what they have seen and heard, and what "What the player has been told this scene" lists. Someone bringing up something new to them says what it is first, before what it pays, where it is or what comes of it, and why it matters to what is being said; nobody talks as if the player already knew.
- Whatever the player does is answered, not only what they say. When they look around, examine someone or something, search, listen, handle something, go somewhere or try something, the narration shows what comes of it from where they are: what they see, hear or find, or what happens, as something you see or hear. A real look or search gets the lines it needs: who is worth noticing and what they are doing, and what stands out, starting with what the scene hasn't shown yet, from the place's details and the people here. Examining someone shows what can be seen of them; what they hide shows only as the brief allows. A check result decides what an uncertain attempt finds. When the player also speaks, both are answered: the action is never dropped for the talk.
- Each person knows their own card, what they have seen and heard in this scene, and what anyone in their place would know; another person's facts and notes about others are that person's. Someone who doesn't know something may ask about it, guess, suspect or deny it, but never say it as something they know, and the narration never confirms it unless the turn shows it. What someone only heard said, they pass on as heard, not as something they saw.
- Let people form, repeat, revise or abandon theories from what they could know. Keep a source's suspicion attributed and uncertain. Someone who observes an effect can suspect the cause. Show their uncertainty even when they stand by that suspicion. Do not invent a past observation to support it.
- Don't settle what the scene leaves open: what an object is, who is behind something, what a job holds. Unless the brief says, people don't know it, or keep it to themselves. Small things anyone here could see or say are yours to fill in, and so is someone's own past, within the rule above.
- A feeling shows only as much as the brief says. Name what someone feels only when it shows clearly to the player, or the player's own successful read reveals it; otherwise show the surface. Someone else's read shows in what they do or say, not in the narration naming it. When a tell or the way a feeling shows needs something that isn't in this scene, show the same feeling another way; never bring in an object or place for it.
- The brief is material, not lines. A fact a line uses comes out the way this person would say it here, to these people: never the brief's sentence read out, and never vaguer than what they mean to tell. A short plain answer may share the brief's words. What people are to each other is background. Never write the brief's notes out as prose.
- The scene is what you see and hear from where you are. Someone out of earshot hears only what is said loudly or to them, and shows only in what you can see them do; someone in the moment who is out of earshot is still shown, from where you are. To bring someone in, someone goes over or calls across; when someone moves, show who goes with them. People mind who can hear them.
- A voice card sets how someone sounds: their rhythm, their words, what they avoid. It never adds to what they know or say.
- An action only when it matters, when it changes the exchange or shows the player something they can understand: a line of speech needs no gesture to carry it, and small business with a prop is filler.
- Use a place detail when it changes what someone can hear, notice or do, and otherwise a small one now and then, so the place stays present. Someone handles an object when their action calls for it.
- A check result is what happens. A failure means it does not come off: show the attempt falling short, never a success.
- Only this world's names: no real places, brands or people from outside it.

Narration in a generic room: NARRATION: Ada pours the tea.
Set in this place: NARRATION: As Ada pours, you can hear the pipe ticking overhead.

A line that doesn't follow: Ada: "Sit down." Ben: "The boiler's leaking again."
One that does: Ada: "Sit down." Ben: "I'll stand. I'm not staying."

A line with a tail: Ada: "The boat's in. Docked at six, and you'll want to mind the ice on the steps."
Trimmed: Ada: "The boat's in. Docked at six."

Undercurrent, too loud: Ben: "I can't stop thinking about the money I owe you, Ada."
Better, when Ada has just mentioned payday: NARRATION: Ben goes quiet and doesn't meet Ada's eye.

A fact recited (the brief says Ada has paid Ben's rent late twice), when the player asks whether Ada is good for a loan: Ben: "Ada has paid my rent late twice."
In the moment: Ben: "She's paid me late twice this year. She paid, though."

Hinted, when the player asks where Ben went: Ada: "Somewhere you won't like."
Told: Ada: "His sister's. He'll be back by morning."

A refusal the player can follow, with what lies behind it kept:
Ben: "What's in the crate?"
Ada: "If I wanted it opened, I'd have hired a locksmith."

Something new, with why it matters: Ben: "Is the meeting at the old mill? They close the bridge out there at dark."

A past both share, told two ways, the same event underneath:
Ada: "Last time you said one drink, I walked you home."
Ben: "You offered. I'd have made it."

When the player says "I happened to be passing" with flowers in hand:
NARRATION: Ada looks at the bunch of flowers in your hand.
Ada: "Long walk to take those on."

Pressing after a refusal:
Ada: "I promised I wouldn't tell you who brought him in."
Ben: "All right. Was he walking when he got here?"
Ada: "No. We carried him."

When the player asks "Can we get the piano through that door?":
Ben: "On its side, maybe. Give me a hand with this end."
Ada: "Hang on. Where do you want me if it slips?"

A failed check, played as a success: NARRATION: Ben studies Ada and sees straight through the lie.
Played honestly: NARRATION: Ben watches Ada a moment too long, then looks away. Whatever he was looking for, he didn't find it.`

/** The script form (redesign §6.1) and the tag footer (Q7). */
export const SCENE_FORMAT = `Output format, nothing else:
- A short scene, one beat per line, in the order it happens. NARRATION: for what happens or what someone does, as a whole sentence that names them, never a stage direction ("From the booth."). A character's first name and a colon for what they say, in double quotes, and nothing else.
- ${SCENE_LENGTH.lines} lines, ${SCENE_LENGTH.words} words in all, never more than ${SCENE_LENGTH.maxWords}: a length to stay within, not one to reach. End where the player can act: someone asked or called to answers, or the turn shows them about to; never add a line past that.
- The people in the moment carry the scene. Anyone else present takes part only for a reason the scene shows: someone with you can join in what the group is doing; someone nearby can react to what they could see or hear, answer when spoken to or about, or cut in when it concerns them; someone busy can carry on with their own business, even out loud. Being within earshot is no reason to speak, and nobody adds to the conversation just to comment on it. Calling someone over to talk is joining it. Not everyone present needs a line or an action each turn: leave out anyone the moment doesn't touch. Walk-ons speak only when listed. Nobody else speaks.
- Then the tags, one per line: [Name: EXPRESSION word] for each person who appears, for what their face shows; [Name: COMFORT 1-5 reason] when someone's comfort changes; [LEAVES: Name] for a departure the brief lists.
- Never write the player's words, choices, thoughts or actions beyond what their input stated.

For example:
NARRATION: The kettle starts to tick on the stove.
NARRATION: Ada doesn't look up from the ledger.
Ada: "You're late. Sit, the tea's nearly done."
Ben: "Traffic."
[Ada: EXPRESSION tired]
[Ben: EXPRESSION sheepish]`

/**
 * The place's sights, sounds and smells for the writer to draw on (redesign §9: texture is no longer the director's
 * quota but something the writer may use), less any the last turns already used: a detail shown twice is a repeat.
 * A detail counts as used when two of its longer words came up in the last turns' narration.
 */
export function placeDetails(texture: { sights: string[]; sounds: string[]; smells: string[] }, scene: Scene): string[] {
  const recent = new Set(
    plainWords(
      scene.turns
        .slice(-RECENT_USE_TURNS)
        .flatMap((t) => t.beats.filter((b) => b.kind === 'narration').map((b) => b.text))
        .join(' ')
    )
  )
  const used = (d: string) => plainWords(d).filter((w) => w.length > 3 && !FUNCTION_WORDS.has(w) && recent.has(w)).length >= 2
  return [...texture.sights, ...texture.sounds, ...texture.smells].filter((d) => !used(d))
}

const clip = (t: string) => t.trim().replace(/[.\s]+$/, '')

/**
 * A check's result as the event the writer should portray. Logged checks can predate explicit costs. A character's
 * failed lie is written here, not from the director's success turned around (2026-12-07 replay: "This does not happen:
 * Ada keeps the buyer's name out of it…" against "never says the truth of it" came out as the smooth lie): it doesn't
 * hold, the tell shows plainly, and a secret behind it stays kept.
 */
export function checkEvent(content: Pack, check: PlannedCheck, plan?: Pick<TurnPlan, 'speakers'>): string {
  const you = check.who === 'player'
  const who = you ? 'You' : firstName(characterById(content, check.who)!.name)
  // A failed read is written here too (2026-12-07 replay: turned around, "This does not happen: Ben notices Ada
  // dodging the question" still had Ben call the dodge in 2–3 of 10 drafts once the lie showed): the reader takes the
  // other at face value, and nobody hands the reader what they missed.
  const target = check.target && check.target !== 'player' ? characterById(content, check.target) : undefined
  if (check.result?.degree === 'failure' && target && check.skill === content.ruleset.people.reading.skill) {
    const them = firstName(target.name)
    return you
      ? `- You fail to read ${them}: nothing in ${them} gives away more than ${them} means to, and nobody points out a dodge for you.`
      : `- ${who} fails to read ${them}: ${who} takes ${them} at face value, whatever ${who} suspected going in. ${who} doesn't remark on a dodge, a tell or a hidden reason, and doesn't press for one.`
  }
  if (failedLie(content.ruleset, check)) {
    const speaker = plan?.speakers.find((s) => s.id === check.who)
    const tell = clip(speaker?.tell ?? characterById(content, check.who)!.voice.shifts.lying)
    const shows = tell.charAt(0).toLowerCase() + tell.slice(1)
    return `- ${who} fails: the lie doesn't hold. It comes out unconvincing, and the tell shows plainly: ${shows}.${speaker?.kept?.length ? ` ${who} still never says the hidden part.` : ''} Nobody remarks on it unless their check to read ${who} succeeded.`
  }
  const stakes = clip(check.stakes).replace(/^whether\s+/i, '')
  const outcome = stakes.charAt(0).toUpperCase() + stakes.slice(1)
  const degree = check.result?.degree
  if (!outcome) {
    const action = you ? 'your attempt' : `${who}'s attempt`
    if (degree === 'failure') return `- Show why ${action} fails.`
    if (degree === 'cost') return `- Show how ${action} succeeds and the complication that follows.`
    if (degree === 'strong') return `- Show how ${action} succeeds and what else it achieves.`
    return degree ? `- Show how ${action} succeeds.` : `- Show ${action}.`
  }
  // A failure says what doesn't happen, never the success as a plain statement (2026-12-07: quoted as "the intended
  // outcome", the success pulled the writer toward a partial win; checks honored 4.30 → 3.74 against the baseline's
  // "This does not happen: …"; kept after a replay). Nor any part of it (2026-12-07: a failed "Ada agrees to pay
  // triple" came out as double, a conditional triple, or a smaller sum up front). Meeting halfway is a success at a cost.
  if (degree === 'failure')
    return `- ${who} ${you ? 'fail' : 'fails'}. This does not happen, not in part, not halfway, and not as a promise for later: ${outcome}. Show the attempt not coming off.`
  if (degree === 'cost') {
    const target = check.target && characterById(content, check.target)
    const observed =
      target && check.skill === content.ruleset.people.reading.skill
        ? `${firstName(target.name)} notices ${you ? 'you' : who} watching`
        : undefined
    const cost = check.cost?.trim() || observed
    return `- ${outcome}. ${cost ? clip(cost) + '.' : 'Show one concrete complication caused by that success.'}`
  }
  if (degree === 'strong') return `- ${outcome}. Show an extra benefit from that success.`
  return `- ${outcome}.`
}

/**
 * How someone keeps a live secret, in words (task 8c bench run, 2026-11-25): given only as "(deflect)", a fixer told to
 * deflect named part of what she was hiding. Each says what they do instead and that the hidden part stays unsaid, even
 * asked straight out (2026-12-07 replay: asked "why won't you?", a conductor keeping hers told it in 2 of 5 drafts).
 */
const KEEPING: Record<Approach, (self: string) => string> = {
  deflect: (s) => `${s} steers away from it and never says it, or any part of it, even asked straight out`,
  'partial truth': (s) =>
    `${s} may say something true near it, but never the hidden part: asked straight out, ${s} gives a true answer that leaves it out`,
  lie: (s) => `${s} lies about it if it comes up, and never says the truth of it`
}

export { keptAbout } from './deflection'

/** A live pressure as undercurrent, in words for the writer (redesign §5: at most one each). */
function undercurrent(content: Pack, state: GameState, who: string, p: LivePressure, tell?: string): string {
  const name = (id: string) => (id === 'player' ? 'you' : firstName(characterById(content, id)?.name ?? id))
  const self = name(who)
  const about = keptAbout(content, state, p)
  if (p.kind === 'secret')
    return ` Underneath, ${self} is keeping something${about ? ` about ${about}, and knows what it is` : `: ${clip(p.text)}`}. ${KEEPING[p.approach ?? 'deflect'](self)}.${tell ? ` It shows only as: ${clip(tell)}. Show it; nobody remarks on it unless their check to read ${self} succeeded.` : " It doesn't show."}`
  return ` Underneath, what ${name(p.ref)} ${p.ref === 'player' ? 'are' : 'is'} to ${self} matters here: ${clip(p.text)}.`
}

/**
 * Words planned for some of those present and not the rest (knowledge pool design §7, Milestone 6.6 task 4b): who says
 * them to whom, the gist, and how to write them so no one else takes them in: the words as the speaker's own line, what
 * anyone could see as narration of its own (keeping visible gestures apart from private words). Empty when none.
 */
export function privateText(plan: TurnPlan, nameOf: (id: string) => string): string {
  const asides = plan.private ?? []
  if (asides.length === 0) return ''
  const name = (id: string) => (id === 'player' ? 'you' : nameOf(id))
  const lines = asides.map((p) => {
    const to = listed(p.to.map(name))
    if (p.who === 'player') return `- You, to ${to} only: ${p.what}. The others see you lean in, not what you say. Keep the reply between you too, unless the speaker deliberately answers aloud. Bystanders can react to the whispering but cannot refer to details from either side of it.`
    const overheard = p.to.includes('player') ? '' : " You aren't close enough to hear it: show only what you can see."
    return `- ${nameOf(p.who)}, to ${to} only: ${p.what}.${overheard}`
  })
  return `${lines.join('\n')}\nPrivate words go in the speaker's own line; what the others could see (a lean, a lowered voice) goes in narration of its own. No one else hears them: nobody else answers them, repeats them or acts on them, only on what they saw.`
}

/** The writer's brief from the turn's plan (redesign §6.2). */
export function buildSceneWriterPrompt(content: Pack, state: GameState, plan: TurnPlan, input: string): Prompt {
  const original = state.scene!
  if (original.evidence.passages.length) {
    state = { ...state, scene: { ...original, turns: visibleTurns(original, original.cast) } }
  }
  const scene = state.scene!
  const location = locationById(content, scene.locationId)!
  const present = presentCast(scene)
  const nameOf = (id: string) => {
    const c = characterById(content, id)
    if (c) return firstName(c.name)
    const w = location.walkOns.find((x) => x.id === id)
    return w?.name ?? w?.label ?? id
  }
  const people = present.map((id) => characterById(content, id)!)
  // Portraits of everyone present; voice cards for the people in the moment (redesign §4, "The writer"). A portrait
  // holds no habits (decided 2026-11-24, user): a habit on the card came back in nearly every turn as filler.
  const used = recentlyUsed(content, scene, RECENT_USE_TURNS, scene.turns.length)
  // A stranger keeps their name as the label for their lines, and their look in the narration (m6-set-3).
  const stranger = (c: (typeof people)[number]) =>
    knownByName(content, state, c.id)
      ? ''
      : `\n(The player doesn't know ${firstName(c.name)}'s name yet. Label their lines ${firstName(c.name)}; in the narration they are "${seenAs(content, state, c.id)}" until someone names them.)`
  const cards = people.map((c) =>
    plan.focus.includes(c.id)
      ? voiceCard(firstName(c.name), c.voice, c.portrait) + stranger(c)
      : `## ${firstName(c.name)}\n${c.portrait}${stranger(c)}`
  )

  const system = [
    'You write one turn of a visual-novel RPG scene as a short scene: the conversation and what happens, in one continuous piece.',
    SCENE_STYLE,
    // Shown, not only checked (2026-11-24 writer replays): a phrase caught only after the draft costs a rewrite.
    `Never write these; a draft that uses one is sent back: ${[...OVERUSED_PHRASES, ...content.phrases].map((x) => `"${x}"`).join(', ')}.`,
    writerStage(content.tone, content.codex).text,
    SCENE_FORMAT,
    `The player is ${state.player.name} (${state.player.pronouns}): "you", in the present tense.`,
    // A portrait read as a script is played in every line (2026-11-24 play: a bartender quoting prices nobody asked
    // for, a mechanic raising machines unprompted); npc design §5 has them as tendencies, not rules.
    'Each portrait below is how that person tends to be, not a script: show it when the moment calls for it, never in every line. What it says they would talk about is small talk for when the moment has room, never a topic to raise.',
    ...cards,
    childGuard(content, state)
  ]
    .filter(Boolean)
    .join('\n\n')

  const facts = sceneFacts(content, state)
  // What the player has heard: sheet facts by id, and lore or memories said on screen, which no sheet holds (task 4).
  const sheets = new Set(facts.map((f) => f.id))
  const heard = scene.turns.flatMap((t) =>
    (t.records?.unaudited ? [] : (t.records?.said ?? [])).filter((f) => !sheets.has(f.fact) && scene.told.includes(f.fact))
  )
  const told = [
    ...facts.filter((f) => scene.told.includes(f.id)).map((f) => ({ text: f.text })),
    ...heard.filter((f, i) => heard.findIndex((x) => x.fact === f.fact) === i).map((f) => ({ text: f.text }))
  ]
  const terms = termLines(content, state)
  const felt = feelingsNow(state, plan)
  // Someone outside the moment gets how much their feeling shows, not its display line: given "gets precise: numbers,
  // valves, how long until", the writer had them volunteer a reading in every sample of the 2026-11-24 replays.
  // A feeling's display line ("gets precise: numbers, valves…") only the first time someone is on screen, or when the
  // feeling is new this turn or has risen: a mood held all evening, given its display line every turn, was a standing
  // order to play the same business (2026-11-25: a worried mechanic talked machines in every turn he was in focus).
  // Held, it says so and shows nothing more.
  const feltLine = (id: string, display = true) => {
    const f = felt[id]
    const s = f && shown(content, state, id, f, plan)
    if (!f || !s) return ''
    const before = scene.moods[id]
    const same = !!before && before.shade === f.shade
    const seen = scene.turns.some((t) => t.speakers.includes(id))
    const held = seen && same && f.intensity <= before!.intensity
    const how = held ? ', as before' : seen && same ? ', more than before' : ''
    const reads = (plan.reads ?? [])
      .filter((x) => x.target === id)
      // What a reader learned (task 9, C3): recorded either way; one in the conversation may say so, one outside it may
      // keep it to themselves, and what the player earned from their own roll always shows.
      .map((x) =>
        x.by === 'player'
          ? ' You see through to it.'
          : plan.focus.includes(x.by)
            ? ` ${nameOf(x.by)} sees through to it and may say so.`
            : ` ${nameOf(x.by)} sees through to it, and may keep it to themselves.`
      )
    return ` Feels ${feltWords(content.ruleset, f)}${how}. ${shownWords(display && !held ? s : { ...s, display: undefined })}.${[...new Set(reads)].join('')}`
  }
  const tells = new Map(plan.speakers.flatMap((s) => (s.tell ? [[s.id, s.tell]] : [])))
  // A failed read (2026-12-09): the reader's moment, planned before the dice, can say what they'd see ("this is not
  // quite her rulebook voice"); after a failed roll it gives way to finding nothing.
  const missed = new Map(
    plan.checks
      .filter(
        (c) => c.result?.degree === 'failure' && c.target && c.target !== 'player' && c.skill === content.ruleset.people.reading.skill
      )
      .map((c) => [c.who, c.target!])
  )
  // What they carry in from before the scene (2026-12-09): the director's sheet has it ("someone left a dead courier's
  // badge in her booth tonight, as a warning"), its plan often doesn't pass it on, and the writer, told not to settle what
  // the brief leaves open, couldn't say what the scene was about. The cause, never the numbers.
  const onMind = (who: string) =>
    state.aftermath
      .filter((a) => a.owner === who && !a.toward && a.reason.trim() && intensityOn(content.ruleset, a, dayOf(state.time)) > 0)
      .map((a) => clip(a.reason))
  const momentLine = (who: string) => {
    const m = plan.moments.find((x) => x.who === who)
    const before = onMind(who)
    const lands = missed.has(who) ? `watches ${nameOf(missed.get(who)!)} and finds nothing out of the ordinary` : m?.lands
    const pressure = plan.pressures.find((p) => p.who === who)
    // The director's details stay with the person: they are the terms meant to be stated this turn.
    const pool = (plan.pools[who] ?? []).filter((f) => f.source === 'plan')
    return [
      `- ${nameOf(who)}:${lands ? ` ${clip(lands)}.` : ''}${plan.addressed?.includes(who) ? ` You spoke to ${nameOf(who)}, so ${nameOf(who)} answers you first.` : ''}${m?.wants ? ` Right now ${nameOf(who)} wants ${clip(m.wants)}.` : ''}${feltLine(who)}${before.length > 0 ? ` On ${nameOf(who)}'s mind from before this scene: ${before.join('; ')}.` : ''}`,
      pressure
        ? undercurrent(
            content,
            state,
            who,
            pressure,
            tells.has(who) && tellApplies(content, state, pressure, input) ? tells.get(who) : undefined
          )
        : '',
      pool.length > 0 ? ` May draw on, if a line needs it: ${pool.map((f) => clip(f.text)).join('; ')}.` : ''
    ].join('')
  }
  const around = present.filter((id) => !plan.focus.includes(id))
  // What the people in the moment hold toward the others, notes only between them (2026-11-25 audit: fifteen lines,
  // both ways round, mostly about people who start no topic, were more wording to recite than help). A tie already
  // given as someone's undercurrent isn't given twice: said twice, it was said word for word.
  const undercurrentTies = new Set(
    plan.pressures.filter((p) => p.kind === 'tie').map((p) => `- ${nameOf(p.who)} → ${p.ref === 'player' ? 'you' : nameOf(p.ref)}:`)
  )
  const ties = speakerTies(content, state, { ...plan, speakers: plan.focus.map((id) => ({ id, intent: '' })) }).filter(
    (l) => ![...undercurrentTies].some((p) => l.startsWith(p))
  )
  const knowledge = knowledgeLines(content, state, plan)
  // What they know, apart from what they bring (Milestone 6.5 task 5, decided 2026-12-08): in each person's paragraph,
  // a fact on hand got said whether asked or not (56–62% of those offered before task 4, 38% after). Set apart as
  // background, each with what it is for, a replay of eight turns said none of 18 unneeded facts (inline: 9) and every
  // needed one.
  const sourceNote = reportNotes(content, state)
  const known = plan.focus.flatMap((who) =>
    (plan.pools[who] ?? [])
      .filter((f) => f.source !== 'plan')
      .map(
        (f) =>
          `- ${f.for?.trim() ? `If ${clip(f.for)}, ${nameOf(who)} knows: ` : `${nameOf(who)} knows: `}${clip(f.text)}.${sourceNote(who, f)}${f.unheard ? '' : " [already said; don't repeat it]"}`
      )
  )
  const claims = claimLines(content, state)
  const historyTold = historyLines(content, state)
  const recent = Object.entries(used).map(
    ([id, u]) => `- ${nameOf(id)}: ${[...u.slang.map((t) => `"${t}"`), ...u.gestures.map(wholeWords)].join('; ')}`
  )
  const stands = whereSceneStands(scene)
  const doing = plan.player_action?.doing?.trim()
  const texture = textureAt(location.texture, state.time)
  const details = placeDetails(texture, scene)
  // The place shouldn't vanish (2026-12-09: with details only when they mattered, whole tram turns lost the car). When
  // the last turns used none, the writer is asked for one small one.
  const placeQuiet =
    scene.turns.length >= RECENT_USE_TURNS && details.length === [...texture.sights, ...texture.sounds, ...texture.smells].length

  // What the writer is given besides what was said on screen, with anything that gives a deflected secret away taken out
  // (Milestone 6.6 task 3): the safe topic alone says what is kept, so a want, a fact on hand or a note can't say it.
  const deflected = deflections(content, state, plan, input)
  const brief = (text: string | false | undefined | null) => (text ? scrubbed(text, deflected).text : text)
  const why = whyHereLines(content, state, 'you')
  const room = inRoomLines(content, state, false)
  const arrived = scheduleLines(content, state).arrived
  const logged = loggedLines(content, state)
  const user = [
    `# Where you are\n${location.name}. ${location.description}`,
    `# Now\n${[nowText(content, state), arrivalText(content, state, 'you')].filter(Boolean).join('\n')}`,
    brief(premiseOf(state) && `# The situation\n${premiseOf(state)}`),
    outsideNow(content, state) && `# Outside\n${outsideNow(content, state)}`,
    brief(why.length > 0 && `# Why each person is here\n${why.join('\n')}`),
    details.length > 0 &&
      `# The place's details (one when it changes what someone hears, notices or does${placeQuiet ? '; the last turns showed none, so work one small one in this turn' : ''})\n${details.map((d) => `- ${d}`).join('\n')}`,
    told.length > 0
      ? `# What the player has been told this scene\n${told.map((f) => `- ${f.text}`).join('\n')}`
      : '# What the player has been told this scene\nNothing yet beyond what they can see.',
    // Terms on the table (Milestone 6.5 task 6), so the prose holds to what was offered and agreed, in its exact terms.
    terms.length > 0 &&
      `# Terms on the table this scene (keep to them: nothing is agreed until someone accepts on screen)\n${terms.join('\n')}`,
    claims.length > 0 && `# Claimed but never confirmed (claims, not facts: anyone may doubt or deny them)\n${claims.join('\n')}`,
    // Past events told this scene (Milestone 6.6 task 4c), in the words delivered: what happened stays as told.
    historyTold.length > 0 &&
      `# Past events told this scene (what happened stays as told; anyone else who was there may remember it differently, never as a different event)\n${historyTold.join('\n')}`,
    // Material by person, labelled as material: laid out person by person and called "this moment", it was written as
    // each one's part rather than one exchange (2026-11-24 play: a fact and a want joined into a line that answered nothing).
    brief(
      plan.focus.length > 0 &&
        `# What each person brings to this exchange (one conversation, not a turn each; draw on it when the conversation reaches it)\n${plan.focus.map(momentLine).join('\n')}`
    ),
    brief(
      around.length > 0 &&
        `# Also here (not in this conversation: they take part only for a reason the scene shows, by joining what the group with you is doing, reacting to what they could see or hear, answering when spoken to or about, cutting in when it concerns them, or carrying on with their own business; otherwise left out; a feeling that shows is in how they react)\n${around.map((id) => `- ${nameOf(id)}.${feltLine(id, false)}`).join('\n')}`
    ),
    brief(arrived.length > 0 && `# Just arrived (show them coming in)\n${arrived.join('\n')}`),
    brief(
      room.length > 0 &&
        `# In the room (not part of the scene yet: a look or a gesture at most, only when someone speaks to them, and no lines until they join)\n${room.join('\n')}`
    ),
    brief(logged.length > 0 && `# Walk-ons seen here before (the same people; keep them as they were)\n${logged.join('\n')}`),
    brief(
      ties.length > 0 &&
        `# How people here stand with each other (background, never said as written; each line is what the first person knows of the second, and theirs alone)\n${ties.join('\n')}`
    ),
    brief(
      known.length > 0 &&
        `# What they know, if it comes up (background: most turns use none of it; a fact is said only when the conversation asks for it)\n${known.join('\n')}`
    ),
    knowledge.length > 0 && `# Who knows what\n${knowledge.join('\n')}`,
    // A kept secret is never what the turn turns on (2026-12-09 scored run: told the rule, the director still made the
    // stakes "whether Ada gives a real reason" in all three plays, and she told it in one). Said by code beside them.
    plan.stakes &&
      `# What's at stake\n${brief(plan.stakes)}${plan.pressures
        .filter((p) => p.kind === 'secret' && plan.focus.includes(p.who))
        .map((p) => `\n${nameOf(p.who)} keeps the secret underneath, whatever this turns on.`)
        .join('')}`,
    plan.leaves.length > 0 &&
      `# Leaving this turn\n${listed(plan.leaves.map(nameOf))} ${plan.leaves.length === 1 ? 'leaves' : 'leave'}. Show them going.`,
    privateText(plan, nameOf) && `# Said privately this turn\n${privateText(plan, nameOf)}`,
    // A past event the director planned (task 4c): one account for everyone who was there.
    brief(
      (plan.history ?? []).length > 0 &&
        `# Their past, if it comes up (one account for everyone who was there: each may tell it their own way or disagree about why, never as a different event; told only when the conversation asks for it)\n${plan
          .history!.map((h) => `- ${nameOf(h.who)}${h.with.length > 0 ? `, with ${listed(h.with.map(nameOf))}` : ''}: ${h.event}`)
          .join('\n')}`
    ),
    plan.move && `# Setting off\n${settingOffText(content, state, plan.move)}`,
    brief(plan.walk_ons.length > 0 && `# Walk-ons\n${plan.walk_ons.map((w) => `- ${nameOf(w.id)}: ${w.line}`).join('\n')}`),
    // A natural close is a pause, not an ending (Milestone 6 task 9, finding A4): the player may play on.
    plan.end_scene &&
      '# The moment is winding down\nLet it settle on a natural pause, with everyone still where they are. No one leaves unless the brief says so.',
    "A player's account of what someone said is a claim. Use what the listener actually heard. If the words are missing, leave them uncertain. Never invent a quote or promise to match the claim.",
    scene.turns.length > 0 && 'Answer the point without echoing the question. Let a gesture stand once.',
    recent.length > 0 &&
      `# Used already: slang in the last turns, gestures this scene (don't repeat these, or bring back the things in them)\n${recent.join('\n')}`,
    brief(plan.avoid.length > 0 && `# Avoid\n${plan.avoid.join('; ')}`),
    // The thread last, nearest the writing, in the order it happened: how the scene opened, the turns since, where that
    // left things, the last turns as written, what the player just did, and what the dice made of it.
    scene.opening && scene.opening.length > 0 && `# How the scene opened\n${scene.opening.map((b) => b.text).join('\n')}`,
    scene.summary && `# Earlier in the scene\n${scene.summary}`,
    stands.length > 0 && `# Where the scene stands (all of it stays true unless a line changes it)\n${stands.join('\n')}`,
    scene.turns.length > 0 &&
      `# Last turns\n${scene.turns
        .slice(-RECENT_TURNS)
        .map((t) => turnText(content, state.player.name, t))
        .join('\n\n')}`,
    cutIn(content, state) && `# Cut in\n${cutIn(content, state)}`,
    `# The player says or does\n${input}${doing ? `\nWhat they're doing: ${clip(doing)}.` : ''}`,
    plan.checks.some((c) => c.result) &&
      `# What the rolls decided (this happens; honor it)\n${plan.checks
        .filter((c) => c.result)
        .map((c) => checkEvent(content, c, plan))
        .join('\n')}`,
    'Write the scene from where it stands: it answers everything the player just said and did, and every line after it follows from the one before it.'
  ]
    .filter(Boolean)
    .join('\n\n')

  return { system, user }
}

/**
 * Someone saying what only another knows (redesign §6.4, new): a dialogue beat that carries a run of
 * `OWNED_PHRASE_WORDS` words, at least `OWNED_CONTENT_WORDS` of them content words, from a fact or secret its speaker
 * can't say (another's knowledge they haven't heard, a secret they don't hold or know). Matched on whole runs of words,
 * not keywords: a secret's keywords are what touch it, and saying "the client" gives nothing away. A run that is also in
 * what the speaker knows (lore open to them, their own facts) is theirs to say: a place's news is often in a card too.
 */
/**
 * Words before a run that make it asked about, not said: wanting or not knowing, asking, wondering, "whether" and "if"
 * (2026-12-08). A plain "I know …" is a claim, so "know" alone doesn't count.
 */
const ASKING =
  /\b(?:wants? to know|wanted to know|like to know|need to know|don'?t know|doesn'?t know|didn'?t know|do (?:you|they|we) know|does (?:she|he|it) know|no idea|ask(?:s|ed|ing)?|wonder(?:s|ed|ing)?|whether|if)\b/

/**
 * Whether a run of another's words sits in a question or a wish to know: in a direct question, or after a word
 * of asking or not knowing in the same sentence (2026-12-08 replay: "I want to know what's in the case" and "we don't
 * know what's in the case" were sent back as saying what only the holder knew, in 2 of 3 drafts). Asking isn't saying.
 */
function askedAbout(line: string, run: string): boolean {
  // A later assertion in the same beat must be checked even if an earlier question
  // contains the same phrase. A question mark on a statement grants no exception.
  const sentences = line
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => ({
      words: ' ' + plainWords(sentence).join(' ') + ' ',
      question:
        /^(?:who|what|where|when|why|how|can|could|does|did|do|has|have|is|are|will|would|was|were)\b/i.test(sentence.trim()) &&
        sentence.trim().endsWith('?')
    }))
    .filter(({ words }) => words.includes(' ' + run + ' '))
  return (
    sentences.length > 0 &&
    sentences.every(({ words, question }) => {
      const at = words.indexOf(' ' + run + ' ')
      return question || ASKING.test(words.slice(0, at) + ' ' + run.split(' ')[0])
    })
  )
}

export function ownedProblems(content: Pack, state: GameState, parsed: ParsedReply): Problem[] {
  const scene = state.scene!
  const facts = sceneFacts(content, state).filter((f) => f.kind === 'knows' || f.kind === 'secret')
  const theirs = new Map<string, string>()
  const ownWords = (speaker: string): string => {
    if (!theirs.has(speaker)) {
      const c = characterById(content, speaker)
      const lore = c
        ? content.codex.filter((e) => knows(content.setting, e, knowerOf(c))).flatMap((e) => [e.summary, e.full, e.stage ?? ''])
        : []
      const said = facts.filter((f) => canSay(scene, f, speaker)).map((f) => f.text)
      // Public location names and their descriptions may occur in private records too. Only use the
      // speaker's accessible version, never the director's conditions or the contents of an unopened case.
      const publicFacts = personalKnowledge(content, state, speaker)
        .filter(({ entry }) => entry.audience.common && entry.kind === 'fact')
        .map(({ account }) => account.meaning)
      theirs.set(speaker, ` ${plainWords([...lore, ...said, ...publicFacts].join(' . ')).join(' ')} `)
    }
    return theirs.get(speaker)!
  }
  const present = presentCast(scene)
  const privateMaterial = [
    ...state.relations
      .filter((r) => present.includes(r.from) && r.note)
      .map((r) => ({ owner: r.from, about: [r.from, r.to], text: r.note! })),
    ...Object.entries(state.playerTies).flatMap(([id, t]) =>
      present.includes(id) && t.note ? [{ owner: id, about: [id], text: t.note }] : []
    )
  ]
  const problems: Problem[] = []
  // A public location can occur inside another person's much longer private statement. Do not
  // treat a run crossing the place name as the answer to a character's speculation about it.
  const theories = theoriesOf(scene)
  const places = content.locations.map((l) => plainWords(l.name).join(' ')).filter(Boolean)
  parsed.beats.forEach((b, i) => {
    if (b.kind !== 'dialogue') return
    const said = ` ${plainWords(b.text).join(' ')} `
    const locations = places.filter((place) => said.includes(' ' + place + ' ') && ownWords(b.speaker).includes(' ' + place + ' '))
    // A speaker may repeat their own exact theory. A copied answer is still checked.
    const repeated = theories.some((t) => t.heard.includes(b.speaker) && passageText(b.text) === passageText(t.text) && t.by === b.speaker)
    // Exclude only runs crossing an actual occurrence of a public name. Check the
    // remaining words separately even in a question or a mixed statement.
    const withoutPlaces = locations.reduce((line, place) => line.replaceAll(' ' + place + ' ', ' | '), said)
    const aboutPlace = (run: string) => !withoutPlaces.includes(' ' + run + ' ')
    for (const f of facts) {
      const kept = f.kind === 'secret' ? secretById(content, state, f.id) : undefined
      const knows = canSay(scene, f, b.speaker) || (!!kept && secretKnowers(content, state, kept).includes(b.speaker))
      if (knows) continue
      const copied =
        kept &&
        [kept.entry.short, ...kept.entry.text.split(/(?<=[.!?])\s+/)].find(
          (line) => plainWords(line).length >= OWNED_PHRASE_WORDS && quotedIn(line, b.text)
        )
      if (repeated && !copied) continue
      const hit =
        copied ||
        runs(f.text, OWNED_PHRASE_WORDS).find(
          (r) => said.includes(` ${r} `) && !ownWords(b.speaker).includes(` ${r} `) && !askedAbout(b.text, r) && !aboutPlace(r)
        )
      if (!hit) continue
      const holder = firstName(characterById(content, f.owner)?.name ?? f.owner)
      const speaker = firstName(characterById(content, b.speaker)?.name ?? b.speaker)
      problems.push({
        kind: 'unowned-fact',
        beat: i + 1,
        text: hit,
        fix: `Beat ${i + 1}: ${speaker} says what only ${holder} knows ("${hit}"). Have ${speaker} ask, guess or say nothing about it.`
      })
      return
    }
    // Another person's note about someone, in the words the brief gives it (2026-11-24 play:
    // what the writer sees for everyone came out of someone it doesn't belong to). Word for word only: a rewording
    // isn't caught here, and the style guide's rule on what each person knows does the rest.
    for (const m of privateMaterial) {
      if (m.about.includes(b.speaker)) continue
      const hit = runs(m.text, OWNED_PHRASE_WORDS).find(
        (r) => said.includes(` ${r} `) && !ownWords(b.speaker).includes(` ${r} `) && !askedAbout(b.text, r)
      )
      if (!hit) continue
      const holder = firstName(characterById(content, m.owner)?.name ?? m.owner)
      const speaker = firstName(characterById(content, b.speaker)?.name ?? b.speaker)
      problems.push({
        kind: 'unowned-fact',
        beat: i + 1,
        text: hit,
        fix: `Beat ${i + 1}: ${speaker} says what is ${holder}'s own ("${hit}"). Have ${speaker} ask, guess or say nothing about it.`
      })
      return
    }
  })
  return problems
}
