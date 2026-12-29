const { DatabaseSync } = require('node:sqlite')
const { inflateSync } = require('node:zlib')
const { createIndex } = require('./search')
const { createLookup, NONSTANDARD } = require('./lookup')

const FORMAT = 2 // build_db.py의 user_version
const HYPO_LIMIT = 60
const BACK_LIMIT = 200
const BACK_KINDS = ['비슷한말', '반대말'] // build_db.py와 같은 순서
const BODY = ['etym', 'pron', 'conj', 'region', 'pattern', 'grammar', 'usage', 'field', 'rel', 'hyper', 'proverb', 'idiom', 'history', 'norm']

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
  if (db.prepare('PRAGMA user_version').get().user_version !== FORMAT) throw new Error('사전 파일이 예전 형식입니다. python build_db.py로 다시 만드세요.')
  const blob = (name) => inflateSync(db.prepare('SELECT data FROM blob WHERE name=?').get(name).data)
  const text = (name) => Buffer.from(blob(name)).toString('utf8')
  const numbers = (name, Type) => { const b = blob(name); return new Type(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)) }
  const index = createIndex({ keys: text('keys'), cho: text('cho'), kinds: blob('kinds'), poses: blob('poses') })
  const senseWord = numbers('sense_word', Uint32Array)
  const senseKind = blob('sense_kind')
  const sensePos = blob('sense_pos')
  const usageSense = numbers('usage_sense', Uint32Array)
  const usageLine = numbers('usage_line', Uint16Array)

  const eomi = new Set(text('eomi').split('\n'))
  const josa = new Set(text('josa').split('\n'))
  const qForm = db.prepare('SELECT DISTINCT word_id AS id FROM form WHERE form=? AND stem<=? ORDER BY word_id LIMIT 5')
  const qId = db.prepare('SELECT id FROM word WHERE word=?')
  const idOf = (word) => qId.get(word)?.id ?? null
  const { firstSense, sensePasses, search: searchHead } = createLookup({
    index, senseWord, senseKind, sensePos, eomi, josa, idOf,
    formIds: (form, stem) => qForm.all(form, stem).map((r) => r.id),
    origins: () => ({ keys: text('origins'), sense: numbers('origin_sense', Uint32Array) }),
  })
  const qBack = db.prepare('SELECT sense_id AS s, kind, origin FROM backrel WHERE word_id=? ORDER BY sense_id')
  const qHypo = db.prepare('SELECT sense_id AS s FROM hyper WHERE word_id=? ORDER BY sense_id')
  const qDef = db.prepare('SELECT rowid AS id FROM def_fts WHERE def_fts MATCH ? ORDER BY rowid')
  const qLine = db.prepare('SELECT rowid AS id FROM usage_fts WHERE usage_fts MATCH ? ORDER BY rowid')

  /** 압축 묶음에서 뜻 하나의 열들을 꺼내는 함수. 이웃한 뜻을 이어 읽으므로 마지막 묶음만 기억한다. */
  function unpacker(table) {
    const q = db.prepare(`SELECT id, data FROM ${table} WHERE id<=? ORDER BY id DESC LIMIT 1`)
    let first = 0, rows = []
    return (s) => {
      if (s < first || s >= first + rows.length) {
        const pack = q.get(s)
        first = pack.id
        rows = inflateSync(pack.data).toString('utf8').split('\x1e')
      }
      return rows[s - first].split('\x1f')
    }
  }
  const headOf = unpacker('head'), bodyOf = unpacker('body')

  /** 목록 한 줄: 단어와 그 뜻 하나 */
  function rowOf(s) {
    const [, pos, word, origin, def] = headOf(s)
    return { id: senseWord[s], word, origin, pos, kind: senseKind[s], def: def.slice(0, 160) }
  }

  function sensesOf(id) {
    const out = []
    for (let s = firstSense[id]; senseWord[s] === id; s++) {
      const [grp, pos, , origin, def] = headOf(s), body = bodyOf(s)
      out.push({ grp: +grp, pos, kind: senseKind[s], origin, def, ...Object.fromEntries(BODY.map((k, i) => [k, body[i]])) })
    }
    return out
  }

  /** 풀이에서 이 단어를 비슷한말·반대말로 든 단어들 */
  function backOf(id) {
    const out = new Map()
    for (const { s, kind, origin } of qBack.all(id)) {
      const [, , word, source_origin] = headOf(s)
      out.set([kind, origin, senseWord[s], source_origin].join('\n'), { id: senseWord[s], kind: BACK_KINDS[kind], origin, word, source_origin })
      if (out.size === BACK_LIMIT) break
    }
    return [...out.values()].filter((b) => b.id !== id)
  }

  /** 하의어의 뜻 번호. 그 뜻이 단어의 대표 뜻인 것부터: '그릇' 아래에 '복지'(다른 뜻으로 흔한 말)가 앞서지 않게 한다. */
  function hypoOf(id) {
    const first = new Map()
    for (const { s } of qHypo.all(id)) if (!first.has(senseWord[s])) first.set(senseWord[s], s)
    const rank = (s) => (s > firstSense[senseWord[s]]) * 2 + (senseKind[s] > 1)
    return [...first.values()].sort((a, b) => rank(a) - rank(b) || a - b)
  }

  /** 띄어 쓴 말이 모두 들어 있는 글 (각 말은 어절 앞부분 일치) */
  function match(statement, query) {
    const tokens = query.normalize('NFC').match(/[\p{L}\p{N}]+/gu)
    return tokens ? statement.all(tokens.map((t) => `"${t}"*`).join(' ')) : []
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

  /** 단어 하나의 풀이와 관계 전부 */
  function entry(id) {
    const row = rowOf(firstSense[id])
    const senses = sensesOf(id)
    const hypo = hypoOf(id)
    return {
      ...row,
      senses,
      back: assignBack(senses, backOf(id)),
      hypo: hypo.slice(0, HYPO_LIMIT).map((s) => { const [, , word, origin] = headOf(s); return { word, origin } }),
      hypoCount: hypo.length,
      // 뜻 묶음이 여럿이면 어느 뜻의 하의어인지 알 수 없다.
      hypoUnsure: new Set(senses.filter((s) => !(s.kind & NONSTANDARD) && s.pos === '명사').map((s) => s.grp)).size > 1,
      legacy: legacy.filter((l) => l.word === row.word),
    }
  }

  return {
    size: index.size,
    lengths: index.lengths,
    /** { ids, hits, lines }: hits는 뜻풀이·용례 검색에만 있고, lines면 결과 하나가 문장 하나다. */
    search(query, opt = {}) {
      if (query.trim() && opt.mode === 'def') return searchDef(query, opt)
      if (query.trim() && opt.mode === 'usage') return searchUsage(query, opt)
      return searchHead(query, opt)
    },
    rows: (ids, hits, lines) => ids.map((id, i) => {
      if (!lines) return rowOf(hits ? hits[i] : firstSense[id])
      const s = usageSense[hits[i]]
      return { ...rowOf(s), line: bodyOf(s)[BODY.indexOf('usage')].split('\n')[usageLine[hits[i]]] }
    }),
    idOf,
    entry,
    detail: (id) => (id >= 0 && id < index.size ? { ...entry(id), endsWith: index.search(rowOf(firstSense[id]).word, { mode: 'end' }).length - 1 } : null),
  }
}

module.exports = { openDict, assignBack }
