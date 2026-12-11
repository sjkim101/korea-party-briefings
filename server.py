"""정당 홈페이지의 새 발표를 수집해 이 컴퓨터에서만 보여 준다."""
import argparse
import json
import logging
import os
import sqlite3
import threading
import time
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

import requests
from urllib3.util.retry import Retry

from analysis_tools import extract_cues, reading_hint
import issues
import parties_one
import parties_two
import party_social

ROOT = Path(__file__).resolve().parent
KST = timezone(timedelta(hours=9))
KEEP_DAYS = 30
PORT = 8768
GROUPS = (parties_one, parties_two, party_social)
ADAPTERS = {key: group for group in GROUPS for key in group.SOURCES}
ORDER = ("minjoo", "ppp", "rebuild", "jinbo", "reform", "basic", "social")
SOURCES = {key: ADAPTERS[key].SOURCES[key] for key in ORDER}
STYLES = {"minjoo": "#254cad", "ppp": "#b83843", "rebuild": "#245991",
          "jinbo": "#963857", "reform": "#a2541f", "basic": "#08786e", "social": "#825b24"}
LOCAL = threading.local()
LIST_CACHE = {key: {} for key in ORDER}
UPDATING = False
REVISION = 0
STATE_LOCK = threading.Lock()
DATABASE = ROOT / "data" / "briefings.sqlite3"


def now():
    return datetime.now(KST).isoformat(timespec="seconds")


def cutoff():
    return (datetime.now(KST).date() - timedelta(days=KEEP_DAYS - 1)).isoformat()


def database():
    if not hasattr(LOCAL, "db"):
        LOCAL.db = sqlite3.connect(DATABASE, timeout=20)
        LOCAL.db.row_factory = sqlite3.Row
    return LOCAL.db


def setup():
    DATABASE.parent.mkdir(parents=True, exist_ok=True)
    db = database()
    db.executescript("""
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS posts(
            url TEXT PRIMARY KEY, party TEXT NOT NULL, day TEXT NOT NULL,
            record TEXT NOT NULL, rank INTEGER NOT NULL, seen TEXT NOT NULL,
            tries INTEGER NOT NULL DEFAULT 0, next_try REAL NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS posts_by_day ON posts(day, party);
        CREATE TABLE IF NOT EXISTS history_due(
            party TEXT PRIMARY KEY, boundary TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS checks(
            party TEXT PRIMARY KEY, checked TEXT, success TEXT, error TEXT
        );
    """)
    with db:
        for key in ORDER:
            db.execute("INSERT OR IGNORE INTO checks(party) VALUES (?)", (key,))
            if hasattr(ADAPTERS[key], "fetch_older"):
                last = db.execute("SELECT success FROM checks WHERE party=?", (key,)).fetchone()[0]
                week = (datetime.now(KST).date() - timedelta(days=6)).isoformat()
                boundary = max(cutoff(), min(week, last[:10])) if last else week
                db.execute("INSERT OR IGNORE INTO history_due VALUES (?,?)", (key, boundary))


def get(url, method="GET", **kwargs):
    if not hasattr(LOCAL, "session"):
        LOCAL.session = requests.Session()
        retry = Retry(total=1, connect=1, read=1, status=0, allowed_methods={"GET"}, backoff_factor=0.5)
        LOCAL.session.mount("https://", requests.adapters.HTTPAdapter(max_retries=retry))
    kwargs.setdefault("timeout", (6, 12))
    # Only reuse a list response when its publisher explicitly confirms no change.
    cache = getattr(LOCAL, "list_cache", None) if method == "GET" else None
    previous = cache.get(url) if cache is not None else None
    if previous is not None:
        headers = dict(kwargs.get("headers") or {})
        for response_key, request_key in (("ETag", "If-None-Match"), ("Last-Modified", "If-Modified-Since")):
            if previous.headers.get(response_key):
                headers[request_key] = previous.headers[response_key]
        kwargs["headers"] = headers
    response = LOCAL.session.request(method, url, **kwargs)
    if response.status_code == 304 and previous is not None:
        return previous
    if cache is not None and response.ok and (response.headers.get("ETag") or response.headers.get("Last-Modified")):
        if len(cache) >= 15 and url not in cache:
            cache.pop(next(iter(cache)))
        cache[url] = response
    return response


def allowed(key, url):
    host = urlsplit(url)
    domain = urlsplit(SOURCES[key]["url"]).hostname.removeprefix("www.").removeprefix("m.")
    return host.scheme in ("http", "https") and host.hostname and (
        host.hostname == domain or host.hostname.endswith("." + domain)
    )


def normalize(key, item):
    url = str(item["url"]).strip()
    day = date.fromisoformat(item["date"]).isoformat()
    title = " ".join(str(item["title"]).split())
    if not allowed(key, url) or not title:
        raise ValueError("게시글 주소나 제목을 확인할 수 없습니다")
    row = {"party": key, "url": url, "date": day, "title": title}
    for field in ("kind", "speaker", "excerpt", "published_at"):
        if item.get(field):
            row[field] = " ".join(str(item[field]).split())[:500]
    return row


def bump():
    global REVISION
    with STATE_LOCK:
        REVISION += 1


def store_rows(db, key, rows, start_rank, stamp):
    for rank, row in enumerate(rows, start=start_rank):
        if row["date"] < cutoff():
            continue
        old = db.execute("SELECT record FROM posts WHERE url=?", (row["url"],)).fetchone()
        if old and not row.get("excerpt"):
            previous = json.loads(old[0])
            if previous.get("excerpt") and same_post(row, previous):
                row["excerpt"] = previous["excerpt"]
        db.execute("""INSERT INTO posts(url,party,day,record,rank,seen) VALUES (?,?,?,?,?,?)
            ON CONFLICT(url) DO UPDATE SET record=excluded.record,day=excluded.day,rank=excluded.rank""",
            (row["url"], key, row["date"], json.dumps(row, ensure_ascii=False), rank, stamp))


def same_post(row, previous):
    return all(row.get(field) == previous.get(field) for field in ("party", "url", "date", "title"))


def sync(key):
    stamp = now()
    db = database()
    try:
        incoming = ADAPTERS[key].fetch_source(key, get)
        if not incoming and key != "basic":
            raise ValueError("공식 목록의 게시글을 읽지 못했습니다")
        rows = [normalize(key, item) for item in incoming]
        known = {r[0] for r in db.execute("SELECT url FROM posts WHERE party=?", (key,))}
        last = db.execute("SELECT success FROM checks WHERE party=?", (key,)).fetchone()[0]
        with db:
            if (rows and known and hasattr(ADAPTERS[key], "fetch_older")
                    and not any(row["url"] in known for row in rows)):
                db.execute("INSERT OR IGNORE INTO history_due VALUES (?,?)",
                           (key, max(cutoff(), last[:10]) if last else cutoff()))
            db.execute("DELETE FROM posts WHERE day < ?", (cutoff(),))
            store_rows(db, key, rows, 0, stamp)
            db.execute("UPDATE checks SET checked=?, success=?, error=NULL WHERE party=?", (stamp, now(), key))
    except Exception as exc:
        logging.warning("%s 목록: %s", key, exc)
        with db:
            db.execute("UPDATE checks SET checked=?,error=? WHERE party=?", (stamp, "공식 목록을 불러오지 못했습니다", key))
        bump()
        return
    bump()
    due = db.execute("SELECT boundary FROM history_due WHERE party=?", (key,)).fetchone()
    if not due:
        return
    try:
        older = ADAPTERS[key].fetch_older(key, get, known, max(cutoff(), due[0]))
        with db:
            store_rows(db, key, [normalize(key, item) for item in older], len(rows), stamp)
            db.execute("DELETE FROM history_due WHERE party=?", (key,))
        bump()
    except Exception as exc:
        logging.warning("%s 이전 목록: %s", key, exc)


def enrich(key, max_items=None):
    """Fetch the missing excerpts selected for this update, once per URL."""
    fetch = getattr(ADAPTERS[key], "fetch_excerpt", None)
    if not fetch:
        return
    db = database()
    posts = db.execute("""SELECT url FROM posts WHERE party=? AND tries<3 AND next_try<=?
        AND COALESCE(json_extract(record,'$.excerpt'),'')='' AND day>=?
        ORDER BY day DESC,rank LIMIT ?""",
        (key, time.time(), cutoff(), -1 if max_items is None else max_items)).fetchall()
    for index, post in enumerate(posts):
        if index:
            time.sleep(0.6)
        try:
            excerpt = fetch(key, post["url"], get)
        except Exception as exc:
            logging.info("%s 원문: %s", key, exc)
            excerpt = ""
        with db:
            if excerpt:
                db.execute("UPDATE posts SET record=json_set(record,'$.excerpt',?) WHERE url=?",
                           (" ".join(excerpt.split())[:360], post["url"]))
            else:
                db.execute("UPDATE posts SET tries=tries+1,next_try=? WHERE url=?",
                           (time.time()+1800, post["url"]))
        if excerpt:
            bump()


def update_source(key):
    LOCAL.list_cache = LIST_CACHE[key]
    try:
        sync(key)
        LOCAL.list_cache = None
        enrich(key)
    except Exception:
        logging.exception("%s 업데이트 실패", key)
    finally:
        if hasattr(LOCAL, "session"):
            LOCAL.session.close()
            del LOCAL.session
        if hasattr(LOCAL, "db"):
            LOCAL.db.close()
            del LOCAL.db


def run_update():
    global UPDATING, REVISION
    try:
        with ThreadPoolExecutor(max_workers=len(SOURCES)) as pool:
            list(pool.map(update_source, SOURCES))
    finally:
        with STATE_LOCK:
            UPDATING = False
            REVISION += 1


def request_check():
    global UPDATING, REVISION
    with STATE_LOCK:
        if UPDATING:
            return False
        UPDATING = True
        REVISION += 1
        try:
            threading.Thread(target=run_update, daemon=True).start()
        except RuntimeError:
            UPDATING = False
            REVISION += 1
            raise
        return True


@lru_cache(maxsize=2)
def snapshot(revision, day, updating=False):
    db = database()
    records = [json.loads(x[0]) for x in db.execute(
        "SELECT record FROM posts WHERE day>=? ORDER BY day DESC,rank,seen DESC,url", (day,))]
    for record in records:
        if cues := extract_cues(record.get("excerpt")):
            record["cues"] = cues
        if hint := reading_hint(record.get("excerpt")):
            record["reading"] = hint
    checks = {r["party"]: dict(r) for r in db.execute("SELECT * FROM checks")}
    return json.dumps({
        "revision": revision, "updating": updating, "retentionDays": KEEP_DAYS,
        "sources": [{"id": key, **SOURCES[key], "color": STYLES[key], **checks[key]} for key in ORDER],
        "items": records, "issues": issues.build_issues(records)
    }, ensure_ascii=False).encode()


ASSETS = {"/": ("index.html", "text/html"), "/app.js": ("app.js", "text/javascript"),
          "/style.css": ("style.css", "text/css"),
          "/analysis.css": ("analysis.css", "text/css"), "/analysis.js": ("analysis.js", "text/javascript"),
          "/analysis_cases.json": ("analysis_cases.json", "application/json"),
          "/organizations.js": ("organizations.js", "text/javascript")}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        if args and str(args[0]).startswith("5"):
            super().log_message(fmt, *args)

    def send_bytes(self, body, mime, code=200, tag=None):
        self.send_response(code)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
        if tag:
            self.send_header("ETag", tag)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/api/feed":
            with STATE_LOCK:
                rev, updating = REVISION, UPDATING
            day = cutoff()
            tag = f'"{os.getpid()}-{day}-{rev}"'
            if self.headers.get("If-None-Match") == tag:
                self.send_response(304)
                self.send_header("ETag", tag)
                self.end_headers()
            else:
                self.send_bytes(snapshot(rev, day, updating), "application/json", tag=tag)
        elif path == "/api/organizations":
            rows = []
            for directory in sorted(ROOT.glob("org_*.json")):
                rows.extend(json.loads(directory.read_text(encoding="utf-8")))
            self.send_bytes(json.dumps(rows, ensure_ascii=False).encode(), "application/json")
        elif path == "/api/health":
            self.send_bytes(b'{"app":"party-briefing"}', "application/json")
        elif path in ASSETS:
            name, mime = ASSETS[path]
            self.send_bytes((ROOT / name).read_bytes(), mime)
        elif path == "/favicon.ico":
            self.send_bytes(b"", "image/x-icon", 204)
        else:
            self.send_error(404)

    def do_POST(self):
        if self.path != "/api/check":
            self.send_error(404)
            return
        if self.headers.get("X-Briefing-Action") != "refresh":
            self.send_error(403)
            return
        started = request_check()
        self.send_bytes(json.dumps({"started": started}).encode(), "application/json")


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("--port", type=int, default=PORT)
    cli.add_argument("--open", action="store_true")
    args = cli.parse_args()
    address = f"http://127.0.0.1:{args.port}/"
    try:
        server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    except OSError:
        if args.open and requests.get(address + "api/health", timeout=2).json().get("app") == "party-briefing":
            webbrowser.open(address)
            return
        raise
    setup()
    logging.basicConfig(level=logging.WARNING, format="%(asctime)s %(message)s")
    print(f"정당 논평 비교  {address}   |   종료 Ctrl+C", flush=True)
    if args.open:
        webbrowser.open(address)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
