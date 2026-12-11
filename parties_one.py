"""Public central-party bulletin adapters. Each listing needs one HTTP GET."""

import re
from datetime import date
from urllib.parse import parse_qs, urljoin, urlsplit

from bs4 import BeautifulSoup


SOURCES = {
    "minjoo": {
        "name": "더불어민주당",
        "url": "https://theminjoo.kr/main/sub/news/list.php?brd=11",
    },
    "ppp": {
        "name": "국민의힘",
        "url": "https://www.peoplepowerparty.kr/news/comment/BBSDD0001",
    },
    "jinbo": {
        "name": "진보당",
        "url": "https://www.jinboparty.com/pages/?p=15&b=B_1_2",
    },
}


def _clean(value):
    return " ".join(value.replace("\u200b", "").split())


def _text(node):
    return _clean(node.get_text()) if node else ""


def _item(title, url, published, kind, speaker=""):
    day = re.search(r"\d{4}[.-]\d{2}[.-]\d{2}", published)
    if not day or not title:
        return None
    return {
        "title": title,
        "url": url,
        "date": date.fromisoformat(day.group().replace(".", "-")).isoformat(),
        "kind": kind,
        "speaker": speaker,
    }


def _minjoo(soup, board):
    for row in soup.select(".board-item"):
        a = row.select_one('a[href*="view.php"]')
        if not a:
            continue
        post = parse_qs(urlsplit(a["href"]).query).get("post", [""])[0]
        if not post.isdigit():
            continue
        url = urljoin(board, f"view.php?brd=11&post={post}")
        title = _text(a)
        byline = re.match(r"^\[([^\]]*대변인)\]\s*", title)
        speaker = byline[1] if byline else ""
        if speaker:
            title = title[byline.end():]
        # The site's machine-readable datetime is a template constant.
        yield _item(title, url, _text(row.select_one("time")),
                    _text(row.select_one(".category")), speaker)


def _ppp(soup, board):
    for row in soup.select("tr"):
        a = row.select_one('td.sbj a[href*="/news/comment_view/"]')
        if not a:
            continue
        path = urlsplit(a["href"]).path
        if not re.fullmatch(r"/news/comment_view/BBSDD0001/\d+/?", path):
            continue
        title = _text(a)
        kind = _text(row.select_one("td.class"))
        byline = re.search(r"\s*\[국민의힘\s+([^\]]+?대변인)\s+논평\]\s*$", title)
        speaker = byline[1] if byline else ""
        if speaker:
            title = title[:byline.start()].rstrip()
        yield _item(title, urljoin(board, path), _text(row.select_one("td.date")), kind, speaker)


def _jinbo(soup, board):
    for row in soup.select("section.table"):
        a = row.select_one(".tb_title_area a[href]")
        if not a:
            continue
        post = re.fullmatch(r"javascript:js_board_view\('(\d+)'\);?", a["href"])
        if not post:
            continue
        url = f"{board}&m=read&bn={post[1]}"
        title = _text(a.select_one(".title"))
        byline = re.match(r"^\[([^\]]+?)\s+(서면브리핑|브리핑|논평|성명)\]\s*", title)
        speaker, kind = (byline[1], byline[2]) if byline else ("", "논평")
        if byline:
            title = title[byline.end():]
        yield _item(title, url, _text(row.select_one(".wid_140")), kind, speaker)


def _read(url, get):
    response = get(url)
    response.raise_for_status()
    return BeautifulSoup(response.content, "html.parser", from_encoding="utf-8")


def _list_items(source_id, soup):
    board = SOURCES[source_id]["url"]
    parse = {"minjoo": _minjoo, "ppp": _ppp, "jinbo": _jinbo}[source_id]
    items = {item["url"]: item for item in parse(soup, board) if item}
    return list(items.values())


def fetch_source(source_id, get):
    items = _list_items(source_id, _read(SOURCES[source_id]["url"], get))
    if not items:
        raise ValueError("공식 게시판에서 날짜와 원문 주소가 있는 글을 찾지 못했습니다.")
    return items


_PAGINATION = {
    # The offset on the Democratic Party board advances by 20 posts.
    "minjoo": ("https://theminjoo.kr/main/sub/news/list.php?brd=11&sno=20", "sno", 20),
    "ppp": ("https://www.peoplepowerparty.kr/news/comment/BBSDD0001?page=2", "page", 1),
    "jinbo": ("https://www.jinboparty.com/pages/index.php?nPage=2&p=15&b=B_1_2", "nPage", 1),
}


def _next_list_url(soup, current, parameter, value):
    listing = urlsplit(current)
    for link in soup.select(f'a[href*="{parameter}="]'):
        target = urljoin(current, link["href"])
        parts = urlsplit(target)
        if (parts.scheme, parts.netloc, parts.path) != (listing.scheme, listing.netloc, listing.path):
            continue
        if parse_qs(parts.query).get(parameter) == [str(value)]:
            return target
    return None


def fetch_older(source_id, get, known_urls, from_day):
    """Read up to page 12, including the starting date and excluding stored URLs."""
    url, parameter, step = _PAGINATION[source_id]
    stop_date = str(from_day)[:10] if from_day else ""
    seen = set(known_urls)
    collected = []
    for page in range(2, 13):
        soup = _read(url, get)
        items = _list_items(source_id, soup)
        if not items:
            break
        reached_boundary = any(item["url"] in known_urls or item["date"] < stop_date for item in items)
        fresh = [item for item in items if item["date"] >= stop_date and item["url"] not in seen]
        collected.extend(fresh)
        seen.update(item["url"] for item in items)
        if reached_boundary or not fresh or page == 12:
            break
        next_value = step * page if source_id == "minjoo" else page + 1
        url = _next_list_url(soup, url, parameter, next_value)
        if not url:
            break
    return collected


def fetch_excerpt(source_id, url, get):
    """Return a substantive opening paragraph of the article, up to 240 characters."""
    selectors = {
        "minjoo": ".board-view__contents",
        "ppp": ".tbl-view dd.conts",
        "jinbo": ".content_box",
    }
    body = _read(url, get).select_one(selectors[source_id])
    if not body:
        return ""
    for br in body.find_all("br"):
        br.replace_with("\n")
    paragraphs = body.find_all("p")
    lines = (p.get_text() for p in paragraphs) if paragraphs else [body.get_text()]
    for line in lines:
        for part in line.splitlines():
            text = _clean(part)
            if len(text) < 20 or text.startswith(("□", "■", "일시:", "장소:")):
                continue
            if re.fullmatch(r"\[[^\]]+\]", text):
                continue
            if len(text) <= 240:
                return text
            # End the extract at a complete sentence when possible.
            boundary = list(re.finditer(r"[.!?][”’']?(?=\s|$)", text[:239]))
            return text[:boundary[-1].end()] if boundary else text[:239].rstrip() + "…"
    return ""
