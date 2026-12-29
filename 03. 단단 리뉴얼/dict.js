const { DatabaseSync } = require('node:sqlite')
const { createIndex, KIND } = require('./search')

const HYPO_LIMIT = 60
const NONSTANDARD = KIND.dialect | KIND.north | KIND.old

/**
 * 다른 단어가 이 말을 가리킨 관계를 한자가 같은 뜻 묶음에 붙인다.
 * 한자가 없으면 고유어 묶음이 하나일 때만 붙이고, 가릴 수 없으면 unsure에 둔다.
 */
function assignBack(senses, back) {
  const groups = [...Map.groupBy(senses, (s) => s.grp)].map(([grp, list]) => ({
    grp, origin: list[0].origin, standard: list.some((s) => !(s.kind & NONSTANDARD)),
  }))
  const byGroup = {}, unsure = []
  for (const b of back) {
    let fit = groups.filter((g) => g.origin === b.origin)
    if (fit.length > 1) fit = fit.filter((g) => g.standard)
    if (!fit.length && groups.length === 1) fit = groups
    if (fit.length === 1) (byGroup[fit[0].grp] ??= []).push(b)
    else unsure.push(b)
  }
  return { byGroup, unsure }
}

/** data/dict.db를 열어 검색과 조회 함수를 돌려준다. */
function openDict(file, legacy = []) {
  const db = new DatabaseSync(file, { readOnly: true })
  const blob = (name) => {
    const row = db.prepare('SELECT data FROM blob WHERE name=?').get(name)
    if (!row) throw new Error('사전 파일이 예전 형식입니다. python build_db.py로 다시 만드세요.')
    return row.data
  }
  const text = (name) => Buffer.from(blob(name)).toString('utf8')
  const numbers = (name, Type) => { const b = blob(name); return new Type(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)) }
  const index = createIndex({ keys: text('keys'), cho: text('cho'), kinds: blob('kinds'), poses: blob('poses') })
  const senseWord = numbers('sense_word', Uint32Array)
  const senseKind = blob('sense_kind')
  const sensePos = blob('sense_pos')
  const usageSense = numbers('usage_sense', Uint32Array)
  const usageLine = numbers('usage_line', Uint16Array)

  const qRow = db.prepare('SELECT id, word, origin, pos, kind, def, senses FROM word WHERE id=?')
  const qId = db.prepare('SELECT id FROM word WHERE word=?')
  const qSenses = db.prepare('SELECT * FROM sense WHERE word_id=? ORDER BY id')
  const qHit = db.prepare('SELECT word_id AS id, origin, pos, kind, substr(def, 1, 160) AS def FROM sense WHERE id=?')
  const qUsage = db.prepare('SELECT usage FROM sense WHERE id=?')
  const qBack = db.prepare('SELECT DISTINCT kind, origin, source AS word, source_origin FROM backrel WHERE word=? LIMIT 200')
  // 그 뜻이 단어의 대표 뜻인 것부터: '그릇' 아래에 '복지'(다른 뜻으로 흔한 말)가 앞서지 않게 한다.
  const qHypo = db.prepare(`SELECT w.word, s.origin, min(s.id) FROM sense s JOIN word w ON w.id=s.word_id
    WHERE s.hyper=? AND s.hyper<>'' GROUP BY w.id ORDER BY s.id > (SELECT min(id) FROM sense WHERE word_id=w.id), s.kind>1, w.id`)
  const qDef = db.prepare('SELECT rowid AS id FROM def_fts WHERE def_fts MATCH ? ORDER BY rowid')
  const qLine = db.prepare('SELECT rowid AS id FROM usage_fts WHERE usage_fts MATCH ? ORDER BY rowid')

  /** 띄어 쓴 말이 모두 들어 있는 글 (각 말은 어절 앞부분 일치) */
  function match(statement, query) {
    const tokens = query.normalize('NFC').match(/[\p{L}\p{N}]+/gu)
    return tokens ? statement.all(tokens.map((t) => `"${t}"*`).join(' ')) : []
  }

  /** 맞은 뜻 자체가 필터에 드는지. '일상어'만 단어 단위 분류라 단어를 함께 본다. */
  function sensePasses(id, kind, pos) {
    if (pos && !(sensePos[id] & pos)) return false
    if (kind === KIND.common) return !(senseKind[id] & NONSTANDARD) && !!index.passes(senseWord[id], kind, 0)
    return !kind || !!(senseKind[id] & kind)
  }

  /** 뜻풀이에서 찾기. hits는 단어마다 처음 맞은 뜻 id */
  function searchDef(query, { kind = 0, pos = 0 } = {}) {
    const ids = [], hits = []
    for (const { id } of match(qDef, query)) {
      const w = senseWord[id]
      if (w !== ids[ids.length - 1] && sensePasses(id, kind, pos)) { ids.push(w); hits.push(id) }
    }
    return { ids: Uint32Array.from(ids), hits: Uint32Array.from(hits) }
  }

  /** 용례에서 찾기. hits는 문장 번호이고, 검색어 자신의 용례가 먼저 온다. */
  function searchUsage(query, { kind = 0, pos = 0 } = {}) {
    const own = idOf(query.trim())
    const mine = [], rest = []
    for (const { id } of match(qLine, query)) {
      const w = senseWord[usageSense[id]]
      if (sensePasses(usageSense[id], kind, pos)) (w === own ? mine : rest).push(id)
    }
    const hits = Uint32Array.from([...mine, ...rest])
    return { ids: hits.map((id) => senseWord[usageSense[id]]), hits, lines: true }
  }

  const idOf = (word) => qId.get(word)?.id ?? null

  return {
    size: index.size,
    /** { ids, hits, lines }: hits는 뜻풀이·용례 검색에만 있고, lines면 결과 하나가 문장 하나다. */
    search(query, opt = {}) {
      if (query.trim() && opt.mode === 'def') return searchDef(query, opt)
      if (query.trim() && opt.mode === 'usage') return searchUsage(query, opt)
      return { ids: index.search(query, opt), hits: null }
    },
    rows: (ids, hits, lines) => ids.map((id, i) => {
      if (!hits) return qRow.get(id)
      const line = lines && qUsage.get(usageSense[hits[i]]).usage.split('\n')[usageLine[hits[i]]]
      return { ...qRow.get(id), ...qHit.get(lines ? usageSense[hits[i]] : hits[i]), ...(lines && { line }) }
    }),
    idOf,
    detail(id) {
      const row = qRow.get(id)
      if (!row) return null
      const senses = qSenses.all(id)
      const hypo = qHypo.all(row.word)
      return {
        ...row,
        senses,
        back: assignBack(senses, qBack.all(row.word).filter((b) => b.word !== row.word)),
        hypo: hypo.slice(0, HYPO_LIMIT),
        hypoCount: hypo.length,
        // 뜻 묶음이 여럿이면 어느 뜻의 하의어인지 알 수 없다.
        hypoUnsure: new Set(senses.filter((s) => !(s.kind & NONSTANDARD) && s.pos === '명사').map((s) => s.grp)).size > 1,
        legacy: legacy.filter((l) => l.word === row.word),
        endsWith: index.search(row.word, { mode: 'end' }).length - 1,
      }
    },
  }
}

module.exports = { openDict, assignBack }
