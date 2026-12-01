import { app, BrowserWindow, dialog, ipcMain, protocol, safeStorage, shell } from 'electron'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Pack } from '@engine/pack'
import { seedFrom } from '@engine/core'
import { PIPELINE } from '@engine/scene'
import { FlagSchema } from '@engine/review'
import { SlotIdSchema } from '@engine/state'
import { detailsOf, PlayLogs, roleModels, summarized, type FlagInput, type TurnDetails } from '@platform/logs'
import {
  chatCompletion,
  isConfigured,
  listModels,
  ListModelsRequestSchema,
  LLM_PROFILE_IDS,
  SettingsUpdateSchema,
  toView,
  type LlmProfileId
} from '@llm'
import { discoverPacks, packAsset, type PackListing, type PackSource } from '@platform/packs'
import { bookkeeperLlm, bookkeeperWaitMs, summaryLlm, turnLlm } from '@platform/roles'
import { SaveStore } from '@platform/saves'
import { GameSession, type SessionLlm } from '@platform/session'
import { SettingsStore, type KeyCipher } from '@platform/settings'
import { IPC, type ChoosePackResponse, type Failed, type SaveResponse, type SceneEvent, type TestConnectionResult } from '../ipc'
import { AnswerSchema, SaveRequestSchema, SceneTurnRequestSchema, TurnIdSchema, PlaceIdSchema, WaitForSchema } from './requests'

/** Bundled packs: beside the app when packaged, the repository's `packs/` when run from source. */
const bundledPacksDir = (): string => (app.isPackaged ? join(process.resourcesPath, 'packs') : join(app.getAppPath(), 'packs'))
/** Packs the player installs: dropped into the app-data folder (architecture §9). */
const userPacksDir = (): string => join(app.getPath('userData'), 'packs')
/** Each pack's saves in a folder of their own. */
const savesDir = (packId: string): string => join(app.getPath('userData'), 'saves', packId)
/** Play logs, a folder per pack: never inside the pack, which is read-only. */
const logsRoot = (): string => join(app.getPath('userData'), 'logs')

/** API keys sealed with the operating system's keychain through `safeStorage`, as base64 text; none where it can't. */
const osKeyCipher = (): KeyCipher | undefined =>
  safeStorage.isEncryptionAvailable()
    ? {
        encrypt: (text) => Buffer.from(safeStorage.encryptString(text)).toString('base64'),
        decrypt: (sealed) => safeStorage.decryptString(Buffer.from(sealed, 'base64'))
      }
    : undefined

/** The game's window: the renderer from the dev server when electron-vite runs one, else from the build. */
function openWindow(): BrowserWindow {
  const window = new BrowserWindow({
    title: 'Portal Engine',
    backgroundColor: '#0d0b12',
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    webPreferences: { contextIsolation: true, sandbox: false, preload: join(__dirname, '../preload/index.js') }
  })
  const dev = process.env['ELECTRON_RENDERER_URL']
  void (dev ? window.loadURL(dev) : window.loadFile(join(__dirname, '../renderer/index.html')))
  return window
}

/** Set once the app is ready: ends the open log session. */
let closeLogs: (() => void) | undefined

const profileId = (value: unknown): LlmProfileId => {
  if (!LLM_PROFILE_IDS.includes(value as LlmProfileId)) throw new Error(`Unknown profile "${String(value)}"`)
  return value as LlmProfileId
}

// Pack pictures are served from the pack being played (Milestone 5 code audit S6, Milestone 6 task 8), registered before
// the app is ready as the scheme needs.
protocol.registerSchemesAsPrivileged([{ scheme: 'pack-asset', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

app.whenReady().then(() => {
  const settings = new SettingsStore(join(app.getPath('userData'), 'settings.json'), osKeyCipher())

  // The packs found at the last scan, and the one being played. Everything a game does goes through `playing`.
  let found: { listings: PackListing[]; packs: Map<string, Pack> } = { listings: [], packs: new Map() }
  let playing: { pack: Pack; dir: string; saves: SaveStore; logs: PlayLogs; session: GameSession } | null = null
  const sources = (): PackSource[] => [
    { kind: 'bundled', dir: bundledPacksDir() },
    { kind: 'user', dir: userPacksDir() },
    ...settings.getPackFolders().map((dir): PackSource => ({ kind: 'extra', dir }))
  ]
  // `pack-asset://<pack id>/<path>`: a picture inside the playing pack's folder, and nothing else (`packAsset`).
  protocol.handle('pack-asset', (request) => {
    const url = new URL(request.url)
    const asset =
      playing && url.hostname === playing.pack.manifest.id ? packAsset(playing.dir, decodeURIComponent(url.pathname.slice(1))) : undefined
    if (!asset) return new Response(null, { status: 404 })
    return new Response(readFileSync(asset.path), { headers: { 'content-type': asset.type } })
  })
  const current = (): { pack: Pack; dir: string; saves: SaveStore; logs: PlayLogs; session: GameSession } => {
    if (!playing) throw new Error('No pack is chosen yet.')
    return playing
  }

  ipcMain.handle(IPC.listPacks, () => {
    found = discoverPacks(sources())
    return found.listings
  })
  ipcMain.handle(IPC.choosePack, (_event, key: unknown): ChoosePackResponse => {
    const pack = typeof key === 'string' ? found.packs.get(key) : undefined
    if (!pack) {
      const listing = found.listings.find((l) => l.key === key)
      return { ok: false, error: listing ? `This pack can't be played: ${listing.problems.join('; ')}` : 'That pack is no longer there.' }
    }
    // Calls still running for the pack left behind are cancelled (Milestone 6 task 0b.8).
    playing?.session.abort('The game was closed.')
    playing?.logs.end()
    const logs = new PlayLogs(
      join(logsRoot(), pack.manifest.id),
      pack,
      () => ({ engine: app.getVersion(), models: roleModels(settings.get()), pipeline: PIPELINE }),
      () => settings.getLogging()
    )
    const saves = new SaveStore(savesDir(pack.manifest.id), { id: pack.manifest.id, version: pack.manifest.version })
    // A listing's key is its folder (`discoverPacks`).
    playing = { pack, dir: key as string, saves, logs, session: sessionFor(pack, saves, logs) }
    return { ok: true, pack }
  })
  ipcMain.handle(IPC.openPacksFolder, async () => {
    const dir = userPacksDir()
    mkdirSync(dir, { recursive: true }) // the folder may not exist before the first pack is added
    await shell.openPath(dir)
    return dir
  })
  ipcMain.handle(IPC.getPackFolders, () => settings.getPackFolders())
  ipcMain.handle(IPC.setPackFolders, (_event, folders: unknown) =>
    settings.setPackFolders(Array.isArray(folders) ? folders.filter((f): f is string => typeof f === 'string') : [])
  )
  ipcMain.handle(IPC.chooseFolder, async () => {
    const result = await dialog.showOpenDialog({ properties: ['openDirectory'] })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  const settingsView = () => toView(settings.get())
  ipcMain.handle(IPC.getSettings, settingsView)
  ipcMain.handle(IPC.getLoreBudgets, () => settings.getLoreBudgets())
  ipcMain.handle(IPC.setLoreBudgets, (_event, budgets: unknown) => settings.setLoreBudgets(budgets))
  ipcMain.handle(IPC.saveSettings, (_event, update: unknown) => toView(settings.update(SettingsUpdateSchema.parse(update))))
  ipcMain.handle(IPC.listModels, async (_event, request: unknown) => {
    const { profileId: id, baseUrl, apiKey } = ListModelsRequestSchema.parse(request)
    try {
      return { models: await listModels({ baseUrl, apiKey: apiKey ?? settings.get()[id].apiKey }) }
    } catch (error) {
      return { models: [], error: (error as Error).message }
    }
  })
  ipcMain.handle(IPC.testConnection, async (_event, id: unknown): Promise<TestConnectionResult> => {
    const chosen = settings.get()[profileId(id)]
    if (!isConfigured(chosen)) return { ok: false, detail: 'Set an endpoint and a model first.' }
    const hello = {
      system: 'Answer in one short sentence.',
      messages: [{ role: 'user' as const, content: 'Hello?' }],
      maxTokens: 60,
      timeoutMs: 30_000
    }
    return chatCompletion(chosen, hello).then(
      (detail) => ({ ok: true, detail }),
      (error: Error) => ({ ok: false, detail: error.message })
    )
  })

  // The game being played: one session per chosen pack (Milestone 6 task 0b.7). It holds the game state and everything
  // provisional about it; these handlers only turn requests into its actions and its results into responses.
  const llmNow = (signal: AbortSignal): SessionLlm => {
    const now = settings.get()
    return {
      turn: turnLlm(now, signal),
      bookkeeper: { call: bookkeeperLlm(now, signal), waitMs: bookkeeperWaitMs(now) },
      summarize: summaryLlm(now, signal)
    }
  }
  /** Each turn's details as its log wrote them, by turn id, for the turn's response. */
  const logged = new Map<string, TurnDetails | null>()
  const sessionFor = (pack: Pack, saves: SaveStore, logs: PlayLogs): GameSession =>
    new GameSession({
      pack,
      llm: llmNow,
      saves,
      autosave: true,
      loreBudgets: () => settings.getLoreBudgets(),
      logSession: () => logs.sessionForTurn(),
      hooks: {
        turn: (trace, scene) => logged.set(trace.turnId, logs.turn(trace, scene)),
        opening: (trace, scene) => logs.opening(trace, scene),
        bookkeeping: (trace, late) => logs.bookkeeping(trace, late),
        cut: (cut) => logs.cut(cut),
        ties: (trace) => logs.ties(trace),
        sceneEnd: (trace) => logs.sceneEnd(trace),
        consolidation: (trace) => logs.consolidation(trace),
        place: (event) => logs.place(event),
        // A scene's close has settled (task 9): the summary screen gets the memories, and the scene end's details.
        settled: ({ state, reports, trace }) => {
          const log = logs.current
          for (const w of BrowserWindow.getAllWindows())
            if (!w.webContents.isDestroyed())
              w.webContents.send(IPC.sceneEvent, {
                type: 'closed',
                state,
                reports,
                details: { ...(log && { session: log }), end: summarized(trace) }
              } satisfies SceneEvent)
        },
        autosaveFailed: (error) => console.error('Autosave failed:', error.message),
        error: (where, message, at) => logs.error(where, message, at)
      }
    })

  const tell = (event: Electron.IpcMainInvokeEvent) => (sceneEvent: SceneEvent) => {
    if (!event.sender.isDestroyed()) event.sender.send(IPC.sceneEvent, sceneEvent)
  }
  /** Runs a game request: its result, or why it failed with the game as it stands. */
  const game =
    <T extends { ok: true }>(run: (session: GameSession, event: Electron.IpcMainInvokeEvent, request: unknown) => Promise<T> | T) =>
    async (event: Electron.IpcMainInvokeEvent, request?: unknown): Promise<T | Failed> => {
      const session = current().session
      try {
        return await run(session, event, request)
      } catch (error) {
        return { ok: false, error: (error as Error).message, ...(session.state && { state: session.state }) }
      }
    }

  ipcMain.handle(
    IPC.newGame,
    game(async (session) => ({ ok: true, state: await session.newGame(seedFrom(`${Date.now()}`)) }))
  )
  ipcMain.handle(
    IPC.enterScene,
    game(async (session, event) => ({ ok: true, state: await session.enterScene(tell(event)) }))
  )
  ipcMain.handle(
    IPC.travel,
    game(async (session, _event, request) => ({ ok: true, state: (await session.travel(PlaceIdSchema.parse(request))).state }))
  )
  ipcMain.handle(
    IPC.wait,
    game(async (session, _event, request) => {
      const waited = await session.wait(WaitForSchema.parse(request))
      return { ok: true, state: waited.state, minutes: waited.minutes, arrived: waited.arrived }
    })
  )
  ipcMain.handle(
    IPC.sleep,
    game(async (session, event) => {
      const night = await session.sleep(tell(event))
      return { ok: true, state: night.state, merged: night.trace?.groups.filter((g) => g.made).length ?? 0 }
    })
  )
  ipcMain.handle(
    IPC.sceneTurn,
    game(async (session, event, request) => {
      const { input, cut } = SceneTurnRequestSchema.parse(request)
      const { state, outcome } = await session.turn(input, { ...(cut && { cut }), emit: tell(event) })
      const details = logged.get(outcome.trace.turnId) ?? detailsOf('', outcome.trace)
      logged.delete(outcome.trace.turnId)
      return {
        ok: true,
        state,
        beats: outcome.beats,
        checks: outcome.plan.checks.flatMap((c) => (c.line ? [c.line] : [])),
        calls: outcome.calls,
        corrections: outcome.corrections,
        rewrite: outcome.problems.map((p) => p.fix),
        details
      }
    })
  )
  ipcMain.handle(IPC.sceneSettle, (_event, turnId: unknown) => playing?.session.settle(TurnIdSchema.parse(turnId)))
  ipcMain.handle(
    IPC.leaveScene,
    game((session) => ({ ok: true, state: session.leaveScene() }))
  )
  ipcMain.handle(
    IPC.sceneTies,
    game(async (session, event) => {
      const { state, trace } = await session.judge(tell(event))
      const log = current().logs.current
      return { ok: true, state, details: { ...(log && { session: log }), ties: summarized(trace) } }
    })
  )
  ipcMain.handle(
    IPC.answerTie,
    game((session, _event, accepted) => ({ ok: true, state: session.answerTie(AnswerSchema.parse(accepted)) }))
  )
  ipcMain.handle(
    IPC.sceneEnd,
    game(async (session, event) => {
      // The memories come later, with the scene end's details, as a `closed` event (task 9).
      const { state, reports } = await session.endScene(tell(event))
      return { ok: true, state, reports }
    })
  )

  ipcMain.handle(IPC.listSaves, () => (playing ? playing.saves.list() : []))
  // A save by hand settles the last turn and waits for its bookkeeper, so it keeps the records (milestone 4c, decision C).
  ipcMain.handle(IPC.saveGame, async (_event, request: unknown): Promise<SaveResponse> => {
    try {
      const { slotId, name } = SaveRequestSchema.parse(request)
      return { ok: true, summary: await current().session.save(slotId, name) }
    } catch (error) {
      return { ok: false, error: (error as Error).message }
    }
  })
  ipcMain.handle(
    IPC.loadGame,
    game((session, _event, slotId) => ({ ok: true, state: session.load(SlotIdSchema.parse(slotId)) }))
  )
  ipcMain.handle(IPC.deleteSave, (_event, slotId: unknown) => current().saves.delete(SlotIdSchema.parse(slotId)))

  ipcMain.handle(IPC.beginLog, (_event, from: unknown) => current().logs.begin(typeof from === 'string' ? from.slice(0, 80) : 'unknown'))
  ipcMain.handle(IPC.endLog, () => playing?.logs.end())
  ipcMain.handle(IPC.getLogging, () => settings.getLogging())
  ipcMain.handle(IPC.setLogging, (_event, on: unknown) => {
    const enabled = settings.setLogging(on === true)
    if (!enabled) playing?.logs.end()
    return enabled
  })
  ipcMain.handle(IPC.openLogsFolder, async () => {
    // Removing old logs is the player's call; this makes it easy.
    const dir = playing ? playing.logs.dir : logsRoot()
    mkdirSync(dir, { recursive: true })
    await shell.openPath(dir)
    return dir
  })
  ipcMain.handle(IPC.flag, (_event, raw: unknown) => {
    const input = raw as Partial<FlagInput>
    if (typeof input?.turnSession !== 'string' || typeof input.turnId !== 'string') throw new Error('A flag needs a logged turn.')
    const beat = typeof input.beat === 'number' && Number.isInteger(input.beat) && input.beat > 0 ? input.beat : undefined
    const flag = input.flag === null ? null : FlagSchema.parse(input.flag)
    return current().logs.flag({
      turnSession: input.turnSession,
      turnId: input.turnId,
      ...(beat !== undefined && { beat }),
      ...(typeof input.speaker === 'string' && { speaker: input.speaker }),
      ...(typeof input.text === 'string' && { text: input.text }),
      flag
    })
  })
  ipcMain.handle(IPC.flagsFor, (_event, turns: unknown) =>
    current().logs.flagsFor(
      Array.isArray(turns)
        ? turns.filter((t): t is { session: string; turnId: string } => typeof t?.session === 'string' && typeof t?.turnId === 'string')
        : []
    )
  )
  ipcMain.handle(IPC.turnDetails, (_event, session: unknown, turnId: unknown) =>
    typeof session === 'string' && typeof turnId === 'string' ? current().logs.details(session, turnId) : null
  )
  ipcMain.handle(IPC.callText, (_event, session: unknown, callId: unknown) =>
    typeof session === 'string' && typeof callId === 'string' ? current().logs.call(session, callId) : null
  )

  closeLogs = () => {
    playing?.session.abort('The game was closed.')
    playing?.logs.end()
  }
  // Quitting waits for the last scene's end calls, so its memories are kept (Milestone 6 task 9).
  settleBeforeQuit = () => (playing?.session.settling ? playing.session.settled() : undefined)

  openWindow()
  // macOS keeps the app running with no window; clicking its icon opens one again.
  app.on('activate', () => void (BrowserWindow.getAllWindows().length > 0 || openWindow()))
})

/** Set once the app is ready: the wait for a scene's end calls still settling, if any. */
let settleBeforeQuit: (() => Promise<void> | undefined) | undefined
/** How long quitting waits for them at most, so a hung call never keeps the app open. */
const QUIT_WAIT_MS = 60_000
let settledForQuit = false

app.on('before-quit', (event) => {
  // A scene's end still settling is finished first, then the app quits for real (task 9).
  const waiting = settledForQuit ? undefined : settleBeforeQuit?.()
  if (waiting) {
    event.preventDefault()
    settledForQuit = true
    void Promise.race([waiting, new Promise((r) => setTimeout(r, QUIT_WAIT_MS))]).then(() => app.quit())
    return
  }
  // Quitting ends the session; one that ends any other way is left without an end time, which marks it.
  closeLogs?.()
})

// Closing the last window quits, except on macOS, where apps stay open until quit from the menu.
app.on('window-all-closed', () => process.platform === 'darwin' || app.quit())
