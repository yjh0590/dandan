const { DatabaseSync } = require('node:sqlite')
const { createIndex, normalize } = require('./search')

/** data/dict.db를 열어 검색과 조회 함수를 돌려준다. */
function openDict(file, legacy = []) {
  const db = new DatabaseSync(file, { readOnly: true })
  const blob = (name) => db.prepare('SELECT data FROM blob WHERE name=?').get(name).data
  const text = (name) => Buffer.from(blob(name)).toString('utf8')
  const index = createIndex({ keys: text('keys'), cho: text('cho'), kinds: blob('kinds'), poses: blob('poses') })
  const sw = blob('sense_word')
  const senseWord = new Uint32Array(sw.buffer.slice(sw.byteOffset, sw.byteOffset + sw.byteLength))

  const qRow = db.prepare('SELECT id, word, origin, pos, kind, def, senses FROM word WHERE id=?')
  const qId = db.prepare('SELECT id FROM word WHERE word=?')
  const qSenses = db.prepare('SELECT * FROM sense WHERE word_id=? ORDER BY id')
  const qHit = db.prepare('SELECT word_id AS id, origin, pos, kind, substr(def, 1, 160) AS def FROM sense WHERE id=?')
  const qBack = db.prepare('SELECT DISTINCT kind, word FROM backrel WHERE key=? LIMIT 200')
  const qDef = db.prepare('SELECT rowid AS id FROM def_fts WHERE def_fts MATCH ? ORDER BY rowid')

  /** 뜻풀이에서 찾기: 띄어 쓴 말이 모두 들어 있는 뜻 (각 말은 어절 앞부분 일치). hits는 단어마다 처음 맞은 뜻 id */
  function searchDef(query, { kind = 0, pos = 0 } = {}) {
    const tokens = query.normalize('NFC').match(/[\p{L}\p{N}]+/gu)
    const ids = [], hits = []
    if (!tokens) return { ids: new Uint32Array(), hits: new Uint32Array() }
    for (const { id } of qDef.all(tokens.map((t) => `"${t}"*`).join(' '))) {
      const w = senseWord[id]
      if (w !== ids[ids.length - 1] && index.passes(w, kind, pos)) { ids.push(w); hits.push(id) }
    }
    return { ids: Uint32Array.from(ids), hits: Uint32Array.from(hits) }
  }

  const idOf = (word) => qId.get(word)?.id ?? null

  return {
    size: index.size,
    /** { ids, hits }: hits는 뜻풀이 검색에서만 있다. */
    search: (query, opt = {}) => (opt.mode === 'def' && query.trim() ? searchDef(query, opt) : { ids: index.search(query, opt), hits: null }),
    rows: (ids, hits) => ids.map((id, i) => (hits ? { ...qRow.get(id), ...qHit.get(hits[i]) } : qRow.get(id))),
    idOf,
    detail(id) {
      const row = qRow.get(id)
      if (!row) return null
      return {
        ...row,
        senses: qSenses.all(id),
        back: qBack.all(normalize(row.word)).filter((b) => b.word !== row.word),
        legacy: legacy.filter((l) => l.word === row.word),
        endsWith: index.search(row.word, { mode: 'end' }).length - 1,
      }
    },
  }
}

module.exports = { openDict }
