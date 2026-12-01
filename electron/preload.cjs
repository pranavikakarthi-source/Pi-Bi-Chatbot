const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  isElectron: true,
  sendNotification(payload) {
    ipcRenderer.send("notify", payload);
  },
  setScreenShareSurface(surface) {
    return ipcRenderer.invoke("set-screen-share-surface", surface);
  },
  getDesktopSources(types) {
    return ipcRenderer.invoke("get-desktop-sources", types);
  },
  setSelectedDesktopSource(sourceId) {
    return ipcRenderer.invoke("set-selected-desktop-source", sourceId);
  },
  onOpenConversation(callback) {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, conversationId) => {
      callback(conversationId);
    };
    ipcRenderer.on("open-conversation", listener);
    return () => {
      ipcRenderer.removeListener("open-conversation", listener);
    };
  },
});
