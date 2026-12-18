import type { SceneSetup } from '@engine/world'
import { TracedError, type CallTrace, type LlmReply, type Prompt } from '@engine/core'
import { placeOfLocation, type Pack } from '@engine/pack'
import {
  auditKnowledge,
  closeScene,
  consolidate,
  failedAudit,
  judgeScene,
  previewClose,
  rememberScene,
  touchedByTies,
  witnesses,
  type Remembered,
  type SceneEnd,
  type SceneEndTiming,
  nextDay,
  stayedUp,
  upkeepDue,
  type ConsolidationTrace,
  type RelationshipTrace,
  type SceneEndTrace,
  type AuditTrace,
  type Summarize,
  type WitnessReport
} from '@engine/relationships'
import type { LoreBudgetOverrides } from '@engine/rules'
import {
  applyRecords,
  applyTurn,
  cutTurn,
  establishScene,
  sceneBehind,
  runTurn,
  type BookkeeperTrace,
  type OpeningTrace,
  type TurnEvent,
  type TurnLlm,
  type TurnOptions,
  type TurnOutcome,
  type TurnWritten
} from '@engine/scene'
import {
  answerTie,
  AUTO_SLOT_ID,
  castAt,
  placeOfPlayer,
  travelTo,
  waitAt,
  type WaitFor,
  createInitialState,
  startScene,
  stateProblems,
  type GameState,
  type SaveSummary,
  type Scene,
  type SlotId
} from '@engine/state'
import { bookkeepWithin } from '@platform/roles'
import { JobQueue, type JobRecord } from './jobs'

/**
 * One game being played, and everything that happens to it between the player's choices (Milestone 6 task 0b.7; the
 * Milestone 3.5 code review's session controller). The app, the bench and the screen preview all play through it, so
 * the order of things (a turn's bookkeeper, cutting in, the scene's end, the night) is written once.
 *
 * It holds the only real copy of the game state; whoever shows the game gets copies. It holds the turn just played
 * while it is provisional (Milestone 5 task 8c: what the player never saw never happened) and that turn's bookkeeper
 * (milestone 4c), which runs while the player reads and is applied before anything that reads the state.
 *
 * It needs no Electron: the LLM calls, the saves and what is logged are passed in.
 */

/** The calls a session makes, made fresh for each action so a change in Settings applies from the next one. */
export interface SessionLlm {
  turn: TurnLlm
  /** Left out (the bench without one), every turn keeps the plan's records. */
  bookkeeper?: { call: (prompt: Prompt) => Promise<LlmReply>; waitMs: number }
  summarize: Summarize
}

/** Where saves go: a `SaveStore`, or an in-memory stand-in. */
export interface SessionSaves {
  save(slotId: SlotId, state: GameState, now?: Date, name?: string): SaveSummary
  load(slotId: SlotId): GameState
}

/**
 * The scene a logged turn or opening belongs to: where, who, and its setup when it has one (Milestone 6.5), so a replay
 * rebuilds the scene's premise and a moving place held still.
 */
export interface SceneInfo {
  location: string
  cast: string[]
  setup?: SceneSetup
}

const sceneInfo = (scene: Scene): SceneInfo => ({
  location: scene.locationId,
  cast: scene.cast,
  ...(scene.setup && { setup: scene.setup })
})

/** What the session tells whoever keeps the logs. Every hook is optional. */
export interface SessionHooks {
  turn?(trace: TurnOutcome['trace'], scene: SceneInfo): void
  opening?(trace: OpeningTrace, scene: SceneInfo): void
  bookkeeping?(trace: BookkeeperTrace, late: boolean): void
  cut?(cut: { sceneId: string; turnId: string; after: number; of: number }): void
  ties?(trace: RelationshipTrace): void
  sceneEnd?(trace: SceneEndTrace): void
  consolidation?(trace: ConsolidationTrace): void
  /** Between scenes (task 10): what the player did, for the play log. */
  place?(event: PlaceEvent): void
  /** A scene's close has settled (task 9): every memory in, everything applied; the summary screen's full reports. */
  settled?(close: { state: GameState; reports: WitnessReport[]; trace: SceneEndTrace }): void
  /** A save the session made by itself failed. */
  autosaveFailed?(error: Error): void
  /** A call failed: where, why, and the calls made before it (`TracedError`). The request fails, except an opening's or a night's. */
  error?(where: 'turn' | 'scene-end' | 'app', message: string, at: { sceneId?: string; turnId?: string; calls?: CallTrace[] }): void
}

export interface SessionOptions {
  pack: Pack
  /** The calls, made with the session's signal, which `abort` fires. */
  llm: (signal: AbortSignal) => SessionLlm
  saves: SessionSaves
  hooks?: SessionHooks
  /** The player's lore budgets, read for each turn (milestone 3, task 10). */
  loreBudgets?: () => LoreBudgetOverrides | undefined
  /** The log session a turn is recorded in, kept on the turn so a flag made after a reload can name it. */
  logSession?: () => string | null | undefined
  /** A new scene's id; random and unique by default, so turn ids never repeat across sessions or loads. */
  sceneId?: () => string
  /** Saves itself after every change (the app); the bench and tests leave it off. */
  autosave?: boolean
  now?: () => Date
}

/**
 * What the player did between scenes, for the play log (Milestone 6 task 10): travel (a trip, boarding, getting off),
 * a wait and who cut it short, sleep, the upkeep for staying up, a save by hand, and how long "Settling…" showed when
 * a request waited for the last scene's end calls. `time` is game time; `ms` real time.
 */
export type PlaceEvent =
  | { type: 'travel'; from: string; to: string; minutes: number; time: number }
  | { type: 'wait'; at: string; for: WaitFor; minutes: number; arrived: string[]; time: number }
  | { type: 'sleep'; at: string; from: number; to: number }
  | { type: 'upkeep'; at: string; time: number }
  | { type: 'save'; slot: SlotId; time: number }
  | { type: 'settling'; by: 'talk' | 'sleep' | 'save'; ms: number }

/** What a request hears while it runs: a turn's own events, and a wait for the last turn's bookkeeper. */
export type SessionEvent = TurnEvent | { type: 'catching-up' } | { type: 'caught-up' } | { type: 'settling' } | { type: 'settled' }

/** A turn's result for whoever shows it. */
export interface TurnResult {
  state: GameState
  outcome: TurnOutcome
}

/**
 * A scene's close as the summary screen first shows it (task 9): the game with the scene closed, and each witness's
 * meters and what the player learned, with the memories pending. The whole close comes through the `settled` hook.
 */
export interface SceneClose {
  state: GameState
  reports: WitnessReport[]
}

type Recorded = Awaited<ReturnType<typeof bookkeepWithin>>

/** A scene end's wave in flight: each witness's memory call, started with the relationship calls, and its timing. */
interface Wave {
  sceneId: string
  /** When the first end call started, and how long the relationship calls took (task 10). */
  started: number
  judgedMs?: number
  calls: CallTrace[]
  memories: Map<string, Promise<Remembered>>
  /** The knowledge audit (Milestone 6.6 task 6), a job beside the memory calls; never rejects. */
  knowledge?: Promise<AuditTrace>
}

export class GameSession {
  private current: GameState | null = null
  /** One request at a time: a second while one runs would be answered from a stale state. */
  private busy = false
  /** The turn just played while it is provisional: the state it started from and the turn as written. */
  private pending: { turnId: string; before: GameState; written: TurnWritten; settled: boolean } | null = null
  /** That turn's bookkeeper, once started. */
  private recording: { turnId: string; done: Promise<Recorded>; settled: boolean } | null = null
  /** Saves are written in order, so an older state is never written over a newer one. */
  private saving: Promise<unknown> = Promise.resolve()
  /** Cancels the calls in flight (`abort`); replaced after each use, so the session can go on. */
  private stop = new AbortController()
  /** The end-of-scene jobs (Milestone 6 task 9): the settling flag is up while any is unfinished. */
  private readonly jobs: JobQueue
  /** The scene end's wave in flight: each witness's memory call, started with the relationship calls. */
  private wave: Wave | null = null
  /** Bumped when a game is started or loaded, so a close settling for the game before is dropped. */
  private generation = 0

  constructor(private readonly options: SessionOptions) {
    this.jobs = new JobQueue(() => (options.now?.() ?? new Date()).getTime())
  }

  get pack(): Pack {
    return this.options.pack
  }

  /** The game as it stands, or null before one is started or loaded. */
  get state(): GameState | null {
    return this.current
  }

  /** Whether a request is running now. */
  get running(): boolean {
    return this.busy
  }

  // ---- Starting and loading -------------------------------------------------------------------------------------

  /** A new game, on the pack's start, and its first scene opened. */
  async newGame(seed: number): Promise<GameState> {
    if (this.busy) throw new Error('A turn is still running.')
    this.replaced()
    this.current = createInitialState(this.pack, seed)
    // The opening scene is the one with the pack's setup: its premise (Milestone 6 task 3).
    const { location, cast, setup } = this.pack.manifest.start
    return this.beginScene(location, cast, undefined, setup)
  }

  /**
   * A new scene where the player is (Milestone 6 task 5), opened with its establishing shot (Milestone 5 task 8): the
   * party, anyone going along, and whoever the schedules put here now, up to the cast cap; the rest are In the room
   * (`castAt`, task 6). If the
   * opening fails, the scene goes on without one. Refused when there's no one at all to share a scene with.
   */
  async enterScene(emit: (event: SessionEvent) => void = () => {}): Promise<GameState> {
    await this.settled(emit, 'talk')
    const state = this.game()
    const place = placeOfPlayer(this.pack, state)
    if (!place?.location) throw new Error(`The player is at "${state.at}", which can't host a scene.`)
    const { cast, inRoom } = castAt(this.pack, state, place.id)
    if (cast.length === 0) throw new Error(`There's no one at ${place.location.name} right now.`)
    return this.beginScene(place.location.id, cast, undefined, undefined, inRoom)
  }

  /**
   * Going somewhere between scenes, from the World Map (time and travel §3, Milestone 6 task 5): the clock moves by the
   * travel time and the player is there. Nothing starts by itself on arrival. Not during a scene: a scene moves by words.
   */
  async travel(placeId: string): Promise<{ state: GameState; minutes: number }> {
    return this.exclusive(async () => {
      const from = this.game().at
      const went = travelTo(this.pack, this.game(), placeId)
      this.current = went.state
      this.options.hooks?.place?.({ type: 'travel', from, to: went.state.at, minutes: went.minutes, time: went.state.time })
      await this.upkeepIfDue()
      this.changed()
      return { state: this.game(), minutes: went.minutes }
    })
  }

  /**
   * Waits at the player's place (time and travel §6, Milestone 6 task 8): for a while, until a time of day, or until
   * someone whose haunt here the player knows. It stops early when someone arrives. Code only.
   */
  async wait(wait: WaitFor): Promise<{ state: GameState; minutes: number; arrived: string[] }> {
    return this.exclusive(async () => {
      const waited = waitAt(this.pack, this.game(), wait)
      this.current = waited.state
      this.options.hooks?.place?.({
        type: 'wait',
        at: waited.state.at,
        for: wait,
        minutes: waited.minutes,
        arrived: waited.arrived,
        time: waited.state.time
      })
      await this.upkeepIfDue()
      this.changed()
      return { state: this.game(), minutes: waited.minutes, arrived: waited.arrived }
    })
  }

  /** Sleep, at home only (task 8): the next morning and the daily upkeep, as `nextDay`. */
  async sleep(emit: (event: SessionEvent) => void = () => {}): Promise<{ state: GameState; trace?: ConsolidationTrace; error?: string }> {
    await this.settled(emit, 'sleep')
    const state = this.game()
    const home = this.pack.player.home ? placeOfLocation(this.pack, this.pack.player.home)?.id : undefined
    if (state.scene) throw new Error('A scene is in progress: end it before sleeping.')
    if (!home || state.at !== home) throw new Error('You can only sleep at home.')
    return this.nextDay()
  }

  /** A new scene at a given place with a given cast, opened; for the bench's later scenes and Milestone 6's travel. */
  async beginScene(location: string, cast: string[], id?: string, setup?: SceneSetup, inRoom: string[] = []): Promise<GameState> {
    if (this.busy) throw new Error('A turn is still running.')
    // The last scene's end calls finish first (task 9).
    await this.jobs.settled()
    const game = this.game()
    if (game.scene) throw new Error('A scene is already in progress.')
    this.forget()
    // A scene in play: the schedules run during it (Milestone 6 task 7).
    this.current = startScene(this.pack, game, location, cast, id ?? this.sceneId(), setup, inRoom, true)
    return this.open()
  }

  /** Writes the current scene's opening, if it has none and no turns yet; a failure leaves it without one. */
  async open(): Promise<GameState> {
    return this.exclusive(async () => {
      const state = this.game()
      const scene = state.scene
      if (!scene) throw new Error('No scene in progress.')
      try {
        const opened = await establishScene(this.pack, state, this.llm().turn.write)
        this.options.hooks?.opening?.(opened.trace, sceneInfo(scene))
        this.current = opened.state
      } catch (error) {
        this.failed('turn', error, { sceneId: scene.id })
      }
      this.changed()
      return this.game()
    })
  }

  /** Takes up a game as it was saved or handed over: nothing is provisional, and nothing is written back. */
  resume(state: GameState): GameState {
    this.replaced()
    this.current = state
    return state
  }

  /** Loads a slot, refusing a save that no longer fits the pack's content. */
  load(slotId: SlotId): GameState {
    const state = this.options.saves.load(slotId)
    const problems = stateProblems(this.pack, state)
    if (problems.length > 0)
      throw new Error(`This save doesn't fit ${this.pack.manifest.name} ${this.pack.manifest.version}: ${problems.join('; ')}`)
    return this.resume(state)
  }

  // ---- A turn ---------------------------------------------------------------------------------------------------

  /**
   * One turn on what the player said or did. The turn before is settled first: cut where the player cut in, or whole,
   * with its bookkeeper's records applied. The new turn stays provisional until the player moves past it.
   */
  async turn(
    input: string,
    options: { cut?: { turnId: string; after: number }; emit?: (event: SessionEvent) => void; turn?: TurnOptions } = {}
  ): Promise<TurnResult> {
    return this.exclusive(async () => {
      const said = input.trim()
      if (said.length === 0) throw new Error('Say or do something first.')
      const emit = options.emit ?? (() => {})
      const given = this.game()
      const trimmed = options.cut && this.isPending(given) ? await this.cutIn(options.cut, emit) : undefined
      if (!trimmed && this.isPending(given)) this.settle()
      this.pending = null
      const state = trimmed ?? (await this.recorded(given, emit))
      const scene = state.scene
      if (!scene) throw new Error('No scene in progress.')
      const log = this.options.logSession?.()
      const budgets = this.options.loreBudgets?.()
      const turnId = `${scene.id}-${scene.turns.length + 1}`
      let outcome: TurnOutcome
      try {
        outcome = await runTurn(this.pack, state, said, this.llm().turn, emit, {
          turnId,
          ...(log && { log }),
          ...(budgets && { loreBudgets: budgets }),
          ...options.turn
        })
      } catch (error) {
        // The turn before stays settled: the state the failed turn started from is the game now.
        this.current = state
        this.failed('turn', error, { turnId, sceneId: scene.id })
        throw error
      }
      this.options.hooks?.turn?.(outcome.trace, sceneInfo(scene))
      this.pending = { turnId: outcome.written.id, before: state, written: outcome.written, settled: false }
      this.current = outcome.state
      this.changed()
      return { state: outcome.state, outcome }
    })
  }

  /**
   * The player has read the last turn to its last beat, saved by hand, or moved on: it is final, and its bookkeeper
   * starts. Nothing happens for any other turn, or if it already started.
   */
  settle(turnId?: string): void {
    const held = this.pending
    if (!held || held.settled || (turnId !== undefined && held.turnId !== turnId)) return
    held.settled = true
    const { bookkeeper } = this.llm()
    if (!bookkeeper) return
    const { before, written } = held
    const done = bookkeepWithin(
      this.pack,
      before,
      { id: written.id, input: written.input, beats: written.beats, plan: written.plan },
      bookkeeper.call,
      bookkeeper.waitMs
    )
    void done.then((kept) => this.options.hooks?.bookkeeping?.(kept.trace, kept.late))
    const recording = { turnId: written.id, done, settled: false }
    void done.finally(() => (recording.settled = true))
    this.recording = recording
  }

  /**
   * Cuts the last turn after `after` of its beats, now (the bench's interrupts; the app cuts with the next turn). Its
   * bookkeeper reads only the beats kept, and the turn is applied again to the state before it. A cut at or past the
   * last beat is no cut.
   */
  async cut(after: number, emit: (event: SessionEvent) => void = () => {}): Promise<GameState> {
    const held = this.pending
    if (!held) return this.game()
    const trimmed = await this.cutIn({ turnId: held.turnId, after }, emit)
    if (trimmed) {
      this.current = trimmed
      this.changed()
    }
    return this.game()
  }

  /** Waits for the last turn's bookkeeper, if it is running, and applies its records. */
  async caughtUp(emit: (event: SessionEvent) => void = () => {}): Promise<GameState> {
    this.current = await this.recorded(this.game(), emit)
    return this.current
  }

  // ---- The scene's end ------------------------------------------------------------------------------------------

  /** A scene where nothing was said closes for free: no calls. */
  leaveScene(): GameState {
    const state = this.game()
    if (state.scene && state.scene.turns.length > 0) throw new Error('This scene has turns: end it instead.')
    this.forget()
    this.current = { ...state, scene: null }
    this.changed()
    return this.current
  }

  /**
   * The scene's end in one wave (scene end calls #4; Milestone 6 task 9): every witness's relationship call and memory
   * call start at once, as jobs due before the next scene. This waits only for the relationship calls and the ties
   * settled from them; changes that wait on the player are left in `scene.pendingTies` for `answerTie`. The memory calls
   * run on, on the scene as it ended, seeing none of the relationship answers.
   */
  async judge(emit: (event: SessionEvent) => void = () => {}): Promise<{ state: GameState; trace: RelationshipTrace }> {
    return this.exclusive(async () => {
      this.settle()
      const state = await this.recorded(this.game(), emit)
      const scene = state.scene
      if (!scene) throw new Error('No scene in progress.')
      const summarize = this.llm().summarize
      const calls: CallTrace[] = []
      this.wave = {
        sceneId: scene.id,
        started: this.clock(),
        calls,
        memories: new Map(
          witnesses(state).map((id) => [
            id,
            this.jobs.add({
              id: `${scene.id}:memory:${id}`,
              kind: 'memory',
              deadline: 'before-next-scene',
              priority: 3,
              run: () => rememberScene(this.pack, state, id, summarize, calls)
            })
          ])
        )
      }
      this.wave.knowledge = this.auditJob(state, summarize)
      const judged = await this.jobs.add({
        id: `${scene.id}:relationships`,
        kind: 'relationship',
        deadline: 'before-next-scene',
        priority: 3,
        run: () => judgeScene(this.pack, state, summarize)
      })
      if (judged.trace.calls.length > 0) this.options.hooks?.ties?.(judged.trace)
      this.wave.judgedMs = this.clock() - this.wave.started
      this.current = judged.state
      this.changed()
      return { state: judged.state, trace: judged.trace }
    })
  }

  /** The player's answer to the first relationship change waiting on them (milestone 4b, "Before you go…"). */
  answerTie(accepted: boolean): GameState {
    if (this.busy) throw new Error('A turn is still running.')
    this.current = answerTie(this.pack, this.game(), 0, accepted)
    this.changed()
    return this.current
  }

  /**
   * The scene closes after the player's answers (scene end calls #2 and #4; Milestone 6 task 9). The witnesses a tie
   * change touched get their memory call re-run, told the change; the rest keep the wave's. This returns at once with
   * what the summary screen shows first (the meters, the ties and what the player learned; the memories pending), and
   * the scene is closed in the game: the player is on the place view, or at the destination after tier travel. The
   * memories finish as a job under the settling flag, then everything is applied together (`closeScene`) and the
   * `settled` hook gets the whole close. Starting a scene, sleeping, saving and quitting wait for it.
   */
  async endScene(emit: (event: SessionEvent) => void = () => {}): Promise<SceneClose> {
    return this.exclusive(async () => {
      this.settle()
      const state = await this.recorded(this.game(), emit)
      const scene = state.scene
      if (!scene) throw new Error('No scene in progress.')
      const summarize = this.llm().summarize
      const endStarted = this.clock()
      // A scene closed without `judge` (a tool, a test) starts its memory calls now.
      const wave: Wave =
        this.wave?.sceneId === scene.id ? this.wave : { sceneId: scene.id, started: endStarted, calls: [], memories: new Map() }
      this.wave = null
      const reruns = touchedByTies(state)
        .filter((id) => wave.memories.has(id))
        .map((id) => ({ id, why: 'a tie change touched them' }))
      for (const id of witnesses(state))
        if (!wave.memories.has(id) || touchedByTies(state).includes(id))
          wave.memories.set(
            id,
            this.jobs.add({
              id: `${scene.id}:memory:${id}`,
              kind: wave.memories.has(id) ? 'memory-rerun' : 'memory',
              deadline: 'before-next-scene',
              priority: 3,
              run: () => rememberScene(this.pack, state, id, summarize, wave.calls)
            })
          )
      wave.knowledge ??= this.auditJob(state, summarize)
      const reports = previewClose(this.pack, state)
      // The player waited for the relationship calls and this; not for the time they took to answer.
      const waitedMs = (wave.judgedMs ?? 0) + (this.clock() - endStarted)
      this.forget()
      // A scene that set off for another tier ends before the way is travelled (time and travel §3, task 5). What it leaves
      // behind is for the next scene's opening (Milestone 6.5 task 12).
      const closed = { ...state, scene: null, lastScene: sceneBehind(this.pack, state) ?? state.lastScene }
      this.current = scene.departure ? travelTo(this.pack, closed, scene.departure.to).state : closed
      const game = this.generation
      const close = this.jobs.add({
        id: `${scene.id}:close`,
        kind: 'close',
        deadline: 'before-next-scene',
        priority: 3,
        run: async () => {
          const remembered = await Promise.all([...wave.memories.values()])
          const audit = await wave.knowledge!
          let ended: SceneEnd
          try {
            ended = closeScene(this.pack, state, remembered, wave.calls, undefined, audit)
          } catch (error) {
            this.failed('scene-end', error, { sceneId: scene.id })
            throw error
          }
          // The game may have moved on since (a trip, a wait): what the close settles goes into it as it is now. A game
          // started or loaded since leaves this one behind.
          if (game !== this.generation) return
          const timing: SceneEndTiming = {
            waitedMs,
            jobs: this.jobs.records
              .filter((j) => j.id.startsWith(`${scene.id}:`))
              .map((j) => ({
                id: j.id,
                kind: j.kind,
                startMs: j.started - wave.started,
                ...(j.finished !== undefined && { ms: j.finished - j.started }),
                ...(j.failed && { failed: j.failed }),
                ...(j.replaced && { replaced: true })
              })),
            reruns
          }
          ended = { ...ended, trace: { ...ended.trace, endedBy: scene.endedBy ?? 'player', timing } }
          this.options.hooks?.sceneEnd?.(ended.trace)
          const { meters, relations, knowledge, memories, aftermath, endedFeelings, lastSeen } = ended.state
          this.current = { ...this.game(), meters, relations, knowledge, memories, aftermath, endedFeelings, lastSeen }
          // Past the stay-awake limit, the upkeep runs now, never mid-scene (task 8).
          await this.upkeepIfDue(false)
          this.changed()
          this.options.hooks?.settled?.({ state: this.game(), reports: ended.reports, trace: ended.trace })
        }
      })
      close.catch(() => {})
      this.changed()
      return { state: this.current, reports }
    })
  }

  /**
   * The scene-end knowledge audit as a job due before the next scene (Milestone 6.6 task 6): beside the memory calls,
   * not waited for by the summary. A job that fails gives a failed audit, which grants nothing but the director's
   * settlements, so the close still completes and the settling flag can clear.
   */
  private auditJob(state: GameState, summarize: Summarize): Promise<AuditTrace> {
    const sceneId = state.scene!.id
    return this.jobs
      .add({
        id: `${sceneId}:knowledge`,
        kind: 'knowledge',
        deadline: 'before-next-scene',
        priority: 3,
        run: () => auditKnowledge(this.pack, state, summarize)
      })
      .catch((error: unknown) => failedAudit(sceneId, (error as Error).message))
  }

  /** The settling flag (scene end calls #2): an end call is still running. */
  get settling(): boolean {
    return this.jobs.settling
  }

  /** Waits for every job due before the next scene, saying so while it waits ("Settling…"). */
  async settled(emit: (event: SessionEvent) => void = () => {}, by?: 'talk' | 'sleep' | 'save'): Promise<void> {
    if (!this.jobs.settling) return
    emit({ type: 'settling' })
    const started = this.clock()
    try {
      await this.jobs.settled()
    } finally {
      emit({ type: 'settled' })
      // How long "Settling…" showed, and for what (task 10; scene end calls, Measures).
      if (by) this.options.hooks?.place?.({ type: 'settling', by, ms: this.clock() - started })
    }
  }

  /** The jobs run so far, with their timings (task 10 logs them). */
  get jobRecords(): readonly JobRecord[] {
    return this.jobs.records
  }

  // ---- Between scenes -------------------------------------------------------------------------------------------

  /**
   * Next day (milestone 4b): the clock moves to the next morning and the daily upkeep runs; then older memories on
   * one subject are merged (memory §7). If merging fails, the day goes on without it.
   */
  async nextDay(): Promise<{ state: GameState; trace?: ConsolidationTrace; error?: string }> {
    await this.jobs.settled()
    return this.exclusive(async () => {
      const slept = this.game()
      const morning = nextDay(this.pack, slept)
      this.current = morning
      this.options.hooks?.place?.({ type: 'sleep', at: slept.at, from: slept.time, to: morning.time })
      try {
        const night = await consolidate(this.pack, morning, this.llm().summarize)
        if (night.trace.groups.length > 0) this.options.hooks?.consolidation?.(night.trace)
        this.current = night.state
        this.changed()
        return { state: night.state, trace: night.trace }
      } catch (error) {
        this.failed('app', error, {})
        this.changed()
        return { state: morning, error: (error as Error).message }
      }
    })
  }

  // ---- Saving ---------------------------------------------------------------------------------------------------

  /**
   * Saves the game. A save by hand settles a provisional turn first and waits for its bookkeeper, so it keeps the
   * records (milestone 4c, decision C); the autosave keeps a turn the player hasn't finished reading as it stands, so
   * it doesn't start the bookkeeper early, and the next autosave has the records.
   */
  async save(slotId: SlotId, name?: string): Promise<SaveSummary> {
    // Nothing unfinished is ever saved: a save made while the scene's end settles waits for it (task 9). A save by hand
    // is logged, with any wait (task 10); the autosave isn't.
    if (slotId === AUTO_SLOT_ID) await this.jobs.settled()
    else await this.settled(undefined, 'save')
    const state = this.game()
    if (slotId !== AUTO_SLOT_ID) this.options.hooks?.place?.({ type: 'save', slot: slotId, time: state.time })
    const unsettled = slotId === AUTO_SLOT_ID && this.isPending(state) && !this.pending!.settled
    if (!unsettled && this.isPending(state)) this.settle()
    const kept = unsettled ? state : await this.recorded(state, () => {})
    const write = this.saving.then(() => this.options.saves.save(slotId, kept, this.options.now?.() ?? new Date(), name))
    this.saving = write.catch(() => {})
    return write
  }

  /**
   * Cancels every call in flight, the bookkeeper's included (Milestone 6 task 0b.8): the player quit or left the pack.
   * A request it stops fails with `why`; the game stays as it was before that request.
   */
  abort(why = 'Stopped.'): void {
    this.stop.abort(new Error(why))
    this.stop = new AbortController()
  }

  // ---- Inside -------------------------------------------------------------------------------------------------------

  /**
   * The daily upkeep for staying up past the ruleset's limit (time and travel §2, task 8): aftermath fading, then older
   * memories merged, at the current time. Once per limit; a failed merge leaves the day without it.
   */
  private async upkeepIfDue(wait = true): Promise<void> {
    // The upkeep reads and fades what the last scene's close writes, so it runs after it.
    if (wait) await this.jobs.settled()
    const state = this.game()
    if (!upkeepDue(this.pack, state)) return
    const kept = stayedUp(this.pack, state)
    this.current = kept
    this.options.hooks?.place?.({ type: 'upkeep', at: kept.at, time: kept.time })
    try {
      const night = await consolidate(this.pack, kept, this.llm().summarize)
      if (night.trace.groups.length > 0) this.options.hooks?.consolidation?.(night.trace)
      this.current = night.state
    } catch (error) {
      this.failed('app', error, {})
    }
  }

  private clock(): number {
    return (this.options.now?.() ?? new Date()).getTime()
  }

  private llm(): SessionLlm {
    return this.options.llm(this.stop.signal)
  }

  private failed(where: 'turn' | 'scene-end' | 'app', error: unknown, at: { sceneId?: string; turnId?: string }): void {
    this.options.hooks?.error?.(where, (error as Error).message, { ...at, ...(error instanceof TracedError && { calls: error.calls }) })
  }

  private game(): GameState {
    if (!this.current) throw new Error('No game in progress.')
    return this.current
  }

  private sceneId(): string {
    return this.options.sceneId?.() ?? `scene-${crypto.randomUUID().slice(0, 8)}`
  }

  private async exclusive<T>(work: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('A turn is still running.')
    this.busy = true
    try {
      return await work()
    } finally {
      this.busy = false
    }
  }

  /** Nothing provisional any more: a new game, a load, a new scene or a scene's close. */
  private forget(): void {
    this.pending = null
    this.recording = null
  }

  /** A new game or a loaded one: a scene's close still settling belongs to the game before it. */
  private replaced(): void {
    this.forget()
    this.wave = null
    this.generation++
  }

  private changed(): void {
    if (!this.options.autosave || !this.current) return
    this.save(AUTO_SLOT_ID).catch((error: Error) => this.options.hooks?.autosaveFailed?.(error))
  }

  /** Whether this state's last turn is the provisional one. */
  private isPending(state: GameState): boolean {
    return !!this.pending && state.scene?.turns.at(-1)?.id === this.pending.turnId
  }

  /**
   * The state with the last turn's bookkeeper records applied, waiting for it if it's still running (up to its own
   * timeout, decisions A and C). A state whose last turn isn't the bookkeeper's (a save loaded, a new game) is as it is.
   */
  private async recorded(state: GameState, emit: (event: SessionEvent) => void): Promise<GameState> {
    const pending = this.recording
    if (!pending || state.scene?.turns.at(-1)?.id !== pending.turnId) return state
    if (pending.settled) return applyRecords(state, (await pending.done).records)
    emit({ type: 'catching-up' })
    try {
      return applyRecords(state, (await pending.done).records)
    } finally {
      emit({ type: 'caught-up' })
    }
  }

  /**
   * The player cut in after `after` beats of the provisional turn (task 8c): the turn is applied again, to the state
   * before it, with only the beats shown; its bookkeeper reads those beats (once; a call already started on the whole
   * turn is dropped), and its records decide which checks still count. Undefined when it isn't a real cut.
   */
  private async cutIn(asked: { turnId: string; after: number }, emit: (event: SessionEvent) => void): Promise<GameState | undefined> {
    const held = this.pending
    if (!held || asked.turnId !== held.turnId || !Number.isInteger(asked.after)) return undefined
    const written = cutTurn(this.pack, held.written, asked.after)
    if (!written.cut) return undefined
    held.settled = true
    this.recording = null
    this.options.hooks?.cut?.({ sceneId: held.before.scene!.id, turnId: written.id, ...written.cut })
    const { bookkeeper } = this.llm()
    this.pending = { ...held, written }
    if (!bookkeeper) return applyTurn(this.pack, held.before, written)
    emit({ type: 'catching-up' })
    try {
      const kept = await bookkeepWithin(
        this.pack,
        held.before,
        { id: written.id, input: written.input, beats: written.beats, plan: written.plan },
        bookkeeper.call,
        bookkeeper.waitMs
      )
      this.options.hooks?.bookkeeping?.(kept.trace, kept.late)
      return applyTurn(this.pack, held.before, { ...written, records: kept.records })
    } finally {
      emit({ type: 'caught-up' })
    }
  }
}
