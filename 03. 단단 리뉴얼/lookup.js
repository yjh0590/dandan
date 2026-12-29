// 표제어·활용형·한자 검색 규칙. PC 앱(dict.js)과 웹 버전(web/)이 함께 쓴다.
const { createIndex, normalize, KIND } = require('./search')

const NONSTANDARD = KIND.dialect | KIND.north | KIND.old

// 받침 ㄴㄹㅁㅂ 뒤에 오는 어미: 합니다, 한다, 갈게요, 볼수록
const AFTER_FINAL = /^(니다|니까|시다|다|다고|다는|다면|데|데요|게|게요|까|까요|래|래요|수록)?$/

/** 마지막 글자의 받침이 finals 중 하나면 뗀 글을, 아니면 null을 돌려준다. */
function dropFinal(s, finals) {
  const code = s.charCodeAt(s.length - 1) - 0xac00
  return code >= 0 && code < 11172 && finals.includes(code % 28) ? s.slice(0, -1) + String.fromCharCode(0xac00 + code - (code % 28)) : null
}

/** 받침 없는 마지막 글자에 ㄹ을 붙인다. */
function addRieul(s) {
  const code = s.charCodeAt(s.length - 1)
  return (code - 0xac00) % 28 ? null : s.slice(0, -1) + String.fromCharCode(code + 8)
}

/**
 * index: createIndex 결과. senseWord·senseKind·sensePos: 뜻 번호마다 단어 id와 분류.
 * formIds(글, stem) -> 그 활용형의 단어 id들(순위순 5개까지), idOf(단어) -> id 또는 null
 * eomi·josa: Set, origins() -> { keys, sense }: 한자·로마자를 처음 찾을 때 부른다.
 */
function createLookup({ index, senseWord, senseKind, sensePos, formIds, idOf, eomi, josa, origins }) {
  const firstSense = new Uint32Array(index.size)
  for (let i = senseWord.length - 1; i >= 0; i--) firstSense[senseWord[i]] = i
  let origin
  const originIndex = () => {
    if (origin) return origin
    const { keys, sense } = origins(), none = new Uint8Array(sense.length)
    return (origin = { sense, search: createIndex({ keys, cho: keys, kinds: none, poses: none }).search })
  }

  /** 맞은 뜻 자체가 필터에 드는지. '일상어'만 단어 단위 분류라 단어를 함께 본다. */
  function sensePasses(id, kind, pos) {
    if (pos && !(sensePos[id] & pos)) return false
    if (kind === KIND.common) return !(senseKind[id] & NONSTANDARD) && !!index.passes(senseWord[id], kind, 0)
    return !kind || !!(senseKind[id] & kind)
  }

  /** '먹었다', '예뻐', '회사에서'의 원래 단어 id들. 표제어에 있는 글자면 활용형이 꼭 맞거나 원형이 더 흔할 때만 찾는다. */
  function lemmas(q) {
    if (!/^[가-힣]+$/.test(q)) return []
    const forms = (s, stem) => (s ? formIds(s, stem) : [])
    const whole = forms(q, 0)
    if (whole.length || q.length === 1) return whole
    const exact = idOf(q)
    const found = new Set()
    for (let i = q.length; i > 0; i--) {
      const head = q.slice(0, i), tail = q.slice(i)
      const ids = [
        ...(!tail || eomi.has(tail) || tail === '에요' ? forms(head, 1) : []),
        ...forms(dropFinal(head, [20]), 0), // 먹었(다) -> 먹어
        ...(AFTER_FINAL.test(tail) ? forms(dropFinal(head, [4, 8, 16, 17]), 1) : []), // 예쁜, 합(니다)
        ...(/^(는|는데|니|니까|세요)$/.test(tail) ? forms(addRieul(head), 1) : []), // 아(는) -> 알다
        ...(exact === null && (josa.has(tail) || /^(입니다|이에요|예요)$/.test(tail)) ? [idOf(head)] : []),
      ]
      for (const id of ids) if (id !== null && (exact === null || id < exact)) found.add(id)
    }
    const polite = !found.size && exact === null && q.match(/^(.+?)으?[시셔셨신실십]/) // 오셨어요 -> 오
    if (polite) for (const id of [...forms(polite[1], 1), ...forms(addRieul(polite[1]), 1)]) found.add(id)
    return [...found].sort((a, b) => a - b).slice(0, 5) // '가는'은 가다도 가늘다도 된다: 흔한 말부터
  }

  /** 표제어 검색. 활용형의 원래 단어는 글자가 똑같은 단어 바로 다음에 둔다. */
  function searchWord(query, opt) {
    const ids = index.search(query, opt)
    const q = normalize(query)
    if (opt.mode === 'end') return { ids, hits: null }
    const base = [...new Set(lemmas(q))].filter((id) => index.passes(id, opt.kind, opt.pos))
    if (!base.length) return { ids, hits: null }
    let at = 0
    while (at < ids.length && index.isExact(ids[at], q)) at++
    const own = new Set([...ids.subarray(0, at), ...base])
    return { ids: Uint32Array.from([...own, ...ids.subarray(at).filter((id) => !own.has(id))]), hits: null }
  }

  /** 한자·로마자로 찾기. 표제어 글자에 있는 것 다음에 원어가 맞는 뜻을 잇는다. */
  function searchOrigin(query, opt) {
    const seen = new Map(Array.from(index.search(query, opt), (id) => [id, firstSense[id]]))
    const { sense, search } = originIndex()
    for (const at of search(query, { mode: opt.mode })) {
      const s = sense[at]
      if (!seen.has(senseWord[s]) && sensePasses(s, opt.kind, opt.pos)) seen.set(senseWord[s], s)
    }
    return { ids: Uint32Array.from(seen.keys()), hits: Uint32Array.from(seen.values()) }
  }

  /** 한자나 로마자가 있으면 원어까지, 아니면 표제어만 찾는다. */
  const search = (query, opt) => (hasOrigin(query) ? searchOrigin : searchWord)(query, opt)

  return { firstSense, sensePasses, search }
}
const hasOrigin = (query) => /[a-z\u3400-\u9fff\uf900-\ufaff]/i.test(query)

module.exports = { createLookup, hasOrigin, NONSTANDARD }
