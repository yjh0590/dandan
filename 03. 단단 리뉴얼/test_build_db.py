from collections import Counter

from build_db import ADV, NOUN, OTHER, chosung, display, hypernym, plain, pos_bits, relations, search_key
from rank import Lemmatizer, order_groups, usage_lines

assert display("전기^전도") == "전기 전도"
assert display("볏-논") == "볏논"
assert display("-적") == "-적"
assert search_key("전기 전도") == "전기전도"
assert chosung("도전 A") == "ㄷㅈ A"
assert relations("비슷한말 볏-논, 소작-료(小作料)\n참고 어휘 도조(賭租)") == [
    ("비슷한말", "볏논", ""), ("비슷한말", "소작료", "小作料"), ("참고", "도조", "賭租")]
assert plain("말. <동의 속담> <FL>르 섬</FL>") == "말. <동의 속담> 르 섬"
assert plain("10<sup>2</sup> H<sub>2</sub>O <Ctrl>") == "10² H₂O <Ctrl>"
assert plain("&lt;귀가&gt;") == "<귀가>"
assert plain("하나의 <sense_no>973365</sense_no>국이") == "하나의 국이"
assert plain("‘sense_no>198873</sense_no>설객_으로") == "‘설객으로"
assert plain("&lt;sense_no&gt;1&lt;/sense_no&gt;국") == "국"
assert plain("10&lt;sup&gt;-18&lt;/sup&gt;배") == "10⁻¹⁸배"
assert plain("<img src='x?latex=C_%7B10%7DH_%7B18%7DO'>이다") == "C₁₀H₁₈O이다"

assert pos_bits("관·명") == OTHER | NOUN and pos_bits("명·부") == NOUN | ADV
assert pos_bits("의존 명사") == NOUN and pos_bits("대명사") == OTHER

nouns = {"그릇", "기름", "섬", "물건"}
assert hypernym("대접", "국을 담는 데 쓰는 그릇. 위가 넓적하다.", nouns) == "그릇"
assert hypernym("목마", "말을 먹여 기름. 또는 그 말.", nouns) == ""
assert hypernym("무인도", "사람이 살지 않는 섬.", nouns) == "섬"

lemma = Lemmatizer({"회사", "나", "가격", "집"}, {"나"}, {
    "하다": "하여[하여](해[해]), 하니[하니]", "밝히다": "밝히어[발키어](밝혀[발켜]), 밝히니[발키니]", "예쁘다": "예뻐[예뻐], 예쁘니[예쁘니]"})
for token, want in {"회사에서": "회사", "했다": "하다", "하고": "하다", "밝혔다": "밝히다", "예쁜": "예쁘다", "나는": "나",
                    "대한": "대하다", "집은": "집", "크르릉": None}.items():
    assert lemma(token) == want, (token, lemma(token))
assert list(usage_lines("사투리\n번역 표준어", dialect=True)) == ["표준어"]
groups = [("轉機", True, ""), ("前期", True, ""), ("電氣", True, "")]
assert order_groups(groups, [(1, "電氣", "B"), (2, "前期", "C")]) == [2, 1, 0]
assert order_groups([("", False, "‘보증’의 옛말."), ("team", True, "한동아리")], [(1, "team", "A")]) == [1, 0]
assert order_groups([("", False, "‘볼’의 방언"), ("ball pen", True, "펜")], [(1, "", "A")]) == [1, 0]
assert order_groups([("", True, "배를 띄우다"), ("", True, "나무의 열매"), ("", True, "몸에서 내장이 든 곳")],
                    [(1, "~를 띄우다", "A"), (2, "신체의 일부", "A"), (3, "열매", "A")]) == [0, 2, 1]

lemma = Lemmatizer({"위해", "회의", "회"}, set(), {"위하다": "위하여[위하여](위해[위해]), 위하니[위하니]"})
lemma.find_fragments(Counter({"위해": 50, "위해를": 1, "회의": 50, "회의를": 30}), {"위하다", "회"})
assert lemma("위해") == "위하다" and lemma("회의") == "회의" and lemma("위해를") == "위해"
print("ok")
