"""우리말샘 엑셀(.xls) 묶음을 앱이 읽는 data/dict.db 하나로 만든다.

    pip install xlrd
    python build_db.py ["엑셀 폴더"]
"""
import math
import os
import re
import sqlite3
import sys
import time
import zlib
from array import array
from collections import defaultdict
from html import unescape
from multiprocessing import Pool
from pathlib import Path
from urllib.parse import unquote

from rank import COMMON_USES, EOMI, JOSA, Lemmatizer, count_uses, inflections, load_vocab, order_groups, usage_lines, word_score

HERE = Path(__file__).resolve().parent
DEFAULT_SRC = HERE.parent / "02. 단어장(단단)" / "korean_words.xlsx"
OUT = HERE / "data" / "dict.db"
VOCAB = HERE / "data" / "learner_vocab.tsv"

CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"
# 단어 종류 (search.js의 KIND와 같은 값)
COMMON, TERM, PROPER, DIALECT, NORTH, OLD, PHRASE = 1, 2, 4, 8, 16, 32, 64
NOUN, VERB, ADJ, ADV, OTHER = 1, 2, 4, 8, 16
PROPER_FIELDS = {"지명", "인명", "책명", "고유명 일반"}
KIND_SCORE = {COMMON: 100, TERM: 40, PHRASE: 30, PROPER: 10, DIALECT: 0, NORTH: 0, OLD: 0}
COLUMNS = ["어휘", "구성 단위", "원어", "어원", "발음", "활용", "품사", "의미 번호", "뜻풀이",
           "방언 지역", "문형", "문법", "범주", "용례", "전문 분야", "관련 어휘", "속담", "관용구",
           "역사 정보", "규범 정보", "수어 정보"]

# 원본에 실제로 쓰인 태그만 지운다. '<동의 속담>', '<Ctrl>', '<Love …>'는 본문이다.
TAG = re.compile(r"</?(?:FL|DR|IN|I|i|l|EQU|font|span|strong|sense|a|BR|xk|sub|sup)\b[^>]*>")
IMG = re.compile(r"<img\b[^>]*?latex=([^'\"&>]*)[^>]*>|<img\b[^>]*>", re.I)
SUB = str.maketrans("0123456789+-－", "₀₁₂₃₄₅₆₇₈₉₊₋₋")
SUP = str.maketrans("0123456789+-－n", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻ⁿ")


def script(text, table, mark):
    done = text.translate(table)
    return done if all(ord(c) in table.values() for c in done) else mark + text


def latex(match):
    """수식 그림은 주소에 든 LaTeX을 읽을 수 있는 글자로 푼다."""
    t = unquote(match[1] or "")
    t = re.sub(r"\\(?:left|right|mathrm|text|displaystyle|,|;|!)", "", t)
    t = re.sub(r"_(?:\{([^{}]*)\}|(\w))", lambda m: script(m[1] or m[2] or "", SUB, "_"), t)
    t = re.sub(r"\^(?:\{([^{}]*)\}|(\w))", lambda m: script(m[1] or m[2] or "", SUP, "^"), t)
    return re.sub(r"[\\{}]", "", t).strip() or "[수식]"


def plain(text):
    if "sense_no" in text:
        text = re.sub(r"(?<=[가-힣])_", "", re.sub(r"(?:&lt;|<)?sense_no(?:&gt;|>)(?:\d+(?:&lt;|<)/sense_no(?:&gt;|>)?)?", "", text))
    if re.search(r"&lt;/?su[bp]&gt;", text):  # 태그가 글자로 적힌 원본
        text = re.sub(r"&lt;(/?su[bp])&gt;", r"<\1>", text)
    if "<" in text:
        text = IMG.sub(latex, text)
        text = re.sub(r"<sub>([^<]*)</sub>", lambda m: script(m[1], SUB, ""), text)
        text = re.sub(r"<sup>([^<]*)</sup>", lambda m: script(m[1], SUP, "^"), text)
        text = TAG.sub("", text)
    return unescape(text).replace("\xa0", " ").strip()


def display(raw):
    """'전기^전도' -> '전기 전도', '볏-논' -> '볏논', 접사 '-적'은 그대로."""
    w = raw.replace("^", " ").strip()
    head, tail = w.startswith("-"), w.endswith("-")
    return ("-" if head else "") + w.replace("-", "") + ("-" if tail else "")


def search_key(word):
    return re.sub(r"[\s\-]", "", word).lower()


def chosung(text):
    return "".join(CHO[(ord(c) - 0xAC00) // 588] if "가" <= c <= "힣" else c for c in text)


def relations(text):
    """'비슷한말 쇄신(刷新), 배-때\\n반대말 …' -> [(종류, 단어, 한자), …]"""
    out = []
    for line in text.split("\n"):
        kind, _, rest = line.partition(" ")
        for item in re.split(r",(?![^(]*\))", rest.removeprefix("어휘 ")):
            m = re.match(r"(.*?)(?:\(([^()]*)\))?$", item.strip())
            if m[1]:
                out.append((kind, display(m[1]), m[2] or ""))
    return out


# 뜻풀이 끝에 와도 상의어로 쓸모없는 말
VAGUE = set("""말 것 일 곳 하나 준말 본말 부분 때 정도 모양 상태 따위 경우 뜻 이름 단위 가운데 바 데 짓 점 수 등 적 뒤 앞 속 안 밖 위
아래 옆 끝 처음 사이 동안 전체 전부 모두 여럿 둘 셋 소속 옛말 방언 높임말 낮춤말 잘못 만큼 무렵 쪽 편 자리 대상 관계 종류 이전 이후
다음 측면 범위 비율 차례 거리 크기 나머지 양 결과 내용 방면 노릇 꼴 이것 그것 번 째 어미 조사 접사 구실 역할 가지 생약명 후""".split())


def hypernym(word, definition, nouns):
    """'주로 물을 담는 그릇.' -> '그릇'. 확실하지 않으면 빈 문자열."""
    first = re.split(r"\.(?:\s|$)", re.sub(r"\([^)]*\)", "", definition))[0].split()
    if len(first) < 2 or "‘" in definition.split(".")[0]:
        return ""
    before, head = first[-2], first[-1]
    if head == word or head in VAGUE or head not in nouns:
        return ""
    if (ord(head[-1]) - 0xAC00) % 28 == 16:  # ㅁ: '먹여 기름', '판정을 내림'은 동사, '작은 섬'은 명사
        final = (ord(before[-1]) - 0xAC00) % 28
        if before[-1] in "을를" or not (final in (4, 8) or before[-1] == "의"):
            return ""
    return head


def kind_of(unit, category, field):
    if category == "방언":
        return DIALECT
    if category == "북한어":
        return NORTH
    if category == "옛말":
        return OLD
    if unit in ("속담", "관용구"):
        return PHRASE
    if field:
        return PROPER if field.strip("『』") in PROPER_FIELDS else TERM
    return COMMON


def pos_bits(pos):
    """'관·명'처럼 겹친 품사는 비트를 모두 켠다."""
    bits = 0
    for part in pos.split("·"):
        if part == "대명사":
            bits |= OTHER
        elif part in ("명", "의명") or part.endswith("명사"):
            bits |= NOUN
        elif part == "동" or part.endswith("동사"):
            bits |= VERB
        elif part == "형" or part.endswith("형용사"):
            bits |= ADJ
        elif part in ("부", "부사"):
            bits |= ADV
        else:
            bits |= OTHER
    return bits


def pos_label(unit, pos):
    if pos != "품사 없음":
        return pos
    return "" if unit == "단어" else unit


def sense_score(kind, r):
    """사용 빈도 자료가 없어 표제어가 얼마나 충실히 기술됐는지로 일상어를 가려낸다."""
    s = KIND_SCORE[kind]
    s += 3 * min(10, len(r["용례"].split("\n"))) if r["용례"] else 0
    s += 25 if r["수어 정보"] else 0
    s += 10 if r["역사 정보"] else 0
    s += 8 if r["속담"] else 0
    s += 8 if r["관용구"] else 0
    s += 6 if r["발음"] else 0
    s += 4 if r["관련 어휘"] else 0
    s -= 60 if r["품사"] == "품사 없음" and r["구성 단위"] == "단어" else 0
    s -= 30 if r["구성 단위"] == "구" else 0
    return s


def read_xls(path):
    import xlrd
    sheet = xlrd.open_workbook(path).sheet_by_index(0)
    header = sheet.row_values(0)
    missing = [c for c in COLUMNS if c not in header]
    if missing:
        raise SystemExit(f"{path}: 열이 없습니다 {missing}")
    at = [header.index(c) for c in COLUMNS]
    rows = []
    for i in range(1, sheet.nrows):
        v = sheet.row_values(i)
        rows.append([plain(str(v[j])) for j in at])
    return rows


BACK_KINDS = ("비슷한말", "반대말")


class Packer:
    """뜻 번호 순으로 받은 행을 size 바이트쯤씩 묶어 압축해 넣는다. 열은 \\x1f, 행은 \\x1e로 나눈다."""

    def __init__(self, db, table, size):
        self.db, self.table, self.size = db, table, size
        self.first, self.rows, self.bytes = 0, [], 0

    def add(self, sid, columns):
        row = "\x1f".join(columns)
        assert row.count("\x1f") == len(columns) - 1 and "\x1e" not in row
        if not self.rows:
            self.first = sid
        self.rows.append(row)
        self.bytes += len(row.encode())
        if self.bytes >= self.size:
            self.flush()

    def flush(self):
        if self.rows:
            self.db.execute(f"INSERT INTO {self.table} VALUES(?,?)",
                            (self.first, zlib.compress("\x1e".join(self.rows).encode(), 9)))
        self.rows, self.bytes = [], 0


def main():
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_SRC
    files = sorted(str(p) for p in src.glob("*.xls"))
    if not files:
        raise SystemExit(f"엑셀 파일을 찾지 못했습니다: {src}")
    t0 = time.time()

    words = defaultdict(list)
    total = 0
    with Pool(min(6, os.cpu_count() or 1)) as pool:
        for rows in pool.imap(read_xls, files):
            total += len(rows)
            for v in rows:
                r = dict(zip(COLUMNS, v))
                kind = kind_of(r["구성 단위"], r["범주"], r["전문 분야"])
                words[display(r["어휘"])].append((sense_score(kind, r), kind, r))
            print(f"\r읽는 중 {total:,}개 뜻", end="", flush=True)
    print(f" ({time.time() - t0:.0f}초)")

    base = sorted(words, key=lambda w: (-max(s[0] for s in words[w]) - 8 * math.log2(len(words[w])), len(w), w))
    vocab = load_vocab(VOCAB)
    standard = {w for w in base if any(s[1] in (COMMON, TERM, PROPER) for s in words[w])}
    nouns, pronouns, verbs = set(), set(), {}
    conjs = set()  # 활용형 검색용: '걷다'의 걸어와 걷어를 모두 담는다
    for w in base:
        for _, kind, r in words[w]:
            if kind in (COMMON, TERM, PROPER):
                pos = r["품사"]
                if pos_bits(pos) & (NOUN | ADV) or pos in ("대명사", "수사", "관형사", "감탄사") or "·" in pos:
                    nouns.add(w)
                if pos == "대명사":
                    pronouns.add(w)
                if pos_bits(pos) & (VERB | ADJ) and w.endswith("다") and len(w) > 1 and kind != PROPER:
                    verbs.setdefault(w, r["활용"])
                    conjs.add((w, r["활용"]))
    lemma = Lemmatizer(nouns, pronouns, verbs)
    uses = count_uses((line for w in base for _, kind, r in words[w] if kind != OLD and r["용례"]
                       for line in usage_lines(r["용례"], kind == DIALECT)), lemma, vocab.keys())
    print(f"용례에서 단어 {sum(uses.values()):,}번을 셌습니다 ({time.time() - t0:.0f}초)")
    plain_nouns = {w for w in standard if any(s[2]["품사"] == "명사" and s[1] in (COMMON, TERM) for s in words[w])}

    ranked = []
    for i, word in enumerate(base):
        senses, entries = words[word], vocab.get(word, [])
        # 같은 원어·어원끼리 묶고, 자주 쓰는 묶음을 먼저 보여 준다.
        groups = defaultdict(list)
        for s in senses:
            groups[s[2]["원어"], s[2]["어원"], s[1] in (DIALECT, NORTH, OLD)].append(s)
        ordered = sorted(groups.values(), key=lambda g: (-max(s[0] for s in g), g[0][2]["의미 번호"]))
        for g in ordered:
            g.sort(key=lambda s: (s[1] != COMMON and not s[2]["용례"], s[2]["의미 번호"]))  # 용례 없는 전문 뜻은 뒤로
        ordered = [ordered[j] for j in order_groups(
            [(g[0][2]["원어"], g[0][1] not in (DIALECT, NORTH, OLD), " ".join(s[2]["뜻풀이"] + s[2]["용례"] for s in g))
             for g in ordered], entries)] if entries else ordered
        grammar = all(s[2]["품사"] in ("조사", "어미", "접사") for s in senses)
        everyday = bool(entries) or (word in standard and uses[word] >= COMMON_USES)
        ranked.append((-word_score(uses[word], i, entries, grammar), i, word, ordered, everyday))
    words.clear()
    ranked.sort(key=lambda x: x[:2])
    id_of = {r[2]: i for i, r in enumerate(ranked)}

    OUT.parent.mkdir(exist_ok=True)
    tmp = OUT.with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    db = sqlite3.connect(tmp)
    db.executescript("""
        PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA page_size=8192;
        PRAGMA user_version=2;  -- 구조를 바꾸면 dict.js의 FORMAT과 함께 올린다
        CREATE TABLE word(word TEXT PRIMARY KEY, id INT) WITHOUT ROWID;
        CREATE TABLE head(id INTEGER PRIMARY KEY, data BLOB);  -- 목록에 보이는 열. id는 묶음의 첫 뜻 번호
        CREATE TABLE body(id INTEGER PRIMARY KEY, data BLOB);  -- 상세에서만 보는 열
        CREATE TABLE hyper(word_id INT, sense_id INT, PRIMARY KEY(word_id, sense_id)) WITHOUT ROWID;
        CREATE TABLE backrel(word_id INT, sense_id INT, kind INT, origin TEXT,
            PRIMARY KEY(word_id, sense_id, kind, origin)) WITHOUT ROWID;
        CREATE TABLE form(form TEXT, stem INT, word_id INT, PRIMARY KEY(form, stem, word_id)) WITHOUT ROWID;
        CREATE TABLE blob(name TEXT PRIMARY KEY, data BLOB);
        CREATE VIRTUAL TABLE def_fts USING fts5(def, content='', detail=none, columnsize=0);
        CREATE VIRTUAL TABLE usage_fts USING fts5(line, content='', detail=none, columnsize=0);
    """)
    keys, kinds, poses, sense_word = [], bytearray(), bytearray(), array("I")
    sense_kind, sense_pos = bytearray(), bytearray()
    origins, origin_sense = [], array("I")  # 한자·로마자 검색용: 뜻 묶음의 원어와 첫 뜻 번호
    usage_sense, usage_line = array("I"), array("H")  # 용례 문장 번호 -> 뜻 번호, 그 뜻에서 몇 번째 줄
    heads, bodies = Packer(db, "head", 4096), Packer(db, "body", 16384)
    sid = 0
    for wid, (_, _, word, groups, everyday) in enumerate(ranked):
        kind_mask, pos_mask = COMMON if everyday else 0, 0
        for g, group in enumerate(groups):
            if group[0][2]["원어"]:
                origins.append(search_key(group[0][2]["원어"]).replace("^", ""))
                origin_sense.append(sid)
            for _, kind, r in group:
                pos = pos_label(r["구성 단위"], r["품사"])
                kind_mask |= kind
                pos_mask |= pos_bits(r["품사"])
                hyper = hypernym(word, r["뜻풀이"], plain_nouns) if r["품사"] == "명사" and kind in (COMMON, TERM) else ""
                heads.add(sid, (str(g), pos, word, r["원어"], r["뜻풀이"]))
                bodies.add(sid, (r["어원"], r["발음"], r["활용"], r["방언 지역"], r["문형"], r["문법"], r["용례"],
                                 r["전문 분야"].strip("『』"), r["관련 어휘"], hyper, r["속담"], r["관용구"],
                                 r["역사 정보"], r["규범 정보"]))
                db.execute("INSERT INTO def_fts(rowid, def) VALUES(?,?)", (sid, r["뜻풀이"]))
                if hyper:
                    db.execute("INSERT INTO hyper VALUES(?,?)", (id_of[hyper], sid))
                db.executemany("INSERT OR IGNORE INTO backrel VALUES(?,?,?,?)", (
                    (id_of[w], sid, BACK_KINDS.index(k), h) for k, w, h in relations(r["관련 어휘"])
                    if k in BACK_KINDS and w in id_of))
                if kind not in (OLD, DIALECT):
                    for at, line in enumerate(r["용례"].split("\n")):
                        if line and not line.startswith(("원문 ", "번역 ")):
                            db.execute("INSERT INTO usage_fts(rowid, line) VALUES(?,?)", (len(usage_sense), line))
                            usage_sense.append(sid)
                            usage_line.append(at)
                sense_word.append(wid)
                sense_kind.append(kind)
                sense_pos.append(pos_bits(r["품사"]))
                sid += 1
        keys.append(search_key(word) or word)
        kinds.append(kind_mask)
        poses.append(pos_mask)
        if wid % 50000 == 0:
            print(f"\r쓰는 중 {wid:,}/{len(ranked):,}", end="", flush=True)

    heads.flush()
    bodies.flush()
    db.executemany("INSERT INTO word VALUES(?,?)", sorted(id_of.items()))
    db.executemany("INSERT OR IGNORE INTO form VALUES(?,?,?)", (
        (form, stem, id_of[w]) for w, conj in conjs for form, stem in inflections(w, conj)))

    text = "\n".join(keys)
    if sys.byteorder == "big":
        for numbers in (sense_word, usage_sense, usage_line, origin_sense):
            numbers.byteswap()
    db.executemany("INSERT INTO blob VALUES(?,?)", ((name, zlib.compress(data, 9)) for name, data in [
        ("keys", text.encode()), ("cho", chosung(text).encode()),
        ("kinds", bytes(kinds)), ("poses", bytes(poses)), ("sense_word", sense_word.tobytes()),
        ("sense_kind", bytes(sense_kind)), ("sense_pos", bytes(sense_pos)),
        ("usage_sense", usage_sense.tobytes()), ("usage_line", usage_line.tobytes()),
        ("origins", "\n".join(origins).encode()), ("origin_sense", origin_sense.tobytes()),
        ("eomi", "\n".join(sorted(EOMI)).encode()), ("josa", "\n".join(sorted(JOSA)).encode())]))
    db.executescript("""
        INSERT INTO usage_fts(usage_fts) VALUES('optimize');
        INSERT INTO def_fts(def_fts) VALUES('optimize');
    """)
    assert sid == total, "뜻 개수가 원본과 다릅니다"
    db.commit()
    db.execute("VACUUM")
    db.close()
    os.replace(tmp, OUT)
    print(f"\n완료: 단어 {len(ranked):,}개, 뜻 {total:,}개, {OUT.stat().st_size / 1e6:.0f}MB, {time.time() - t0:.0f}초")


if __name__ == "__main__":
    main()
