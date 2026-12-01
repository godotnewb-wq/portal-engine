import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type RendererApi, type SceneEvent } from '../ipc'

/** A request to main on a channel, with whatever the renderer passes. */
const send =
  (channel: string) =>
  (...args: unknown[]) =>
    ipcRenderer.invoke(channel, ...args)

/** The renderer's whole API (`ipc.ts`): one request per channel, and listening for a running request's events. */
const api: RendererApi = {
  listPacks: send(IPC.listPacks),
  choosePack: send(IPC.choosePack),
  openPacksFolder: send(IPC.openPacksFolder),
  getPackFolders: send(IPC.getPackFolders),
  setPackFolders: send(IPC.setPackFolders),
  chooseFolder: send(IPC.chooseFolder),
  getSettings: send(IPC.getSettings),
  saveSettings: send(IPC.saveSettings),
  getLoreBudgets: send(IPC.getLoreBudgets),
  setLoreBudgets: send(IPC.setLoreBudgets),
  listModels: send(IPC.listModels),
  testConnection: send(IPC.testConnection),
  newGame: send(IPC.newGame),
  enterScene: send(IPC.enterScene),
  sleep: send(IPC.sleep),
  wait: send(IPC.wait),
  travel: send(IPC.travel),
  sceneTurn: send(IPC.sceneTurn),
  sceneSettle: send(IPC.sceneSettle),
  leaveScene: send(IPC.leaveScene),
  sceneTies: send(IPC.sceneTies),
  answerTie: send(IPC.answerTie),
  sceneEnd: send(IPC.sceneEnd),
  listSaves: send(IPC.listSaves),
  saveGame: send(IPC.saveGame),
  loadGame: send(IPC.loadGame),
  deleteSave: send(IPC.deleteSave),
  beginLog: send(IPC.beginLog),
  endLog: send(IPC.endLog),
  getLogging: send(IPC.getLogging),
  setLogging: send(IPC.setLogging),
  openLogsFolder: send(IPC.openLogsFolder),
  flag: send(IPC.flag),
  flagsFor: send(IPC.flagsFor),
  turnDetails: send(IPC.turnDetails),
  callText: send(IPC.callText),
  onSceneEvent: (listener: (event: SceneEvent) => void) => {
    const relay = (_event: unknown, sceneEvent: SceneEvent) => listener(sceneEvent)
    ipcRenderer.on(IPC.sceneEvent, relay)
    return () => void ipcRenderer.removeListener(IPC.sceneEvent, relay)
  }
}

contextBridge.exposeInMainWorld('api', api)
