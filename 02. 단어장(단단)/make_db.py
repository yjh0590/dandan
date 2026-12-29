import pandas as pd
import json
import time
from openai import OpenAI

# ==========================================
# [설정 구역] 여기에 정현 님의 정보를 입력하세요!
# ==========================================
OPENAI_API_KEY = "여기에_본인의_OpenAI_API_키를_넣으세요"
EXCEL_FILE_NAME = "korean_words.xlsx"  # 다운받은 엑셀 파일명
COLUMN_NAME = "단어"                    # 엑셀에서 단어가 적힌 열의 이름
# ==========================================

# 1. OpenAI 클라이언트 및 엑셀 로드
client = OpenAI(api_key=OPENAI_API_KEY)
df = pd.read_excel(EXCEL_FILE_NAME)

# ⭐ [매우 중요] 처음에는 돈이 들고 에러가 날 수 있으니 5개만 테스트해봅니다.
# 테스트가 성공하면 아래 줄 맨 앞에 '#'을 붙여서 주석 처리하면 전체 단어가 돌아갑니다.
df = df.head(5)

# 한글 초성 분리 함수 (자바스크립트와 연동을 위해 파이썬에서도 미리 계산)
CHOSUNG_LIST = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ']
def get_chosung(text):
    result = ""
    for char in str(text):
        code = ord(char) - 44032
        if 0 <= code <= 11172:
            result += CHOSUNG_LIST[code // 588]
        else:
            result += char
    return result

result_db = []
print("🚀 '단단' 마스터 국어사전 AI 가공 공장을 시작합니다...")

for index, row in df.iterrows():
    word = str(row[COLUMN_NAME]).strip()
    chosung = get_chosung(word)
    
    print(f"[{index + 1}/{len(df)}] '{word}' (초성: {chosung}) 다의어/동음이의어 분석 중...")

    # AI에게 보낼 안내문 (업그레이드된 관계망 프롬프트)
    prompt = f"""
    한국어 단어 '{word}'의 모든 의미(다의어 및 동음이의어 관계)를 분석하여 깊이 있는 언어 지도를 만들어줘.
    특히 취업 자기소개서(자소서) 문맥에서 활용할 수 있는 언어적 관계에 집중해줘.

    반드시 다른 설명 없이 아래의 JSON 포맷으로만 정확하게 답변해줘:

    {{
        "word": "{word}",
        "homonym_no": 1,
        "meanings": [
            {{
                "sense_no": 1,
                "definition": "이 단어의 첫 번째 정확한 뜻풀이",
                "tag": "성실/열정, 직무역량, 협동/소통, 일반 중 가장 어울리는 것 하나",
                "synonyms": ["유의어1", "유의어2"],
                "antonyms": ["반의어1", "반의어2"],
                "hypernyms": ["상의어1"],
                "hyponyms": ["하의어1", "하의어2"]
            }}
        ]
    }}
    """

    try:
        # 가성비 최고인 gpt-4o-mini 모델로 팩토리 가동
        response = client.chat.completions.create(
            model="gpt-4o-mini",
            messages=[
                {"role": "system", "content": "너는 대기업 인사담당자이자 국어학을 전공한 자소서 컨설팅 전문가야."},
                {"role": "user", "content": prompt}
            ],
            response_format={"type": "json_object"},
            temperature=0.3
        )

        # AI 결과를 해석해서 우리 데이터 구조에 맞게 합치기
        ai_output = json.loads(response.choices[0].message.content)
        
        word_data = {
            "word": word,
            "chosung": chosung,
            "homonym_no": ai_output.get("homonym_no", 1),
            "meanings": ai_output.get("meanings", [])
        }
        result_db.append(word_data)

    except Exception as e:
        print(f"❌ '{word}' 처리 중 에러 발생: {e}")
        # 에러가 났을 때도 프로그램이 멈추지 않도록 새 구조에 맞춰 빈 데이터 생성
        result_db.append({
            "word": word,
            "chosung": chosung,
            "homonym_no": 1,
            "meanings": []
        })

    # 과부하 방지를 위해 0.2초씩 쉬어가기
    time.sleep(0.2)

# 4. 1단계 화면이 읽을 수 있도록 'dandan_db.json' 파일로 덮어쓰기 저장
with open("dandan_db.json", "w", encoding="utf-8") as f:
    json.dump(result_db, f, ensure_ascii=False, indent=4)

print("\n🎉 가공 완료! 이제 업그레이드된 1단계 화면을 새로고침해서 완벽한 단어 지도를 확인해 보세요!")