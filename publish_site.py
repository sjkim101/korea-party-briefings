"""Build the public, metadata-only comparison site for GitHub Pages."""
import argparse
import hashlib
import json
import logging
import os
import re
import shutil
import sqlite3
import tempfile
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlsplit

import requests
from bs4 import BeautifulSoup

from analysis_tools import extract_cues, reading_hint, saved_cues
import issues
import server

ASSETS = ("app.js", "organizations.js", "style.css", "analysis.js", "analysis.css", "analysis_cases.json")
PUBLIC_FIELDS = ("party", "title", "url", "date", "speaker", "kind", "published_at")
ROOT = Path(__file__).resolve().parent


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def previous_feed(url):
    """A failed first visit can use the independently verified bootstrap snapshot."""
    seed = ROOT / "bootstrap" / "feed.json"
    bootstrap = json.loads(seed.read_text(encoding="utf-8")) if seed.is_file() else {}
    if not url:
        return bootstrap, False
    response = requests.get(url, timeout=(8, 20), headers={"Cache-Control": "no-cache"})
    if response.status_code == 404:
        return bootstrap, False
    response.raise_for_status()
    published = response.json()
    if not isinstance(published.get("items"), list) or not published.get("sources"):
        raise ValueError("기존 공개 자료 형식을 확인할 수 없습니다.")
    return published, True


def restore_history(previous):
    db = server.database()
    with db:
        for source in previous.get("sources", []):
            key = source["id"]
            if key not in server.SOURCES:
                continue
            db.execute("UPDATE checks SET success=?, checked=?, error=? WHERE party=?",
                       (source.get("success"), source.get("checked"), source.get("error"), key))
            if source.get("success"):
                db.execute("UPDATE history_due SET boundary=MIN(boundary,?) WHERE party=?",
                           (max(server.cutoff(), source["success"][:10]), key))
        for rank, item in enumerate(previous.get("items", [])):
            key = item["party"]
            if key not in server.SOURCES or item["date"] < server.cutoff():
                continue
            row = server.normalize(key, {k: item[k] for k in PUBLIC_FIELDS if k in item})
            server.store_rows(db, key, [row], rank, previous.get("publishedAt", ""))


def collect_source(key):
    server.sync(key)
    db = server.database()
    status = db.execute("SELECT success,error FROM checks WHERE party=?", (key,)).fetchone()
    fetch = getattr(server.ADAPTERS[key], "fetch_excerpt", None)
    if not status["success"] or status["error"] or not fetch:
        return
    # Full excerpts stay on the runner. Only a short literal search cue can be published.
    pending = db.execute("""SELECT url FROM posts WHERE party=? AND
        COALESCE(json_extract(record,'$.excerpt'),'')='' ORDER BY day DESC,rank LIMIT 32""", (key,)).fetchall()
    deadline = time.monotonic() + 65
    for entry in pending:
        if time.monotonic() >= deadline:
            break
        try:
            value = fetch(key, entry["url"], server.get)
        except (requests.RequestException, ValueError, LookupError) as error:
            logging.warning("%s 본문 확인 실패: %s", key, error)
            continue
        if value:
            with db:
                db.execute("UPDATE posts SET record=json_set(record,'$.excerpt',?) WHERE url=?",
                           (" ".join(value.split())[:360], entry["url"]))
            time.sleep(0.25)


def public_groups(records, previous):
    """Keep known memberships for unchanged posts when only part of a group was re-read."""
    by_url = {r["url"]: r for r in records}
    earlier = {r["url"]: r for r in previous.get("items", [])}
    groups = defaultdict(set)
    assigned = set()
    reviewed = json.loads((ROOT / "analysis_cases.json").read_text(encoding="utf-8"))
    for case in reviewed["cases"]:
        for source in case["rows"]:
            row = by_url.get(source["url"])
            if row and row["party"] == source["party"] and row["date"] == source["date"]:
                groups[case["label"]].add(row["url"])
                assigned.add(row["url"])
    for group in issues.build_issues(records):
        fresh = set(group["urls"]) - assigned
        groups[group["label"]].update(fresh)
        assigned.update(fresh)
    for group in previous.get("issues", []):
        for url in group["urls"]:
            row = by_url.get(url)
            old = earlier.get(url)
            if (url not in assigned and row and old
                    and (row["party"], row["title"], row["date"]) == (old["party"], old["title"], old["date"])):
                groups[group["label"]].add(url)
                assigned.add(url)

    result = []
    for label, urls in groups.items():
        days = 1 if label == "북한 미사일 발사" else 14
        for idx, batch in enumerate(issues.episodes([by_url[u] for u in urls], days)):
            parties = sorted({r["party"] for r in batch})
            if len(parties) < 2:
                continue
            latest = batch[0]["date"]
            episode = f"{label}/{latest}" if idx or days == 1 else label
            result.append({
                "id": hashlib.sha256(episode.encode()).hexdigest()[:16],
                "label": label, "urls": [r["url"] for r in batch], "parties": parties, "latest": latest
            })
    return sorted(result, key=lambda g: (g["latest"], len(g["parties"]), len(g["urls"]), g["label"]), reverse=True)


def current_feed(previous):
    db = server.database()
    records = [json.loads(row[0]) for row in db.execute(
        "SELECT record FROM posts WHERE day>=? ORDER BY day DESC,rank,seen DESC,url", (server.cutoff(),))]
    if not records:
        raise RuntimeError("공개할 발표가 없어 배포를 중단했습니다.")
    statuses = {r["party"]: dict(r) for r in db.execute("SELECT * FROM checks")}
    earlier = {r["url"]: r for r in previous.get("items", [])}
    now = server.now()
    return {
        "publishedAt": now, "revision": now, "updating": False, "retentionDays": server.KEEP_DAYS,
        "sources": [
            {"id": key, **server.SOURCES[key], "color": server.STYLES[key],
             **{field: statuses[key][field] for field in ("checked", "success", "error")}}
            for key in server.ORDER
        ],
        "items": [public_item(item, earlier.get(item["url"])) for item in records],
        "issues": public_groups(records, previous),
    }


def public_item(row, previous):
    item = {k: row[k] for k in PUBLIC_FIELDS if k in row}
    cues = extract_cues(row.get("excerpt"))
    hint = reading_hint(row.get("excerpt"))
    if not row.get("excerpt") and previous and server.same_post(row, previous):
        cues = saved_cues(previous.get("cues"))
        saved = previous.get("reading")
        if isinstance(saved, dict):
            candidate = reading_hint(saved.get("anchor"))
            if candidate == saved and len(candidate["anchor"]) <= 80:
                hint = candidate
    if hint:
        item["reading"] = hint
    if cues:
        item["cues"] = cues
    return item


def saved_feed(previous):
    """Publish the last collection unchanged, including its source check times."""
    if not previous.get("items") or not previous.get("sources"):
        raise ValueError("배포할 공개 스냅샷이 없습니다.")
    items = []
    for item in previous["items"]:
        key = item["party"]
        if key not in server.SOURCES:
            raise ValueError("알 수 없는 정당이 스냅샷에 포함되어 있습니다.")
        normalized = server.normalize(key, {k: item[k] for k in PUBLIC_FIELDS if k in item})
        items.append(public_item(normalized, item))
    statuses = {r["id"]: r for r in previous["sources"]}
    return {
        "publishedAt": previous["publishedAt"], "revision": previous["revision"],
        "updating": False, "retentionDays": previous["retentionDays"],
        "sources": [
            {"id": key, **server.SOURCES[key], "color": server.STYLES[key],
             **{field: statuses[key].get(field) for field in ("checked", "success", "error")}}
            for key in server.ORDER
        ],
        "items": items,
        "issues": public_groups(items, previous),
    }


def api_base_url(value):
    value = value.strip()
    if not value:
        return ""
    parsed = urlsplit(value)
    if (any(char.isspace() or ord(char) < 32 for char in value)
            or parsed.scheme != "https" or not parsed.hostname or parsed.username is not None
            or parsed.password is not None or parsed.query or parsed.fragment
            or not re.fullmatch(r"[A-Za-z0-9.-]+(?::[0-9]+)?", parsed.netloc)
            or not re.fullmatch(r"(?:/[A-Za-z0-9._~-]*)*", parsed.path)
            or any(part in (".", "..") for part in parsed.path.split("/"))):
        raise ValueError("BRIEFING_API_URL에 공개 API의 HTTPS 기본 주소를 입력하세요.")
    # Accessing port also rejects values outside the valid port range.
    _ = parsed.port
    return value.rstrip("/")


def write_site(destination, repository, feed):
    destination.mkdir(parents=True, exist_ok=True)
    if any(destination.iterdir()):
        raise ValueError(f"배포 폴더가 비어 있어야 합니다: {destination}")
    html = BeautifulSoup((ROOT / "index.html").read_text(encoding="utf-8"), "html.parser")
    metadata = {"briefing-mode": "public", "briefing-workflow": f"https://github.com/{repository}/actions/workflows/pages.yml"}
    api = api_base_url(os.environ.get("BRIEFING_API_URL", ""))
    if api:
        metadata["briefing-api"] = api
    for name, content in metadata.items():
        tag = html.new_tag("meta", attrs={"name": name, "content": content})
        html.head.append(tag)
    for tag in html.select("link[href],script[src]"):
        attribute = "src" if tag.name == "script" else "href"
        if tag[attribute].lstrip("/") in ASSETS:
            tag[attribute] = "./" + tag[attribute].lstrip("/")
    (destination / "index.html").write_text(str(html), encoding="utf-8")
    for asset in ASSETS:
        shutil.copyfile(ROOT / asset, destination / asset)
    orgs = [row for path in sorted(ROOT.glob("org_*.json")) for row in json.loads(path.read_text(encoding="utf-8"))]
    write_json(destination / "organizations.json", orgs)
    write_json(destination / "feed.json", feed)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--repository", default=os.environ.get("GITHUB_REPOSITORY", ""))
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--publish-saved", action="store_true", help="Publish the current public snapshot without collecting")
    mode.add_argument("--from-db", type=Path, help="Export a read-only snapshot of an existing local database")
    parser.add_argument("--previous-url", help="feed.json URL from the active GitHub Pages deployment")
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9-]+/[A-Za-z0-9_.-]+", args.repository):
        parser.error("--repository OWNER/REPO가 필요합니다.")
    if args.publish_saved:
        previous, _ = previous_feed(args.previous_url)
        feed = saved_feed(previous)
        write_site(args.output, args.repository, feed)
        print(f"저장된 발표 {len(feed['items'])}건으로 화면을 배포합니다.")
        return
    with tempfile.TemporaryDirectory(prefix="party-briefings-build-") as temp:
        server.DATABASE = Path(temp) / "build.sqlite3"
        previous = {}
        if args.from_db:
            # Backup includes committed WAL data without changing the original DB.
            uri = args.from_db.resolve().as_uri() + "?mode=ro"
            source = sqlite3.connect(uri, uri=True)
            try:
                source.backup(server.database())
            finally:
                source.close()
            server.setup()
        else:
            previous, already_published = previous_feed(args.previous_url)
            server.setup()
            restore_history(previous)
            with ThreadPoolExecutor(max_workers=len(server.ORDER)) as pool:
                list(pool.map(collect_source, server.ORDER))
            success_count = server.database().execute(
                "SELECT COUNT(*) FROM checks WHERE error IS NULL AND success IS NOT NULL").fetchone()[0]
            if not success_count and (already_published or not previous.get("items")):
                raise RuntimeError("모든 공식 게시판 확인에 실패하여 기존 공개본을 유지합니다.")
        feed = current_feed(previous)
        write_site(args.output, args.repository, feed)
        print(f"공개 발표 {len(feed['items'])}건, 이슈 {len(feed['issues'])}개를 출력했습니다.")


if __name__ == "__main__":
    main()
