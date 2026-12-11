import re
from urllib.parse import urljoin

from bs4 import BeautifulSoup

URL = "https://www.samindang.kr/news/briefing"
SOURCES = {"social": {"name": "사회민주당", "url": URL}}


def read_page(get, page):
    response = get(URL if page == 1 else f"{URL}?page={page}")
    response.raise_for_status()
    board = BeautifulSoup(response.content, "html.parser")
    items = []
    for row in board.select(".briefingList li[data-url]"):
        title = row.select_one(".title").get_text(" ", strip=True)
        published = re.search(r"\d{4}-\d{2}-\d{2}", row.select_one(".date").get_text())
        if not title or not published:
            continue
        excerpt = row.select_one(".content")
        text = " ".join(excerpt.stripped_strings) if excerpt else ""
        label = row.select_one(".label")
        items.append({
            "title": title, "url": urljoin(URL, row["data-url"]), "date": published[0],
            "kind": label.get_text(strip=True) if label else "브리핑",
            "excerpt": text[:240],
        })
    return items

def fetch_source(source_id, get):
    return read_page(get, 1)


def fetch_older(source_id, get, known_urls, from_day):
    collected = []
    seen = set(known_urls)
    for page in range(2, 9):
        rows = read_page(get, page)
        fresh = [r for r in rows if r["date"] >= from_day and r["url"] not in seen]
        collected.extend(fresh)
        if not fresh or any(r["date"] < from_day or r["url"] in known_urls for r in rows):
            break
        seen.update(r["url"] for r in rows)
    return collected
