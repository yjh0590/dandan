from build_db import chosung, display, plain, relations, search_key

assert display("전기^전도") == "전기 전도"
assert display("볏-논") == "볏논"
assert display("-적") == "-적"
assert search_key("전기 전도") == "전기전도"
assert chosung("도전 A") == "ㄷㅈ A"
assert relations("비슷한말 볏-논, 소작-료(小作料)\n참고 어휘 도조(賭租)") == [
    ("비슷한말", "볏논"), ("비슷한말", "소작료"), ("참고", "도조")]
assert plain("말. <동의 속담> <FL>르 섬</FL>") == "말. <동의 속담> 르 섬"
assert plain("10<sup>2</sup> H<sub>2</sub>O <Ctrl>") == "10² H₂O <Ctrl>"
assert plain("&lt;귀가&gt;") == "<귀가>"
assert plain("<img src='x?latex=C_%7B10%7DH_%7B18%7DO'>이다") == "C₁₀H₁₈O이다"
print("ok")
