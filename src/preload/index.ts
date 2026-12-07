import { contextBridge, ipcRenderer } from "electron";
import { IpcChannels, type AtlasApi } from "@shared/ipc";
import type { Analysis, AppUpdate, ProgressEvent } from "@shared/types";

const api: AtlasApi = {
  analyze: (url, force) => ipcRenderer.invoke(IpcChannels.analyze, url, force),
  regenerateNarrative: (key) => ipcRenderer.invoke(IpcChannels.regenerateNarrative, key),
  loadAnalysis: (key) => ipcRenderer.invoke(IpcChannels.loadAnalysis, key),
  listRecent: () => ipcRenderer.invoke(IpcChannels.listRecent),
  recentStatuses: () => ipcRenderer.invoke(IpcChannels.recentStatuses),
  ask: (key, question, focusIds, history) => ipcRenderer.invoke(IpcChannels.ask, key, question, focusIds, history),
  getSettings: () => ipcRenderer.invoke(IpcChannels.getSettings),
  saveSettings: (patch) => ipcRenderer.invoke(IpcChannels.saveSettings, patch),
  getReviewState: (key) => ipcRenderer.invoke(IpcChannels.getReviewState, key),
  setViewed: (key, ids, viewed) => ipcRenderer.invoke(IpcChannels.setViewed, key, ids, viewed),
  syncReview: (key) => ipcRenderer.invoke(IpcChannels.syncReview, key),
  checkForUpdates: (key) => ipcRenderer.invoke(IpcChannels.checkForUpdates, key),
  readFile: (key, path, side) => ipcRenderer.invoke(IpcChannels.readFile, key, path, side),
  findUsages: (key, symbolId) => ipcRenderer.invoke(IpcChannels.findUsages, key, symbolId),
  exportFile: (defaultName, kind, content) => ipcRenderer.invoke(IpcChannels.exportFile, defaultName, kind, content),
  openExternal: (url) => ipcRenderer.invoke(IpcChannels.openExternal, url),
  checkTools: () => ipcRenderer.invoke(IpcChannels.checkTools),
  onProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: ProgressEvent) => listener(payload);
    ipcRenderer.on(IpcChannels.progress, handler);
    return () => ipcRenderer.removeListener(IpcChannels.progress, handler);
  },
  onAnalysisUpdated: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: Analysis) => listener(payload);
    ipcRenderer.on(IpcChannels.analysisUpdated, handler);
    return () => ipcRenderer.removeListener(IpcChannels.analysisUpdated, handler);
  },
  getAppUpdate: () => ipcRenderer.invoke(IpcChannels.getAppUpdate),
  prConversation: (key) => ipcRenderer.invoke(IpcChannels.prConversation, key),
  postComment: (key, comment) => ipcRenderer.invoke(IpcChannels.postComment, key, comment),
  replyToComment: (key, commentId, body) => ipcRenderer.invoke(IpcChannels.replyToComment, key, commentId, body),
  setThreadResolved: (key, threadId, resolved) => ipcRenderer.invoke(IpcChannels.setThreadResolved, key, threadId, resolved),
  submitReview: (key, body, drafts) => ipcRenderer.invoke(IpcChannels.submitReview, key, body, drafts),
  getDraftComments: (key) => ipcRenderer.invoke(IpcChannels.getDraftComments, key),
  saveDraftComments: (key, drafts) => ipcRenderer.invoke(IpcChannels.saveDraftComments, key, drafts),
  installAppUpdate: () => ipcRenderer.invoke(IpcChannels.installAppUpdate),
  onAppUpdateAvailable: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: AppUpdate) => listener(payload);
    ipcRenderer.on(IpcChannels.appUpdateAvailable, handler);
    return () => ipcRenderer.removeListener(IpcChannels.appUpdateAvailable, handler);
  },
};

contextBridge.exposeInMainWorld("atlas", api);
