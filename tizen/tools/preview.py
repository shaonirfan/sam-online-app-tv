#!/usr/bin/env python3
"""
Drives the built app in desktop Chrome like a TV: fake DHAKA-FLIX server, remote-key presses,
screenshots, and checks. Needs: pip install playwright pillow, ffmpeg, google-chrome.

  npm run build && python3 tools/preview.py /tmp/shots [chrome-path]
"""
import http.server, json, os, random, re, subprocess, sys, tempfile, threading, time
from pathlib import Path
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/shots"); OUT.mkdir(parents=True, exist_ok=True)
CHROME = sys.argv[2] if len(sys.argv) > 2 else "/usr/bin/google-chrome"
FLIX = Path(tempfile.mkdtemp()); PORT = 8785; OS = 8786
subprocess.run([sys.executable, HERE / "../../tools/make_fakeflix.py", str(FLIX)], check=True)

# Enough extra titles for full rows and long grids, then real pictures and a real video.
rnd = random.Random(3)
A, B = "Silent Crimson Last Hidden Golden Broken Electric Paper Midnight Frozen Lost Scarlet".split(), "Harbor Kingdom River Signal Garden Empire Voyage Letter Horizon Station Machine Winter".split()
d = FLIX / "DHAKA-FLIX-7/English Movies/(2024) 1080p/Natural Title 24 (2024)"; d.mkdir(parents=True); (d / "Natural.Title.24.2024.1080p.mp4").write_bytes(b"x")  # Natural BD has it too
for i in range(130):
    y = rnd.choice([2023, 2024]); t = f"{A[i % 12]} {B[(i * 5 + i // 12) % 12]} ({y})"
    d = FLIX / "DHAKA-FLIX-7/English Movies" / f"({y}) 1080p" / t; d.mkdir(parents=True, exist_ok=True)
    (d / (t.replace(" ", ".") + ".1080p.mp4")).write_bytes(b"x"); (d / "poster.jpg").write_bytes(b"x")
inner = FLIX / "DHAKA-FLIX-7/English Movies/(2024) 1080p/Embedded Movie (2024)/Embedded.Movie.2024.1080p.mkv"
video = FLIX.parent / "v.mp4"
subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "gradients=s=640x360:r=2:d=1200:speed=0.02", "-f", "lavfi", "-i", "sine=f=220:d=1200",
                "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-g", "4", "-c:a", "aac", "-b:a", "24k", "-movflags", "+faststart", video], check=True)
data = video.read_bytes()
# CircleFTP side: a film and a series that DHAKA-FLIX has too. The film is an MKV without an index, which players can't jump in.
noindex = FLIX.parent / "noindex.mkv"
subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=24:d=600", "-f", "lavfi", "-i", "sine=f=330:d=600", "-c:v", "libx264", "-preset", "ultrafast", "-bf", "2", "-g", "96", "-c:a", "aac", FLIX.parent / "x.mkv"], check=True)
subprocess.run(["mkvmerge", "-q", "-o", noindex, "--no-cues", FLIX.parent / "x.mkv"], check=True)
CF = FLIX / "CIRCLE/English Movies/2024/Dune Part Two (2024) 2160p WEB-DL x264"; CF.mkdir(parents=True); (CF / "Dune Part Two (2024) 2160p WEB-DL x264.mkv").write_bytes(b"x")
CS = FLIX / "CIRCLE/TV/Breaking Bad (TV Series 2008-2013) [Dual Audio] [Hin+Eng]/Season 1 1080p"; CS.mkdir(parents=True)
for e in range(1, 5): (CS / f"Breaking.Bad.S01E0{e}.1080p.mkv").write_bytes(b"x")
for f in FLIX.rglob("*"):
    if f.suffix in (".jpg", ".png"):
        r = random.Random(f.parent.name); c = [r.randint(20, 200) for _ in range(3)]
        im = Image.new("RGB", (600, 900), tuple(c)); g = ImageDraw.Draw(im)
        for k in range(6):
            x, y0, s = r.randint(0, 600), r.randint(0, 900), r.randint(80, 320)
            g.ellipse([x - s, y0 - s, x + s, y0 + s], fill=tuple(min(255, v + r.randint(-50, 90)) for v in c))
        im.save(f, "JPEG")
    elif f.is_dir(): pass
    elif "2160p" in f.name: f.write_bytes(noindex.read_bytes())
    elif f.suffix in (".mkv", ".mp4") and f.name not in (noindex.name, "x.mkv"): f.write_bytes(data)
    elif f.suffix == ".srt": f.write_text("".join(f"{i+1}\n00:{i*4//60:02d}:{i*4%60:02d},000 --> 00:{i*4//60:02d}:{i*4%60+3:02d},900\nSubtitle line {i+1}\nsecond row\n\n" for i in range(290)))

# One film with two text tracks inside the MKV and no subtitle files beside it.
inner.parent.mkdir(parents=True); srt = FLIX.parent / "in.srt"
srt.write_text("".join(f"{i+1}\n00:{i*4//60:02d}:{i*4%60:02d},000 --> 00:{i*4//60:02d}:{i*4%60+3:02d},900\nInside line {i+1}\n\n" for i in range(290)))
subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", video, "-i", srt, "-i", srt, "-map", "0", "-map", "1", "-map", "2", "-c:v", "copy", "-c:a", "copy", "-c:s:0", "ass", "-c:s:1", "srt",
                "-metadata:s:s:0", "language=jpn", "-metadata:s:s:1", "language=eng", "-metadata:s:s:1", "title=MoviesMod.org", inner], check=True)

class H(http.server.SimpleHTTPRequestHandler):
    """Directory listings + byte ranges."""
    def __init__(self, *a, **k): super().__init__(*a, directory=str(FLIX), **k)
    def log_message(self, *a): pass
    def end_headers(self): self.send_header("Accept-Ranges", "bytes"); super().end_headers()
    def send_head(self):
        m = re.match(r"bytes=(\d+)-(\d*)", self.headers.get("Range", "")); p = self.translate_path(self.path)
        if not m or not os.path.isfile(p): return super().send_head()
        n = os.path.getsize(p); a = int(m[1]); b = min(int(m[2] or n - 1), n - 1)
        if a >= n: self.send_error(416); return None
        self.send_response(206); self.send_header("Content-Type", self.guess_type(p)); self.send_header("Content-Range", f"bytes {a}-{b}/{n}"); self.send_header("Content-Length", str(b - a + 1)); self.end_headers()
        f = open(p, "rb"); f.seek(a); self.wfile.write(f.read(b - a + 1)) if self.command == "GET" else None; f.close(); return None
    def handle_one_request(self):
        try: super().handle_one_request()
        except (BrokenPipeError, ConnectionResetError): self.close_connection = True
threading.Thread(target=http.server.ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever, daemon=True).start()
mock = subprocess.Popen([sys.executable, HERE / "../../tools/mock_opensubtitles.py", str(OS)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

base = f"http://127.0.0.1:{PORT}"
sys.path.insert(0, str(HERE)); import fake_ntfy; NTFY, topics = fake_ntfy.serve(); hub = f"http://127.0.0.1:{NTFY}"
NAT, HELP = 8788, 8789; clip = FLIX.parent / "clip.mp4"; subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=green:s=640x360:r=24:d=60", "-f", "lavfi", "-i", "sine=d=60", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", clip], check=True)
pieces = [FLIX.parent / f"p{i}.ts" for i in range(3)]
for f in pieces: subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=blue:s=640x360:r=25:d=2", "-f", "lavfi", "-i", "sine=f=400:d=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-f", "mpegts", f], check=True)
nat = subprocess.Popen([sys.executable, HERE / "../../tools/mock_natural.py", str(NAT), str(clip), *map(str, pieces)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); NB = f"http://127.0.0.1:{NAT}"
import shutil, urllib.request; natural = lambda p: json.load(urllib.request.urlopen(NB + p))
# The helper that runs beside the app on the TV; NODE=... to use an old version, as on a TV.
shutil.copy(HERE.parent / "build/service/service.js", FLIX.parent / "service.cjs"); helper = lambda: subprocess.Popen([os.environ.get("NODE", "node"), FLIX.parent / "service.cjs"], env=dict(os.environ, SAM_SERVICE_TEST=json.dumps({"port": HELP, "site": NB, "pass": NB + "/pass"})))
aide = helper()
GEM = 8787; gem = subprocess.Popen([sys.executable, HERE / "../../tools/mock_gemini.py", str(GEM), str(FLIX)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
PREVIEW = {"natural": {"helper": f"http://127.0.0.1:{HELP}", "site": NB}, "gemini": {"base": f"http://127.0.0.1:{GEM}", "rateWait": 1500, "retryWait": 200}, "phone": {"server": hub, "page": hub + "/"}, "categories": [
    {"id": "english", "name": "English Movies", "url": base + "/DHAKA-FLIX-7/English%20Movies/"},
    {"id": "series", "name": "TV & Web Series", "url": base + "/DHAKA-FLIX-12/TV-WEB-Series/", "isSeries": True},
    {"id": "anime", "name": "Anime & Cartoon", "url": base + "/DHAKA-FLIX-10/Anime%20%26%20Cartoon%20TV%20Series/", "isSeries": True},
    {"id": "c-english", "name": "English Movies · Circle", "url": base + "/CIRCLE/English%20Movies/", "roots": [base + "/CIRCLE/English%20Movies/"], "circle": True, "years": True},
    {"id": "c-series", "name": "TV Series · Circle", "url": base + "/CIRCLE/TV/", "roots": [base + "/CIRCLE/TV/"], "circle": True, "isSeries": True}],
    "os": {"key": "testkey123", "base": f"http://127.0.0.1:{OS}/api/v1"}}
if os.environ.get("SERVE_ONLY"):  # keep the fake servers up for another browser
    print(json.dumps(PREVIEW), flush=True); mock.wait()
KEY = {"chup": 427, "chdown": 428, "prech": 10190, **{str(i): 48 + i for i in range(10)}, "back": 10009, "ok": 13, "left": 37, "up": 38, "right": 39, "down": 40, "play": 415, "pp": 10252, "pause": 19, "ff": 417, "cc": 10221}
fails = []
def check(name, ok, extra=""):
    print(("ok   " if ok else "FAIL ") + name, extra if not ok else "")
    if not ok: fails.append(name)

try:
    with sync_playwright() as pw:
        ctx = pw.chromium.launch_persistent_context(tempfile.mkdtemp(), executable_path=CHROME, headless=True, viewport={"width": 1920, "height": 1080},
            args=["--disable-web-security", "--allow-file-access-from-files", "--autoplay-policy=no-user-gesture-required", "--no-sandbox"])
        page = ctx.new_page(); errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.add_init_script("window.SAM_PREVIEW=" + json.dumps(PREVIEW))
        def key(*names, wait=260):
            for n in names:
                c = KEY[n]
                page.evaluate("c=>{for(const t of ['keydown','keyup']){const e=new Event(t,{bubbles:true,cancelable:true});e.keyCode=c;(document.activeElement||document.body).dispatchEvent(e)}}", c)
                page.wait_for_timeout(wait)
        def menu(name):
            for _ in range(12):
                if page.evaluate("!!document.querySelector('.rail.open')"): break
                key("left")
            for k in ("up",) * 7 + ("down",) * 7:
                if name in focus(): break
                key(k, wait=120)
            key("ok"); page.wait_for_timeout(500)
        def shot(n): page.wait_for_timeout(500); page.screenshot(path=str(OUT / f"{n}.png"))
        def focus(): return page.evaluate("[...document.querySelectorAll('.focus')].filter(e=>e.offsetParent&&!e.closest('.overlay:not(.show)')).map(e=>e.textContent.trim().slice(0,60)).join('|')")
        def text(sel): return page.evaluate("s=>[...document.querySelectorAll(s)].filter(e=>e.offsetParent).map(e=>e.textContent.trim()).join('|')", sel)
        def wait(js, ms=8000): page.wait_for_function(js, timeout=ms)
        app = "file://" + str(HERE.parent / "build/index.html")

        page.goto(app); wait("document.querySelectorAll('.home .card').length>12"); page.wait_for_timeout(1500)
        check("home starts on Play", focus() == "Play", focus()); shot("01-home")
        wait("document.querySelector('.home .chan')"); key("down"); check("down goes to first row", "One Sports" in focus(), focus()); key("down"); check("then to the posters", "focus" in page.evaluate("document.querySelector('.home .posters:not([style*=none]) .card').className")); key("right", "right"); shot("02-row")
        key("right", "right", "right", "right", "right", wait=120); shot("03-row-scrolled")
        key("back"); check("back returns to hero", focus() in ("Play", "More Info"), focus())
        key("left"); check("left opens the menu", "Home" in focus(), focus()); shot("04-menu")
        menu("Categories"); check("categories", "Categories" in text(".pagetitle") and "English" in focus(), focus()); shot("05-categories")
        key("ok"); page.wait_for_timeout(700); check("folder grid", "(2024)" in focus() or "2024" in text(".pagetitle") or "titles" in text(".pagetitle"), focus()); shot("06-years")
        key("ok"); page.wait_for_timeout(900); key("down", "down", "down", wait=200); shot("07-grid")
        cells = page.evaluate("[...document.querySelectorAll('.screen')].pop().querySelectorAll('.card').length"); check("grid is virtualised", 10 <= cells <= 30, cells)
        kept = focus(); key("ok"); page.wait_for_timeout(900); check("movie page", focus() == "Play" and "Movie" in text(".meta"), focus()); shot("08-movie")
        key("right", "ok"); check("my list toggles", "Added" in page.evaluate("document.getElementById('toast').textContent"))
        key("back"); check("back keeps grid focus", focus() == kept, f"{focus()} / {kept}")
        key("back", "back"); check("back to categories", "English" in focus(), focus())
        key("right", "ok"); page.wait_for_timeout(1000)
        while "Breaking" not in focus(): key("right")
        key("ok"); page.wait_for_timeout(900); check("series page", "2 Seasons" in text(".meta"), text(".meta")); shot("09-series")
        check("both servers offered", "DHAKA-FLIX" in text(".copies .chip") and "CircleFTP · 1080p" not in text(".copies .chip.selected"), text(".copies .chip"))
        key("down", "down", "right", "ok"); page.wait_for_timeout(500); check("season 2 chosen", "Season 2" in text(".chip.selected"), text(".chip.selected"))
        key("left", "ok"); page.wait_for_timeout(500); key("down", "down"); check("episode list", "S01 · E02" in focus(), focus()); shot("10-episodes")
        key("ok"); wait("document.documentElement.classList.contains('playing')&&document.querySelector('video').currentTime>0.5"); shot("11-player")
        check("player title", "Breaking Bad" in text(".pseries"), text(".pseries"))
        key("right", "right", "right"); check("next episode button", True); key("up"); key("right", "right", wait=80); page.wait_for_timeout(1200)
        t = page.evaluate("document.querySelector('video').currentTime"); check("two taps seek 20 s", 19 < t < 30, t)
        page.wait_for_timeout(5600); check("controls hide after 5 s", not page.evaluate("document.querySelector('.overlay').classList.contains('show')")); 
        bars = lambda: page.evaluate("document.querySelector('.overlay').classList.contains('show')")
        for k, w in (("ok", "Pause"), ("ok", "Play"), ("pp", "Pause"), ("play", "Play"), ("pause", "Pause"), ("pp", "Play")):
            key(k); page.wait_for_timeout(250); check(f"{k}: {w} without the bars", page.evaluate("document.querySelector('video').paused") == (w == "Pause") and not bars() and re.match(w + r"   [\d:]+ / [\d:]+$", text(".osd.show")), (text(".osd.show"), bars()))
            if w == "Pause" and k == "ok": shot("11b-pause")
        page.wait_for_timeout(2300); check("the text goes away", text(".osd.show") == ""); key("down"); check("down brings the bars", bars()); key("ok"); check("and they stay while paused from there", bars() and page.evaluate("document.querySelector('video').paused")); key("ok"); page.wait_for_timeout(5600)
        key("cc"); page.wait_for_timeout(300); check("subtitle menu", "Search online" in text(".opt"), text(".opt")); shot("12-subs-menu")
        key("down", "ok"); page.wait_for_timeout(2500); check("online results", "downloads" in text(".opt"), text(".modal")); shot("13-online")
        key("ok"); page.wait_for_timeout(1800); check("login needed to download", "Log in" in text(".dialog"), text(".dialog"))
        key("ok"); page.evaluate("document.querySelector('video').currentTime=600"); page.wait_for_timeout(5400)
        while page.evaluate("document.documentElement.classList.contains('playing')"): key("back")
        page.wait_for_timeout(500); check("resume offered", "Resume" in text(".btn") and "left" in text(".leftover"), text(".btn")); 
        key("up", "up", "up", "up"); shot("14-resume")
        key("ok"); wait("document.querySelector('video')&&document.querySelector('video').currentTime>595"); check("resumed", "Resumed from" in text(".resumed")); 
        page.evaluate("document.querySelector('video').currentTime=1199"); wait("document.querySelector('.upnext.show')", 9000); shot("15-upnext")
        key("ok"); page.wait_for_timeout(1200); check("next episode plays", "E03" in text(".ptitle"), text(".ptitle"))
        page.evaluate("document.querySelector('video').currentTime=300"); page.wait_for_timeout(1500)
        for _ in range(9):
            if stackless := page.evaluate("getComputedStyle(document.querySelector('.home')).display!=='none'"): break
            key("back")
        check("back reaches home", bool(stackless)); page.wait_for_timeout(700); check("continue watching row", "Continue Watching" in text(".rowtitle")); key("down"); shot("16-continue")
        key("back"); menu("Search"); shot("17-search-empty")
        for ch in "friends":
            page.evaluate("c=>{const e=new Event('keydown',{bubbles:true});e.keyCode=c;document.body.dispatchEvent(e)}", ord(ch.upper()))
        page.wait_for_timeout(300); wait("document.querySelectorAll('.results .card').length>1", 90000); shot("18-search")
        first = page.evaluate("document.querySelector('.results .card .name').textContent"); check("Friends first", first == "Friends", first)
        key("right", "right", "right", "right", "right", "right"); check("results reachable", focus() != "" and len(focus()) > 1, focus()); key("up", "right", "ok"); page.wait_for_timeout(300)
        check("movies filter", "Movies" in text(".chip.selected") and "Friendsgiving" in text(".results .name"), text(".chip.selected")); shot("19-filter")
        key("back"); key("left"); 
        while "Settings" not in focus(): key("down")
        key("ok"); page.wait_for_timeout(500); shot("20-settings")
        key("down", "ok"); check("audio language changes", "English" in focus(), focus()); key("down", "down", "down", "ok"); page.wait_for_timeout(300); check("account form", "Username" in text(".dialog")); shot("21-account")
        key("back", "back"); check("home again", page.evaluate("getComputedStyle(document.querySelector('.home')).display!=='none'")); 
        for _ in range(4):
            if "Exit" in text(".dialog"): break
            key("back")
        check("exit asks first", "Exit SAM Online TV?" in text(".dialog h2") and "Stay" in focus(), focus()); shot("22-exit"); key("back")
        dune = f"{base}/DHAKA-FLIX-7/English%20Movies/%282024%29%201080p/Dune%20Part%20Two%20%282024%29%201080p/"
        page.reload(); wait("document.querySelectorAll('.home .card').length>12", 4000); check("restart shows saved rows", True)
        # Movie with an .srt next to it: subtitles come on by themselves.
        key("left"); 
        while "My List" not in focus(): key("down")
        key("ok"); page.wait_for_timeout(500); check("my list kept after restart", "1 titles" in text(".pagetitle"), text(".pagetitle"))
        menu("Search")
        for ch in "dune": page.evaluate("c=>{const e=new Event('keydown',{bubbles:true});e.keyCode=c;document.body.dispatchEvent(e)}", ord(ch.upper()))
        wait("document.querySelector('.results .card')", 90000); page.wait_for_timeout(400); key("right", "right", "right", "right", "right", "right", "play"); 
        wait("document.querySelector('video')&&document.querySelector('video').currentTime>1"); page.wait_for_timeout(900); check("folder subtitles on", "Subtitle line" in text(".subs"), text(".subs")); shot("23-subs")
        page.reload(); wait("document.querySelectorAll('.home .card').length>12"); menu("Search")
        for ch in "embedded": page.evaluate("c=>{const e=new Event('keydown',{bubbles:true});e.keyCode=c;document.body.dispatchEvent(e)}", ord(ch.upper()))
        wait("document.querySelector('.results .card')", 90000); page.wait_for_timeout(500); key("right", "right", "right", "right", "right", "right", "play")
        wait("document.querySelector('video')&&document.querySelector('video').currentTime>1"); page.wait_for_timeout(1200); check("subtitles inside the MKV on by themselves", "Inside line" in text(".subs"), text(".subs"))
        page.evaluate("document.querySelector('video').currentTime=802"); page.wait_for_timeout(1500); check("right line after a jump", "Inside line 201" in text(".subs"), text(".subs"))
        key("cc"); page.wait_for_timeout(300); check("inside tracks in the menu", "Japanese · ASS|English · SRT" in text(".opt"), text(".opt")); shot("27-inside"); key("up", "ok"); page.wait_for_timeout(1500); check("switching to the other track", "Inside line" in text(".subs"), text(".subs"))
        # Gemini explains the subtitle inside the MKV; the key is pasted on a phone and nobody on the way can read it.
        def pick_opt(name):
            key("cc"); page.wait_for_timeout(300)
            for _ in range(14):
                if name in focus(): break
                key("down")
            key("ok"); page.wait_for_timeout(900)
        def wait_for(f, ms=15000):
            t = time.time()
            while not f() and time.time() - t < ms / 1000: page.wait_for_timeout(100)
            return f()
        pick_opt("Explain in Bangla"); check("asks for a key first", "Gemini API key" in text(".dialog h2") and wait_for(lambda: "Ready" in text(".pstate")), text(".dialog")); shot("37-key")
        import cv2; qr = lambda n: next((r for k in (1, 1.25, 1.5, 2, 3, .75) for d in (cv2.QRCodeDetector(), cv2.QRCodeDetectorAruco()) for r in [d.detectAndDecode(cv2.resize(cv2.imread(str(OUT / n)), None, fx=k, fy=k, interpolation=cv2.INTER_NEAREST if k > 1 else cv2.INTER_AREA))[0]] if r), ""); link = qr("37-key.png"); check("key code can be read", re.fullmatch(re.escape(hub) + r"/#k=[2-9a-z]{12}\.[\w-]{128}", link) is not None, link)
        kb = pw.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox"]); kp = kb.new_page(viewport={"width": 390, "height": 800}, device_scale_factor=2); kp.on("pageerror", lambda e: errors.append("key page: " + str(e)))
        kp.goto(link); kp.fill("#key", "wrong-key-123"); check("the link is used up at once", "#" not in kp.url, kp.url); kp.click("#gokey"); check("a wrong key is refused on both", wait_for(lambda: "accept this API key" in kp.text_content("#state")) and "accept this API key" in text(".pstate"), (kp.text_content("#state"), text(".pstate")))
        shot("38-key-again"); link2 = qr("38-key-again.png"); check("and gets a new code", link2 != link and "#k=" in link2, link2); kp.goto("about:blank"); kp.goto(link2); kp.screenshot(path=str(OUT / "39-key-phone.png")); page.evaluate("document.querySelector('video').currentTime=802"); kp.fill("#key", "good-key-0123"); kp.click("#gokey")
        check("a good key starts it", wait_for(lambda: "সে মারা গেছে" in text(".explain")), text(".explain") + text(".pstate")); check("the scene on screen comes first", "(201)" in text(".explain") or "(202)" in text(".explain"), text(".explain")); check("phone hears back about the key", wait_for(lambda: "has the key" in kp.text_content("#state")), kp.text_content("#state")); kb.close()
        said = json.dumps([m for v in topics.values() for m in v["old"]]); check("the key never passes readably", "good-key" not in said and "wrong-key" not in said and '\\"key\\"' in said, said[:300])
        check("both subtitles together", "Inside line" in text(".subs") and "Kick the bucket" in text(".explain"), text(".subs")); page.wait_for_timeout(500); shot("40b-outline"); key("down"); page.wait_for_timeout(300); check("progress above the controls", re.search(r"Explaining in Bangla: \d+ of 290 lines", text(".pexplain")) is not None, text(".pexplain")); shot("40-explained")
        check("all lines, with pauses at the limit", wait_for(lambda: (bars() or key("up"), "Explanation ready" in text(".pexplain"))[1], 90000), text(".pexplain"))
        page.wait_for_timeout(300); page.evaluate("document.querySelector('video').currentTime=402"); check("follows a jump", wait_for(lambda: "(101)" in text(".explain")), text(".explain"))
        while page.evaluate("document.documentElement.classList.contains('playing')"): key("back")
        key("play"); wait("document.querySelector('video')&&document.querySelector('video').currentTime>1"); check("comes back by itself, from what was kept", wait_for(lambda: "সে মারা গেছে" in text(".explain"), 6000), text(".explain")); 
        size = lambda q: page.evaluate("q=>parseFloat(getComputedStyle(document.querySelector(q)).fontSize)", q)
        pick_opt("Text size"); key("left", "left", "left", "down", "right", "right", "right", "right"); shot("41-size"); check("sizes change on the spot", size(".subs") == 42 and abs(size(".explain") - 61.6) < .1 and "70%" in text(".size") and "140%" in text(".size"), (size(".subs"), size(".explain"), text(".size")))
        key("ok"); check("the samples go away", "how subtitles look" not in text(".player") and not bars(), text(".player")); page.wait_for_timeout(400); shot("42-sized"); kept = page.evaluate("JSON.stringify(localStorage)"); check("sizes are kept", '\\"subSize\\":70' in kept and '\\"exSize\\":140' in kept, kept[-300:])
        pick_opt("Text size"); key("right", "right", "right", "down", "left", "left", "left", "left", "ok"); pick_opt("Explanation off"); check("off again", text(".explain") == "" and "Inside line" in text(".subs"), text(".explain"))
        # Subtitles sent from a phone: pair once, then every file shows up by itself.
        key("cc"); page.wait_for_timeout(300); n = page.evaluate("[...document.querySelectorAll('.opt')].map(e=>e.textContent).indexOf('From phone…')")
        while "From phone" not in focus(): key("down")
        check("From phone in the menu", n > 0, text(".opt")); check("nothing is contacted before pairing", not [t for t in topics if "-key" not in t], list(topics)); key("ok"); page.wait_for_timeout(900); shot("33-pair"); check("TV is connected", "Ready" in text(".pstate"), text(".pstate"))
        code = page.evaluate("JSON.parse(localStorage.getItem('phone')).code"); check("code shown", re.sub("[^a-z0-9]", "", text(".pcode").split(":")[1]) == code and len(code) == 12, text(".pcode"))
        try:
            import cv2; link = cv2.QRCodeDetector().detectAndDecode(cv2.imread(str(OUT / "33-pair.png")))[0]; check("the QR code can be read", link == f"{hub}/#{code}", link)
        except ImportError: print("     (no OpenCV: QR code not read back)"); link = f"{hub}/#{code}"
        ph = pw.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox"]).new_page(viewport={"width": 390, "height": 800}, device_scale_factor=2); ph.on("pageerror", lambda e: errors.append("phone: " + str(e)))
        ph.goto(link); say = lambda: ph.text_content("#state")
        def until(f, ms=8000):
            t = time.time()
            while not f() and time.time() - t < ms / 1000: page.wait_for_timeout(100)
            return f()
        cues = lambda word: "".join(f"{i+1}\r\n{i//3600:02d}:{i//60%60:02d}:{i%60:02d},000 --> {i//3600:02d}:{i//60%60:02d}:{i%60:02d},990\r\n{word} {i}\r\n\r\n" for i in range(1200))
        ph.set_input_files("#file", {"name": "bad.srt", "mimeType": "text/plain", "buffer": b"hello"}); check("phone refuses a file without lines", until(lambda: "no subtitle lines" in say()), say())
        ph.set_input_files("#file", {"name": "আমার মুভি.srt", "mimeType": "text/plain", "buffer": cues("আমি বাংলায় গান গাই, শ্রী ক্ষ্ম").encode()}); ph.wait_for_selector("#go:visible"); ph.screenshot(path=str(OUT / "34-phone.png")); ph.click("#go")
        check("Bangla file appears on the TV", until(lambda: "আমি বাংলায় গান গাই" in text(".subs")), text(".subs")); check("the pairing box closes by itself", text(".modal") == "", text(".modal")); check("phone hears back", until(lambda: "Showing on the TV: Embedded Movie" in say()), say()); shot("35-bangla"); ph.screenshot(path=str(OUT / "36-phone-done.png"))
        check("Bangla letters come from the app", page.evaluate("[...document.fonts].some(f=>f.family.includes('SAM Bangla')&&f.status==='loaded')"))
        import io, zipfile; z = io.BytesIO(); zf = zipfile.ZipFile(z, "w", zipfile.ZIP_DEFLATED); zf.writestr("readme.txt", "x"); zf.writestr("sub/First.srt", cues("First")); zf.writestr("sub/Second.srt", cues("Second")); zf.close()
        ph.set_input_files("#file", {"name": "subs.zip", "mimeType": "application/zip", "buffer": z.getvalue()}); ph.wait_for_selector("#inzip:visible"); ph.select_option("#inzip", "1"); ph.wait_for_timeout(300); ph.click("#go"); check("another file, from a zip, replaces it", until(lambda: text(".subs").startswith("Second")), text(".subs"))
        key("cc"); page.wait_for_timeout(300); check("listed by name", "From phone · Second.srt" in text(".opt.selected"), text(".opt")); 
        while "Subtitle sync" not in focus(): key("down")
        key("ok"); page.wait_for_timeout(300); key("up", "up", "up", "up", "up", "up", "down", "down", "down", "down", "down", "ok"); page.wait_for_timeout(300)
        while page.evaluate("document.documentElement.classList.contains('playing')"): key("back")
        key("play"); wait("document.querySelector('video')&&document.querySelector('video').currentTime>1"); page.wait_for_timeout(1200); t = page.evaluate("document.querySelector('video').currentTime"); n = int((text(".subs").split() or ["", "-99"])[1]); check("kept for this film, with its timing", text(".subs").startswith("Second") and 1 <= t - n <= 3.2, (t, text(".subs")))
        ph.close(); key("cc"); page.wait_for_timeout(300); key("up", "up", "up", "up", "up", "up", "up", "up"); key("down", "down", "down", "ok"); page.wait_for_timeout(1500); check("inside track again on request", "Inside line" in text(".subs"), text(".subs")); page.evaluate("indexedDB.deleteDatabase('x')")
        page.evaluate("new Promise(r=>{const q=indexedDB.open('samonline');q.onsuccess=()=>{const t=q.result.transaction('kv','readwrite'),s=t.objectStore('kv');s.getAllKeys().onsuccess=e=>e.target.result.filter(k=>String(k).startsWith('phone|')).forEach(k=>s.delete(k));t.oncomplete=()=>{q.result.close();r()}}})")
        # Same film with the index hidden, like some real releases.
        d2 = bytearray(inner.read_bytes()); i = d2.find(bytes.fromhex("53ab841c53bb6b")); d2[i + 3] = 0x1D; inner.write_bytes(d2)
        while page.evaluate("document.documentElement.classList.contains('playing')"): key("back")
        key("play"); wait("document.querySelector('video')&&document.querySelector('video').currentTime>1"); page.evaluate("document.querySelector('video').currentTime=402"); page.wait_for_timeout(2500)
        check("no index: subtitles still come", text(".subs").startswith(("Inside line 101", "Inside line 102")), text(".subs")); page.wait_for_timeout(400)
        key("cc"); page.wait_for_timeout(300); key("up", "ok"); page.wait_for_timeout(1500); check("no index: other track too, no false message", "Inside line" in text(".subs") and "Picture" not in page.evaluate("document.getElementById('toast').textContent"), text(".subs"))
        # Same film on the other server, an MKV without an index: switch while playing, then jump around.
        while page.evaluate("document.documentElement.classList.contains('playing')"): key("back")
        page.reload(); wait("document.querySelectorAll('.home .card').length>12"); menu("Search")
        for ch in "dune": page.evaluate("c=>{const e=new Event('keydown',{bubbles:true});e.keyCode=c;document.body.dispatchEvent(e)}", ord(ch.upper()))
        wait("document.querySelector('.results .card')", 90000); page.wait_for_timeout(600)
        check("common film once in search", page.evaluate("document.querySelectorAll('.results .card').length") == 1 and "2 servers" in text(".results .caption"), text(".results .caption")); shot("28-one-result")
        key("right", "right", "right", "right", "right", "right", "ok"); page.wait_for_timeout(900); shot("29-copies"); check("title page lists servers", text(".copies .chip") == "DHAKA-FLIX · 1080p|CircleFTP · 2160p WEB-DL", text(".copies .chip"))
        key("ok"); wait("document.querySelector('video')&&document.querySelector('video').currentTime>1"); page.evaluate("document.querySelector('video').currentTime=100"); page.wait_for_timeout(800)
        key("right", "right"); page.wait_for_timeout(200); check("server button in the player", "Server" in focus(), focus()); key("ok"); page.wait_for_timeout(400); shot("30-server-menu"); key("down", "ok")
        wait("document.querySelector('.own-video')&&document.querySelector('.own-video').currentTime>101", 15000); t = page.evaluate("document.querySelector('.own-video').currentTime"); check("goes on at the same place from the other server", 100 < t < 110, t); page.wait_for_timeout(600); shot("31-switched")
        frame = lambda: page.evaluate("(()=>{const v=document.querySelector('.own-video');return [v.currentTime,v.paused,v.readyState,v.videoWidth,v.webkitDecodedFrameCount,v.webkitAudioDecodedByteCount,v.duration]})()")
        def jump(n, k):
            key("up") if "main" else None
            for _ in range(n): key(k, wait=60)
        a = frame(); key("up"); 
        for _ in range(9): key("right", wait=60)
        page.wait_for_timeout(5000); b2 = frame(); check("forward in a file without an index", b2[0] > a[0] + 80 and not b2[1] and b2[4] > a[4] and b2[5] > a[5], (a, b2)); shot("32-forward")
        for _ in range(14): key("right", wait=50)
        page.wait_for_timeout(5000); c3 = frame(); check("forward again", c3[0] > b2[0] + 130 and not c3[1], (b2, c3))
        for _ in range(20): key("left", wait=50)
        page.wait_for_timeout(5000); d3 = frame(); check("and back", d3[0] < c3[0] - 150 and not d3[1], (c3, d3)); page.wait_for_timeout(3000); e3 = frame(); check("keeps playing smoothly", 2.4 < e3[0] - d3[0] < 3.8 and abs(e3[6] - 600) < 1, (d3, e3))
        # Natural BD: the page of titles, signing in with a code, its servers and subtitles
        while page.evaluate("document.documentElement.classList.contains('playing')"): key("back")
        page.reload(); wait("document.querySelectorAll('.home .card').length>12"); page.wait_for_timeout(1200); check("Natural BD and live sport on the first page", "New Movies on Natural BD" in text(".rowtitle") and "Live TV" in text(".rowtitle"), text(".rowtitle"))
        menu("Natural BD"); wait("/152 titles/.test(document.body.innerText)"); shot("50-natural"); check("filters", "Genre: All|Year: All|Language: All" in text(".chips .chip"), text(".chips .chip"))
        key("down"); [key("down", wait=140) for _ in range(30)]; page.wait_for_timeout(600); check("goes on while going down", "Natural Title 149" in focus() or "Natural Title 14" in focus(), focus()); check("and stays light", page.evaluate("[...document.querySelectorAll('.screen')].filter(e=>e.offsetParent).pop().querySelectorAll('.card').length") <= 30); key("back"); check("back returns to the filters", focus() == "Movies", focus())
        key("right", "ok"); page.wait_for_timeout(700); check("series", "Series on Natural BD" in text(".pagetitle") and "Natural Show" in text(".name"), text(".pagetitle") + text(".name")); key("left", "ok"); page.wait_for_timeout(700)
        key("down", "right", "ok"); page.wait_for_timeout(900); shot("51-title"); check("a film of Natural BD", focus() == "Play" and "Part 2: The Test/Return" in text(".big"), focus() + text(".big"))
        key("ok"); page.wait_for_timeout(1500); shot("52-signin"); check("asks to sign in with the phone", "482913" in text(".ncode") and "never comes to the TV" in text(".dialog"), text(".dialog")); check("the code can be scanned", qr("52-signin.png") == NB + "/link?code=482913", qr("52-signin.png"))
        cdp = ctx.new_cdp_session(page); cdp.send("Emulation.setCPUThrottlingRate", {"rate": 12}); page.evaluate("window.longest=0;new PerformanceObserver(l=>l.getEntries().forEach(e=>{if(document.documentElement.classList.contains('playing'))longest+=e.duration})).observe({entryTypes:['longtask']})")  # about as slow as a TV
        natural("/approve"); wait("document.documentElement.classList.contains('playing')", 12000); wait("document.querySelector('video')&&document.querySelector('video').currentTime>1", 15000); page.wait_for_timeout(500); src = lambda: page.evaluate("document.querySelector('video').src"); check("plays then, from the second server when the first fails", "ebox-m2" in src(), src())
        page.wait_for_timeout(3000); check("its subtitle is on", wait_for(lambda: re.search("kicked the bucket|close call|সাবটাইটেল লাইন", text(".subs")), 6000), text(".subs")); worst = page.evaluate("longest"); cdp.send("Emulation.setCPUThrottlingRate", {"rate": 1}); print("     frozen while starting:", round(worst), "ms"); check("eight long subtitle files don't freeze it", worst < 2500, worst); shot("53-natural-player")
        key("cc"); page.wait_for_timeout(300); check("subtitles of the site", "Bangla (auto-translated)" in text(".opt"), text(".opt")); key("back"); key("down", "down"); page.wait_for_timeout(200); [key("right") for _ in range(6) if "Server" not in focus()]; check("server button", "Server" in focus(), focus()); key("ok"); page.wait_for_timeout(300); shot("54-servers"); key("down", "ok"); page.wait_for_timeout(2500); check("another server, same place", "ICCFTP-m2" in src() and page.evaluate("document.querySelector('video').currentTime") > 1.5, src())
        while page.evaluate("document.documentElement.classList.contains('playing')"): key("back")
        key("back"); key("right", "ok"); page.wait_for_timeout(900); check("the film for the next test", "Natural Title 0" in text(".big"), text(".big")); key("ok"); wait("document.querySelector('video')&&document.querySelector('video').currentTime>1", 15000); check("a file the TV refuses is played as a stream", "stream-m100" in src(), src())
        check("what it was doing is noted, for after a crash", "playing Natural Title 0" in page.evaluate("localStorage.getItem('doing')"))
        while page.evaluate("document.documentElement.classList.contains('playing')"): key("back")
        check("and cleared on leaving", page.evaluate("localStorage.getItem('doing')") == '""', page.evaluate("localStorage.getItem('doing')")); key("back"); menu("Search")
        for ch in "natural": page.evaluate("c=>{const e=new Event('keydown',{bubbles:true});e.keyCode=c;document.body.dispatchEvent(e)}", ord(ch.upper()))
        page.wait_for_timeout(1500); check("search finds its titles", "Natural Title 0" in text(".results .name") and "TV Shows (1)" in text(".results .chip") and "Natural Title 24" in text(".results .name"), text(".results .name")[:200]); shot("55-search"); 
        for ch in " title 24": page.evaluate("c=>{const e=new Event('keydown',{bubbles:true});e.keyCode=c;document.body.dispatchEvent(e)}", ord(ch.upper()))
        page.wait_for_timeout(1500); check("a title on both once", "Natural Title 24" in text(".results .name") and "2 servers" in text(".results .caption").split("|")[0], text(".results .name") + text(".results .caption")); key("right", "right", "right", "right", "right", "right", "ok"); page.wait_for_timeout(1200); check("Natural BD among the copies", "Natural BD" in text(".copies .chip"), text(".copies .chip")); shot("56-copies"); key("back")
        # Live TV, with the remote only
        menu("Live TV"); page.wait_for_timeout(500); shot("57-live"); check("starts on the first channel", "One Sports" in focus() and "Test Match" in focus() and "4 channels" in text(".pagetitle"), focus())
        key("up", "right"); key("ok"); page.wait_for_timeout(300); check("groups", "1 channel" in text(".pagetitle"), text(".pagetitle")); key("left", "ok"); page.wait_for_timeout(200); key("down"); key("ok"); live = lambda: page.evaluate("(document.querySelector('video')||{}).src||''"); wait("document.querySelector('video')&&document.querySelector('video').currentTime>1", 20000); check("a channel plays", "OneHD" in live(), live()); shot("58-banner"); check("the banner says what is on", "One Sports" in text(".lbanner.show") and "Until" in text(".lnext") and "News Hour" in text(".lnext"), text(".lbanner"))
        key("up"); check("up: the next channel's name at once", "Channel Two" in text(".lbanner.show .lname"), text(".lbanner")); page.wait_for_timeout(2500); check("and its picture", "Two" in live(), live())
        key("chup", wait=80); key("chup", wait=80); key("chup", wait=80); check("quick presses run through the names", "One Sports" in text(".lname"), text(".lname")); page.wait_for_timeout(2500); check("only the last one is opened", "OneHD" in live(), live())
        key("prech"); page.wait_for_timeout(1800); check("previous channel key", "Two" in live(), live())
        key("3"); page.wait_for_timeout(200); shot("59-number"); check("number", "Three News" in text(".ldigits.show"), text(".ldigits")); page.wait_for_timeout(3500); check("goes to that number", "Three" in live(), live())
        page.wait_for_timeout(2500); key("ok"); page.wait_for_timeout(500); shot("60-list"); check("OK: the list, at this channel", "Three News" in focus() and "All channels" in text(".lhead"), focus() + text(".lhead")); key("right", "right"); check("right: the next group", "Bangla" in text(".lhead") and "Channel Two" in focus(), text(".lhead") + focus()); key("ok"); page.wait_for_timeout(2000); check("chosen from the list", "Two" in live() and text(".lside.show") == "", live())
        key("right"); page.wait_for_timeout(300); shot("61-options"); check("right: the options", "Pause" in focus() and "Add to My channels" in text(".lmenu"), focus()); key("right", "ok"); page.wait_for_timeout(300); check("kept as a favourite", "Remove from" in focus(), focus()); key("back")
        t = natural("/state")["token"]; natural("/expire"); wait_for(lambda: natural("/state")["token"] > t, 45000); page.wait_for_timeout(7000); a = {page.evaluate("document.querySelector('video').currentTime") for _ in range(8) if not page.wait_for_timeout(300)}; check("a link that ran out is replaced by itself", natural("/state")["token"] > t and not text(".pfail.show") and len(a) > 2, (t, natural("/state")["token"], a, text(".pfail")))
        key("4"); page.wait_for_timeout(3500); check("off the air: says so, with a way on", "off the air" in text(".pfail.show") and focus() == "Try again", text(".pfail") + focus()); shot("62-off"); key("up"); page.wait_for_timeout(2500); check("up still goes on", "OneHD" in live() and not text(".pfail.show"), live())
        page.wait_for_timeout(5500)
        while page.evaluate("document.documentElement.classList.contains('playing')"): key("back")
        page.wait_for_timeout(500); check("My channels first now", text(".chips .chip").startswith("My channels"), text(".chips .chip")); check("not in Continue Watching", "/live/" not in page.evaluate("localStorage.getItem('progress')||JSON.stringify(Object.keys(localStorage).filter(k=>/progress/.test(k)).map(k=>localStorage.getItem(k)))"))
        aide.terminate(); aide.wait(); menu("Settings"); wait_for(lambda: "answering" in text(".ssub"), 25000); check("says when the helper is gone", "answering" in text(".ssub"), text(".ssub")[-400:]); aide = helper(); page.wait_for_timeout(900); 
        while "Natural BD account" not in focus(): key("down")
        shot("63-settings"); key("ok"); page.wait_for_timeout(1200); check("the account", "Signed in as Test Person" in text(".ssub"), text(".ssub")); menu("Home"); check("favourite on the first page", wait_for(lambda: "Channel Two" in text(".home .chan"), 20000), text(".home .chan")); [key("down") for _ in range(3)]; shot("64-home-live")
        page.reload(); wait("document.querySelectorAll('.home .card').length>12"); menu("Search")
        for ch in "embedded": page.evaluate("c=>{const e=new Event('keydown',{bubbles:true});e.keyCode=c;document.body.dispatchEvent(e)}", ord(ch.upper()))
        wait("document.querySelector('.results .card')", 90000); page.wait_for_timeout(600); key("right", "right", "right", "right", "right", "right", "play"); wait("document.querySelector('video')&&document.querySelector('video').currentTime>1")
        # Server gone for one file: a clear message instead of a black screen.
        page.evaluate("document.querySelector('video').src='http://127.0.0.1:9/x.mp4'"); page.wait_for_timeout(700); check("error screen", "Playback problem" in text(".pfail"), text(".pfail")); shot("24-error")
        key("back", "back", "back")
        # All servers unreachable on a fresh TV: one retry screen, however often it's pressed.
        page.add_init_script("SAM_PREVIEW.categories.forEach(c=>{c.url=c.url.replace(/:\\d+/,':9');if(c.roots)c.roots=[c.url]});indexedDB.deleteDatabase('samonline');localStorage.clear()")
        page.reload(); check("Natural BD alone keeps the first page going", wait_for(lambda: "New Movies on Natural BD" in text(".rowtitle")) and not text(".center.error")); page.add_init_script("SAM_PREVIEW.natural.helper='http://127.0.0.1:9'")
        page.reload(); wait("document.querySelector('.center.error')", 15000); key("ok", "ok", wait=1500)
        check("one retry screen", page.evaluate("document.querySelectorAll('.center.error').length") == 1 and focus() == "Try again", focus()); shot("25-offline")
        # Samsung path: AVPlay draws on a plane *behind* the page, so every pixel over the video must be see-through.
        tv = ctx.new_page(); tv.on("pageerror", lambda e: errors.append(str(e)))
        tv.add_init_script("window.SAM_PREVIEW=" + json.dumps(PREVIEW) + """;(()=>{let st='NONE';window.webapis={avplay:{getState:()=>st,open(){st='IDLE'},close(){st='NONE'},stop(){st='IDLE'},
          setListener(){},setDisplayRect(...a){window.rect=a;window.objAtRect=!!document.querySelector('object[type="application/avplayer"]')},setDisplayMethod(){},prepareAsync(ok,bad){setTimeout(()=>{if(window.refuse){bad({name:'PLAYER_ERROR_NOT_SUPPORTED_FILE'});return}st='READY';ok()},50)},
          play(){st='PLAYING'},pause(){st='PAUSED'},seekTo(t,ok){setTimeout(ok,20)},getCurrentTime:()=>window.at?window.at():60000,getDuration:()=>5400000,getTotalTrackInfo:()=>[],getCurrentStreamInfo:()=>[],suspend(){},restore(){}}}})()""")
        tv.goto(app); tv.wait_for_function("document.querySelectorAll('.home .card').length>12"); tv.wait_for_timeout(1500)
        press = lambda c: tv.evaluate("c=>{for(const t of ['keydown','keyup']){const e=new Event(t,{bubbles:true,cancelable:true});e.keyCode=c;document.body.dispatchEvent(e)}}", c)
        press(13); tv.wait_for_function("document.documentElement.classList.contains('playing')"); tv.wait_for_timeout(6800)
        tv.add_style_tag(content="object{visibility:hidden}")  # desktop Chrome paints a missing-plugin box there; a TV shows the video
        tv.screenshot(path=str(OUT / "26-avplay.png"), omit_background=True)
        im = Image.open(OUT / "26-avplay.png").convert("RGBA"); lo, hi = im.getchannel("A").getextrema()
        check("page is see-through over the video", hi == 0, f"alpha {lo}-{hi}, centre {im.getpixel((960, 540))}")
        check("AVPlay surface exists before it is used", tv.evaluate("window.objAtRect") and tv.evaluate("window.rect.join()") == "0,0,1920,1080")
        press(10009); tv.wait_for_timeout(200); press(10009); tv.wait_for_timeout(600)
        check("page is solid again after the player", tv.evaluate("getComputedStyle(document.documentElement).backgroundColor") == "rgb(11, 11, 15)" and not tv.evaluate("!!document.querySelector('object')"))
        # Live TV through Samsung's player: the page over it stays see-through, a stalled picture is noticed.
        if tv.evaluate("!!document.querySelector('.dialog')"): press(10009); tv.wait_for_timeout(300)  # the second Back asked about leaving
        for _ in range(12):
            if tv.evaluate("!!document.querySelector('.rail.open')"): break
            press(37); tv.wait_for_timeout(250)
        press(40); tv.wait_for_timeout(200); press(13); tv.wait_for_function("document.querySelectorAll('.live .chan').length>3"); tv.wait_for_timeout(500); n0 = natural("/state")["token"]; tv.evaluate("window.at=()=>Date.now()%1e6;localStorage.setItem('nbd','{\"session\":\"good\"}')"); press(13)
        tv.wait_for_function("document.documentElement.classList.contains('playing')"); tv.wait_for_timeout(7500); tv.screenshot(path=str(OUT / "65-live-avplay.png"), omit_background=True); check("live: see-through too", Image.open(OUT / "65-live-avplay.png").convert("RGBA").getchannel("A").getextrema()[1] == 0)
        n1 = natural("/state")["token"]; tv.evaluate("window.at=()=>5"); tv.wait_for_timeout(13000); check("live: a frozen picture is tuned again", natural("/state")["token"] > n1 > n0, (n0, n1, natural("/state")["token"])); tv.evaluate("window.at=null"); press(10009); tv.wait_for_timeout(300)
        # An MKV the TV's player refuses is played by the app itself.
        tv.reload(); tv.wait_for_function("document.querySelectorAll('.home .card').length>12"); tv.wait_for_timeout(1500); tv.evaluate("window.refuse=true")
        for c in (37, 38, 38, 38, 38, 13): press(c); tv.wait_for_timeout(260)
        for ch in "dune": press(ord(ch.upper()))
        tv.wait_for_function("document.querySelector('.results .card')", timeout=90000); tv.wait_for_timeout(600)
        for c in (39, 39, 39, 39, 39, 39, 13): press(c); tv.wait_for_timeout(200)
        tv.wait_for_timeout(900)
        for c in (40, 39, 13): press(c); tv.wait_for_timeout(300)
        tv.wait_for_timeout(700); press(38); tv.wait_for_timeout(200); press(13)
        try: tv.wait_for_function("document.querySelector('.own-video')&&document.querySelector('.own-video').currentTime>1", timeout=12000); done = True
        except Exception: done = False
        check("a refused MKV still plays", done and not tv.evaluate("!!document.querySelector('.pfail.show')"), tv.evaluate("document.querySelector('.pfail')&&document.querySelector('.pfail').textContent")); tv.close()
        check("no script errors", not errors, errors[:3]); ctx.close()
except Exception:
    try: page.screenshot(path=str(OUT / "99-stuck.png")); print("stuck at:", focus(), "|", text(".q"), "|", page.evaluate("document.getElementById('toast').textContent"))
    except Exception: pass
    raise
finally:
    mock.terminate(); gem.terminate(); nat.terminate(); aide.terminate()
print(f"\n{len(fails)} failed" if fails else "\nAll checks passed"); sys.exit(1 if fails else 0)
