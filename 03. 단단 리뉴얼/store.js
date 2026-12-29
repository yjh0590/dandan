const { DatabaseSync } = require('node:sqlite')

const DAY = 86400000
const INTERVALS = [1, 3, 7, 14, 30, 90] // 맞힐 때마다 다음 간격(일)으로

/** 사용자의 단어장과 설정. 사전을 다시 만들어도 남도록 단어 글자로 저장한다. */
function openStore(file) {
  const db = new DatabaseSync(file)
  db.exec(`CREATE TABLE IF NOT EXISTS saved(word TEXT PRIMARY KEY, added INT NOT NULL, box INT NOT NULL DEFAULT 0, due INT NOT NULL);
           CREATE TABLE IF NOT EXISTS setting(key TEXT PRIMARY KEY, value TEXT NOT NULL);`)
  return {
    words: () => db.prepare('SELECT word FROM saved ORDER BY added DESC, rowid DESC').all().map((r) => r.word),
    has: (word) => !!db.prepare('SELECT 1 FROM saved WHERE word=?').get(word),
    toggle(word, now = Date.now()) {
      if (db.prepare('DELETE FROM saved WHERE word=?').run(word).changes) return false
      db.prepare('INSERT INTO saved(word, added, due) VALUES(?,?,?)').run(word, now, now)
      return true
    },
    due: (now = Date.now()) => db.prepare('SELECT word FROM saved WHERE due<=? ORDER BY due, added').all(now).map((r) => r.word),
    nextDue: () => db.prepare('SELECT min(due) d FROM saved').get().d,
    review(word, known, now = Date.now()) {
      const row = db.prepare('SELECT box FROM saved WHERE word=?').get(word)
      if (!row) return
      const days = INTERVALS[Math.min(row.box, INTERVALS.length - 1)]
      if (known) db.prepare('UPDATE saved SET box=?, due=? WHERE word=?').run(row.box + 1, now + days * DAY, word)
      else db.prepare('UPDATE saved SET box=0, due=? WHERE word=?').run(now, word)
    },
    get(key, fallback) {
      const row = db.prepare('SELECT value FROM setting WHERE key=?').get(key)
      return row ? JSON.parse(row.value) : fallback
    },
    set: (key, value) => void db.prepare('INSERT OR REPLACE INTO setting VALUES(?,?)').run(key, JSON.stringify(value)),
  }
}

module.exports = { openStore, DAY }
