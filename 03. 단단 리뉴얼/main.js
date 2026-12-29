const { app, BrowserWindow, clipboard, dialog, ipcMain, screen } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { openDict } = require('./dict')
const { openStore } = require('./store')

const DB = path.join(__dirname, 'data', 'dict.db')
let win

function start() {
  if (!fs.existsSync(DB)) {
    dialog.showErrorBox('사전 파일이 없습니다', 'data/dict.db가 없습니다. README의 "사전 다시 만들기"대로 python build_db.py를 실행한 뒤 다시 여세요.')
    return app.quit()
  }
  let dict, store
  try {
    dict = openDict(DB, JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'legacy.json'), 'utf8')))
    store = openStore(path.join(app.getPath('userData'), 'my.db'))
  } catch (e) {
    dialog.showErrorBox(dict ? '단어장을 열지 못했습니다' : '사전을 열지 못했습니다', e.message)
    return app.quit()
  }
  const savedIds = () => store.words().map(dict.idOf).filter((id) => id !== null)

  const api = {
    search: (query, opt) => dict.search(String(query), opt),
    searchSaved(query, opt) {
      const mine = savedIds()
      const found = dict.search(String(query), opt)
      if (!String(query).trim()) { // 검색어가 없으면 최근에 저장한 순서
        const all = new Set(found.ids)
        return { ids: Uint32Array.from(mine.filter((id) => all.has(id))), hits: null }
      }
      const own = new Set(mine)
      const keep = (_, i) => own.has(found.ids[i])
      return { ...found, ids: found.ids.filter(keep), hits: found.hits?.filter(keep) ?? null }
    },
    rows: (ids, hits, lines) => dict.rows(ids, hits, lines),
    detail(id) {
      const d = dict.detail(id)
      return d && { ...d, saved: store.has(d.word) }
    },
    idOf: (word) => dict.idOf(String(word)),
    copy: (text) => clipboard.writeText(String(text)),
    toggleSaved: (word) => store.toggle(String(word)),
    due: () => ({ words: store.due(), next: store.nextDue() }),
    review: (word, known) => store.review(String(word), !!known),
    getDense: () => store.get('dense', true),
    setDense: (on) => store.set('dense', !!on),
    getPin: () => store.get('pin', false),
    setPin(on) {
      win.setAlwaysOnTop(!!on)
      store.set('pin', !!on)
    },
  }
  for (const [name, fn] of Object.entries(api)) ipcMain.handle(name, (_e, ...args) => fn(...args))

  const saved = store.get('bounds', null)
  const visible = saved && screen.getAllDisplays().some(({ workArea: a }) =>
    saved.x < a.x + a.width - 60 && saved.x + saved.width > a.x + 60 && saved.y >= a.y - 10 && saved.y < a.y + a.height - 60)
  win = new BrowserWindow({
    ...(visible ? saved : { width: 1080, height: 760 }),
    minWidth: 360,
    minHeight: 420,
    autoHideMenuBar: true,
    alwaysOnTop: store.get('pin', false),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  })
  if (store.get('maximized', false)) win.maximize()
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.on('close', () => {
    store.set('bounds', win.getNormalBounds())
    store.set('maximized', win.isMaximized())
  })
  win.loadFile(path.join(__dirname, 'ui', 'index.html'))
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })
  app.whenReady().then(start)
} else app.quit()
app.on('window-all-closed', () => app.quit())
