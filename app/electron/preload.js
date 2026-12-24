const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  load: () => ipcRenderer.invoke('store:load'),
  saveSession: (session) => ipcRenderer.invoke('store:saveSession', session),
  resetSession: () => ipcRenderer.invoke('store:resetSession'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  remind: (day, note) => ipcRenderer.invoke('reminder:show', day, note),
  onReminderOpen: (listener) => {
    const handler = (_event, taskId) => listener(taskId);
    ipcRenderer.on('reminder:open', handler);
    return () => ipcRenderer.removeListener('reminder:open', handler);
  },
  connect: (key) => ipcRenderer.invoke('ai:connect', key),
  chat: (request) => ipcRenderer.invoke('ai:chat', request),
  cancelSearch: () => ipcRenderer.invoke('search:cancel'),
  searchBoards: (role, where) => ipcRenderer.invoke('boards:search', role, where),
  saveLetter: (letter) => ipcRenderer.invoke('letter:save', letter),
  openUrl: (url) => ipcRenderer.invoke('open:url', url),
  copyText: (text) => ipcRenderer.invoke('copy:text', text),
  openLetters: () => ipcRenderer.invoke('open:letters'),
  linkedinOpenInBrowser: (page) => ipcRenderer.invoke('linkedin:openInBrowser', page),
  linkedinCopied: (anyway) => ipcRenderer.invoke('linkedin:copied', anyway),
  linkedinStopCopy: () => ipcRenderer.invoke('linkedin:stopCopy'),
  linkedinRead: () => ipcRenderer.invoke('linkedin:read'),
  linkedinCancel: () => ipcRenderer.invoke('linkedin:cancel'),
  linkedinSignedIn: () => ipcRenderer.invoke('linkedin:signedIn'),
  linkedinSignOut: () => ipcRenderer.invoke('linkedin:signOut'),
  onLinkedinProgress: (listener) => {
    const handler = (_event, step) => listener(step);
    ipcRenderer.on('linkedin:progress', handler);
    return () => ipcRenderer.removeListener('linkedin:progress', handler);
  },
  phoneState: () => ipcRenderer.invoke('phone:state'),
  phonePrepare: () => ipcRenderer.invoke('phone:prepare'),
  phoneRead: (device) => ipcRenderer.invoke('phone:read', device),
  phoneCancel: () => ipcRenderer.invoke('phone:cancel'),
  onPhoneProgress: (listener) => {
    const handler = (_event, step) => listener(step);
    ipcRenderer.on('phone:progress', handler);
    return () => ipcRenderer.removeListener('phone:progress', handler);
  },
});
