"""The parts of ntfy.sh the app uses (publish a file or text, SSE with since, fetch the file), plus docs/ as the phone's page."""
import http.server, json, queue, threading, time, urllib.parse
from pathlib import Path

DOCS = Path(__file__).resolve().parent / "../../docs"

def serve(port=0):
    topics, files, lock = {}, {}, threading.Lock()
    class H(http.server.BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        def log_message(self, *a): pass
        def out(self, code, body, kind="application/json"):
            self.send_response(code); self.send_header("Content-Type", kind); self.send_header("Content-Length", str(len(body))); self.send_header("Access-Control-Allow-Origin", "*"); self.end_headers(); self.wfile.write(body)
        def do_OPTIONS(self):
            self.send_response(200); [self.send_header("Access-Control-Allow-" + k, v) for k, v in (("Origin", "*"), ("Methods", "GET, PUT, POST, PATCH, DELETE"), ("Headers", "*"))]; self.send_header("Content-Length", "0"); self.end_headers()
        def do_PUT(self):
            u = urllib.parse.urlparse(self.path); name = urllib.parse.parse_qs(u.query).get("filename", [None])[0]; b = self.rfile.read(int(self.headers.get("Content-Length", 0))); t = u.path.strip("/")
            with lock:
                x = topics.setdefault(t, {"old": [], "live": []}); i = "m%d" % (len(files) + sum(len(v["old"]) for v in topics.values()) + 1); m = {"id": i, "time": int(time.time()), "event": "message", "topic": t}
                if name: files[i] = b; m.update(message="You received a file: " + name, attachment={"name": name, "size": len(b), "url": f"http://127.0.0.1:{srv.server_port}/file/{i}.srt"})
                else: m["message"] = b.decode()
                x["old"].append(m); [q.put(m) for q in x["live"]]
            self.out(200, json.dumps(m).encode())
        do_POST = do_PUT
        def do_GET(self):
            u = urllib.parse.urlparse(self.path); p = u.path.strip("/")
            if p == "": self.out(200, (DOCS / "index.html").read_bytes(), "text/html; charset=utf-8"); return
            if p.startswith("file/"): b = files.get(p[5:].split(".")[0]); self.out(200 if b is not None else 404, b or b"", "text/plain"); return
            if not p.endswith("/sse"): self.out(404, b""); return
            t = p[:-4]; q = queue.Queue()
            with lock: x = topics.setdefault(t, {"old": [], "live": []}); old = list(x["old"]) if "since=" in u.query else []; x["live"].append(q)
            self.send_response(200); self.send_header("Content-Type", "text/event-stream"); self.send_header("Access-Control-Allow-Origin", "*"); self.send_header("Connection", "close"); self.end_headers(); self.close_connection = True
            try:
                self.wfile.write(b"event: open\ndata: " + json.dumps({"event": "open", "time": int(time.time())}).encode() + b"\n\n"); self.wfile.flush()
                while True:
                    m = old.pop(0) if old else None
                    if not m:
                        try: m = q.get(timeout=5)
                        except queue.Empty: self.wfile.write(b"event: keepalive\ndata: {}\n\n"); self.wfile.flush(); continue
                    self.wfile.write(b"id: " + m["id"].encode() + b"\ndata: " + json.dumps(m).encode() + b"\n\n"); self.wfile.flush()
            except OSError: pass
            finally:
                with lock: x["live"].remove(q)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), H); srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv.server_port, topics
