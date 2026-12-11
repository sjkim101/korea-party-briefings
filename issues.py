"""Conservative, local issue matching for Korean party statements."""

import hashlib
import re
import unicodedata
from collections import defaultdict
from datetime import date, timedelta


# Each expression in a row must occur in the same title or short excerpt.
# A name or a political position on its own is insufficient.
NAMED_ISSUES = {
    "대법원장 탄핵소추": (r"조희대|대법원장", r"탄핵"),
    "한준호 후보자 인사 검증": (r"한준호", r"후보|장관|청문|지명|인사\s*검증"),
    "강금실 국정원장 후보자 인사 검증": (r"강금실", r"국정원장|정보원장|청문|지명|후보"),
    "청와대 관저 복귀": (r"청와대", r"관저", r"복귀|이전"),
    "12·3 비상계엄 2주년": (r"12\s*[월·.ㆍ/]\s*3|비상계엄", r"2\s*(?:주년|년)"),
    "미프진 품목허가": (r"미프진|미페프리스톤", r"식약처|허가"),
    "청해부대 파병 연장": (r"청해부대", r"파병|파견", r"연장|작전구역|우회\s*파병안"),
    "북한 미사일 발사": (r"북한", r"미사일|발사체", r"발사|도발"),
    "초광역특구법": (r"초광역\s*특구법",),
    "화물차 안전운임": (r"화물|화물연대", r"안전\s*운임"),
    "대한적십자사 회장 인선": (r"인요한", r"적십자"),
}

META = re.compile(r"\[[^\]]{0,65}(?:대변인|브리핑|기자회견|논평|발언|보도자료)[^\]]{0,18}\]")
BYLINE = re.compile(r"[|ㅣ｜]\s*[가-힣]{2,5}\s*(?:\S*대변인|\S*위원장|\S*대표)\s*$")
TOKEN = re.compile(r"[가-힣A-Za-z0-9]+")
PARTICLES = re.compile(
    r"(?:으로부터|에게서|에서는|에서도|으로는|으로도|에게는|에서|에게|으로|까지|부터|"
    r"에는|에도|만의|이라며|이라는|이란|라는|은|는|이|가|을|를|에|의|와|과|도|만)$"
)
GENERIC = set("""
    더불어민주당 국민의힘 진보당 조국혁신당 개혁신당 기본소득당 사회민주당 정의당 노동당 녹색당
    민주당 여당 야당 여야 정당 정부 여권 야권 국민 국민들 국민의 대한민국 우리 나라 사회 국가
    국회 국회본회의 본회의 위원회 의회 정치 국정 국정운영 국정감사 민주주의 민주 민생 사법부
    입법부 헌법재판소 대통령 이재명 윤석열 정권 당국 국정원 검찰 경찰 법원 의원 원내대표 지도부
    대표 후보 후보자 위원 위원장 대변인실 정책위 사무실 관계자 언론 당원 공직자 의원총회
    관련 대한 이번 지난 오늘 내일 어제 즉각 지금 조속히 반드시 먼저 정말 다시 모든 바로
    같은 많은 어느 어떤 다른 이런 그런 있는 없는 위한 위한다고 위해 관한 따른 통해 놓고
    공식 강력 불법 즉시 반복 공정 신속 정당한 부당한 불행한 철저한 추가 새로운 중대한
    논평 발표 기자회견 주장 촉구 발언 입장 규탄 요구 표명 대응 요청 유감 사과 결과
    문제 조치 논의 현안 해법 해명 대책 책임 우려 의혹 정책 전면 특별 공동 최종 강행
    성명 회의 최고위원회의 기자간담회 인사청문회 공청회 토론회 기자 대국민 현장 정책위원회
    수사 재판 조사 사고 사건 제도 법안 개정안 특별법 법률안 처리 발의 추진 통과 탄핵
    예산 인사 경제 교육 노동 환경 안보 외교 복지 의료 지역 시민 기업 사업 계획 사업장
    장관 차관 국무위원 공직 특별한 과도한 무리한 위원장직 대규모 계속 또다시 국회에서
    사상 초유 집단 대형 일방적 사실상 정부의 이례적 전국적 거듭 연쇄 연속 소규모
    도로 공장 시장 건물 시설 현장 버스 노조 노동자 국민적 법적 행정적 문제점 과정
    진실 제대로 끝까지 의한 오는 열린 많은 당장 극단적 관련한 긴급 반드시 국민께
""".split())
NAMED_LAW = re.compile(
    r"[가-힣A-Za-z0-9]{2,30}(?:특별법|보호법|지원법|기본법|촉진법|처벌법|방지법|"
    r"보장법|개정법|특례법|관리법|협약|특별구역|지원금|공제제도|지원조례|보상법|구제법|"
    r"배상법|재판법|보호구역|국가산단|이익공유제|특구법|[0-9]+법)"
)
EVENT = re.compile(
    r"(?:파업|침수|파산|화재|산불|붕괴|폭발|충돌|참사|지진|침몰|파병|폐쇄|폐지|매각|"
    r"매립|유출|유출사고|해킹|가결|탄핵|탄핵소추|탄핵안|진상조사|파면|해임|"
    r"이전|휴업|휴진|인수|합병|총파업|직선제|특검|사임|사퇴|정전|리콜|수입금지|"
    r"후보자|인사청문회|품목허가|허가취소|파견연장|개혁안|특별법|개정안|감면|삭감|"
    r"요금인상|인상안|동결|정원|국정조사|연장안|지정해제|수출통제|제도화|민영화|"
    r"사유화|국유화|지급중단|일몰|재가동|수사중단|임금체불)"
)
QUALIFIERS = {
    "공장", "버스", "시장", "항만", "공항", "철도", "지하철", "광산", "노조", "공사",
    "연금", "요금", "정년", "공단", "운임", "부두", "수당", "기지", "사업장", "발전소",
}


def clean(text):
    text = unicodedata.normalize("NFKC", text or "").replace("\u200b", "")
    return BYLINE.sub("", META.sub(" ", text))


def stem(word):
    stripped = PARTICLES.sub("", word)
    return stripped if len(stripped) >= 2 else word


def specific(word):
    return (2 <= len(word) <= 28 and word not in GENERIC and word not in QUALIFIERS and not word.isdigit()
            and not word.endswith(("니다", "하는", "되는", "적인", "했던", "대변인", "습니다")))


def named(text):
    return {label for label, patterns in NAMED_ISSUES.items()
            if all(re.search(pattern, text) for pattern in patterns)}


def phrases(title):
    """Find a repeated named bill or a subject directly attached to a specific event."""
    result = set()
    for name, year in re.findall(
        r"(?:故|고\s+)?([가-힣]{2,4})\s+(?:노동자\s+|열사\s+|의원\s+)?(\d{1,3})\s*주기", title
    ):
        if specific(name):
            result.add(f"{name} {year}주기")
    for occasion in re.findall(r"([가-힣]{2,12})의\s*날", title):
        if specific(occasion):
            result.add(f"{occasion}의 날")
    # Do not form phrases across punctuation boundaries.
    for clause in re.split(r"[,;:.!?…—|\[\]【】()]", title):
        words = [stem(word) for word in TOKEN.findall(clause)]
        for index, word in enumerate(words):
            if NAMED_LAW.fullmatch(word) and word not in GENERIC:
                result.add(word)
            if index and EVENT.fullmatch(word) and specific(words[index - 1]):
                result.add(f"{words[index - 1]} {word}")
            # A location or named company disambiguates generic '공장 화재' etc.
            if (index >= 2 and EVENT.fullmatch(word)
                    and words[index - 1] in QUALIFIERS
                    and specific(words[index - 2])):
                result.add(" ".join(words[index - 2:index + 1]))
    return result


def episodes(items, days=14):
    """Cap the total span; pairwise proximity would chain unrelated months."""
    remaining = sorted(items, key=lambda row: (row["date"], row["url"]), reverse=True)
    while remaining:
        start = date.fromisoformat(remaining[0]["date"]) - timedelta(days=days - 1)
        split = next((i for i, row in enumerate(remaining)
                      if row["date"] < start.isoformat()), len(remaining))
        yield remaining[:split]
        remaining = remaining[split:]


def build_issues(items):
    named_groups, new_groups = defaultdict(dict), defaultdict(dict)
    for item in items:
        if not all(item.get(key) for key in ("title", "url", "date", "party")):
            continue
        try:
            date.fromisoformat(item["date"])
        except (TypeError, ValueError):
            continue
        title = clean(item["title"])
        topics = named(title)
        if not topics:
            excerpt = clean(item.get("excerpt", ""))
            topics = named(excerpt)
            # Speakers often open an unrelated speech by noting the anniversary.
            if not re.search(r"(?:2\s*주년|2\s*년)[을를]?\s*맞", excerpt):
                topics.discard("12·3 비상계엄 2주년")
        if len(topics) > 1:
            continue
        if topics:
            named_groups[next(iter(topics))][item["url"]] = item
        for label in phrases(title):
            new_groups[label][item["url"]] = item

    candidates = []
    for priority, groups in enumerate((named_groups, new_groups)):
        for label, matches in groups.items():
            # Separate repeated launches reported on different days.
            days = 1 if label == "북한 미사일 발사" else 14
            for number, batch in enumerate(episodes(matches.values(), days)):
                parties = {item["party"] for item in batch}
                if len(parties) >= 2:
                    candidates.append((priority, label, number, batch))

    # Assign a headline once. Prefer an explicit issue or a more specific phrase.
    candidates.sort(key=lambda row: (row[0], -len(row[1].split()), -len(row[3]), row[1], row[2]))
    used, result = set(), []
    for _, label, number, batch in candidates:
        batch = [item for item in batch if item["url"] not in used]
        parties = sorted({item["party"] for item in batch})
        if len(parties) < 2:
            continue
        urls = [item["url"] for item in batch]
        used.update(urls)
        if number or label == "북한 미사일 발사":
            key = f"{label}/{batch[0]['date']}"
        else:
            key = label
        result.append({
            "id": hashlib.sha256(key.encode()).hexdigest()[:16],
            "label": label,
            "parties": parties,
            "urls": urls,
            "latest": batch[0]["date"],
        })
    return sorted(result, key=lambda group: (group["latest"], len(group["parties"]),
                                               len(group["urls"])), reverse=True)
