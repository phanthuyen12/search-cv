"""
DDGS sidecar — a tiny local HTTP wrapper around the `ddgs` metasearch library
(https://pypi.org/project/ddgs/), called by the Node API like SearXNG.

  GET /health                       -> {"ok": true, "backends": [...], "available": [...]}
  GET /search?q=...&page=1&max_results=20&timelimit=m&region=vn-vi&backend=duckduckgo,brave
                                    -> {"results": [{"title", "url", "snippet", "provider"}], "backend": "..."}

Standard library HTTP server only; the single dependency is `ddgs`.

Env:
  DDGS_HOST       bind address (default 127.0.0.1 — keep it local)
  DDGS_PORT       port (default 8899)
  DDGS_BACKENDS   default backends, comma-separated or "auto"
                  (default: duckduckgo,brave,mojeek,yahoo,startpage,bing,google,yandex — unavailable ones are skipped)
  DDGS_REGION     default region (default vn-vi)
  DDGS_TIMEOUT    seconds per engine request (default 10)
  DDGS_PROXY      optional proxy, read by ddgs itself
"""

import json
import logging
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from ddgs import DDGS
from ddgs.exceptions import DDGSException, RatelimitException, TimeoutException

HOST = os.environ.get("DDGS_HOST", "127.0.0.1")
PORT = int(os.environ.get("DDGS_PORT", "8899"))
DEFAULT_BACKENDS = os.environ.get(
    "DDGS_BACKENDS", "duckduckgo,brave,mojeek,yahoo,startpage,bing,google,yandex"
)
DEFAULT_REGION = os.environ.get("DDGS_REGION", "vn-vi")
TIMEOUT = int(os.environ.get("DDGS_TIMEOUT", "10"))
TIMELIMITS = {"d", "w", "m", "y"}
MAX_RESULTS_CAP = 50

logging.basicConfig(level=logging.WARNING, format="[ddgs-service] %(levelname)s %(message)s")
log = logging.getLogger("ddgs-service")


def available_text_backends():
    """Text backends this ddgs version actually ships (it changes between releases)."""
    try:
        from ddgs.engines import ENGINES

        return sorted(ENGINES.get("text", {}))
    except Exception:  # noqa: BLE001 — older/newer layout
        return []


AVAILABLE = available_text_backends()


def resolve_backends(requested):
    """Keep only backends this ddgs version has; fall back to "auto" when none are left."""
    names = [b.strip().lower() for b in str(requested or "").split(",") if b.strip()]
    if not names or "auto" in names or "all" in names:
        return "auto"
    if not AVAILABLE:
        return ",".join(names)
    kept = [b for b in names if b in AVAILABLE]
    return ",".join(kept) if kept else "auto"


def clamp_int(value, default, lo, hi):
    try:
        return max(lo, min(hi, int(value)))
    except (TypeError, ValueError):
        return default


def search(params):
    query = (params.get("q") or "").strip()
    if not query:
        return 400, {"error": "missing q"}

    backend = resolve_backends(params.get("backend") or DEFAULT_BACKENDS)
    timelimit = params.get("timelimit") or None
    if timelimit not in TIMELIMITS:
        timelimit = None
    kwargs = {
        "region": params.get("region") or DEFAULT_REGION,
        "safesearch": "off",
        "timelimit": timelimit,
        "max_results": clamp_int(params.get("max_results"), 20, 1, MAX_RESULTS_CAP),
        "page": clamp_int(params.get("page"), 1, 1, 20),
        "backend": backend,
    }
    try:
        rows = DDGS(timeout=TIMEOUT).text(query, **kwargs)
    except RatelimitException as ex:
        return 429, {"error": f"rate limited: {ex}", "backend": backend}
    except TimeoutException as ex:
        return 504, {"error": f"timeout: {ex}", "backend": backend}
    except DDGSException as ex:
        # ddgs raises when every engine came back empty: that is "no results", not a failure
        if "no results" in str(ex).lower():
            return 200, {"results": [], "backend": backend}
        return 502, {"error": str(ex), "backend": backend}
    except Exception as ex:  # noqa: BLE001 — never crash the server on a bad engine response
        log.warning("search failed: %r", ex)
        return 502, {"error": f"{type(ex).__name__}: {ex}", "backend": backend}

    results = []
    for r in rows or []:
        url = r.get("href") or r.get("url") or ""
        if not url.startswith(("http://", "https://")):
            continue
        results.append(
            {
                "title": r.get("title") or "",
                "url": url,
                "snippet": r.get("body") or r.get("snippet") or "",
                "provider": r.get("provider") or "",
            }
        )
    return 200, {"results": results, "backend": backend}


class Handler(BaseHTTPRequestHandler):
    server_version = "ddgs-service/1.0"

    def _send(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):  # noqa: N802 — http.server API
        url = urlparse(self.path)
        params = {k: v[0] for k, v in parse_qs(url.query).items()}
        if url.path == "/health":
            return self._send(
                200,
                {"ok": True, "backends": resolve_backends(DEFAULT_BACKENDS), "available": AVAILABLE},
            )
        if url.path == "/search":
            status, payload = search(params)
            return self._send(status, payload)
        return self._send(404, {"error": "not found"})

    def log_message(self, fmt, *args):  # quiet access log; errors still go through `log`
        pass


def main():
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(
        f"[ddgs-service] listening on http://{HOST}:{PORT} · backends={resolve_backends(DEFAULT_BACKENDS)}"
        f" · available={','.join(AVAILABLE) or '?'}",
        file=sys.stderr,
        flush=True,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
