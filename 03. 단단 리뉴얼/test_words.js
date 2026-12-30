// node test_words.js  유의어 자료 검사. --star를 붙이면 우리말샘에도 있는 관계의 * 표시를 다시 매긴다.
const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const { SENSES, WORDS, WORDS_TEXT } = require('./ui/words')

const bare = (w) => w.replace(/\d$/, '')
const heads = WORDS_TEXT.trim().split('\n').filter((l) => !/^[=!]/.test(l)).map((l) => l.split('|'))
assert.equal(new Set(heads.map(([w]) => w)).size, heads.length, '같은 낱말이 두 번 적혔습니다')
for (const parts of heads) assert(parts.length === 3 && parts.every((p) => p && p === p.trim()), parts.join('|'))
for (const [word, w] of Object.entries(WORDS)) {
  assert(w.near.length + w.far.length, `이어진 말이 없습니다: ${word}`)
  assert(w.near.length <= 6 && w.far.length <= 6, `이어진 말이 여섯 개를 넘습니다: ${word}`)
  assert(!w.near.some(([a]) => a === word || w.far.some(([b]) => a === b)), `비슷한말과 반대말이 겹칩니다: ${word}`)
  assert.equal(word !== bare(word), word in SENSES, `뜻 이름을 확인하세요: ${word}`)
}

const file = path.join(__dirname, 'data', 'dict.db')
if (fs.existsSync(file)) {
  const dict = require('./dict').openDict(file)
  const rel = {}
  for (const word of new Set(Object.keys(WORDS).map(bare))) {
    const id = dict.idOf(word)
    assert(id !== null, `사전에 없는 낱말은 저장해도 단어장에 보이지 않습니다: ${word}`)
    rel[word] = { near: new Set(), far: new Set() }
    for (const line of dict.entry(id).senses.flatMap((s) => s.rel.split('\n'))) {
      const kind = { 비슷한말: 'near', 반대말: 'far' }[line.slice(0, line.indexOf(' '))]
      if (kind) for (const w of line.slice(line.indexOf(' ') + 1).replace(/\([^()]*\)|[-^]/g, '').split(',')) rel[word][kind].add(w.trim())
    }
  }
  const starred = WORDS_TEXT.replace(/^([=!])(.*)$/gm, (_, mark, rest) => {
    const kind = mark === '=' ? 'near' : 'far', [a, ...list] = rest.replaceAll('*', '').split(' ')
    return `${mark}${a} ${list.map((b) => b + (rel[bare(a)][kind].has(bare(b)) || rel[bare(b)][kind].has(bare(a)) ? '*' : '')).join(' ')}`
  })
  if (process.argv.includes('--star')) {
    const js = path.join(__dirname, 'ui', 'words.js')
    fs.writeFileSync(js, fs.readFileSync(js, 'utf8').replace(WORDS_TEXT, () => starred))
  } else assert(starred === WORDS_TEXT, '* 표시가 우리말샘과 다릅니다. node test_words.js --star로 다시 매기세요.')
}
console.log('ok')
