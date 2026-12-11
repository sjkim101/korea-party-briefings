"""Extract verbatim search cues from one published source."""
import json
import re
from pathlib import Path


# Prefer references to a document or evidence over common expressions of approval.
# Return the exact matched source text. The same phrase can be quoted or disputed.
EXPRESSIONS = (
    ("basis", re.compile(
        r"헌법\s*제\s*\d+\s*조(?:\s*제\s*\d+\s*항)?"
        r"|(?:대법원|헌법재판소)\s*(?:판결문|결정문|판례)"
        r"|(?:감사원|통계청|국회예산정책처)\s*(?:감사\s*결과|보고서|자료|통계)"
        r"|(?:실태\s*조사|국정\s*감사|여론\s*조사)\s*결과"
    )),
    ("value", re.compile(
        r"삼권\s*분립|권력\s*분립|사법(?:부|권)의?\s*독립|언론의?\s*자유"
        r"|자기\s*결정권|재생산\s*권리|노동자\s*안전|생명과\s*안전|법\s*앞의\s*평등"
        r"|알\s*권리|국민\s*주권|신체의\s*자유|무죄\s*추정|절차적\s*정당성"
    )),
    ("evaluation", re.compile(
        r"(?:깊은\s*유감|강력히\s*규탄|적극\s*환영|강력한?\s*반대|분명히\s*반대)"
    )),
)


def reading_hint(excerpt):
    """A search cue that can be shown beside the originating article's URL."""
    if not isinstance(excerpt, str):
        return None
    for kind, pattern in EXPRESSIONS:
        match = pattern.search(excerpt)
        if match:
            return {"kind": kind, "anchor": match.group()}
    return None


_PATTERNS = Path(__file__).parent / "refresh-worker" / "reading-patterns.json"
CUE_PATTERNS = {kind: re.compile(pattern) for kind, pattern in
                json.loads(_PATTERNS.read_text(encoding="utf-8")).items()}
SENTENCE_END = re.compile(r"""[.!?…。！？]["'”’」』)\]]*$""")


def sentences(text):
    words = []
    for word in re.finditer(r"\S+", text):
        if words and (SENTENCE_END.search(words[-1].group()) or
                      re.search(r"[\r\n]", text[words[-1].end():word.start()])):
            yield words
            words = []
        words.append(word)
    if words:
        yield words


def extract_cues(text):
    if not isinstance(text, str) or not text.strip():
        return []
    found = {}
    for words in sentences(text[:16000]):
        if len(words) < 3:
            continue
        for kind, pattern in CUE_PATTERNS.items():
            if kind in found:
                continue
            match = pattern.search(text, words[0].start(), words[-1].end())
            if not match:
                continue
            first = next(i for i, word in enumerate(words) if word.end() > match.start())
            last = next(i for i, word in enumerate(words) if word.end() >= match.end())
            if last - first >= 6:
                continue
            length = min(6, len(words))
            left = min(len(words)-length, max(0, first-2, last-length+1))
            anchor = text[words[left].start():words[left+length-1].end()]
            if len(anchor) <= 100 and not re.search(r"[<>]|https?://", anchor, re.I):
                found[kind] = anchor
        if len(found) == len(CUE_PATTERNS):
            break
    return [{"kind": kind, "anchor": found[kind]} for kind in CUE_PATTERNS if kind in found]


def saved_cues(value):
    if not isinstance(value, list):
        return []
    found = {}
    for item in value[:3]:
        if not isinstance(item, dict):
            continue
        kind, anchor = item.get("kind"), item.get("anchor")
        if isinstance(kind, str) and kind in CUE_PATTERNS and isinstance(anchor, str) and len(anchor) <= 100:
            if item in extract_cues(anchor):
                found.setdefault(kind, item)
    return list(found.values())
