// 웹 버전을 web/dist에 만든다: node --no-warnings web/build.js
// 화면은 ui/ 그대로 쓰고, 사전은 처음 받는 색인과 단어를 누를 때 받는 풀이 묶음으로 나눈다.
const { spawn } = require('node:child_process')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { gzipSync, inflateSync } = require('node:zlib')
const { openDict } = require('../dict')
const { normalize } = require('../search')

const ROOT = path.join(__dirname, '..'), DIST = path.join(__dirname, 'dist'), DB = path.join(ROOT, 'data', 'dict.db')
const FORMAT = 1 // web/dist/data에 쓰는 꼴을 바꾸면 올린다 (주소에 들어가는 판이 바뀐다)
const PACK = 220000 // 풀이 묶음 하나의 압축 전 크기 (압축하면 약 40KB)

/** id 구간 하나의 풀이 묶음을 쓰고 묶음마다 첫 id를 출력한다. 파일 이름이 첫 id다. */
function writeEntries(from, to, dir) {
  const dict = openDict(DB, JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'legacy.json'), 'utf8')))
  const slim = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== ''))
  const back = (list) => list.map(({ kind, word, source_origin }) => slim({ kind, word, source_origin }))
  const starts = []
  let lines = [], size = 0, first = from
  for (let id = from; id < to; id++) {
    const d = dict.entry(id)
    const line = JSON.stringify({
      pos: d.pos, senses: d.senses.map(slim), hypo: d.hypo.map(slim), hypoCount: d.hypoCount, hypoUnsure: d.hypoUnsure, legacy: d.legacy,
      back: { byGroup: Object.fromEntries(Object.entries(d.back.byGroup).map(([g, l]) => [g, back(l)])), unsure: back(d.back.unsure) },
    })
    lines.push(line)
    size += line.length
    if (size > PACK || id === to - 1) {
      fs.writeFileSync(path.join(dir, `${first}.bin`), gzipSync(lines.join('\n'), { level: 9 }))
      starts.push(first)
      first = id + 1
      lines = []
      size = 0
    }
  }
  process.stdout.write(JSON.stringify(starts))
}

async function build() {
  const db = new DatabaseSync(DB, { readOnly: true })
  const blob = (name) => inflateSync(db.prepare('SELECT data FROM blob WHERE name=?').get(name).data)
  const words = db.prepare('SELECT word FROM word ORDER BY id').all().map((r) => r.word)
  const keys = blob('keys').toString('utf8').split('\n')
  const wrong = words.findIndex((w, i) => normalize(w) !== keys[i])
  if (wrong >= 0) throw new Error(`색인 글자가 단어에서 나오지 않습니다: ${words[wrong]}`)

  const version = crypto.createHash('sha1').update(fs.readFileSync(DB)).update(String(FORMAT)).digest('hex').slice(0, 8)
  const data = path.join(DIST, 'data', version), finished = path.join(data, 'starts.json')
  const made = fs.existsSync(finished) // 사전이 그대로면 화면만 다시 만든다
  if (!made) await fs.promises.rm(DIST, { recursive: true, force: true }) // Node 24의 rmSync와 cpSync는 한글 경로에서 죽는다
  fs.mkdirSync(path.join(data, 'e'), { recursive: true })
  const put = (name, content) => made || fs.writeFileSync(path.join(data, name), gzipSync(content, { level: 9 }))

  // 단어마다 뜻의 수. 뜻 번호는 단어 순서대로 이어진다.
  const senseWord = blob('sense_word'), owner = new Uint32Array(senseWord.buffer.slice(senseWord.byteOffset, senseWord.byteOffset + senseWord.byteLength))
  const counts = new Uint16Array(words.length)
  for (const w of owner) counts[w]++
  put('words.bin', words.join('\n'))
  put('tags.bin', Buffer.concat([Buffer.from(counts.buffer), blob('kinds'), blob('poses'), blob('sense_kind'), blob('sense_pos')]))
  put('origins.bin', blob('origins'))
  put('origin_sense.bin', blob('origin_sense'))

  // 활용형 -> 단어 id. '|' 앞은 온전한 활용형(stem 0), 뒤는 어간까지(stem 1 이하)
  const forms = new Map()
  for (const { form, word_id, stem } of db.prepare('SELECT form, word_id, stem FROM form ORDER BY word_id').all()) {
    if (!forms.has(form)) forms.set(form, [new Set(), new Set()])
    const [whole, any] = forms.get(form)
    if (stem <= 0 && whole.size < 5) whole.add(word_id)
    if (any.size < 5) any.add(word_id)
  }
  const list = (ids) => [...ids].map((id) => id.toString(36)).join(',')
  put('forms.bin', [...forms.keys()].sort().map((f) => `${f} ${list(forms.get(f)[0])}|${list(forms.get(f)[1])}`).join('\n'))

  const jobs = Math.max(2, Math.min(8, os.availableParallelism() - 2)), cut = (k) => Math.floor((words.length * k) / jobs)
  const starts = made ? JSON.parse(fs.readFileSync(finished, 'utf8')) : (await Promise.all(Array.from({ length: jobs }, (_, k) => new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['--no-warnings', __filename, cut(k), cut(k + 1), path.join(data, 'e')], { stdio: ['ignore', 'pipe', 'inherit'] })
    let out = ''
    p.stdout.on('data', (d) => { out += d })
    p.on('exit', (code) => (code ? reject(new Error('풀이 묶음을 만들지 못했습니다')) : resolve(JSON.parse(out))))
  })))).flat()
  fs.writeFileSync(finished, JSON.stringify(starts))

  // 화면
  const wrap = (name) => `(module=>{${fs.readFileSync(path.join(ROOT, name), 'utf8')}\nreturn module.exports})({exports:{}})`
  const meta = { version, words: words.length, senses: owner.length, starts, eomi: blob('eomi').toString('utf8').split('\n'), josa: blob('josa').toString('utf8').split('\n') }
  fs.writeFileSync(path.join(DIST, 'core.js'), `// web/build.js가 만든 파일입니다. 직접 고치지 마세요.
const META=${JSON.stringify(meta)}
const SEARCH=${wrap('search.js')}
const LOOKUP=((require)=>${wrap('lookup.js')})(()=>SEARCH)
`)
  for (const f of ['cord.js', 'words.js', 'knot.js', 'app.js', 'style.css']) fs.copyFileSync(path.join(ROOT, 'ui', f), path.join(DIST, f))
  fs.appendFileSync(path.join(DIST, 'style.css'), fs.readFileSync(path.join(__dirname, 'web.css'), 'utf8'))
  fs.mkdirSync(path.join(DIST, 'fonts'), { recursive: true })
  for (const f of fs.readdirSync(path.join(ROOT, 'ui', 'fonts'))) fs.copyFileSync(path.join(ROOT, 'ui', 'fonts', f), path.join(DIST, 'fonts', f))
  fs.copyFileSync(path.join(__dirname, 'web.js'), path.join(DIST, 'web.js'))
  fs.writeFileSync(path.join(DIST, 'data', 'README.md'), `# 단단 웹 버전의 사전 자료

국립국어원 우리말샘(https://opendict.korean.go.kr/)의 자료를 찾기 색인과 풀이 묶음으로 나누고 압축한 것입니다. 순위와 상의어·하의어 추정은 단단에서 더했습니다.
이 자료는 CC BY-SA 2.0 KR(https://creativecommons.org/licenses/by-sa/2.0/kr/)을 따릅니다.
`)
  let html = fs.readFileSync(path.join(ROOT, 'ui', 'index.html'), 'utf8').replaceAll('\r\n', '\n')
  const swap = (a, b) => {
    if (html.split(a).length !== 2) throw new Error(`index.html에서 바꿀 곳을 찾지 못했습니다: ${a}`)
    html = html.replace(a, () => b)
  }
  swap("font-src 'self'", "font-src 'self'; img-src 'self'; connect-src 'self' https://yjh0590.github.io; base-uri 'none'; form-action 'none'")
  swap('<title>단단</title>', `<title>단단 · 유의어 사전</title>
    <meta name="description" content="비슷한말은 홍실로, 반대말은 청실로 이어 보는 유의어 사전. 낱말마다 언제 쓰는 말인지 알려 주고, 98만 단어 국어사전도 함께 엽니다." />`)
  swap('<main id="browse" hidden>', '<main id="browse" class="wide" hidden>') // 받는 동안과 받은 뒤의 칸 너비를 같게
  swap('            <option value="def">뜻풀이에서</option>\n            <option value="usage">용례에서</option>\n', '')
  swap('          <span class="keys">', '          <a href="https://oddz.click/">oddz.click</a>\n          <span class="keys">')
  swap('    <script src="cord.js">', '    <script src="core.js"></script>\n    <script src="web.js"></script>\n    <script src="cord.js">')
  swap('우리말샘에도 있는 관계입니다.</span>', '우리말샘에도 있는 관계입니다.</span>\n        <a href="https://oddz.click/">oddz.click</a>')
  for (const f of ['style.css', 'core.js', 'web.js', 'cord.js', 'words.js', 'knot.js', 'app.js']) swap(`"${f}"`, `"${f}?v=${crypto.createHash('sha1').update(fs.readFileSync(path.join(DIST, f))).digest('hex').slice(0, 8)}"`)
  fs.writeFileSync(path.join(DIST, 'index.html'), html)

  const size = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, f) => n + (f.isDirectory() ? size(path.join(dir, f.name)) : fs.statSync(path.join(dir, f.name)).size), 0)
  for (const f of fs.readdirSync(data)) if (f !== 'e') console.log(f, (fs.statSync(path.join(data, f)).size / 1048576).toFixed(2), 'MB')
  console.log(`풀이 묶음 ${starts.length}개, 전체 ${(size(DIST) / 1048576).toFixed(0)}MB, 판 ${version}`)
}

if (process.argv.length > 4) writeEntries(+process.argv[2], +process.argv[3], process.argv[4])
else build()
