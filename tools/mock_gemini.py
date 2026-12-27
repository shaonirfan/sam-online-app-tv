"""Stand-in for the Gemini API and a folder with one video, for the on-device test (ExplainOnTvTest).
Usage: mock_gemini.py <port> <folder>. Accepts only keys starting with "good-key"; every 3rd batch gets a 429 first."""
import http.server, json, os, re, sys

class H(http.server.SimpleHTTPRequestHandler):
    batches = 0
    def log_message(self, *a): pass
    def do_OPTIONS(self): self.send(200, {})
    def send(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json"); [self.send_header("Access-Control-Allow-" + k, "*") for k in ("Origin", "Headers", "Methods")]
        self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def allowed(self):
        if self.headers.get("x-goog-api-key", "").startswith("good-key"): return True
        self.send(400, {"error": {"code": 400, "message": "API key not valid.", "status": "INVALID_ARGUMENT"}}); return False
    def do_GET(self):
        if self.path.startswith("/v1beta/"):
            if self.allowed(): self.send(200, {"name": "models/gemini-3.1-flash-lite"})
        else: super().do_GET()
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if not self.allowed(): return
        prompt = body["contents"][0]["parts"][0]["text"]
        if "sampling of subtitle" in prompt:
            out = {"detectedTitle": "Test film", "synopsis": "s", "toneAndStyle": "t", "characterRelationships": "r"}
        else:
            H.batches += 1
            if H.batches % 3 == 0: return self.send(429, {"error": {"code": 429, "status": "RESOURCE_EXHAUSTED"}})
            items = json.loads(re.search(r"to process:\n(.*)", prompt, re.S)[1])
            out = [{"id": i["id"], "simplified": "সে মারা গেছে, তাই না? (" + i["id"] + ")",
                    "explanation": "'Kick the bucket' একটি ইংরেজি বাগধারা, মানে মারা যাওয়া। কথাটা হালকা বা রসিক সুরে বলা হয়, তাই শোকের সময় বললে অভদ্র শোনায়।"} for i in items]
        self.send(200, {"candidates": [{"content": {"parts": [{"text": json.dumps(out, ensure_ascii=False)}]}}]})

os.chdir(sys.argv[2])
http.server.ThreadingHTTPServer(("0.0.0.0", int(sys.argv[1])), H).serve_forever()
