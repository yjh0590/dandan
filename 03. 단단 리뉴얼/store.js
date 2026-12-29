const { DatabaseSync } = require('node:sqlite')

/** 사용자의 단어장과 설정. 사전을 다시 만들어도 남도록 단어 글자로 저장한다. */
function openStore(file) {
  const db = new DatabaseSync(file)
  // box와 due는 없앤 복습 기능의 열. 이미 쓰던 단어장 파일과 맞추려고 남겨 둔다.
  db.exec(`CREATE TABLE IF NOT EXISTS saved(word TEXT PRIMARY KEY, added INT NOT NULL, box INT NOT NULL DEFAULT 0, due INT NOT NULL);
           CREATE TABLE IF NOT EXISTS setting(key TEXT PRIMARY KEY, value TEXT NOT NULL);`)
  const removed = new Map() // 실수로 뺐다가 다시 넣으면 원래 자리로 되살린다 (앱을 끌 때까지)
  return {
    words: () => db.prepare('SELECT word FROM saved ORDER BY added DESC, rowid DESC').all().map((r) => r.word),
    has: (word) => !!db.prepare('SELECT 1 FROM saved WHERE word=?').get(word),
    toggle(word, now = Date.now()) {
      const row = db.prepare('SELECT added, box, due FROM saved WHERE word=?').get(word)
      if (row) {
        removed.set(word, row)
        db.prepare('DELETE FROM saved WHERE word=?').run(word)
        return false
      }
      const { added, box, due } = removed.get(word) ?? { added: now, box: 0, due: now }
      db.prepare('INSERT INTO saved(word, added, box, due) VALUES(?,?,?,?)').run(word, added, box, due)
      return true
    },
    get(key, fallback) {
      const row = db.prepare('SELECT value FROM setting WHERE key=?').get(key)
      return row ? JSON.parse(row.value) : fallback
    },
    set: (key, value) => void db.prepare('INSERT OR REPLACE INTO setting VALUES(?,?)').run(key, JSON.stringify(value)),
  }
}

module.exports = { openStore }
