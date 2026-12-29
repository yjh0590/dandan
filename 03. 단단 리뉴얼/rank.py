"""단어 순위 재료: 용례 문장에서 단어가 쓰인 횟수와 국립국어원 학습용 어휘 목록."""
import math
import re
from collections import Counter, defaultdict

JOSA = set("""은 는 이 가 을 를 의 에 도 만 와 과 로 으로 에서 에게 한테 까지 부터 보다 처럼 마다 이나 나 이다 이라 라
이라고 라고 에는 에도 에서는 에서도 으로는 로는 으로도 로도 께서 이며 며 이란 란 들 들이 들은 들을 들의 들에게 들도 조차 밖에
이고 고 인 였다 이었다 이야 야 이라는 라는 만큼 대로
랑 이랑 께 만을 만이 만은 에게는 에게도 에게서 까지는 까지도 부터는 보다는 들과 들에 들로""".split())
EOMI = set("""고 는 은 을 지 게 던 며 면 서 도 야 요 자 기 기가 기를 기에 기도 는데 은데 지만 려고 으려고 도록 거나 니까 으니까 므로
으므로 으면 으며 었다 았다 다 습니다 는다 라 라고 듯이 듯 다가 다고 네 냐 세요 겠다 겠습니다 지는 지도 지를 고서 고는 자마자 었던 았던 던데""".split())
# 어미 '고, 는, 며, 지'는 조사이기도 해서 동사를 먼저 본다.
VERB_FIRST = {"고", "는", "며", "면", "지", "게", "던", "기", "다"}
FIXED = {"대한": "대하다", "관한": "관하다", "위한": "위하다", "통한": "통하다", "따른": "따르다", "인한": "인하다", "의한": "의하다"}

GRADE_BONUS = {"A": 2.0, "B": 1.4, "C": 0.8}
HANJA = re.compile(r"[一-鿿]")
COMMON_USES = 20  # 용례에 이만큼 쓰였으면 분야 표시가 있어도 일상어로 본다


def drop_final(ch, finals):
    """받침이 finals 중 하나면 뗀 글자를, 아니면 None을 돌려준다."""
    code = ord(ch) - 0xAC00
    if 0 <= code < 11172 and code % 28 in finals:
        return chr(0xAC00 + code - code % 28)
    return None


SSANG_SIOT, ATTRIB = {20}, {4, 8, 16, 17}  # ㅆ / ㄴㄹㅁㅂ


def inflections(verb, conj):
    """[(글자, 어간인지)]: '먹어[머거], 먹으니[머그니]' -> 먹다, 먹어, 먹으니와 어간 먹, 먹으"""
    out = [(verb, False), (verb[:-1], True)]
    for part in re.split(r"[,(]", re.sub(r"\[[^\]]*\]", "", conj)):
        form = re.sub(r"[^가-힣]", "", part)
        if form:
            out.append((form, False))
            if form.endswith("니") and len(form) > 2:
                out.append((form[:-1], True))
    return out


class Lemmatizer:
    """어절을 표제어로 되돌린다.

    ponytail: 형태소 분석이 아니라 조사·어미 목록과 사전의 활용형 대조라 '나는' 같은 중의성은 못 푼다.
    순위용으로는 충분하고, 모자라면 형태소 분석기로 바꾼다.
    """

    def __init__(self, nouns, pronouns, verbs):
        """verbs: 원형 -> 활용 열. 앞에 온 원형이 같은 활용형을 차지한다."""
        self.nouns, self.pronouns, self.memo = nouns, pronouns, {}
        self.forms, self.stems, self.fragments = {}, {}, set()
        self.basic = frozenset()
        for verb, conj in verbs.items():
            for form, is_stem in inflections(verb, conj):
                (self.stems if is_stem else self.forms).setdefault(form, verb)

    def __call__(self, token):
        if token not in self.memo:
            self.memo[token] = self._find(token)
        return self.memo[token]

    def _find(self, t):
        if t in FIXED:
            return FIXED[t]
        if t in self.nouns and t not in self.fragments:
            return t
        return self.inflected(t) or (t if t in self.nouns else None)

    def inflected(self, t):
        """조사나 어미를 떼거나 활용형으로 보고 찾은 표제어."""
        if t in self.forms:
            return self.forms[t]
        for i in range(len(t) - 1, 0, -1):
            head, tail = t[:i], t[i:]
            noun = head if head in self.nouns and tail in JOSA else None
            verb = (self.stems.get(head) or self.forms.get(head)) if tail in EOMI else None
            if noun and verb and (noun in self.basic) != (verb in self.basic):
                return noun if noun in self.basic else verb
            if noun and verb:
                return verb if tail in VERB_FIRST and noun not in self.pronouns else noun
            if noun or verb:
                return noun or verb
        for i in range(len(t), 0, -1):  # 했다 -> 해 -> 하다
            bare = drop_final(t[i - 1], SSANG_SIOT)
            if bare and t[:i - 1] + bare in self.forms:
                return self.forms[t[:i - 1] + bare]
        for i in range(len(t), 0, -1):  # 예쁜 -> 예쁘 -> 예쁘다
            bare = drop_final(t[i - 1], ATTRIB)
            if bare and t[:i - 1] + bare in self.stems:
                return self.stems[t[:i - 1] + bare]
        return None

    def find_fragments(self, tokens, basic):
        """'위해'처럼 명사와 글자가 같은 활용형을 가려 fragments에 둔다.

        진짜 명사라면 '위해를, 위해가'처럼 조사가 붙은 꼴도 함께 나온다. 기본 단어(basic)는 그대로 명사로 본다.
        """
        self.basic = basic
        self.fragments = {
            t for t, n in tokens.items()
            if t in self.nouns and t not in basic and self.inflected(t) in basic
            and 5 * sum(tokens[t + j] for j in ("을", "를", "이", "가")) < n}
        self.memo.clear()


def usage_lines(usage, dialect=False):
    """용례 문장들. 방언은 표준어로 옮긴 '번역' 줄만 쓴다."""
    for line in usage.split("\n"):
        if line.startswith("번역 "):
            yield line[3:]
        elif not dialect and not line.startswith("원문 "):
            yield line


def count_uses(texts, lemma, basic):
    tokens = Counter()
    for text in texts:
        tokens.update(re.findall(r"[가-힣]+", re.sub(r"≪[^≫]*≫", "", text)))
    lemma.find_fragments(tokens, basic)
    uses = Counter()
    for token, n in tokens.items():
        word = lemma(token)
        if word:
            uses[word] += n
    return uses


def load_vocab(path):
    """단어 -> [(빈도 순위, 풀이, 등급)], 자주 쓰는 뜻부터. 풀이는 한자, 영어, '~를 띄우다' 같은 도움말이다."""
    vocab = defaultdict(list)
    for line in path.read_text(encoding="utf-8").splitlines()[1:]:
        rank, word, _pos, gloss, grade = line.split("\t")
        vocab[re.sub(r"\d+$", "", word)].append((int(rank) if rank.isdigit() else 99999, gloss, grade))
    for entries in vocab.values():
        entries.sort()
    return dict(vocab)


def word_score(uses, base_rank, entries, function_word):
    """클수록 앞. 용례 횟수가 중심이고 base_rank(사전 기술의 충실도 순위)는 동점을 가른다."""
    bonus = max((GRADE_BONUS.get(g, 0) for _, _, g in entries), default=0)
    return math.log1p(uses) + 1.5 * math.exp(-base_rank / 40000) + bonus - (4 if function_word else 0)


def order_groups(groups, entries):
    """어휘 목록에 있는 뜻 묶음을 자주 쓰는 순서로 앞에 둔 색인 목록.

    groups: [(원어, 표준어인지, 뜻풀이와 용례)]. 풀이가 원어와 같은 묶음, 풀이의 낱말이 가장 많이 나오는 묶음,
    남은 고유어·외래어 묶음 순으로 짝을 찾는다. 방언, 북한어, 옛말 묶음에는 짝짓지 않는다.
    """
    left = [i for i, g in enumerate(groups) if g[1]]
    found = {}

    def take(at, i):
        found[at] = i
        left.remove(i)

    for at, (_, gloss, _) in enumerate(entries):
        hit = next((i for i in left if gloss and groups[i][0].lower() == gloss.lower()), None)
        if hit is not None:
            take(at, hit)
    plain = [at for at, e in enumerate(entries) if at not in found and not HANJA.search(e[1])]
    for at in plain:
        words = [w[:2] for w in re.findall(r"[가-힣]{2,}", entries[at][1].replace("신체의 일부", "몸에서 신체").replace("동물", "포유류"))]
        score = {i: sum(groups[i][2].count(w) for w in words) for i in left if not HANJA.search(groups[i][0])}
        if score and max(score.values()):
            take(at, max(score, key=score.get))
    for at in plain:
        hit = next((i for i in left if at not in found and not HANJA.search(groups[i][0])), None)
        if hit is not None:
            take(at, hit)
    front = [found[at] for at in sorted(found)]
    return front + [i for i in range(len(groups)) if i not in front]
