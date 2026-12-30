const { contextBridge, ipcRenderer } = require('electron')

const names = ['search', 'searchSaved', 'lengths', 'rows', 'detail', 'idOf', 'copy', 'toggleSaved', 'isSaved', 'getDense', 'setDense', 'getPin', 'setPin']
contextBridge.exposeInMainWorld('dandan', Object.fromEntries(names.map((n) => [n, (...args) => ipcRenderer.invoke(n, ...args)])))
