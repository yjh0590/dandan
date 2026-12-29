const { app, BrowserWindow } = require('electron')

function createWindow () {
  const win = new BrowserWindow({
    width: 450,
    height: 650,
    resizable: false,   // 🔒 핵심: 사용자가 창 크기를 늘리거나 줄이는 것 자체를 아예 차단합니다!
    alwaysOnTop: true,  // 다른 프로그램에 가려지지 않고 항상 위
    autoHideMenuBar: true, // 상단 메뉴바 숨기기
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  })

  win.loadFile('index.html') 
}

app.whenReady().then(createWindow)

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})