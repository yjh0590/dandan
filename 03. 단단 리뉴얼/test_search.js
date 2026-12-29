// node test_search.js  (사전 DB가 있으면 속도와 순위도 함께 확인)
const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const { createIndex, normalize, splitLast, KIND } = require('./search')

const words = ['도전', '도전자', '무도전', '도저히', '감사', '값', 'a']
const ix = createIndex({ keys: words.join('\n'), cho: 'ㄷㅈ\nㄷㅈㅈ\nㅁㄷㅈ\nㄷㅈㅎ\nㄱㅅ\nㄱ\na', kinds: Uint8Array.from([1, 1, 2, 1, 1, 1, 1]), poses: new Uint8Array(7).fill(1) })
const find = (q, o) => [...ix.search(q, o)].map((i) => words[i])
assert.deepEqual(find('도전'), ['도전', '도전자', '무도전'])
assert.deepEqual(find('도전', { mode: 'start' }), ['도전', '도전자'])
assert.deepEqual(find('도전', { mode: 'end' }), ['도전', '무도전'])
assert.deepEqual(find('도전', { kind: KIND.term }), ['무도전'])
assert.deepEqual(find('돚'), ['도전', '도전자', '도저히', '무도전'])
assert.deepEqual(find('ㄳ'), ['감사'])
assert.deepEqual(find('도.'), [])
assert.equal(find('').length, 7)
assert.deepEqual(find('돚', { mode: 'end' }), [])
assert.deepEqual(find('값'), ['값'])
assert.equal(splitLast('값'), '갑ㅅ')
assert.equal(normalize('전기 전도'), '전기전도')

const file = path.join(__dirname, 'data', 'dict.db')
if (fs.existsSync(file)) {
  let t = performance.now()
  const dict = require('./dict').openDict(file)
  console.log(`열기 ${(performance.now() - t).toFixed(0)}ms, 단어 ${dict.size.toLocaleString()}개`)
  for (const [q, opt] of [[''], ['ㄱ'], ['가'], ['ㄷ'], ['도'], ['돚'], ['도저'], ['ㄷㅈ'], ['도전'], ['ㅊㅇㄱ'], ['없는말없음'], ['력', { mode: 'end' }], ['두려움 없', { mode: 'def' }], ['사람', { mode: 'def' }]]) {
    dict.search(q, opt)
    t = performance.now()
    const { ids, hits } = dict.search(q, opt)
    const ms = performance.now() - t
    if (q !== '없는말없음') assert(ids.length, q)
    console.log(`${q.padEnd(8)} ${ms.toFixed(1).padStart(6)}ms ${String(ids.length).padStart(7)}개  ${dict.rows([...ids.slice(0, 14)], hits).map((r) => r.word).join(' ')}`)
  }
  const ends = dict.search('도전', { mode: 'end' }).ids
  assert(dict.rows([...ends]).every((r) => normalize(r.word).endsWith('도전')))
  const { ids, hits } = dict.search('도전', { mode: 'def' })
  assert(dict.rows([...ids], hits).slice(0, 50).every((r) => r.def.length === 160 || r.def.includes('도전')))
  console.log('뜻풀이 사람+방언', dict.search('사람', { mode: 'def', kind: KIND.dialect }).ids.length)
}
console.log('ok')
