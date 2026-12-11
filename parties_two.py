"""Public commentary boards used by the parties' own websites."""

import re
from datetime import date
from urllib.parse import urljoin

import requests
from bs4 import BeautifulSoup


SOURCES = {
    "rebuild": {
        "name": "조국혁신당",
        "url": "https://rebuildingkoreaparty.kr/news/commentary-briefing",
    },
    "reform": {
        "name": "개혁신당",
        "url": "https://reformparty.kr/news/briefing",
    },
    "basic": {
        "name": "기본소득당",
        "url": "https://www.basicincomeparty.kr/bikr/press",
    },
}


def _text(element):
    return " ".join(element.get_text(" ", strip=True).split()) if element else ""


def _board_date(value):
    match = re.search(r"(?<!\d)(\d{4}|\d{2})[.-](\d{1,2})[.-](\d{1,2})(?!\d)", value)
    if not match:
        return ""
    year, month, day = (int(part) for part in match.groups())
    return date(2000 + year if year < 100 else year, month, day).isoformat()


def _speaker(title):
    match = re.match(r"^\[([^\]]{1,48})\]\s*(\S.*)", title)
    if match and re.search(r"대변인|대표|위원장|위원회|의원|사무총장|대변인실", match[1]):
        return match[1], match[2]
    return "", title


def _snippet(text):
    text = " ".join(text.split()).strip()
    if len(text) <= 240:
        return text
    # Prefer an intact sentence and mark a cut explicitly.
    end = re.search(r"^(.{45,235}[.!?][”’']?)(?:\s|$)", text)
    if end:
        return end[1]
    return text[:238].rsplit(" ", 1)[0] + "…"


def _get_html(get, url, **kwargs):
    response = get(url, **kwargs)
    response.raise_for_status()
    return BeautifulSoup(response.content, "html.parser", from_encoding="utf-8")


def _rebuild(get, page):
    # This POST is the board's public, read-only list request.
    url = "https://api.rebuildingkoreaparty.kr/api/board/list"
    query = {"page": page, "categoryId": 7, "recordSize": 30, "pageSize": 5, "order": "recent"}
    try:
        response = get(url, method="POST", json=query, timeout=(8, 20))
    except (requests.Timeout, requests.ConnectionError):
        response = get(url, method="POST", json=query, timeout=(8, 30))
    response.raise_for_status()
    payload = response.json()
    if not payload.get("success"):
        raise ValueError("조국혁신당 공식 목록 조회 실패")
    items = []
    for row in payload["list"]:
        speaker, title = _speaker(row["title"].strip())
        published = row["createdAt"]
        body = re.sub(r"^\s*<[^>]{1,250}>\s*", "", row.get("descriptionText") or "")
        item = {
            "title": title,
            "speaker": speaker,
            "kind": row["categoryTitle"].strip(),
            "url": f'{SOURCES["rebuild"]["url"]}/{int(row["id"])}',
            "date": _board_date(published),
            "excerpt": _snippet(body),
        }
        if re.fullmatch(r"\d{4}-\d\d-\d\d \d\d:\d\d:\d\d", published):
            item["published_at"] = published.replace(" ", "T") + "+09:00"
        items.append(item)
    return items


def _reform(get, page):
    url = SOURCES["reform"]["url"]
    soup = _get_html(get, url if page == 1 else f"{url}?page={page}")
    items = []
    for link in soup.select('.news-list a.news-item[href^="/news/briefing/"]'):
        title = _text(link.select_one(".ni-title"))
        marked = re.search(r"\s*[ㅣ|｜]\s*([^ㅣ|｜]{2,32}(?:대변인|대표|위원장|의원))$", title)
        day = _board_date(_text(link.select_one(".ni-meta")))
        items.append({
            "title": title[:marked.start()].strip() if marked else title,
            "speaker": marked[1].strip() if marked else "",
            "url": urljoin(url, link["href"]),
            "kind": _text(link.select_one(".ni-badge")),
            "date": day,
        })
    return items


def _basic(get, page):
    url = SOURCES["basic"]["url"]
    soup = _get_html(get, url if page == 1 else f"{url}?page={page}")
    items = []
    for link in soup.select("tr .bo_tit a[href]"):
        row = link.find_parent("tr")
        kind = _text(row.select_one(".bo_cate_link"))
        speaker, title = _speaker(_text(link))
        items.append({
            "title": title,
            "speaker": speaker,
            "url": urljoin(url, link["href"]),
            "kind": kind,
            "date": _board_date(_text(row.select_one(".td_datetime"))),
        })
    return items


def _read_page(source_id, get, page):
    items = {"rebuild": _rebuild, "reform": _reform, "basic": _basic}[source_id](get, page)
    if (page == 1 and not items) or any(not item["title"] or not item["date"] for item in items):
        raise ValueError(f'{SOURCES[source_id]["name"]} 게시판에서 제목과 게시일을 확인할 수 없습니다.')
    return items


def _relevant(source_id, rows):
    if source_id == "basic":
        return [row for row in rows if row["kind"] in {"논평", "발언", "성명", "브리핑"}]
    return rows


def fetch_source(source_id, get):
    return _relevant(source_id, _read_page(source_id, get, 1))


def fetch_older(source_id, get, known_urls, from_day):
    """Read pages after the current page until the stored posts or date boundary."""
    boundary = from_day if isinstance(from_day, str) else from_day.isoformat()
    seen = set(known_urls)
    result = []
    for page in range(2, 9):
        rows = _read_page(source_id, get, page)
        if not rows:
            break
        relevant = _relevant(source_id, rows)
        recent = [row for row in relevant if row["date"] >= boundary]
        unseen = [row for row in recent if row["url"] not in seen]
        result.extend(unseen)
        seen.update(row["url"] for row in unseen)
        if recent and not unseen:
            break
        # Check all board rows to cross pages made up of press releases.
        if min(row["date"] for row in rows) < boundary:
            break
    return result


def fetch_excerpt(source_id, url, get):
    if source_id == "rebuild":  # The board already includes the text.
        return ""
    soup = _get_html(get, url)
    body = soup.select_one("#bo_v_con" if source_id == "basic" else "article .a-body")
    if not body:
        return ""
    # Retain inline text runs within each paragraph, including quoted phrases.
    for br in body.find_all("br"):
        br.replace_with("\n")
    for block in body.find_all(["p", "div", "li"]):
        block.append("\n")
    heading = _text(soup.select_one(".bo_v_tit, h1"))
    _, heading = _speaker(heading)
    paragraphs = []
    for line in body.get_text().splitlines():
        line = " ".join(line.split())
        if not line or line in heading or line.startswith(("[", "■", "□")):
            continue
        if re.fullmatch(r"\d{4}[.년].{1,20}", line):
            continue
        if not paragraphs and (len(line) < 18 or line.endswith(("의원입니다.", "여러분께."))):
            continue
        paragraphs.append(line)
        if sum(map(len, paragraphs)) >= 240:
            break
    return _snippet(" ".join(paragraphs))
