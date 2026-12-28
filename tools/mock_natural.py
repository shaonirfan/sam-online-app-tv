#!/usr/bin/env python3
"""Stands in for naturalbd.com in the tests: mock_natural.py PORT VIDEO.mp4
Everything under /api needs the pass; links only come to someone signed in. POST /approve plays the person entering the code."""
import http.server, json, re, sys, time, urllib.parse
PORT, VIDEO = int(sys.argv[1]), open(sys.argv[2], "rb").read()
TS = [open(f, "rb").read() for f in sys.argv[3:]]  # two-second pieces for the TV channels
T0 = time.time()
def iso(d): return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + d))
def channel(name, title, group, **k): return dict({"stream_name": name, "display_title": title, "resolution": "640x360", "health_state": "healthy", "logo": {"url": "/logo.svg"}, "group_id": 1, "group_name": group}, **k)
CHANNELS = [channel("OneHD", "One Sports", "Sports", live_sport=True, now={"title": "LIVE - Test Match; day 2", "start": iso(-1800), "stop": iso(1800)}, next={"title": "News Hour", "start": iso(1800), "stop": iso(5400)}), channel("Two", "Channel Two", "Bangla"), channel("Closed", "Closed TV", "Bangla", health_state="offline"), channel("Three", "Three News", "News"), channel("Air", "Off Air", "News")]
S = {"token": 0, "dead": [], "web": False, "approved": False, "passes": 0, "lock": False, "log": []}
def item(i, kind, title, year, **k): return dict({"id": i, "media_type": kind, "tmdb_id": 9000 + i, "title": title, "original_title": title, "year": year, "poster_url": "", "genres": ["Drama"], "languages": ["English"], "updated_at": "2026-12-28T09:00:00+06:00"}, **k)
MOVIES = [item(1, "movie", "Hevc Film", 2024), item(2, "movie", "Part 2: The Test/Return", 2025)] + [item(100 + n, "movie", f"Natural Title {n}", 2000 + n % 25) for n in range(150)]
SERIES = [item(3, "series", "Natural Show", 2021), item(4, "series", "Some Show", 2020)]
SUB = "1\n00:00:00,000 --> 00:00:04,000\nHe kicked the bucket, didn't he?\n\n2\n00:00:04,500 --> 00:00:11,000\nThat was a close call.\n"
LONG = SUB + "".join(f"\n{i + 3}\n{(12 + i * 4) // 3600:02d}:{(12 + i * 4) // 60 % 60:02d}:{(12 + i * 4) % 60:02d},000 --> {(15 + i * 4) // 3600:02d}:{(15 + i * 4) // 60 % 60:02d}:{(15 + i * 4) % 60:02d},000\nএটা একটা সাধারণ সাবটাইটেল লাইন {i}\nআরেকটা সারি\n" for i in range(1800))
def links(name, season=None, episode=None, signed=True):
    out = []
    for n, (src, q) in enumerate((("broken", "1080p"), ("ebox", "1080p"), ("ICC FTP", "720p"))):
        v = f"/vod/movie/{src.replace(' ', '')}-{name}.mp4"
        out.append({"source": src, "source_label": f"Server - {n + 1}", "title": name, "quality": q, "url": "", "direct_playback_url": v if signed else "", "playback_url": f"/vod/movie/stream-{name}.mp4" if signed and src == "broken" and name == "m100" else "", "media": {"container": "mp4"},
                    "subtitles": [{"label": "English", "language": "en", "url": f"/subs/{name}" if signed else ""}, {"label": "Bangla (auto-translated)", "language": "bn", "url": f"/subs/{name}" if signed else ""}] + [{"label": f"Bangla {k}", "language": "bn", "url": f"/subs/{k}{name}" if signed else ""} for k in range(6)]})
        if season: out[-1].update(season=season, episode=episode)
    return out
class H(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass
    def out(self, code, body, kind="application/json", **h):
        b = body if isinstance(body, bytes) else (body if isinstance(body, str) else json.dumps(body)).encode()
        self.send_response(code); self.send_header("Content-Type", kind); self.send_header("Content-Length", str(len(b)))
        for k, v in h.items(): self.send_header(k.replace("_", "-"), v)
        self.end_headers(); self.wfile.write(b)
    def cookies(self): return dict(x.strip().split("=", 1) for x in (self.headers.get("Cookie") or "").split(";") if "=" in x)
    def do_POST(self): self.do_GET(self.rfile.read(int(self.headers.get("Content-Length") or 0)))
    def do_GET(self, body=None):
        u = urllib.parse.urlparse(self.path); q = dict(urllib.parse.parse_qsl(u.query)); p = u.path; S["log"].append(self.command + " " + self.path)
        if p == "/pass": S["passes"] += 1; return self.out(200, {"pass": f"p{S['passes']}", "asn": 1})
        if p == "/approve": S["approved"] = True; return self.out(200, {})
        if p == "/state": return self.out(200, S)
        if p == "/expire": S["dead"] = list(range(S["token"] + 1)); return self.out(200, {})  # every link given so far runs out
        if p == "/short": S["life"] = 68; return self.out(200, {})  # links that are nearly used up
        if p == "/logo.svg": return self.out(200, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path fill="#c33" d="M0 0h10v10H0z"/></svg>', "image/svg+xml")
        if p.startswith("/livetv/hls/"):
            if int(q.get("vt", 0)) in S["dead"]: return self.out(403, "expired", "text/plain")
            if p.endswith("index.m3u8"): return self.out(200, f"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=900000\n{p.replace('index', 'mono')}?vt={q['vt']}\n", "application/vnd.apple.mpegurl")
            if p.endswith("mono.m3u8"):
                n = int((time.time() - T0) / 2) + 4
                return self.out(200, f"#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:{n - 4}\n" + "".join(f"#EXT-X-DISCONTINUITY\n#EXTINF:2.0,\n{p.replace('mono.m3u8', str(i))}.ts?vt={q['vt']}\n" for i in range(n - 4, n)), "application/vnd.apple.mpegurl")
            return self.out(200, TS[int(re.search(r"(\d+)\.ts", p)[1]) % len(TS)], "video/MP2T")
        if p.startswith("/vod/"):
            if "/broken-" in p: return self.out(404, "gone", "text/plain")
            m = re.match(r"bytes=(\d+)-(\d*)", self.headers.get("Range") or ""); a = int(m[1]) if m else 0; z = min(int(m[2] or len(VIDEO) - 1), len(VIDEO) - 1) if m else len(VIDEO) - 1
            return self.out(206 if m else 200, VIDEO[a:z + 1], "video/mp4", Accept_Ranges="bytes", **({"Content_Range": f"bytes {a}-{z}/{len(VIDEO)}"} if m else {}))
        c = self.cookies(); signed = c.get("session") == "good"
        if c.get("net_pass") != f"p{S['passes']}": return self.out(403, {"error": "network_not_allowed", "reason": "no_pass"})
        if p.startswith("/subs/"): return self.out(200 if signed else 401, LONG if signed else "{}", "text/plain")
        if p == "/api/v1/catalog/facets": return self.out(200, {"years": [2025, 2024], "genres": ["Drama", "Comedy"], "languages": ["ar", "English"]})
        if p == "/api/v1/catalog/browse":
            l = [i for i in (MOVIES if q["type"] == "movie" else SERIES) if q.get("q", "").lower() in i["title"].lower() and (not q.get("year") or str(i["year"]) == q["year"])]
            o, n = int(q.get("offset", 0)), min(60, int(q.get("limit", 20))); return self.out(200, {"items": l[o:o + n], "count": len(l), "offset": o, "limit": n})
        m = re.match(r"/api/v1/catalog/play/(movie|series)/(\d+)$", p)
        if m:
            i = [x for x in MOVIES + SERIES if x["id"] == int(m[2])]
            if not i: return self.out(404, {"error": "not found"})
            if m[1] == "movie": return self.out(200, {"item": i[0], "streams": links("m" + m[2], signed=signed)})
            return self.out(200, {"item": i[0], "seasons": [{"season": s, "episodes": [{"season": s, "episode": e, "title": "x", "streams": links(f"s{m[2]}-{s}-{e}", s, e, signed)} for e in (1, 2, 3)]} for s in (1, 2)]})
        if p == "/api/v1/livetv/channels": return self.out(200, {"channels": CHANNELS, "count": len(CHANNELS)})
        m = re.match(r"/api/v1/livetv/play/(\w+)$", p)
        if m:
            if self.command != "POST": return self.out(405, {"error": "method"})
            if not signed: return self.out(401, {"error": "unauthorized"})
            if m[1] == "Air": return self.out(409, {"error": "unavailable"})
            S["token"] += 1; return self.out(200, {"playlist_url": f"/livetv/hls/{m[1]}/index.m3u8?vt={S['token']}", "stream_name": m[1], "expires_at": iso(S.get("life", 3600))})
        j = json.loads(body) if body else {}
        if p == "/api/streams/movie" and set(j) == {"title", "year", "catalog_item_id", "refresh"}: return self.out(200, {"streams": links("m%d" % j["catalog_item_id"], signed=signed)})
        if p == "/api/streams/episode" and set(j) == {"title", "year", "catalog_item_id", "refresh", "season", "episode"}: return self.out(200, {"streams": links("s%d-%d-%d" % (j["catalog_item_id"], j["season"], j["episode"]), signed=signed)})
        if p == "/api/v1/auth/me": return self.out(200, {"user": {"display_name": "Test Person"}}) if signed else self.out(401, {"error": "unauthorized"})
        if p == "/api/v1/auth/logout": S["approved"] = False; return self.out(200, {"ok": True}, Set_Cookie="session=; Path=/; Max-Age=0")
        if p == "/api/v1/auth/device/start": S["web"] = j.get("web") is True; return self.out(200, {"code": "482913", "poll_id": "poll", "expires_in": 600, "interval": 3, "link_path": "/link"})
        if p == "/api/v1/auth/device/poll": return (self.out(200, {"status": "ok"}, Set_Cookie="session=good; Path=/; Max-Age=86400; HttpOnly; SameSite=Lax") if S["web"] else self.out(200, {"token": "for-apps"})) if S["approved"] else self.out(202, {"status": "waiting"})
        self.out(400, {"error": "invalid JSON request"})
http.server.ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
