"""Conservative, local issue matching for Korean party statements."""

import hashlib
import json
import re
import unicodedata
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path


# Each expression in a row must occur in the same title or short excerpt.
# A name or a political position on its own is insufficient.
RULES = json.loads(Path(__file__).with_name("issue-rules.json").read_text(encoding="utf-8"))
NAMED_ISSUES = RULES["named"]
META = re.compile(RULES["meta"])
BYLINE = re.compile(RULES["byline"])
TOKEN = re.compile(r"[가-힣A-Za-z0-9]+")
PARTICLES = re.compile(RULES["particles"])
GENERIC = set(RULES["generic"])
NAMED_LAW = re.compile(RULES["law"])
EVENT = re.compile(RULES["event"])
QUALIFIERS = set(RULES["qualifiers"])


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
