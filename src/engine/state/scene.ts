import { NotesSchema } from '@engine/knowledge'
import { z } from 'zod'
import { IdSchema } from '@engine/core'
import { FeelingSchema, MetersSchema } from '@engine/characters'
import { SceneSetupSchema } from '@engine/world'

/** One click of the VN text box: a line of narration, or one character's line (director writer §2). */
export const BeatSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('narration'), text: z.string() }),
  z.object({ kind: z.literal('dialogue'), speaker: z.string(), text: z.string() })
])
export type Beat = z.infer<typeof BeatSchema>

/** A check as rolled by the game, kept with the turn so the player can see it and the summary can use it. */
export const RolledCheckSchema = z.object({
  id: z.string(),
  who: z.string(),
  skill: z.string(),
  difficulty: z.string(),
  stakes: z.string(),
  natural: z.number().int(),
  total: z.number().int(),
  dc: z.number().int(),
  degree: z.enum(['strong', 'success', 'cost', 'failure']),
  line: z.string()
})
export type RolledCheck = z.infer<typeof RolledCheckSchema>

/** Where a record came from in a turn: the player's words, or a beat by its 1-based number. */
const AtSchema = z.union([z.literal('player'), z.number().int().positive()])

/**
 * A secret the bookkeeper saw come out (milestone 4c, decided 2026-11-18, user, J–L): `confirmed` by someone who could
 * say it (its holder not keeping it, someone who knew it, or the player who knew it), or `discovered` when the prose
 * showed the fact itself. `by` is a character id, `player`, or `narration`; `to` is everyone present but its holder.
 */
const SecretOutSchema = z.object({
  secret: z.string(),
  by: z.string(),
  at: AtSchema,
  words: z.string(),
  how: z.enum(['confirmed', 'discovered']),
  to: z.array(z.string())
})
/**
 * One change to the terms on the table (Milestone 6.5 task 6). `kind`: an offer or demand made (`offer`), a
 * counteroffer to `term` (`counter`), its acceptance, refusal or withdrawal. `by` is who did it, from the line.
 */
export const TermChangeSchema = z.object({
  /** Intended recipient. An unaddressed proposal stays open until clarified. */
  to: z.string().optional(),
  kind: z.enum(['offer', 'counter', 'accept', 'decline', 'withdraw']),
  /** The term this change is about; for an offer or counteroffer, the id it opens. */
  term: z.string().optional(),
  /** For a counteroffer: the term it answers. */
  answers: z.string().optional(),
  what: z.string().default(''),
  by: z.string(),
  at: AtSchema,
  words: z.string().default('')
})
export type TermChange = z.infer<typeof TermChangeSchema>
/**
 * A term on the table: who put it forward, to whom it stands, the exact terms (price, schedule, conditions), and what
 * became of it. `open` until accepted, declined, withdrawn or countered; a counteroffer is a term of its own that
 * answers another (`answers`). Payment is not tracked here: it needs a payment event (facts design §8).
 */
export const TermSchema = z.object({
  /** Intended recipient. An unaddressed proposal stays open until clarified. */
  to: z.string().optional(),
  id: z.string(),
  by: z.string(),
  what: z.string(),
  turn: z.string(),
  answers: z.string().optional(),
  /** Who heard it made, when it was made in a private line (Milestone 6.6 task 4b); absent when everyone present did. */
  heard: z.array(z.string()).optional(),
  status: z.enum(['open', 'accepted', 'declined', 'withdrawn', 'countered']),
  closedBy: z.string().optional(),
  closedTurn: z.string().optional()
})
export type Term = z.infer<typeof TermSchema>
/** A secret that came up without coming out: a guess, a leak (said as known by someone who couldn't know it), or a case left for review. */
const SecretNoteSchema = z.object({ secret: z.string(), by: z.string(), at: AtSchema, words: z.string(), why: z.string().optional() })

/**
 * What a turn did on screen, as the bookkeeper recorded it after the turn was shown (milestone 4c), or as the plan
 * gives it when that call failed (`source: 'plan'`). Only `out` teaches anyone a secret; a leak is the speaker's claim
 * and teaches no one (decided 2026-11-18, user).
 */
export const BookkeepingSchema = z.object({
  source: z.enum(['bookkeeper', 'plan']),
  out: z.array(SecretOutSchema).default([]),
  leaks: z.array(SecretNoteSchema).default([]),
  guesses: z.array(SecretNoteSchema).default([]),
  /** An expressed theory can be wrong or entirely unrelated to any protected entry. */
  theories: z.array(z.object({ by: z.string(), at: AtSchema, words: z.string() })).optional(),
  /** Talk that touched a secret without saying it was true: asking, dodging, denying, hinting. Teaches no one. */
  around: z.array(SecretNoteSchema).default([]),
  /** Part of a secret said as true, not all of it (Milestone 5 plan, Q11): kept and shown, teaching no one. */
  partial: z.array(SecretNoteSchema).default([]),
  /** Secrets the game couldn't settle: the bookkeeper couldn't tell, or a holder said one they were keeping. */
  unresolved: z.array(SecretNoteSchema).default([]),
  /**
   * Facts from the writer's pool that the prose stated (Milestone 5 plan, Q12: the `scene` pipeline has no moves to read
   * them from): they join the scene's `told`, so the player has heard them and they leave the pool. `text` keeps a lore
   * or memory fact's words, which no sheet in the scene holds.
   */
  said: z
    .array(
      z.object({
        fact: z.string(),
        text: z.string(),
        by: z.string(),
        words: z.string().default(''),
        unowned: z.boolean().optional(),
        /** The line it was said in (Milestone 6.6 task 4b): who heard it is who heard that line. Absent: everyone present that turn. */
        at: z.number().int().positive().optional()
      })
    )
    .default([]),
  /**
   * Passages only some of those present could take in (knowledge pool design §7, Milestone 6.6 task 4b): a line said
   * low or aside, the player's own words to one person, or narration only the player (or someone it names) notices.
   * `to` is who heard or saw it besides whoever said it, already limited to those present on the turn; the player,
   * whose view the page is, always takes it in. Empty when it was clearly private but not clear to whom: then no one
   * else did. A line not listed was heard by everyone present.
   */
  private: z.array(z.object({ at: AtSchema, to: z.array(z.string()), words: z.string().default('') })).default([]),
  /**
   * Past events told on screen as the teller's own experience (knowledge pool design §7, shared history; Milestone 6.6
   * task 4c): the line, the teller (`by`, from the line), who else the teller says was there (`with`: characters by id,
   * or the player), what anyone there would have seen happen (`event`, the bookkeeper's sentence, a label only), and the
   * delivered `words`, which alone support later recall. Who heard it is who heard the line. The scene-end audit (task 6)
   * decides what lasts; nothing here teaches anyone.
   */
  history: z.array(z.object({ at: AtSchema, by: z.string(), with: z.array(z.string()), event: z.string(), words: z.string() })).default([]),
  /**
   * What the turn did to the terms on the table (Milestone 6.5 task 6; facts design §8): an offer or demand made, a
   * counteroffer, an acceptance, a refusal or a withdrawal, each with who did it (from the line, never the reply) and
   * the exact terms. Ordinary detail stays in the conversation and is not recorded (facts design §8).
   */
  terms: z.array(TermChangeSchema).default([]),
  /**
   * What is actually different after the turn; compared with the director's `change` in the logs. The `scene` pipeline's
   * next director reads it, for that turn only (Milestone 5 plan, Q4); `situation`'s doesn't.
   */
  changed: z.string().optional(),
  /** Where each feeling the prose showed seemed to land; logged against the director's `feels`, never applied. */
  moods: z.array(z.object({ id: z.string(), feeling: FeelingSchema })).default([]),
  /**
   * What the prose showed of each check, and whether that kept the roll's result; logged only. Since Milestone 5 task 4
   * the bookkeeper says what a line shows and the game compares it with the roll; `honored` is absent when it was unclear.
   */
  checks: z
    .array(
      z.object({
        id: z.string(),
        honored: z.boolean().optional(),
        shown: z.string().optional(),
        at: z.number().int().optional(),
        words: z.string().optional(),
        note: z.string().optional()
      })
    )
    .default([]),
  /**
   * Places a line told the player of (Milestone 6 task 4; time and travel §3), by codex id, matched by code from the
   * bookkeeper's words; they are discovered when the records are applied.
   */
  places: z.array(z.object({ place: z.string(), at: z.number().int(), words: z.string() })).default([]),
  /** Where and when someone can be found, told to the player (time and travel §7): the haunts it matched, by index. */
  haunts: z
    .array(z.object({ who: z.string(), place: z.string(), haunts: z.array(z.number().int()), at: z.number().int(), words: z.string() }))
    .default([]),
  /** What the bookkeeper said that the game turned down, with why. */
  refused: z.array(z.string()).default([]),
  /** A plan-based record: the bookkeeper failed, timed out or couldn't be read, so its secrets weren't audited. */
  unaudited: z.boolean().optional()
})
export type Bookkeeping = z.infer<typeof BookkeepingSchema>

export const TurnSchema = z.object({
  /** Unique within its scene's game, so a turn read back after loading a save can still be flagged in the logs. */
  id: z.string().min(1),
  /** The log session that recorded this turn, when it was logged: flags on it name that session. */
  log: z.string().optional(),
  player: z.string(),
  beats: z.array(BeatSchema),
  checks: z.array(RolledCheckSchema).default([]),
  /** Who had a speaking slot, for rotating focus. */
  speakers: z.array(z.string()).default([]),
  /**
   * How long the turn took in the story (Milestone 6 task 2): the director's duration word and the ruleset's minutes
   * for it. Absent on a turn made outside the turn pipeline (a test, a scenario's history).
   */
  time: z.object({ word: z.string(), minutes: z.number().int().min(0) }).optional(),
  /**
   * The secrets validly kept this turn, by fact id (`<character>.<secret>`): first in line to be shown in full next
   * turn. Absent when nobody kept one.
   */
  kept: z.array(z.string()).optional(),
  /** Versioned knowledge IDs selected for actual speakers. Hearing review only, never evidence of delivery. */
  reviewFacts: z.array(z.string()).optional(),
  /**
   * The pressures the `scene` pipeline played live this turn (Milestone 5 plan, task 1): who, what kind, and what it
   * was (a secret by its fact id, a tie by the other person). The next turns' gathering reads
   * them as recently live. Absent when none, and in turns made by `situation`, which keeps secrets in `kept`.
   */
  live: z.array(z.object({ who: z.string(), kind: z.enum(['secret', 'tie']), ref: z.string() })).optional(),
  /**
   * Reading checks that succeeded this turn (npc design §7, milestone 4b): who saw through to what someone felt, for
   * the reader's end-of-scene memory. `hiding`: the one read was keeping a secret, so the reader saw that something
   * was hidden, never what (milestone 4c: a read no longer gives the secret away). Absent when none.
   */
  reads: z.array(z.object({ by: z.string(), target: z.string(), feeling: FeelingSchema, hiding: z.boolean().optional() })).optional(),
  /**
   * Secrets that came out on screen this turn and who they came out in front of: everyone present but the holder
   * (milestone 4b). Since milestone 4c they come from the turn's records (`records.out`), the bookkeeper's or, when it
   * failed, the plan's. Only these can become someone's learned secret at the scene's end.
   */
  exposed: z.array(z.object({ secret: z.string(), to: z.array(z.string()) })).optional(),
  /** Codex entries the conversation brought up this turn and secrets that came out (milestone 4b): what memories can be tagged with. */
  topics: z.array(z.string()).optional(),
  /** Memories brought into the director's briefs this turn as optional detail (milestone 4b), so the summary can name them as revisited. */
  memories: z.array(z.string()).optional(),
  /**
   * Older saves only: optional brief detail this turn used or left open (director writer §7), carried into the next
   * turn's brief on a follow-up. Carrying read the `situation` pipeline's moves and was retired with it (Milestone 5
   * task 9, user, 2026-11-28); a save that has it still loads, and nothing reads it.
   */
  details: z.array(z.string()).optional(),
  /**
   * What the turn did on screen (milestone 4c): the bookkeeper's records, or the plan's until it answers and when it
   * fails. `exposed`, `toldSecrets`, the secrets among `topics` and the turn's said facts all follow them.
   */
  records: BookkeepingSchema.optional(),
  /**
   * Rumors the director settled this turn because an outcome rested on them (knowledge pool design §5.3, Milestone 6.6
   * task 5): the scene's notes, which later turns keep to, which survive a reload, and which the pool takes in at the
   * scene's close. A pool rumor by entry and version; one first heard in the scene by its scene reference and the words
   * said. On a cut turn only those resting on a check that still stands are kept.
   */
  settled: z
    .array(
      z.object({
        ref: z.string(),
        entry: z.string().optional(),
        version: z.number().int().positive().optional(),
        text: z.string(),
        result: z.enum(['confirmed', 'disproved']),
        reason: z.string(),
        check: z.string().optional()
      })
    )
    .optional(),
  /** Secrets this turn's records added to the scene's `told`, so newer records can replace them (milestone 4c). */
  toldSecrets: z.array(z.string()).optional(),
  /** Facts this turn's records added to the scene's `told` (the `scene` pipeline's said facts), likewise. */
  toldFacts: z.array(z.string()).optional(),
  /**
   * The player cut in partway through this turn (Milestone 5 task 8c): the first `after` beats were shown and are the
   * turn's beats; the rest of the `of` the writer wrote never happened. Absent on a turn read to the end.
   */
  interrupted: z.object({ after: z.number().int().min(1), of: z.number().int().min(2) }).optional()
})
export type Turn = z.infer<typeof TurnSchema>

/**
 * A relationship tag change (relationships §3, milestone 4b: `set_tie`): `from` starts holding `add` toward `to` (a
 * character's id or "player") and/or stops holding `end`, because of something on screen. `word` is how `from` words
 * the new tag, `backWord` how `to` words its counterpart; `reason` becomes the relationship note.
 */
export const TieChangeSchema = z.object({
  from: IdSchema,
  to: z.string(),
  add: z.string().optional(),
  word: z.string().optional(),
  backWord: z.string().optional(),
  end: z.string().optional(),
  reason: z.string().default(''),
  /** The words from the scene that show it, as the witness who reported it quoted them (milestone 4c). */
  line: z.string().optional()
})
export type TieChange = z.infer<typeof TieChangeSchema>

/** A tie change that happened: the tags each side began and stopped holding (a counterpart, or one dropped at the limit, included). Forces a Core memory for both. */
export const TieEventSchema = z.object({
  from: IdSchema,
  to: z.string(),
  added: z.array(z.string()).default([]),
  ended: z.array(z.string()).default([]),
  /** The word for the tag added, as `from` words it. */
  word: z.string().optional(),
  reason: z.string().default(''),
  /** The words from the scene that show it (milestone 4c). */
  line: z.string().optional(),
  /** The turn it happened on. */
  turn: z.string().optional()
})
export type TieEvent = z.infer<typeof TieEventSchema>

/** A feeling as an end-of-scene call wrote it, before it is checked against the ruleset. */
const WrittenFeelingSchema = z.object({
  who: z.string().optional(),
  shade: z.unknown().optional(),
  family: z.unknown().optional(),
  intensity: z.unknown().optional(),
  reason: z.unknown().optional()
})

/**
 * What a witness's relationship call said (milestone 4c): how their meters moved, in numbers the ruleset gave the
 * words, and the feelings they leave with. Kept on the scene between that call and the memory call, across the
 * player's answers. `error`: the call failed, and nothing changes for them.
 */
export const JudgmentSchema = z.object({
  reason: z.string().default(''),
  delta: z.record(z.string(), z.number()).default({}),
  others: z.array(z.object({ with: z.string(), delta: z.record(z.string(), z.number()), reason: z.string().default('') })).default([]),
  feels: WrittenFeelingSchema.optional(),
  toward: z.array(WrittenFeelingSchema).default([]),
  resolved: z.array(z.string()).default([]),
  error: z.string().optional()
})
export type Judgment = z.infer<typeof JudgmentSchema>

/** A scene in progress. Prompts are rebuilt from this every turn, never from a growing chat log. */
export const SceneSchema = z.object({
  evidence: NotesSchema,
  /** Names the scene in logs; turn ids start from it. */
  id: z.string().min(1),
  locationId: IdSchema,
  /** Persistent characters present. */
  cast: z.array(IdSchema),
  /** Walk-ons present, by scene card id. */
  walkOns: z.array(IdSchema).default([]),
  turns: z.array(TurnSchema).default([]),
  /**
   * The scene's opening (Milestone 5 task 8): narration written when it opened, before the player's first input, of
   * where everyone is and what they're doing. Both calls read it every turn. Absent when it wasn't written (a call
   * failed, a bench scenario or a test), and the app then shows its plain opening.
   */
  opening: z.array(BeatSchema).optional(),
  /**
   * The scene's setup, if it has one (Milestone 6 task 3): a premise (and a moving place held still), from the pack's
   * opening scene or a bench scenario. A scene in play outside the opening has none.
   */
  setup: SceneSetupSchema.optional(),
  /** Running summary of what came before the last few turns. */
  summary: z.string().default(''),
  /** What each character feels as it stands now (milestone 4b): the card's default mood, then the director's `feels`. */
  moods: z.record(z.string(), FeelingSchema).default({}),
  /** Each character's comfort, 1 (wants out) to 5 (at ease). */
  comfort: z.record(z.string(), z.number().int().min(1).max(5)).default({}),
  /** Each character's sprite expression as it stands now. */
  expressions: z.record(z.string(), z.string()).default({}),
  /**
   * People the schedules put here over the cast cap (time and travel §7, Milestone 6 task 6): **In the room**. The
   * director and writer see them with one line, and they get a look or a gesture, no lines; drawn in, they join the cast once a
   * place under the cap is free. They aren't witnesses: no end calls and no meter changes.
   */
  inRoom: z.array(IdSchema).default([]),
  /**
   * Whether the schedules run during this scene (time and travel §6–7, Milestone 6 task 7): people arrive when their
   * haunt here begins and are told to go when it ends. True for scenes in play; a bench scenario's fixed cast bypasses
   * the schedules.
   */
  scheduled: z.boolean().default(false),
  /** Those in the scene because a haunt put them here (task 7): their time here can end. */
  hauntsHere: z.array(IdSchema).default([]),
  /** Those whose time here was over and the scene gave a reason to stay, with the reason (task 7). */
  staying: z.record(IdSchema, z.string()).default({}),
  /** Who arrived by their schedules during the scene, and after how many turns (task 7). */
  arrivals: z.array(z.object({ id: IdSchema, after: z.number().int().min(0) })).default([]),
  /** Characters who were here and left; they still witness the scene for summaries. */
  departed: z.array(IdSchema).default([]),
  /**
   * When each character was here (Milestone 6 task 0b.9): for each stay, how many turns had been played when they
   * joined, and, once they left, how many when they were gone (the turn they left in counts as seen). The end-of-scene
   * calls give each witness only those turns. Everyone who has been in the scene has an entry (required from save
   * version 10).
   */
  presence: z.record(IdSchema, z.array(z.object({ joined: z.number().int().min(0), left: z.number().int().min(0).optional() }))),
  /**
   * Where the scene went (time and travel §3, Milestone 6 task 5): each move to another place in the same tier, after
   * how many turns, from which scene file to which, and how many minutes it took. Empty while it stays put.
   */
  moves: z.array(z.object({ after: z.number().int().min(0), from: IdSchema, to: IdSchema, minutes: z.number().int().min(0) })).default([]),
  /**
   * The player set off for a place in another tier, which ends the scene (time and travel §3): where to, by codex place
   * id, and the minutes the way takes. The travel happens once the scene has closed.
   */
  departure: z.object({ to: z.string(), minutes: z.number().int().min(0) }).optional(),
  /**
   * The scene has ended and takes no more turns (time and travel §6, Milestone 6 task 9): only travel to another tier
   * (`departure`) or the empty room end it by themselves; the player's End scene ends it from the screen.
   */
  ended: z.boolean().default(false),
  /** Why it ended by itself: the player set off for another tier, or no one but the party was left (task 9). */
  endedBy: z.enum(['travel', 'empty']).optional(),
  /**
   * The director found a natural close this turn (task 9): the end is offered ("The moment's over — end the scene?")
   * and the input stays open. The next turn clears it.
   */
  offered: z.boolean().default(false),
  /** Meters at the start of the scene, to show what changed at its end. */
  baseline: z.record(z.string(), MetersSchema).default({}),
  /** Facts said on screen this scene, by id (characters' knowledge and secrets, the place's news), so a fact is introduced the first time and anyone present can repeat it after. */
  told: z.array(z.string()).default([]),
  /**
   * The terms on the table this scene (Milestone 6.5 task 6): offers and demands with who made them, the exact terms,
   * and what became of them. Built from the turns' records (`termsOf`), so applying a turn's records again changes
   * nothing; scene-only, gone when the scene closes.
   */
  terms: z.array(TermSchema).default([]),
  /** Secrets (fact ids) whose tell the writer has already been given this scene: a tell shows once unless someone looks closely. */
  tells: z.array(z.string()).default([]),
  /** Tie changes with the player that wait for the player's answer (an arrangement needs their agreement; relationships §3). */
  pendingTies: z.array(TieChangeSchema).default([]),
  /** The player's answers since the last turn, for the director's next prompt; cleared once a turn has used them. */
  answered: z.array(TieChangeSchema.extend({ accepted: z.boolean() })).default([]),
  /** The strongest intensity each character felt in the scene (the director's `feels`), for the memory over-grading guard. */
  peaks: z.record(z.string(), z.number().int()).default({}),
  /** Tie changes that happened in the scene (relationships §3): each forces a Core memory for both sides at its end. */
  tieEvents: z.array(TieEventSchema).default([]),
  /**
   * Each witness's relationship call, once the scene's end has asked them (milestone 4c). Absent until then; the
   * memory calls read it, and the meters move when the scene closes.
   */
  judged: z.record(z.string(), JudgmentSchema).optional()
})
export type Scene = z.infer<typeof SceneSchema>
