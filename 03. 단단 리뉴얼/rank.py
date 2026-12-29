"""단어 순위 재료: 용례 문장에서 단어가 쓰인 횟수와 국립국어원 학습용 어휘 목록."""
import math
import re
from collections import Counter, defaultdict

JOSA = set("""은 는 이 가 을 를 의 에 도 만 와 과 로 으로 에서 에게 한테 까지 부터 보다 처럼 마다 이나 나 이다 이라 라
이라고 라고 에는 에도 에서는 에서도 으로는 로는 으로도 로도 께서 이며 며 이란 란 들 들이 들은 들을 들의 들에게 들도 조차 밖에
이고 고 인 였다 이었다 이야 야 이라는 라는 만큼 대로""".split())
EOMI = set("""고 는 은 을 지 게 던 며 면 서 도 야 요 자 기 기가 기를 기에 기도 는데 은데 지만 려고 으려고 도록 거나 니까 으니까 므로
으므로 으면 으며 었다 았다 다 습니다 는다 라 라고 듯이 듯 다가 다고 네 냐 세요 겠다 겠습니다 지는 지도 지를 고서 고는 자마자 었던 았던 던데""".split())
# 어미 '고, 는, 며, 지'는 조사이기도 해서 동사를 먼저 본다.
VERB_FIRST = {"고", "는", "며", "면", "지", "게", "던", "기", "다"}
FIXED = {"대한": "대하다", "관한": "관하다", "위한": "위하다", "통한": "통하다", "따른": "따르다", "인한": "인하다", "의한": "의하다"}

GRADE_BONUS = {"A": 2.0, "B": 1.4, "C": 0.8}
COMMON_USES = 20  # 용례에 이만큼 쓰였으면 분야 표시가 있어도 일상어로 본다


def drop_final(ch, finals):
    """받침이 finals 중 하나면 뗀 글자를, 아니면 None을 돌려준다."""
    code = ord(ch) - 0xAC00
    if 0 <= code < 11172 and code % 28 in finals:
        return chr(0xAC00 + code - code % 28)
    return None


SSANG_SIOT, ATTRIB = {20}, {4, 8, 16, 17}  # ㅆ / ㄴㄹㅁㅂ


class Lemmatizer:
    """어절을 표제어로 되돌린다.

    ponytail: 형태소 분석이 아니라 조사·어미 목록과 사전의 활용형 대조라 '나는' 같은 중의성은 못 푼다.
    순위용으로는 충분하고, 모자라면 형태소 분석기로 바꾼다.
    """

    def __init__(self, nouns, pronouns, verbs):
        """verbs: 원형 -> 활용 열. 앞에 온 원형이 같은 활용형을 차지한다."""
        self.nouns, self.pronouns, self.memo = nouns, pronouns, {}
        self.forms, self.stems = {}, {}
        for verb, conj in verbs.items():
            self.forms.setdefault(verb, verb)
            self.stems.setdefault(verb[:-1], verb)
            for part in re.split(r"[,(]", re.sub(r"\[[^\]]*\]", "", conj)):
                form = re.sub(r"[^가-힣]", "", part)
                if form:
                    self.forms.setdefault(form, verb)
                    if form.endswith("니") and len(form) > 2:
                        self.stems.setdefault(form[:-1], verb)

    def __call__(self, token):
        if token not in self.memo:
            self.memo[token] = self._find(token)
        return self.memo[token]

    def _find(self, t):
        if t in FIXED:
            return FIXED[t]
        if t in self.nouns:
            return t
        if t in self.forms:
            return self.forms[t]
        for i in range(len(t) - 1, 0, -1):
            head, tail = t[:i], t[i:]
            noun = head if head in self.nouns and tail in JOSA else None
            verb = (self.stems.get(head) or self.forms.get(head)) if tail in EOMI else None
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


def usage_lines(usage, dialect=False):
    """용례 문장들. 방언은 표준어로 옮긴 '번역' 줄만 쓴다."""
    for line in usage.split("\n"):
        if line.startswith("번역 "):
            yield line[3:]
        elif not dialect and not line.startswith("원문 "):
            yield line


def count_uses(texts, lemma):
    uses = Counter()
    for text in texts:
        for token in re.findall(r"[가-힣]+", re.sub(r"≪[^≫]*≫", "", text)):
            word = lemma(token)
            if word:
                uses[word] += 1
    return uses


def load_vocab(path):
    """단어 -> [(빈도 순위, 한자 또는 '', 등급)], 자주 쓰는 뜻부터."""
    vocab = defaultdict(list)
    for line in path.read_text(encoding="utf-8").splitlines()[1:]:
        rank, word, _pos, gloss, grade = line.split("\t")
        hanja = gloss if re.search(r"[一-鿿]", gloss) else ""
        vocab[re.sub(r"\d+$", "", word)].append((int(rank) if rank.isdigit() else 99999, hanja, grade))
    for entries in vocab.values():
        entries.sort()
    return dict(vocab)


def word_score(uses, base_rank, entries, function_word):
    """클수록 앞. 용례 횟수가 중심이고 base_rank(사전 기술의 충실도 순위)는 동점을 가른다."""
    bonus = max((GRADE_BONUS.get(g, 0) for _, _, g in entries), default=0)
    return math.log1p(uses) + 1.5 * math.exp(-base_rank / 40000) + bonus - (4 if function_word else 0)


def order_groups(origins, entries):
    """어휘 목록에 있는 뜻 묶음을 자주 쓰는 순서로 앞에 둔 색인 목록.

    한자가 같으면 그 묶음에, 고유어는 한자 없는 묶음에 차례로 맞춘다.
    """
    left, front = list(range(len(origins))), []
    for _, hanja, _ in entries:
        hit = next((i for i in left if origins[i] == hanja), None)
        if hit is not None:
            left.remove(hit)
            front.append(hit)
    return front + left
