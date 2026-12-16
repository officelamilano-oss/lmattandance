/* eslint-disable @typescript-eslint/no-require-imports */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktopApp", {
  retryConnection: () => ipcRenderer.invoke("desktop:retry-connection"),
  minimize: () => ipcRenderer.invoke("desktop:window:minimize"),
  toggleMaximize: () => ipcRenderer.invoke("desktop:window:toggle-maximize"),
  close: () => ipcRenderer.invoke("desktop:window:close"),
  isMaximized: () => ipcRenderer.invoke("desktop:window:is-maximized"),
  syncLatest: () => ipcRenderer.invoke("desktop:sync-latest"),
  getSyncStatus: () => ipcRenderer.invoke("desktop:get-sync-status"),
  onSyncStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on("desktop:sync-status", listener);
    return () => ipcRenderer.removeListener("desktop:sync-status", listener);
  },
  onMaximizedChange: (callback) => {
    const listener = (_event, isMaximized) => callback(isMaximized);
    ipcRenderer.on("desktop:window-state", listener);
    return () => ipcRenderer.removeListener("desktop:window-state", listener);
  }
});
