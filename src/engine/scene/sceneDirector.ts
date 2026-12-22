import type { Ruleset } from '@engine/rules'
import { firstName, type Prompt } from '@engine/core'
import { characterById, type Pack } from '@engine/pack'
import { hearersOf, type GameState } from '@engine/state'
import { type Briefs } from './brief'
import { directorContext, sceneSoFar, shadeNames, whereSceneStands } from './context'
import { gatherScene, type Gathered } from './gather'
import { turnLore, type TurnLore } from './lore'
import { APPROACHES, MAX_CHECKS, MAX_SPEAKERS, type PoolFact } from './planShape'
import { MOMENT_WORDS } from './scenePlan'
import { buildBriefs } from './sheets'
import { reportNotes } from './retrieval'
import { presentCast } from './sceneText'
import { placeLines } from './travel'
import { inRoomLines, loggedLines, scheduleLines } from './room'
import { outcomeLines } from './outcomes'

/**
 * The `scene` pipeline's director: a game master, not a playwright (scene system redesign §4; Milestone 5 plan, task 2).
 * It sets up the moment and what's at stake and plans no lines: no order, no wording. What could press on each person
 * comes from the game (`gatherScene`), so it chooses among real options; the facts each may draw on are the game's pool.
 * Short rules and one example, in place of the situation director's long list (redesign §3, "examples over rules").
 */
export const sceneDirectorRules = (
  r: Ruleset
): string => `You are the game master of a visual-novel RPG scene. A writer writes the scene; you set up the moment it comes out of. You don't write prose, dialogue, or the order of lines. Return JSON.

Return only this JSON object:
{
  "player_action": {"doing", "uncertain", "reading"},
  "checks": [{"id","who","skill","difficulty","target","stakes","cost","edge","edge_reason","depends_on"}],
  "focus": ["id"],
  "moments": [{"who","feels","lands","wants"}],
  "pressures": [{"who","kind","secret","with","touched","approach"}],
  "draws_on": [{"who","facts":[{"id","for","answers"?}]}],
  "details": [{"who","text"}],
  "stakes": "...",
  "walk_ons": [{"id","line"}],
  "avoid": [],
  "time": "...",
  "leaves": ["id"], "end_scene": true,
  "move": {"to","with"},
  "set_accompanying": [{"who","reason","until"}], "end_accompanying": [{"who","reason"}],
  "draw_in": ["id"], "stays": [{"who","reason"}],
  "private": [{"who","to","what"}],
  "history": [{"who","with","event"}],
  "settle": [{"rumor","check","action","reason","finding","at","says"}]
}

- Start from what the player just did. Whoever the player spoke to, asked or turned to answers the player first, about what the player said or did; anything of their own comes after, if at all. People are in the moment: what they say and do comes from what just happened (what was said to them, who is there, how they feel right now); their secrets and ties are part of them and press only when the moment touches them. Everything else in the plan follows from that.
- Take a change of subject seriously. When people are asked to do something personal together, let each respond to that request on its merits. A stalled task can wait. Do not replace an explicit request with another task suggested by the setting.
- Treat a player's recollection as their account. Check what each listener actually heard. If the wording is uncertain, leave it uncertain. Never give a speaker invented visits, observations or quotations as support.
- Plan from where the scene stands: what it has settled (where people are, what was asked, offered, agreed, refused or ordered, and at what price) stays settled. A moment, a fact or a detail never undoes it unless someone is meant to change their mind, and then the moment says so.
- player_action: doing: everything the player says and does this turn, every part, in plain words; the writer answers all of it. uncertain: true only for an attempt whose outcome is in doubt (persuading, sneaking, climbing, fixing, studying someone closely). Talking someone into what they don't want to do is an attempt (persuading, bargaining, bluffing, threatening), even when it is also a decision they face: pushing someone who refuses or resists gets a check. Plain talk, questions and a favor the other person is willing to consider are not. reading: the id of the person the player is trying to read (watching their face, studying them, looking for a lie); leave it out otherwise. Asking a question is not reading.
- checks: only for an uncertain attempt by the player or a character, or someone reading another. At most ${MAX_CHECKS}. who is "player" or a character id. skill is one of: ${r.skills.map((x) => x.id).join(', ')}. difficulty is one of: ${r.difficulties.map((d) => d.word).join(', ')}; leave it out for a reading check, since the game sets it. target: the one being read. stakes: a complete sentence saying what happens on success, with the actor named, in plain terms the other side can't meet another way: what was asked for, whole ("Ada puts coin on the table tonight", not "half the fee"), never a figure of your own. cost: a second complete sentence stating a concrete complication if this succeeds at a cost. Keep it possible in this scene.${r.people.lying ? ` A lie (${r.skills.find((x) => x.id === r.people.lying!.skill)?.name ?? r.people.lying.skill}): stakes say how it lands (believed, smooth); a secret behind it stays kept whatever the roll, and the game says what a failed lie looks like.` : ''}
- Seeing through someone: when a person in focus dodges or lies about a live secret, and "could see through" names someone below, give the first eligible reader a check using ${r.skills.find((s) => s.id === r.people.reading.skill)?.name ?? r.people.reading.skill}, with the holder as target, unless nothing gives them a reason to look. Success means they notice the dodge, never what is hidden. A reader already in focus may have lands say what drew their attention, never what they find: the roll decides that. A reader outside focus needs no moment for the check. The player reads only the person player_action.reading names.
- focus: who the moment is about, at most ${MAX_SPEAKERS}. Start with whoever the player addressed, then anyone who would naturally answer or is directly affected by what the player did; add no one just because they have something of their own. The people in focus carry the exchange. Anyone else present answers briefly only when someone speaks to them or about them; otherwise they are left out, unless the player would see a reaction that matters. A bystander owes no gesture. Someone out of the player's earshot can be in focus: the writer shows them from where the player is, by what they do, not what they say.
- moments: one for each person in focus. feels: what they really feel now, whatever they show: {"shade","family","intensity","reason"}; shade from the list below (a shade, never a family's name), family only when the shade is under more than one, intensity 1 to 5, reason in a few words. Leave it out to keep what they felt before, but only while its reason still holds: when the reason has weakened or passed (the question was answered, the worry turned out wrong, the danger left), give the feeling at a lower intensity, or a new one. A feeling that holds needs no showing. A mask hides a feeling and never lessens it; a feeling eases at most one step a turn. lands: how what was just said or done lands on them, in plain situational words: about the people and the exchange, never the room. When the moment turns on something the player can see or ask about (an object, a job, the person behind something), lands says in a few words what this person takes it to be or knows of it ("the dead courier's badge left in her booth as a warning", "she knows nothing of the case but that it's sealed"), so nobody has to make it up. The place's sights and sounds are the writer's, and put in a moment they became something to talk about. A moment is planned before the dice: when a check decides how someone responds (agreeing, believing, giving way), their lands and wants hold whatever it rolls: how the demand lands and what they want to protect, never that they are already willing, will agree or are convinced. wants: optional. Leave it out when their answer speaks for itself. Give it only when an immediate intention explains how they respond (keeping a friend's confidence, getting someone out of a bad deal), as something they do toward the person in front of them, never watching, testing, hiding or steering. Each at most ${MOMENT_WORDS} words, never dialogue.
- pressures: at most one per person in focus, and usually none. From "What could press" below, or a secret on someone's sheet when what was just said asks after what it hides, by referring back to a thing said on screen in the last turns ("What's in it?" just after someone named the crate, when what the crate holds is the secret; not "How heavy is it?", and not a question about the pay, the job or what to do next); then touched is that thing as it was said ("the crate"). A pronoun alone refers to nothing that wasn't said. kind is "secret" (secret: its id; approach: ${APPROACHES.join(', ')}; touched: the words that touched it) or "tie" (with: the other person's id, or "player"). A pressure is an undercurrent: it shapes what they choose, avoid or notice, and is rarely what they talk about. Someone keeping a secret keeps it this turn, even asked straight out: their moment and the stakes never make telling it the question. They tell it only when their sheet says they would tell the player now, and then it is no pressure.
- draws_on: ids from a person's list under "Facts they could draw on", only for what the player just asked about, or for the terms someone is stating this turn (the job, the price, the time, the place), so nobody has to make them up. A fact on hand gets used, so give none unless a line needs it; most turns need none. For someone other than the person addressed, add "answers": copy the player's current question or request exactly when this fact answers it, even in different words. Each needs id and for. The for clause says when it is needed, as the words after "If": what someone else asks or puts to them ("someone asks whether the boat came in", "someone names a price"), never the holder's own choice to say it ("she comes to the pay"), nor a subject that is always in the air ("someone asks what it pays", not "the pay comes up"); the writer is given the fact only on that condition.
- details: a concrete detail a person in focus will need that no listed fact holds (a price, a time, a place, a name), as bare data, a label and a value ("the pay: sixty a head"), never what someone does or says, and never a secret. At most ${r.scene.details}; most turns need none.
- stakes: usually leave it out. Give it only when someone faces a concrete decision this turn (to agree, refuse, pay, open a door, hold the car): the decision, in a sentence. A check's own stakes already say what success accomplishes; add scene stakes on a checked turn only for a further decision. Never a thread nobody raised, and never a question the scene has settled. Not what will happen: the writer finds that in the moment.
- A plan gives nobody knowledge. Ground theories and revisions in that speaker's observations or attributed reports. Never use a hidden answer to suggest a guess or invent corroborating evidence. Someone may ask about another's secret, guess, suspect or deny it; a secret is confirmed only by its holder, by someone who knows it, or by what is shown on screen.
- walk_ons: only when the player speaks to them, or they have news that changes things. leaves: anyone who walks out this turn, for any reason that fits who they are and what just happened: told to go with nothing keeping them, done with their business, called away, or driven out (storming off in anger, fleeing in fear, hurrying to act on something they just realized); never anyone in the player's party; the writer shows them going; leave it out when nobody goes. end_scene: true at a natural close (the player says goodbye, the business is done, nothing is left hanging); it only offers the player the end, and they may play on; leave it out otherwise. avoid: point out distinctive recent phrases and gestures to retire. Give a new reaction instead of replaying the question, a stock expression or the last movement.
- time: how long this turn takes in the story, one of: ${r.clock.durations.map((d) => d.word).join(', ')} (shortest first). A few lines of talk take ${r.clock.durations[0]!.word}${r.clock.durations[1] ? ` or ${r.clock.durations[1].word}` : ''}; longer only when the player waits, works, searches, eats, or the talk runs on.
- move: only when the player sets off somewhere else now, alone or asking someone along ("I head back to the market", "walk with me down to the docks", "let's find somewhere to eat"); leave it out otherwise. to: a place under "Places the player could go", by its name; for somewhere unnamed, the nearest place there that fits. with: anyone present who goes too; the player's party and anyone going along always come, and the rest stay. Asking someone along doesn't wait on their answer: the player goes this turn, and with says whether they came. A move to another tier ends the scene.
- set_accompanying: someone present who agrees to go along with the player for a while without joining the party (the player asks, or they offer and the player accepts). reason: why, in a few words. until: a place or a time, in words, or leave it out. end_accompanying: someone going along who stops, and why.
- draw_in and stays: see "In the room", "Time here ends soon" and "Time here is over" below, when there are any.
- private: only when someone means words for some of those present and not the rest: the player whispers to one person or asks for a word alone, or someone takes another aside. who: "player" or an id; to: the ids it is for ("player" for the player); what: the gist, in a few words. For a private exchange list both the player's question and the private response separately. Nobody else hears those words; they see only what anyone could see (a lean, a lowered voice). Most turns have none. A past line marked as heard only by some: no one else knows its words, so no one else answers them, repeats them or acts on them.
- history: only when someone in focus will likely tell of something they lived through (asked how they met, what happened that night) and no listed fact or memory holds it. who: the one who would tell it; with: the ids of the others who were there, never "player" (the player's past is theirs to tell); event: what anyone there would have seen happen, in one sentence, without how it felt or why, fitting everything established. One account for everyone who was there: each may tell it their own way, never as a different event. Most turns have none.
- depends_on: omit for ordinary checks. When testing a rumor, first describe the check's scope, independently of your intended finding. Use {"scope":"effect","same_observation_possible":true,"rumor":"rumor.id"} when observing a symptom or consequence. Could two different causes produce the exact observation in stakes? A damaged lock can establish damage even if nobody burgled the house. The same damage from wear is possible. Leave responsibility open. Use scope "claim" only for testing the specific act, actor and conditions, "other" for anything else. Only if resolving these stakes requires the answer itself, give scope "claim", same_observation_possible false, and the exact rumor id (or "new"). Otherwise leave settle empty.
- settle: usually []. Only when resolving a concrete attempt or observation THIS turn depends on the allegation. Cite its matching check id in check or, for an unrolled action, copy the complete unquoted player action sentence in action. Discussion, requests for comment, claims and retellings alone always give []. Reuse its listed id for any retelling. For genuinely new talk use rumor "new", at "input" or a single passage id (e.g. "t1.2"), and says quoting the self-contained claim there with actor, negation and conditions. Never settle an already decided question.
- reason: privately state what actually happened in a few words. Then finding: "as_claimed" if the specific allegation holds, "ruled_out" if false, "other_cause" if something else alone caused the effect, "effect_only" if only the effect is known, "unknown" otherwise. The last two leave the rumor open. If someone alleges sabotage, damage alone is effect_only, an accident alone is other_cause. A successful check reveals only what can be found. Nobody learns the private reason.
- Relationship tags (what people are to each other) change only after the scene, from what happened in it: play out a wedding, a breakup or a hiring, and never plan the tag change.
- Never decide, say or do anything for the player.
- Shades by family: ${shadeNames(r)}.

Example. The player sits down at the table and asks Ada, a dock clerk, whether the night boat came in; Ben, who owes Ada money, is at the table. Nothing touches a secret, and nothing is being decided.
{"player_action": {"doing": "sits down at the table and asks Ada about the night boat", "uncertain": false}, "checks": [], "focus": ["ada"], "moments": [{"who": "ada", "lands": "a plain question about her own ledger; she likes being asked"}], "pressures": [], "draws_on": [{"who": "ada", "facts": [{"id": "ada.k2", "for": "someone asks whether the night boat came in"}]}], "walk_ons": [], "avoid": [], "time": "${r.clock.durations[0]!.word}"}

Example. Next, the player asks Ada to hold the boat for a friend who is running late. Ada likes the player and is willing to consider it, so it is her decision, with no check; had she refused and the player kept pushing, it would be an attempt with a check.
{"player_action": {"doing": "asks Ada to hold the night boat for a friend who is late", "uncertain": false}, "checks": [], "focus": ["ada"], "moments": [{"who": "ada", "lands": "a favor from a friend, and the boat can wait a few minutes", "wants": "to help without the harbor office hearing of it"}], "pressures": [], "stakes": "whether Ada holds the boat", "walk_ons": [], "avoid": [], "time": "${r.clock.durations[0]!.word}"}`

/** What the game gathered, for the director: what could press on each person, who could see through them, and what was live lately. */
function pressureLines(content: Pack, state: GameState, g: Gathered): string[] {
  const name = (id: string) => (id === 'player' ? state.player.name : (characterById(content, id)?.name ?? id))
  const first = (id: string) => (id === 'player' ? state.player.name : firstName(name(id)))
  return presentCast(state.scene!).flatMap((id) => {
    const o = g.options[id]
    if (!o) return []
    const parts: string[] = []
    for (const s of o.secrets)
      parts.push(
        s.how === 'follow-up'
          ? `Secret [${s.id}], still live: the player is following up on it ("${s.by}")`
          : `Secret [${s.id}], touched by "${s.by}"`
      )
    const readers = g.readers[id] ?? []
    if (readers.length > 0)
      parts.push(
        `Could see through ${first(id)}: ${readers.map((r) => `${first(r.who)} [${r.who}], who knows ${first(id)} (${r.knows.replace(/[.\s]+$/, '')})`).join('; then ')}`
      )
    if (o.ties.length > 0)
      parts.push(
        `Ties in play: ${o.ties.map((t) => `${first(t.with)} [${t.with}]${t.words ? ` (${t.words})` : ''}${t.how === 'named' ? ', not here, just named' : ''}`).join('; ')}`
      )
    const recent = g.recent[id] ?? []
    if (recent.length > 0)
      parts.push(`Live lately: ${recent.map((x) => (x.kind === 'tie' ? `tie to ${first(x.ref)}` : `secret [${x.ref}]`)).join(', ')}`)
    return parts.length > 0 ? [`- ${name(id)} [${id}]. ${parts.join('. ')}.`] : []
  })
}

// Out-of-date knowledge is theirs to say and the director's to know (knowledge pool design §9): the world answers
// above govern outcomes, never this.
const factLine = (f: PoolFact) =>
  `- [${f.id}] ${f.text}${f.unheard ? '' : ' (the player has heard this)'}${f.stale ? ' (out of date: what they last learned; things have changed since)' : ''}`

/**
 * Each person's fact pool, by id, marked when the player has heard it. The place's news is anyone's, so it is listed
 * once rather than under every name (on the bar scene, four times).
 */
function poolLines(content: Pack, state: GameState, g: Gathered): string[] {
  const present = presentCast(state.scene!)
  const place = [
    ...new Map(present.flatMap((id) => (g.pools[id] ?? []).filter((f) => f.source === 'place')).map((f) => [f.id, f])).values()
  ]
  const source = reportNotes(content, state)
  const own = present.flatMap((id) => {
    const pool = (g.pools[id] ?? []).filter((f) => f.source !== 'place')
    if (pool.length === 0) return []
    return [`${characterById(content, id)?.name ?? id} [${id}]:\n${pool.map((f) => factLine(f) + source(id, f)).join('\n')}`]
  })
  return [...own, ...(place.length > 0 ? [`Anyone here (the place's news):\n${place.map(factLine).join('\n')}`] : [])]
}

/** Where the player could go, for `move` (Milestone 6 task 5): the places they know, then nearby places they don't yet. */
function placesText(content: Pack, state: GameState): string | undefined {
  const { known, nearby } = placeLines(content, state)
  if (known.length === 0 && nearby.length === 0) return undefined
  return [
    `# Places the player could go (for move: how long it takes; another tier ends the scene)`,
    ...known,
    ...(nearby.length > 0 ? ['Nearby, not yet known to the player (only for a request to find somewhere):', ...nearby] : [])
  ].join('\n')
}

/** The scene director's prompt, from what the game gathered this turn. */
export function buildSceneDirectorPrompt(
  content: Pack,
  state: GameState,
  input: string,
  lore: TurnLore = turnLore(content, state, input),
  briefs: Briefs = buildBriefs(content, state, input, lore),
  gathered: Gathered = gatherScene(content, state, input, lore, briefs)
): Prompt {
  if (!state.scene) throw new Error('No scene in progress')
  const system = [sceneDirectorRules(content.ruleset), ...directorContext(content, state, lore, briefs)].join('\n\n')
  const so = sceneSoFar(content, state, lore)
  // What each turn changed, all of the scene (Q4 gave the last turn's only; widened 2026-11-25 for continuity).
  const stands = whereSceneStands(state.scene)
  const pools = poolLines(content, state, gathered)
  const pressing = pressureLines(content, state, gathered)
  const room = inRoomLines(content, state, true)
  const sched = scheduleLines(content, state)
  const logged = loggedLines(content, state)
  // The outcome lookup (Milestone 6.6 task 5): what governs outcomes here, known or not, and the rumors tied to it.
  const outcomes = outcomeLines(gathered.outcomes)
  // Live turn records include private dialogue and gestures even when the
  // passage carries no knowledge receipt. Use the same audience as witnesses.
  const scene = state.scene
  const privateLines = scene.turns.flatMap((turn, index) => {
    const lines = turn.records?.private ?? []
    if (!lines.length) return []
    return [`Turn ${index + 1}: ${lines.map(({ at }) => `${at} heard only by ${hearersOf(scene, index, at).join(', ')}`).join('; ')}`]
  })
  const restrictions = state.scene.evidence.passages.flatMap((p) => {
    if (p.provisional || p.audience.length === 0) return [p.turn + ' beat ' + (p.beat + 1) + ': no listener may react to the words.']
    return [p.turn + ' beat ' + (p.beat + 1) + ': only ' + p.audience.join(', ') + ' heard the words.']
  })
  const user = [
    ...so.before,
    restrictions.length > 0 &&
      '# Restricted passages. Never give other listeners reactions or goals based on the words.\n' + restrictions.join('\n'),
    outcomes.facts.length > 0 &&
      `# How things stand here, for resolving actions only (it holds whether or not anyone present knows it; never grant a speaker knowledge from it)\n${outcomes.facts.join('\n')}`,
    outcomes.rumors.length > 0 &&
      `# Rumors tied to this (private). Judge the underlying allegation, including WHO did WHAT. For an alleged act, identify its cause first. Different cause alone = other_cause. Cause unknown = effect_only or unknown. Only the accused doing it = as_claimed. Keep to the conditions. Never grant a speaker knowledge from this.\n${outcomes.rumors.join('\n')}`,
    stands.length > 0 && `# Where the scene stands (all of it stays true unless someone changes it on screen)\n${stands.join('\n')}`,
    ...so.after,
    pressing.length > 0
      ? `# What could press on each person this turn (at most one each; usually none)\n${pressing.join('\n')}`
      : '# What could press on each person this turn: nothing.',
    pools.length > 0
      ? `# Facts they could draw on (ids for draws_on)\n${pools.join('\n\n')}`
      : '# Facts they could draw on: none this turn.',
    sched.arrived.length > 0 && `# Just arrived (on their own schedule)\n${sched.arrived.join('\n')}`,
    // People keep their own hours (task 9, R7: guidance sits beside the list it governs, shown only when there is one).
    sched.soon.length > 0 &&
      `# Time here ends soon (they may start to wrap up, but stay until their time is over unless the scene sends them sooner)\n${sched.soon.join('\n')}`,
    sched.over.length > 0 &&
      `# Time here is over (each goes in leaves this turn, unless the scene has given them a reason to stay: then in stays, with the reason in a few words; anyone in neither leaves anyway)\n${sched.over.join('\n')}`,
    room.length > 0 &&
      `# In the room (over the scene's cap: a look or a gesture, never a line or a moment. draw_in: anyone here the player speaks to, or who comes into the conversation; they join the scene after this turn if there's room)\n${room.join('\n')}`,
    logged.length > 0 && `# Walk-ons seen here before (the same people; keep them as they were)\n${logged.join('\n')}`,
    placesText(content, state),
    `# The player says or does\n${input}`,
    privateLines.length > 0 &&
      '# Private exchanges by turn and line. Check each moment, including lands, against its listener. A public question reveals only what it says. Never invent a prior report, memory or common knowledge to give someone a detail from a private exchange. They can ask or speculate from what they heard.\n' + privateLines.join('\n'),
    'Return the JSON plan.'
  ]
    .filter(Boolean)
    .join('\n\n')
  return { system, user }
}
