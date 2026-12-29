const { contextBridge, ipcRenderer } = require('electron')

const names = ['search', 'searchSaved', 'rows', 'detail', 'idOf', 'copy', 'toggleSaved', 'due', 'review', 'getDense', 'setDense', 'getPin', 'setPin']
contextBridge.exposeInMainWorld('dandan', Object.fromEntries(names.map((n) => [n, (...args) => ipcRenderer.invoke(n, ...args)])))
