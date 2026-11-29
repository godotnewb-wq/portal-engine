import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type RendererApi, type SceneEvent } from '../ipc'

const api: RendererApi = {
  listPacks: () => ipcRenderer.invoke(IPC.listPacks),
  choosePack: (key) => ipcRenderer.invoke(IPC.choosePack, key),
  openPacksFolder: () => ipcRenderer.invoke(IPC.openPacksFolder),
  getPackFolders: () => ipcRenderer.invoke(IPC.getPackFolders),
  setPackFolders: (folders) => ipcRenderer.invoke(IPC.setPackFolders, folders),
  chooseFolder: () => ipcRenderer.invoke(IPC.chooseFolder),
  getSettings: () => ipcRenderer.invoke(IPC.getSettings),
  saveSettings: (update) => ipcRenderer.invoke(IPC.saveSettings, update),
  getLoreBudgets: () => ipcRenderer.invoke(IPC.getLoreBudgets),
  setLoreBudgets: (budgets) => ipcRenderer.invoke(IPC.setLoreBudgets, budgets),
  listModels: (request) => ipcRenderer.invoke(IPC.listModels, request),
  testConnection: (profileId) => ipcRenderer.invoke(IPC.testConnection, profileId),
  newGame: () => ipcRenderer.invoke(IPC.newGame),
  enterScene: () => ipcRenderer.invoke(IPC.enterScene),
  nextDay: () => ipcRenderer.invoke(IPC.nextDay),
  sceneTurn: (request) => ipcRenderer.invoke(IPC.sceneTurn, request),
  sceneSettle: (turnId) => ipcRenderer.invoke(IPC.sceneSettle, turnId),
  leaveScene: () => ipcRenderer.invoke(IPC.leaveScene),
  sceneTies: () => ipcRenderer.invoke(IPC.sceneTies),
  answerTie: (accepted) => ipcRenderer.invoke(IPC.answerTie, accepted),
  sceneEnd: () => ipcRenderer.invoke(IPC.sceneEnd),
  listSaves: () => ipcRenderer.invoke(IPC.listSaves),
  saveGame: (request) => ipcRenderer.invoke(IPC.saveGame, request),
  loadGame: (slotId) => ipcRenderer.invoke(IPC.loadGame, slotId),
  deleteSave: (slotId) => ipcRenderer.invoke(IPC.deleteSave, slotId),
  beginLog: (from) => ipcRenderer.invoke(IPC.beginLog, from),
  endLog: () => ipcRenderer.invoke(IPC.endLog),
  getLogging: () => ipcRenderer.invoke(IPC.getLogging),
  setLogging: (on) => ipcRenderer.invoke(IPC.setLogging, on),
  openLogsFolder: () => ipcRenderer.invoke(IPC.openLogsFolder),
  flag: (input) => ipcRenderer.invoke(IPC.flag, input),
  flagsFor: (turns) => ipcRenderer.invoke(IPC.flagsFor, turns),
  turnDetails: (session, turnId) => ipcRenderer.invoke(IPC.turnDetails, session, turnId),
  callText: (session, callId) => ipcRenderer.invoke(IPC.callText, session, callId),
  onSceneEvent: (listener) => {
    const heard = (_event: unknown, sceneEvent: SceneEvent) => listener(sceneEvent)
    ipcRenderer.on(IPC.sceneEvent, heard)
    return () => ipcRenderer.removeListener(IPC.sceneEvent, heard)
  }
}

contextBridge.exposeInMainWorld('api', api)
