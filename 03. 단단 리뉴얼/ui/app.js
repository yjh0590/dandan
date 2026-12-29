const api = window.dandan
const $ = (id) => document.getElementById(id)
const [q, scroll, list, detail, browse] = ['q', 'scroll', 'list', 'detail', 'browse'].map($)

/** 사전 글은 항상 텍스트로만 넣는다. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v)
    else if (k in node && k !== 'role') node[k] = v
    else node.setAttribute(k, v)
  }
  node.append(...children.filter((c) => c != null && c !== '' && c !== false))
  return node
}

/** '관·명'처럼 겹친 품사는 명사, 동사, 형용사, 부사 순으로 색을 고른다. */
function posClass(pos) {
  const has = (short, long) => pos.split('·').some((p) => p === short || (p.endsWith(long) && p !== '대명사'))
  return has('명', '명사') || has('의명', '명사') ? 'noun' : has('동', '동사') ? 'verb' : has('형', '형용사') ? 'adj' : has('부', '부사') ? 'adv' : 'etc'
}

let toastTimer
function toast(text) {
  $('toast').textContent = text
  $('toast').classList.add('on')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), 1400)
}
async function copy(text) {
  await api.copy(text)
  toast(`복사했습니다: ${text.length > 30 ? text.slice(0, 30) + '…' : text}`)
}

// ── 결과 목록 (보이는 줄만 그린다) ─────────────────────────
const DENSE_W = 96
let rowH = 34
// ponytail: 요소 높이 한계(약 3,300만 px, 배율 포함) 때문에 30만 줄까지만 스크롤. 건수는 전체를 표시한다.
const MAX_LINES = 300000
let view = 'dict'
let ids = new Uint32Array()
let hits = null // 뜻풀이 검색은 맞은 뜻, 용례 검색은 문장 번호
let lines = false // 결과 하나가 문장 하나인지
let active = 0
let cols = 1
let ticket = 0
let cache = new Map()

const wantsDense = () => $('dense').getAttribute('aria-pressed') === 'true'
const isDense = () => wantsDense() && !lines
const keyOf = (i) => (hits ? hits[i] : ids[i])

let searching
const runSearch = () => (searching = searchNow())
async function searchNow() {
  const mine = ++ticket
  searched = q.value
  const opt = { mode: $('mode').value, kind: +$('kind').value, pos: +$('pos').value }
  const found = await api[view === 'saved' ? 'searchSaved' : 'search'](q.value, opt)
  if (mine !== ticket) return
  if (hits || found.hits) cache = new Map()
  ;({ ids, hits, lines = false } = found)
  $('dense').disabled = lines
  active = 0
  scroll.scrollTop = 0
  $('count').textContent = `${ids.length.toLocaleString()}개`
  $('empty').hidden = ids.length > 0
  $('empty').textContent = view === 'saved' && !q.value.trim()
    ? '저장한 단어가 없습니다. 사전에서 단어를 고르고 저장을 누르세요.'
    : /^(def|usage)$/.test(opt.mode) && /[ㄱ-ㅎ]/.test(q.value)
      ? '뜻풀이와 용례에서는 초성으로 찾을 수 없습니다. 글자를 끝까지 입력하세요.'
      : '맞는 단어가 없습니다. 글자를 줄이거나 종류와 품사를 모두로 바꿔 보세요.'
  layout()
  showActive()
}

function layout() {
  browse.classList.toggle('wide', isDense())
  rowH = lines ? 56 : isDense() ? 27 : 34
  cols = isDense() ? Math.max(1, Math.floor(scroll.clientWidth / DENSE_W)) : 1
  list.classList.toggle('dense', isDense())
  list.style.height = `${Math.min(MAX_LINES, Math.ceil(ids.length / cols)) * rowH}px`
  draw()
}

async function draw() {
  const source = ids
  const from = Math.max(0, Math.floor(scroll.scrollTop / rowH) - 6) * cols
  const to = Math.min(ids.length, (Math.ceil((scroll.scrollTop + scroll.clientHeight) / rowH) + 6) * cols)
  const need = [], needHits = hits && []
  for (let i = from; i < to; i++) if (!cache.has(keyOf(i))) { need.push(i); needHits?.push(hits[i]) }
  if (need.length) {
    const rows = await api.rows(need.map((i) => source[i]), needHits, lines)
    if (source !== ids) return
    if (cache.size > 5000) cache = new Map()
    rows.forEach((r, k) => cache.set(keyOf(need[k]), r))
    if (!isCurrent(from)) return draw()
  }
  const dense = isDense()
  const nodes = []
  for (let i = from; i < to; i++) {
    const r = cache.get(keyOf(i))
    if (!r) return draw()
    nodes.push(el('div', {
      className: lines ? 'row line' : 'row', id: `r${i}`, role: 'option', 'aria-selected': i === active, 'aria-setsize': ids.length, 'aria-posinset': i + 1,
      style: `height:${rowH}px;top:${Math.floor(i / cols) * rowH}px;left:${((i % cols) / cols) * 100}%;width:${100 / cols}%`,
      title: lines ? r.line : dense ? `${r.word} ${r.pos}\n${r.def}` : r.def,
      onclick: () => {
        select(i)
        openDetail(ids[i])
        if (lines) copy(r.line)
        else browse.classList.add('open')
      },
    },
    lines && el('span', { className: 's' }, ...marked(r.line)),
    el('span', { className: `w ${posClass(r.pos)}` }, r.word),
    ...(dense || lines ? [] : [
      r.origin && el('span', { className: 'o' }, r.origin),
      r.pos && el('span', { className: 'p' }, r.pos),
      el('span', { className: 'd' }, r.def)])))
  }
  list.replaceChildren(...nodes)
  if (ids.length) q.setAttribute('aria-activedescendant', `r${active}`)
  else q.removeAttribute('aria-activedescendant')
}
/** 찾은 말을 굵게 표시한다. */
function marked(line) {
  const words = searched.match(/[\p{L}\p{N}]+/gu)
  if (!words) return [line]
  return line.split(new RegExp(`(?<![\\p{L}\\p{N}])(${words.join('|')})`, 'giu')).map((t, i) => (i % 2 ? el('mark', {}, t) : t))
}
const isCurrent = (from) => Math.max(0, Math.floor(scroll.scrollTop / rowH) - 6) * cols === from

function select(i) {
  if (!ids.length) return
  active = Math.max(0, Math.min(ids.length - 1, i))
  const top = Math.floor(active / cols) * rowH
  if (top < scroll.scrollTop) scroll.scrollTop = top
  else if (top + rowH > scroll.scrollTop + scroll.clientHeight) scroll.scrollTop = top + rowH - scroll.clientHeight
  draw()
}

let showTimer
function showActive() {
  stopTimer()
  showTimer = setTimeout(showSelected, 60)
}
function stopTimer() {
  clearTimeout(showTimer)
  showTimer = 0
}
function showSelected() {
  stopTimer()
  if (ids.length) return openDetail(ids[active], true)
  current = null
  detail.replaceChildren()
}
/** 글자를 치거나 옮긴 직후의 단축키가 이전 단어에 걸리지 않도록 상세가 따라올 때까지 기다린다. */
async function settle() {
  await searching
  await (showTimer ? showSelected() : opening)
}

// ── 단어 풀이 ─────────────────────────────────────────────
let current = null
let trail = []

/** '볏-논, 소작-료(小作料)' 목록을 [종류, [{word, origin}]]로 나눈다. */
function parseRelations(text) {
  return text.split('\n').filter(Boolean).map((line) => {
    const at = line.indexOf(' ')
    const items = line.slice(at + 1).replace(/^어휘 /, '').split(/,(?![^(]*\))/).map((s) => {
      const [, raw, origin = ''] = s.trim().match(/^(.*?)(\([^()]*\))?$/)
      const w = raw.replaceAll('^', ' ').trim()
      return { word: (w[0] === '-' ? '-' : '') + w.replaceAll('-', '') + (w.length > 1 && w.endsWith('-') ? '-' : ''), origin }
    })
    return [line.slice(0, at), items]
  })
}

function copyIcon() {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('aria-hidden', 'true')
  const p = document.createElementNS(ns, 'path')
  p.setAttribute('d', 'M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3')
  svg.append(p)
  return svg
}

/** 버튼 묶음은 Tab 한 번으로 지나가고, 안에서는 방향키로 움직인다. */
function roving(box) {
  const buttons = [...box.querySelectorAll('button')]
  buttons.forEach((b, i) => { b.tabIndex = i ? -1 : 0 })
  box.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
    const next = step && !e.altKey && buttons[buttons.indexOf(document.activeElement) + step]
    if (step && !e.altKey) e.preventDefault()
    if (!next) return
    document.activeElement.tabIndex = -1
    next.tabIndex = 0
    next.focus()
  })
  return box
}

function relRow(kind, items) {
  return el('div', { className: 'rel' }, el('span', {}, kind), roving(el('div', { className: 'chips', role: 'group', 'aria-label': kind },
    ...items.map(({ word, origin = '' }) => el('span', { className: 'chip' },
      el('button', { className: 'go', onclick: () => go(word) }, word + origin),
      el('button', { className: 'cp', 'aria-label': `${word} 복사`, title: '복사', onclick: () => copy(word) }, copyIcon()))))))
}

async function go(word) {
  const id = await api.idOf(word)
  if (id === null) return toast(`사전에 따로 실리지 않은 말입니다: ${word}`)
  if (current) trail.push({ id: current.id, top: detail.scrollTop })
  openDetail(id, false, true)
}

let detailTicket = 0
let opening
const openDetail = (...args) => (opening = loadDetail(...args))
async function loadDetail(id, fromList = false, linked = false, top = 0) {
  const mine = ++detailTicket
  if (!fromList) stopTimer()
  if (!linked) trail = []
  const d = await api.detail(id)
  if (!d || mine !== detailTicket) return
  current = d
  render(d)
  detail.scrollTop = top
}

async function back() {
  if (trail.length) { const { id, top } = trail.pop(); openDetail(id, false, true, top) }
  else { browse.classList.remove('open'); q.focus() }
}

async function toggleSaved() {
  await settle()
  if (!current) return
  const d = current
  d.saved = await api.toggleSaved(d.word)
  toast(d.saved ? `단어장에 저장했습니다: ${d.word}` : `단어장에서 뺐습니다: ${d.word}`)
  const btn = $('save')
  if (btn && current === d) { btn.setAttribute('aria-pressed', d.saved); btn.textContent = d.saved ? '저장됨' : '저장' }
  if (view === 'saved') {
    const at = active, own = ids[at] === d.id
    await runSearch()
    select(at)
    if (own) showActive()
    else stopTimer() // 관련어를 따라가 보던 단어는 그대로 둔다
  }
}

function usageList(lines) {
  return roving(el('ul', { className: 'usage' }, ...lines.map((u) => el('li', {}, el('button', { title: '눌러서 복사', onclick: () => copy(u) }, u)))))
}

function phrases(title, text) {
  const items = text.replace(/^(?:(?:속담|관용구) )+/, '').split('\n\n').filter(Boolean)
  return el('details', {}, el('summary', {}, `${title} ${items.length}개`), ...items.map((t) => {
    const [head, ...rest] = t.split('\n')
    return el('div', { className: 'phrase' }, el('b', {}, head), rest.join(' '))
  }))
}

function renderSense(s) {
  const usage = s.usage ? s.usage.split('\n').filter(Boolean) : []
  const KINDS = { 8: '방언', 16: '북한어', 32: '옛말' }
  const meta = [s.pos, KINDS[s.kind], s.region, s.field, s.pattern, s.grammar].filter(Boolean).join(', ')
  return el('div', { className: 'sense' },
    meta && el('p', { className: 'meta' }, meta),
    el('p', { className: 'def' }, s.def),
    usage.length ? usageList(usage.slice(0, 3)) : null,
    usage.length > 3 ? el('details', {}, el('summary', {}, `용례 ${usage.length - 3}개 더`), usageList(usage.slice(3))) : null,
    ...parseRelations(s.rel).map(([k, items]) => relRow(k, items)),
    s.hyper && relRow('상의어', [{ word: s.hyper, origin: ' (추정)' }]))
}

function render(d) {
  const groups = Map.groupBy(d.senses, (s) => s.grp)
  const backRows = (list, seen = new Set()) => [...Map.groupBy(list.filter((b) => !seen.has(b.word)), (b) => b.kind)]
    .map(([k, items]) => relRow(k, items.map((b) => ({ word: b.word, origin: b.source_origin && `(${b.source_origin})` }))))

  const parts = [el('div', { className: 'head' },
    el('button', { className: `btn back ${trail.length ? 'can' : ''}`, onclick: back }, trail.length ? '이전 단어' : '목록'),
    el('h2', { className: posClass(d.pos) }, d.word),
    el('button', { className: 'btn', onclick: () => copy(d.word) }, '복사'),
    el('button', { className: 'btn', id: 'save', 'aria-pressed': d.saved, onclick: toggleSaved }, d.saved ? '저장됨' : '저장'))]

  for (const [grp, senses] of groups) {
    const seen = new Set(senses.flatMap((s) => parseRelations(s.rel).flatMap(([, items]) => items.map((i) => i.word))))
    const linked = backRows(d.back.byGroup[grp] ?? [], seen)
    const uniq = (key) => senses.map((s) => s[key]).find(Boolean) ?? ''
    const [pron, conj, etym, history, norm] = ['pron', 'conj', 'etym', 'history', 'norm'].map(uniq)
    const proverbs = uniq('proverb'), idioms = uniq('idiom')
    parts.push(el('section', { className: 'group' },
      senses[0].origin && el('h3', {}, senses[0].origin),
      pron && el('p', { className: 'meta' }, `발음 ${pron}`),
      conj && el('p', { className: 'meta' }, `활용 ${conj}`),
      ...senses.map(renderSense),
      linked.length ? el('div', {}, el('p', { className: 'meta' }, '다른 단어의 풀이에서 이어진 말'), ...linked) : null,
      idioms && phrases('관용구', idioms),
      proverbs && phrases('속담', proverbs),
      norm && el('details', {}, el('summary', {}, '규범 정보'), el('p', { className: 'pre' }, norm)),
      (history || etym) && el('details', {}, el('summary', {}, '어원과 역사'), etym && el('p', { className: 'pre' }, etym), history && el('p', { className: 'pre' }, history))))
  }

  if (d.back.unsure.length) {
    parts.push(el('details', { className: 'group' }, el('summary', {}, `어느 뜻인지 확실하지 않은 관계 ${d.back.unsure.length}개`), ...backRows(d.back.unsure)))
  }
  if (d.hypoCount) {
    parts.push(el('details', { className: 'group', open: !d.hypoUnsure }, el('summary', {}, `하의어 ${d.hypoCount.toLocaleString()}개`),
      el('p', { className: 'meta' }, ['뜻풀이에서 추정', d.hypoUnsure && '어느 뜻의 하의어인지 구분하지 못함', d.hypoCount > d.hypo.length && `${d.hypo.length}개만 표시`].filter(Boolean).join(', ')),
      relRow('하의어', d.hypo.map((h) => ({ word: h.word, origin: h.origin && `(${h.origin})` })))))
  }
  for (const l of d.legacy) {
    parts.push(el('section', { className: 'group' }, el('h3', {}, '예전 단단에서 정리한 관계'), ...l.meanings.map((m) =>
      el('div', { className: 'sense' }, el('p', { className: 'meta' }, m.tag), el('p', { className: 'def' }, m.definition),
        ...[['유의어', m.synonyms], ['반의어', m.antonyms], ['상의어', m.hypernyms], ['하의어', m.hyponyms]]
          .filter(([, w]) => w?.length).map(([k, w]) => relRow(k, w.map((word) => ({ word }))))))))
  }
  parts.push(el('section', { className: 'group more' },
    d.endsWith > 0 ? el('button', { className: 'btn', onclick: () => find(d.word, 'end') }, `이 말로 끝나는 단어 ${d.endsWith.toLocaleString()}개`) : null,
    el('button', { className: 'btn', onclick: () => find(d.word, 'def') }, '뜻풀이에 이 말이 나오는 단어'),
    el('button', { className: 'btn', onclick: () => find(d.word, 'usage') }, '이 말이 쓰인 문장')))
  detail.replaceChildren(...parts)
}

function find(word, mode) {
  q.value = word
  $('mode').value = mode
  $('kind').value = $('pos').value = '0'
  browse.classList.remove('open')
  setView('dict')
}

// ── 복습 ─────────────────────────────────────────────────
async function renderReview() {
  const { words, next } = await api.due()
  if (view !== 'review') return
  const box = $('review')
  if (!words.length) {
    const text = next
      ? `지금 복습할 단어가 없습니다. 다음 복습은 ${new Date(next).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })}입니다.`
      : '저장한 단어가 없습니다. 사전에서 단어를 저장하면 여기에서 복습할 수 있습니다.'
    return box.replaceChildren(el('p', { className: 'empty' }, text))
  }
  const word = words[0]
  const id = await api.idOf(word)
  const d = id === null ? null : await api.detail(id)
  if (view !== 'review') return
  let answered = false
  const answer = async (known) => {
    if (answered) return // 연타로 두 번 채점하지 않는다
    answered = true
    await api.review(word, known)
    renderReview()
  }
  const actions = el('div', { className: 'more' })
  const card = el('div', { className: 'card' }, el('p', { className: 'meta' }, `남은 단어 ${words.length}개`), el('h2', { className: posClass(d?.pos ?? '') }, word), actions)
  const show = el('button', { className: 'btn', onclick: () => {
    actions.before(el('ol', {}, ...(d?.senses ?? []).slice(0, 6).map((s) => el('li', {}, s.def))))
    const yes = el('button', { className: 'btn', onclick: () => answer(true) }, '알아요')
    actions.replaceChildren(el('button', { className: 'btn', onclick: () => answer(false) }, '몰라요'), yes)
    yes.focus()
  } }, '뜻 보기')
  actions.append(show)
  box.replaceChildren(card)
  show.focus()
}

// Enter를 길게 눌러 카드가 저절로 넘어가지 않게 한다.
$('review').addEventListener('keydown', (e) => { if (e.repeat && e.key === 'Enter') e.preventDefault() })

// ── 화면 전환과 입력 ───────────────────────────────────────
function setView(name) {
  view = name
  for (const b of document.querySelectorAll('nav button')) {
    if (b.dataset.view === name) b.setAttribute('aria-current', 'page')
    else b.removeAttribute('aria-current')
  }
  browse.hidden = name === 'review'
  $('review').hidden = name !== 'review'
  browse.classList.remove('open')
  if (name === 'review') renderReview()
  else { runSearch(); q.focus() }
}
for (const b of document.querySelectorAll('nav button')) {
  b.addEventListener('click', () => { q.value = ''; setView(b.dataset.view) })
}

let searched = ''
q.addEventListener('input', () => {
  if (q.value === searched) return // 조합이 끝나며 같은 글자로 한 번 더 오는 input
  searched = q.value
  runSearch()
})
list.addEventListener('mousedown', (e) => e.preventDefault()) // 눌러도 입력칸에 초점을 남겨 방향키가 이어진다
for (const id of ['mode', 'kind', 'pos']) $(id).addEventListener('change', runSearch)
$('dense').addEventListener('click', () => {
  $('dense').setAttribute('aria-pressed', !wantsDense())
  api.setDense(wantsDense())
  layout()
  select(active)
})
scroll.addEventListener('scroll', () => requestAnimationFrame(draw))
new ResizeObserver(layout).observe(scroll)

async function copyActive() {
  await searching
  if (!ids.length) return
  const [r] = await api.rows([ids[active]], hits && [hits[active]], lines)
  copy(lines ? r.line : r.word)
}

let imeKey = ''
q.addEventListener('keyup', () => { imeKey = '' })
q.addEventListener('keydown', (e) => {
  // 한글 조합 중에 누른 키는 조합용 이벤트와 진짜 이벤트로 두 번 올 수 있어 한 번만 처리한다.
  if (!e.isComposing && imeKey === e.code) { imeKey = ''; return e.preventDefault() }
  const key = e.isComposing ? e.code : e.key
  const page = Math.floor(scroll.clientHeight / rowH) * cols
  const step = { ArrowDown: cols, ArrowUp: -cols, PageDown: page, PageUp: -page, ...(cols > 1 && !e.altKey && { ArrowRight: 1, ArrowLeft: -1 }) }[key]
  if (e.isComposing && (step || key === 'Enter' || e.ctrlKey)) imeKey = e.code
  if (step) { e.preventDefault(); select(active + step); showActive() }
  else if (key === 'Enter') copyActive()
  else if (e.key === 'Escape') { q.value = ''; runSearch() }
})
addEventListener('keydown', (e) => {
  if (e.defaultPrevented) return
  // 한글 조합 중에는 key가 'Process'라서 code로 본다.
  if (e.ctrlKey && e.code === 'KeyF') { e.preventDefault(); if (view === 'review') setView('dict'); browse.classList.remove('open'); q.focus(); q.select() }
  else if (e.ctrlKey && e.code === 'KeyD') { e.preventDefault(); if (view !== 'review' && !e.repeat) toggleSaved() }
  else if (e.altKey && e.code === 'ArrowLeft') { e.preventDefault(); back() }
  else if (e.key === 'Escape' && browse.classList.contains('open')) { browse.classList.remove('open'); q.focus() }
})

$('pin').addEventListener('click', async () => {
  const on = $('pin').getAttribute('aria-pressed') !== 'true'
  await api.setPin(on)
  $('pin').setAttribute('aria-pressed', on)
})
api.getPin().then((on) => $('pin').setAttribute('aria-pressed', on))
api.getDense().then((on) => { $('dense').setAttribute('aria-pressed', on); runSearch() })
