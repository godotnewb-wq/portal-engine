import type { Pack } from '@engine/pack'
import type { WitnessReport } from '@engine/relationships'
import type { SaveSummary, SlotId } from '@engine/state'
import type { Beat, GameState } from '@engine/state'
import type { PackListing } from '@platform/packs'
import type { SessionEvent } from '@platform/session'
import type { CallText, FlagInput, SceneEndDetails, TurnDetails } from '@platform/logs'
import type { FlagRecord } from '@engine/review'
import type { ListModelsRequest, ListModelsResponse, LlmProfileId, SettingsUpdate, SettingsView } from '@llm'
import type { LoreBudgetOverrides } from '@engine/rules'

/** IPC channel names, shared by main and preload. */
export const IPC = {
  listPacks: 'packs:list',
  choosePack: 'packs:choose',
  openPacksFolder: 'packs:open-folder',
  getPackFolders: 'settings:pack-folders',
  setPackFolders: 'settings:set-pack-folders',
  chooseFolder: 'settings:choose-folder',
  getSettings: 'settings:get',
  getLoreBudgets: 'settings:lore-budgets',
  setLoreBudgets: 'settings:set-lore-budgets',
  saveSettings: 'settings:save',
  listModels: 'settings:list-models',
  testConnection: 'settings:test',
  newGame: 'game:new',
  enterScene: 'game:enter-scene',
  nextDay: 'game:next-day',
  sceneTurn: 'scene:turn',
  sceneSettle: 'scene:settle',
  sceneEvent: 'scene:event',
  leaveScene: 'scene:leave',
  sceneTies: 'scene:ties',
  answerTie: 'scene:answer-tie',
  sceneEnd: 'scene:end',
  listSaves: 'saves:list',
  saveGame: 'saves:save',
  loadGame: 'saves:load',
  deleteSave: 'saves:delete',
  beginLog: 'logs:begin',
  endLog: 'logs:end',
  getLogging: 'logs:get-enabled',
  setLogging: 'logs:set-enabled',
  openLogsFolder: 'logs:open-folder',
  flag: 'logs:flag',
  flagsFor: 'logs:flags-for',
  turnDetails: 'logs:turn-details',
  callText: 'logs:call-text'
} as const

/** A turn: what the player said or did, and where they cut in on the last turn, if they did (checked in main, `requests.ts`). */
export interface SceneTurnRequest {
  input: string
  /**
   * The player cut in on the last turn (Milestone 5 task 8c): after how many of its beats. The turn is applied again,
   * to the state before it, with only those beats, before this one runs. Ignored unless it names the turn just played.
   */
  cut?: { turnId: string; after: number }
}

/** A save by hand, or over a slot. Left out, a save written over another keeps the other's name. */
export interface SaveRequest {
  slotId: SlotId
  name?: string
}

export interface TestConnectionResult {
  ok: boolean
  /** What the model said, or why it failed. */
  detail: string
}

/** Every game request's failure: why, and the game as it stands afterwards, when there is one. */
export type Failed = { ok: false; error: string; state?: GameState }

/** A game request's result: the game as it stands now. */
export type StateResponse = { ok: true; state: GameState } | Failed

/** What a turn sends back: the game as it stands, and the turn for the screen. */
export type SceneTurnResponse =
  | {
      ok: true
      state: GameState
      beats: Beat[]
      checks: string[]
      calls: number
      corrections: string[]
      /** Fixes asked of the rewrite, if there was one. */
      rewrite: string[]
      /** The turn's trace for the Turn details panel; the session it was logged in, if logging is on. */
      details: TurnDetails
    }
  | Failed

/**
 * What the screen hears while a request runs: the turn's own events, and since milestone 4c `catching-up` while it
 * waits for the last turn's bookkeeper and `caught-up` once that is done (decided 2026-11-16: a pause shouldn't look
 * like a hang).
 */
export type SceneEvent = SessionEvent

/** The scene end's first half; `details` carries its relationship calls and ties for the scene-end view (milestone 4d). */
export type SceneTiesResponse = { ok: true; state: GameState; details?: SceneEndDetails } | Failed

/** Next day: the morning, after the upkeep and any memories merged (milestone 4b). */
export type NextDayResponse = { ok: true; state: GameState; merged: number } | Failed

/** The scene's close: the new state (scene cleared) and what each witness took from it. */
export type SceneEndResponse = { ok: true; state: GameState; reports: WitnessReport[]; details?: SceneEndDetails } | Failed

export type SaveResponse = { ok: true; summary: SaveSummary } | { ok: false; error: string }
export type LoadResponse = StateResponse

export type ChoosePackResponse = { ok: true; pack: Pack } | { ok: false; error: string }

/** What the preload script exposes to the renderer as `window.api`. */
export interface RendererApi {
  /** Looks for packs again and lists every one found, sound or not (architecture §9). */
  listPacks(): Promise<PackListing[]>
  /** Plays the pack in that folder; saves and scenes then belong to it. */
  choosePack(key: string): Promise<ChoosePackResponse>
  /** Opens the user packs folder in the file manager, creating it if needed. Returns its path. */
  openPacksFolder(): Promise<string>
  getPackFolders(): Promise<string[]>
  setPackFolders(folders: string[]): Promise<string[]>
  /** Asks the player to pick a folder; null if they cancel. */
  chooseFolder(): Promise<string | null>
  getSettings(): Promise<SettingsView>
  saveSettings(update: SettingsUpdate): Promise<SettingsView>
  /** The lore budgets set over every pack's defaults; a field left out uses the pack's (milestone 3, task 10). */
  getLoreBudgets(): Promise<LoreBudgetOverrides>
  /** Saves them, cleaned; returns what was kept. They apply from the next turn. */
  setLoreBudgets(budgets: LoreBudgetOverrides): Promise<LoreBudgetOverrides>
  listModels(request: ListModelsRequest): Promise<ListModelsResponse>
  testConnection(profileId: LlmProfileId): Promise<TestConnectionResult>
  /** A new game on the pack's start, its first scene opened (Milestone 5 task 8: where everyone is, before the player speaks). */
  newGame(): Promise<StateResponse>
  /** Between scenes: a new scene at the pack's start, opened. */
  enterScene(): Promise<StateResponse>
  /** Between scenes: the next morning, the daily upkeep, and older memories on one subject merged (memory §7). */
  nextDay(): Promise<NextDayResponse>
  sceneTurn(request: SceneTurnRequest): Promise<SceneTurnResponse>
  /** The player has read the last turn to its last beat (Milestone 5 task 8c): its bookkeeper can start. */
  sceneSettle(turnId: string): Promise<void>
  /** Closes a scene where nothing was said, with no calls. */
  leaveScene(): Promise<StateResponse>
  /** The first half of a scene's end (milestone 4c): every witness's relationship call, and the ties settled from them. */
  sceneTies(): Promise<SceneTiesResponse>
  /** The player's answer to the first relationship change waiting on them ("Before you go…"). */
  answerTie(accepted: boolean): Promise<StateResponse>
  /** The second half, after the player's answers: every witness's memory call, in parallel, and the close. */
  sceneEnd(): Promise<SceneEndResponse>
  listSaves(): Promise<SaveSummary[]>
  saveGame(request: SaveRequest): Promise<SaveResponse>
  /** Loads a slot, refusing a save that no longer fits the content. */
  loadGame(slotId: SlotId): Promise<LoadResponse>
  deleteSave(slotId: SlotId): Promise<void>
  /** A game was started or loaded: a log session begins (milestone 2, A2). Returns its id, or null with logging off. */
  beginLog(from: string): Promise<string | null>
  /** Back at the title screen: the session ends. */
  endLog(): Promise<void>
  getLogging(): Promise<boolean>
  setLogging(on: boolean): Promise<boolean>
  /** Opens this pack's logs folder (or all logs, before a pack is chosen); returns its path. */
  openLogsFolder(): Promise<string>
  /** Saves (or, with `flag: null`, clears) a flag on a beat or turn. */
  flag(input: FlagInput): Promise<FlagRecord | null>
  /** The flags standing on these logged turns. */
  flagsFor(turns: { session: string; turnId: string }[]): Promise<FlagRecord[]>
  /** A logged turn's details, read back from its session, with the bookkeeper's record once it has answered. */
  turnDetails(session: string, turnId: string): Promise<TurnDetails | null>
  /** A logged call's prompt and reply, read back from its session (milestone 4d, the Calls tabs). */
  callText(session: string, callId: string): Promise<CallText | null>
  /** Listens for a running request's events; returns a function that stops listening. */
  onSceneEvent(listener: (event: SceneEvent) => void): () => void
}
