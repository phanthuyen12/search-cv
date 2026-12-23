"""
Unit + HTTP tests for the DDGS sidecar. The `ddgs` library is replaced by a fake: no network.
Run: ddgs-service/.venv/bin/python -m unittest discover -s ddgs-service -v   (or: npm run test:ddgs)
"""

import json
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from unittest import mock

import app
from ddgs.exceptions import DDGSException, RatelimitException


class FakeDDGS:
    calls = []
    behaviour = "ok"

    def __init__(self, timeout=None):
        pass

    def text(self, query, **kwargs):
        FakeDDGS.calls.append((query, kwargs))
        if FakeDDGS.behaviour == "empty":
            raise DDGSException("No results found.")
        if FakeDDGS.behaviour == "ratelimit":
            raise RatelimitException("202 Ratelimit")
        if FakeDDGS.behaviour == "boom":
            raise ValueError("parser broke")
        return [
            {"title": "Nguyen Van An - React", "href": "https://www.linkedin.com/in/nva", "body": "React dev", "provider": "duckduckgo"},
            {"title": "bad", "href": "javascript:alert(1)", "body": "", "provider": "x"},
        ]


class ResolveBackendsTest(unittest.TestCase):
    def test_TC_DDGS_PY_001_keeps_only_available_backends(self):
        with mock.patch.object(app, "AVAILABLE", ["brave", "duckduckgo", "mojeek"]):
            self.assertEqual(app.resolve_backends("duckduckgo, Google ,brave"), "duckduckgo,brave")
            self.assertEqual(app.resolve_backends("google,bing"), "auto")  # none left -> auto
            self.assertEqual(app.resolve_backends(""), "auto")
            self.assertEqual(app.resolve_backends("auto"), "auto")


class SearchFunctionTest(unittest.TestCase):
    def setUp(self):
        FakeDDGS.calls = []
        FakeDDGS.behaviour = "ok"
        self.patch = mock.patch.object(app, "DDGS", FakeDDGS)
        self.patch.start()

    def tearDown(self):
        self.patch.stop()

    def test_TC_DDGS_PY_002_maps_results_and_clamps_params(self):
        status, body = app.search({"q": "React", "max_results": "999", "page": "0", "timelimit": "x", "region": "us-en"})
        self.assertEqual(status, 200)
        self.assertEqual(body["results"], [
            {"title": "Nguyen Van An - React", "url": "https://www.linkedin.com/in/nva", "snippet": "React dev", "provider": "duckduckgo"}
        ])
        _, kwargs = FakeDDGS.calls[0]
        self.assertEqual(kwargs["max_results"], app.MAX_RESULTS_CAP)
        self.assertEqual(kwargs["page"], 1)
        self.assertIsNone(kwargs["timelimit"])
        self.assertEqual(kwargs["region"], "us-en")
        self.assertEqual(kwargs["safesearch"], "off")

    def test_TC_DDGS_PY_003_missing_q_is_400(self):
        self.assertEqual(app.search({"q": "  "})[0], 400)

    def test_TC_DDGS_PY_004_errors_map_to_status(self):
        FakeDDGS.behaviour = "empty"
        self.assertEqual(app.search({"q": "x"}), (200, {"results": [], "backend": app.resolve_backends(app.DEFAULT_BACKENDS)}))
        FakeDDGS.behaviour = "ratelimit"
        self.assertEqual(app.search({"q": "x"})[0], 429)
        FakeDDGS.behaviour = "boom"
        status, body = app.search({"q": "x"})
        self.assertEqual(status, 502)
        self.assertIn("ValueError", body["error"])


class HttpServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.patch = mock.patch.object(app, "DDGS", FakeDDGS)
        cls.patch.start()
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.patch.stop()

    def get(self, path):
        try:
            with urllib.request.urlopen(self.base + path, timeout=5) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_TC_DDGS_PY_005_health_search_and_404(self):
        FakeDDGS.behaviour = "ok"
        status, body = self.get("/health")
        self.assertEqual(status, 200)
        self.assertTrue(body["ok"])
        status, body = self.get("/search?q=React%20site%3Alinkedin.com%2Fin")
        self.assertEqual(status, 200)
        self.assertEqual(len(body["results"]), 1)
        self.assertEqual(self.get("/nope")[0], 404)


if __name__ == "__main__":
    unittest.main()
