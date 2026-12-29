// 표제어 98만 개를 메모리의 긴 문자열 하나로 두고 indexOf로 훑는다.
// 줄 번호가 곧 단어 id이고, id는 일상어 순위라서 훑은 순서가 그대로 정렬 순서다.
const KIND = { common: 1, term: 2, proper: 4, dialect: 8, north: 16, old: 32, phrase: 64 }
const POS = { noun: 1, verb: 2, adj: 4, adv: 8, other: 16 }

const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'
// 받침 -> [남는 받침 번호, 다음 글자의 초성]
const JONG = [null, [0, 'ㄱ'], [0, 'ㄲ'], [1, 'ㅅ'], [0, 'ㄴ'], [4, 'ㅈ'], [4, 'ㅎ'], [0, 'ㄷ'], [0, 'ㄹ'],
  [8, 'ㄱ'], [8, 'ㅁ'], [8, 'ㅂ'], [8, 'ㅅ'], [8, 'ㅌ'], [8, 'ㅍ'], [8, 'ㅎ'], [0, 'ㅁ'], [0, 'ㅂ'],
  [17, 'ㅅ'], [0, 'ㅅ'], [0, 'ㅆ'], [0, 'ㅇ'], [0, 'ㅈ'], [0, 'ㅊ'], [0, 'ㅋ'], [0, 'ㅌ'], [0, 'ㅍ'], [0, 'ㅎ']]
// 한글 입력기는 초성을 이어 치면 'ㄱㅅ'을 'ㄳ'으로 합친다.
const PAIRS = { ㄳ: 'ㄱㅅ', ㄵ: 'ㄴㅈ', ㄶ: 'ㄴㅎ', ㄺ: 'ㄹㄱ', ㄻ: 'ㄹㅁ', ㄼ: 'ㄹㅂ', ㄽ: 'ㄹㅅ', ㄾ: 'ㄹㅌ', ㄿ: 'ㄹㅍ', ㅀ: 'ㄹㅎ', ㅄ: 'ㅂㅅ' }

const normalize = (q) =>
  q.normalize('NFC').toLowerCase().replace(/[\s-]/g, '').replace(/[ㄳㄵㄶㄺ-ㅀㅄ]/g, (c) => PAIRS[c] ?? c)

/** 조합 중인 '돚'을 '도ㅈ'으로 푼다. 받침이 없으면 null. */
function splitLast(q) {
  const code = q.charCodeAt(q.length - 1) - 0xac00
  if (!(code >= 0 && code < 11172) || code % 28 === 0) return null
  const [rest, next] = JONG[code % 28]
  return q.slice(0, -1) + String.fromCharCode(0xac00 + code - (code % 28) + rest) + next
}

/** 색인 글자의 초성. 한글이 아니면 그대로 둔다. */
const choOf = (keys) => keys.replace(/[가-힣]/g, (c) => CHO[Math.floor((c.charCodeAt(0) - 0xac00) / 588)])

const isCho = (c) => CHO.includes(c)

/** '도ㅈ'처럼 초성이 섞인 검색어를 정규식으로 바꾼다. */
function mixedPattern(q) {
  return [...q].map((c) => {
    const i = CHO.indexOf(c)
    if (i < 0) return c.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
    const from = 0xac00 + i * 588
    return `[${String.fromCharCode(from)}-${String.fromCharCode(from + 587)}${c}]`
  }).join('')
}

function createIndex({ keys, cho, kinds, poses }) {
  const n = kinds.length
  const text = `\n${keys}\n`
  const choText = `\n${cho}\n`
  const starts = new Uint32Array(n + 1)
  for (let i = 0, p = 0; i <= n; i++) {
    starts[i] = p + 1
    p = text.indexOf('\n', p + 1)
  }
  if (starts[n] !== text.length || choText.length !== text.length) throw new Error('사전 색인이 손상되었습니다')

  const passes = (id, kind, pos) => (!kind || kinds[id] & kind) && (!pos || poses[id] & pos)

  /** next(from) -> 다음 일치 위치(-1이면 끝). 줄마다 한 번만 센다. */
  function collect(next, len, { mode, kind, pos }) {
    const exact = [], prefix = [], rest = []
    let id = 0
    for (let p = next(0); p >= 0;) {
      // 일치 위치가 속한 줄 찾기: 가까우면 걷고 멀면 이분 탐색
      if (starts[Math.min(n, id + 16)] <= p) {
        let lo = id, hi = n
        while (lo < hi - 1) { const mid = (lo + hi) >> 1; starts[mid] <= p ? (lo = mid) : (hi = mid) }
        id = lo
      } else while (starts[id + 1] <= p) id++
      const atStart = p === starts[id]
      const atEnd = p + len === starts[id + 1] - 1
      if (mode === 'end' && !atEnd) { p = next(p + 1); continue }
      if ((mode !== 'start' || atStart) && passes(id, kind, pos)) {
        (atStart && atEnd ? exact : atStart ? prefix : rest).push(id)
      }
      p = next(starts[id + 1] - 1)
    }
    const ids = new Uint32Array(exact.length + prefix.length + rest.length)
    ids.set(exact); ids.set(prefix, exact.length); ids.set(rest, exact.length + prefix.length)
    return ids
  }

  const isExact = (id, q) => starts[id + 1] - 1 - starts[id] === q.length && text.startsWith(q, starts[id])

  function run(q, opt) {
    const chars = [...q]
    const choCount = chars.filter(isCho).length
    if (choCount && choCount < chars.length) {
      const re = new RegExp(mixedPattern(q), 'g')
      return collect((from) => { re.lastIndex = from; return re.exec(text)?.index ?? -1 }, q.length, opt)
    }
    const hay = choCount ? choText : text
    return collect((from) => hay.indexOf(q, from), q.length, opt)
  }

  /** mode: 'contain' | 'start' | 'end', kind·pos: 비트 묶음(0이면 전부) */
  function search(query, { mode = 'contain', kind = 0, pos = 0 } = {}) {
    const q = normalize(query)
    const opt = { mode, kind, pos }
    if (!q) {
      const ids = new Uint32Array(n)
      let k = 0
      for (let id = 0; id < n; id++) if (passes(id, kind, pos)) ids[k++] = id
      return ids.slice(0, k)
    }
    const ids = run(q, opt)
    // '도전'을 치는 도중의 '돚'처럼 결과가 드물면 받침을 다음 초성으로 읽은 결과를 뒤에 잇는다.
    const split = ids.length < 50 && mode !== 'end' && !(ids.length && isExact(ids[0], q)) && splitLast(q)
    if (!split) return ids
    const seen = new Set(ids)
    return Uint32Array.from([...ids, ...run(split, opt).filter((id) => !seen.has(id))])
  }

  /** 단어마다 글자 수(띄어쓰기 빼고). 화면이 단어를 받기 전에 줄을 나누는 데 쓴다. */
  const lengths = () => Uint8Array.from({ length: n }, (_, id) => Math.min(255, starts[id + 1] - 1 - starts[id]))

  return { search, passes, isExact, lengths, size: n }
}

module.exports = { createIndex, normalize, choOf, splitLast, KIND, POS }
