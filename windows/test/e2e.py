#!/usr/bin/env python3
"""
Drives the real app (Electron + mpv) with a mouse and keyboard against fake servers.
  python3 test/e2e.py OUT_DIR [path of the app's .exe]      (without a path: electron from node_modules)
SETUP=path of the installer also tests updating; a PotPlayer on the computer is used for real.
Needs: pip install playwright pillow, ffmpeg, mkvtoolnix. On Linux run it under xvfb-run.
"""
import atexit, http.server, json, os, re, shutil, subprocess, sys, tempfile, threading, time
from pathlib import Path
from playwright.sync_api import sync_playwright
from PIL import ImageGrab

HERE = Path(__file__).resolve().parent; ROOT = HERE.parent; WIN = os.name == "nt"
OUT = Path(sys.argv[1]).resolve(); OUT.mkdir(parents=True, exist_ok=True)
APP = [sys.argv[2]] if len(sys.argv) > 2 else [str(ROOT / "node_modules/electron/dist" / ("electron.exe" if WIN else "electron")), str(ROOT)]
if not WIN: APP += ["--no-sandbox"]
TMP = Path(tempfile.mkdtemp()); atexit.register(shutil.rmtree, TMP, True)
fails = []
def check(name, ok, extra=""):
    print(("ok   " if ok else "FAIL ") + name, "" if ok else extra, flush=True)
    if not ok: fails.append(name)

# ---- videos the browser itself could never play: HEVC + E-AC3 / DTS, styled subtitles, no index
M = TMP / "www/Movies/(2024)"
def ff(*a): subprocess.run(["ffmpeg", "-loglevel", "error", "-y", *a], check=True)
def film(name, *a):
    d = M / name; d.mkdir(parents=True); f = d / (name.replace(" ", ".") + ".1080p.mkv"); ff(*a, str(f)); return f
srt = TMP / "a.srt"; srt.write_text("".join(f"{i+1}\n00:{i*5//60:02d}:{i*5%60:02d},000 --> 00:{i*5//60:02d}:{i*5%60+4:02d},900\nLine {i+1}\n\n" for i in range(110)))
RED = ["-f", "lavfi", "-i", "color=c=red:s=1280x720:r=24:d=600", "-f", "lavfi", "-i", "sine=f=300:d=600"]
film("Hevc Film (2024)", *RED, "-f", "lavfi", "-i", "sine=f=500:d=600", "-i", str(srt), "-map", "0", "-map", "1", "-map", "2", "-map", "3", "-c:v", "libx265", "-x265-params", "log-level=error", "-preset", "ultrafast", "-c:a:0", "eac3", "-c:a:1", "dca", "-strict", "-2", "-ac", "2",
     "-c:s", "ass", "-metadata:s:a:0", "language=hin", "-metadata:s:a:1", "language=eng", "-metadata:s:s:0", "language=eng")
n = film("Noindex Film (2024)", "-f", "lavfi", "-i", "color=c=blue:s=1280x720:r=24:d=600", *RED[4:], "-c:v", "libx264", "-preset", "ultrafast", "-g", "48", "-b:v", "3M", "-minrate", "3M", "-maxrate", "3M", "-bufsize", "3M", "-x264-params", "nal-hrd=cbr", "-c:a", "aac")
subprocess.run(["mkvmerge", "-q", "-o", str(TMP / "n.mkv"), "--no-cues", str(n)], check=True); os.replace(TMP / "n.mkv", n)

class H(http.server.SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def __init__(self, *a, **k): super().__init__(*a, directory=str(TMP / "www"), **k)
    def log_message(self, f, *a): print("srv", *a, flush=True) if os.environ.get("LOG") else None
    def do_GET(self):
        p = self.translate_path(self.path)
        if os.path.isdir(p):
            f = self.list_directory(p); self.copyfile(f, self.wfile) if f else None; return
        if not os.path.isfile(p): self.send_error(404); return
        size = os.path.getsize(p); m = re.match(r"bytes=(\d+)-(\d*)", self.headers.get("Range", "")); a = int(m[1]) if m else 0; z = min(int(m[2] or size - 1), size - 1) if m else size - 1
        self.send_response(206 if m else 200); self.send_header("Accept-Ranges", "bytes"); self.send_header("Content-Length", str(z - a + 1))
        if m: self.send_header("Content-Range", f"bytes {a}-{z}/{size}")
        self.end_headers()
        with open(p, "rb") as f:
            f.seek(a); left = z - a + 1
            try:
                while left > 0:  # about 6 MB/s, like the real servers
                    b = f.read(min(65536, left)); self.wfile.write(b); left -= len(b); time.sleep(len(b) / 6e6)
            except OSError: self.close_connection = True
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H); srv.daemon_threads = True; threading.Thread(target=srv.serve_forever, daemon=True).start()
base = f"http://127.0.0.1:{srv.server_port}"
posters = M / "Hevc Film (2024)" / "poster.jpg"; ff("-f", "lavfi", "-i", "testsrc2=s=600x900:d=1", "-frames:v", "1", str(posters))
for i in range(40):
    d = M / f"Sample Title {i:02d} (2024)"; d.mkdir(); (d / f"Sample.Title.{i:02d}.mkv").write_bytes(b"x"); (d / "poster.jpg").write_bytes(posters.read_bytes())
S = TMP / "www/TV/Some Show (2020)/Season 1"; S.mkdir(parents=True)
clip = TMP / "clip.mp4"; ff("-f", "lavfi", "-i", "color=c=green:s=640x360:r=24:d=12", "-f", "lavfi", "-i", "sine=d=12", "-c:v", "libx264", "-c:a", "aac", str(clip))
for e in range(1, 4): (S / f"Some.Show.S01E0{e}.mp4").write_bytes(clip.read_bytes())
cats = [{"id": "english", "name": "English Movies", "url": base + "/Movies/"}, {"id": "series", "name": "TV Series", "url": base + "/TV/", "isSeries": True}]

releases = {"json": []}
class U(http.server.SimpleHTTPRequestHandler):  # stands in for GitHub
    def log_message(self, *a): pass
    def do_GET(self):
        if self.path == "/setup.exe": b = Path(os.environ["SETUP"]).read_bytes()
        else: b = json.dumps(releases["json"]).encode()
        self.send_response(200); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
hub = http.server.ThreadingHTTPServer(("127.0.0.1", 0), U); threading.Thread(target=hub.serve_forever, daemon=True).start()
HUB = f"http://127.0.0.1:{hub.server_port}"

import socket; ports = [socket.socket() for _ in range(3)]; [x.bind(("127.0.0.1", 0)) for x in ports]; GEM, OSP, NAT = [x.getsockname()[1] for x in ports]; [x.close() for x in ports]
osub = subprocess.Popen([sys.executable, str(ROOT.parent / "tools/mock_opensubtitles.py"), str(OSP)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); atexit.register(osub.kill)
gem = subprocess.Popen([sys.executable, str(ROOT.parent / "tools/mock_gemini.py"), str(GEM), str(TMP)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); atexit.register(gem.kill)
pieces = [TMP / f"piece{i}.ts" for i in range(3)]
for i, f in enumerate(pieces): ff("-f", "lavfi", "-i", "color=c=blue:s=640x360:r=25:d=2", "-f", "lavfi", "-i", "sine=f=400:d=2", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-f", "mpegts", str(f))
nat = subprocess.Popen([sys.executable, str(ROOT.parent / "tools/mock_natural.py"), str(NAT), str(clip), *map(str, pieces)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); atexit.register(nat.kill)
NB = f"http://127.0.0.1:{NAT}"
import urllib.request; natural = lambda p, post=False: json.load(urllib.request.urlopen(urllib.request.Request(NB + p, data=b"" if post else None)))
env = dict(os.environ, SAM_PREVIEW=json.dumps({"categories": cats, "os": {"key": "testkey123", "base": f"http://127.0.0.1:{OSP}/api/v1"}, "gemini": {"base": f"http://127.0.0.1:{GEM}", "rateWait": 1500, "retryWait": 200}, "natural": {"base": NB, "pass": NB + "/pass"}}), SAM_DATA=str(TMP / "data"), SAM_UPDATE_API=HUB + "/releases")
if not WIN or os.environ.get("CI"): env["SAM_MPV_ARGS"] = "--ao=null" + ("" if WIN else " --vo=x11")
if not WIN:  # a window manager and see-through windows for the virtual screen
    for c in (["openbox"], ["picom", "--backend", "xrender"]):
        if shutil.which(c[0]): subprocess.Popen(c, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
POT = WIN and Path(r"C:\Program Files\DAUM\PotPlayer\PotPlayerMini64.exe").exists()
proc = subprocess.Popen(APP + ["--remote-debugging-port=9333"], env=env)
def grab(name):
    im = ImageGrab.grab(); im.save(OUT / f"{name}.png"); return im.convert("RGB")
def tasks(): return subprocess.run(["tasklist"] if WIN else ["ps", "-A"], capture_output=True, text=True).stdout
try:
    with sync_playwright() as pw:
        for _ in range(60):
            try: br = pw.chromium.connect_over_cdp("http://127.0.0.1:9333"); break
            except Exception: time.sleep(1)
        page = br.contexts[0].pages[0]; errors = []; page.on("pageerror", lambda e: (errors.append(str(e)), print("page error:", (e.stack or str(e))[:900], flush=True)))
        page.set_default_timeout(15000)
        def wait(js, ms=20000):  # the page's security policy rules out wait_for_function
            t = time.time()
            while not page.evaluate("()=>{try{return !!(" + js + ")}catch(e){return false}}"):
                if time.time() - t > ms / 1000: raise TimeoutError(js)
                page.wait_for_timeout(120)
        nap = page.wait_for_timeout
        text = lambda sel: page.evaluate("s=>[...document.querySelectorAll(s)].filter(e=>e.getClientRects().length).map(e=>e.innerText.trim()).join('|')", sel)
        key = lambda *ks: [(page.keyboard.press(k), nap(200)) for k in ks]
        def loc(sel, i=0): return page.locator(sel + " >> visible=true").nth(i)
        def click(sel, i=0, **k): loc(sel, i).click(**k); nap(250)
        def prop(name): return page.evaluate("n=>sam.mpv('get_property',n).catch(()=>null)", name)
        def nav(label): click(f'.nav:has-text("{label}")')
        def colour():  # what's really on the screen in the middle of the window
            b = page.evaluate("[screenX,screenY,outerWidth,outerHeight]"); im = ImageGrab.grab().convert("RGB"); k = im.width / page.evaluate("screen.width")
            return im.getpixel((int(min(im.width - 1, (b[0] + b[2] * .5) * k)), int(min(im.height - 1, (b[1] + b[3] * .42) * k))))
        def bars(): return page.evaluate("['.ptop','.pbottom'].map(s=>+getComputedStyle(document.querySelector(s)).opacity>0.5).join()")
        def bottom(): h = page.evaluate("innerHeight"); page.mouse.move(400, h - 60); page.mouse.move(410, h - 30); nap(300)
        def find(q): page.keyboard.press("Control+f"); nap(100); page.keyboard.press("Control+a"); page.keyboard.type(q, delay=30); nap(900)
        def play_title(q): find(q); click(".card"); wait("document.querySelector('.actions .primary')"); nap(500); click(".actions .primary")
        try: wait("document.querySelectorAll('.home .card').length>8")
        except Exception: grab("00-stuck"); print(text("body")[:600], errors); raise
        nap(1500); grab("01-home")
        check("servers shown as answering", page.evaluate("document.querySelectorAll('.dot.ok').length") == 2, text(".servers"))
        x = loc(".strip .card", 2).bounding_box(); page.mouse.move(x["x"] + 40, x["y"] + 60); nap(200); grab("02-hover")
        click('.shelf .ib[title="More"]'); nap(700); check("arrow moves the row", page.evaluate("[...document.querySelectorAll('.strip')].some(s=>s.scrollLeft>50)"))
        wait("/titles$/.test(document.querySelector('.status').innerText.split('\\n').join(' ').trim())||/43 titles/.test(document.querySelector('.status').innerText)", 60000)
        nav("English Movies"); nap(700); grab("03-library"); check("whole category", "42 titles" in text(".count"), text(".count"))
        page.keyboard.press("Tab"); click(".filter"); page.keyboard.type("title 1"); nap(300); check("filter", "10 of 42" in text(".count"), text(".count"))
        page.keyboard.press("Control+a"); page.keyboard.press("Backspace"); nap(200)
        click(".pick", 3 if page.locator(".sticky .pick >> visible=true").count() > 3 else 2); grab("04-sort"); click('.mi:has-text("Name, A to Z")'); nap(300); check("sort by name", text(".card .name").split("|")[0].startswith("Hevc"), text(".card .name")[:80])
        click('.ib[title="List"]'); nap(500); grab("05-list"); check("table view", "Hevc Film" in text(".tr").split("|")[0] and "Quality" in text(".th"), text(".tr")[:100]); click('.ib[title="Posters"]'); nap(300)
        loc(".card").click(button="right"); nap(200); grab("06-menu"); check("right-click menu", "Copy link" in text(".mi") and "Add to my list" in text(".mi"), text(".mi")); click('.mi:has-text("Add to my list")'); nav("My list"); check("my list", "Hevc Film" in text(".card .name"), text(".card"))
        nav("Settings"); nap(400); grab("07-settings"); check("settings", "Video player" in text(".line b") and "SAM Online TV 1." in text(".line b"), text(".line b"))
        click('.btn:has-text("Check for updates")'); nap(1200); check("no newer version", "newest version" in text(".line p"), text(".line p"))
        find("hevc film"); check("search", "1" in text(".seg button").split("|")[0] and text(".card .name").startswith("Hevc Film"), text(".seg button")); grab("08-search")
        click(".card"); wait("document.querySelector('.actions .primary')"); nap(900); grab("09-title"); click(".actions .primary"); page.mouse.move(400, 300)
        wait("document.documentElement.classList.contains('playing')"); nap(3500); page.mouse.move(420, 320); nap(600); c = colour(); grab("10-player")
        check("HEVC picture is visible through the page", c[0] > 150 and c[1] < 90 and c[2] < 90, c)
        t = prop("time-pos"); nap(1500); check("it plays", prop("time-pos") > t + 1, t)
        check("the file's own subtitles are on", bool(prop("sid")) and "Line" in (prop("sub-text") or ""), (prop("sid"), prop("sub-text")))
        key("a"); nap(300); grab("11-audio"); check("audio panel", "Hindi" in text(".side .opt") and "English" in text(".side .opt") and "DTS" in text(".side .opt"), text(".side")); click(".side .opt", 1); nap(600); check("audio switched", prop("aid") == 2, prop("aid"))
        click(".side .check input"); nap(500); check("even loudness", "dynaudnorm" in json.dumps(prop("af")), prop("af")); click(".side .check input"); nap(200)
        key("c"); nap(300); grab("12-subtitles"); page.locator('.side button[title="Later"]').click(); nap(300); check("subtitle timing", abs(prop("sub-delay") - .1) < .01, prop("sub-delay")); key("Escape")
        # Gemini explains the subtitle inside the film
        key("c"); nap(300); click('.side .seg button:has-text("Bangla")'); nap(400); check("asks for a key first", "Gemini API key" in text("dialog h2"), text("dialog")); page.keyboard.type("wrong-key"); key("Enter"); nap(1200); grab("12b-key"); check("a wrong key is refused", "accept this API key" in text("dialog .msg"), text("dialog"))
        page.keyboard.press("Control+a"); page.keyboard.type("good-key-0123"); key("Enter"); wait("/সে মারা গেছে/.test(document.querySelector('.explain').innerText)"); nap(300); grab("12c-explained"); 
        def both():  # between two lines there is a moment without any
            for _ in range(20):
                if "Kick the bucket" in text(".explain") and "Line" in (prop("sub-text") or ""): return True
                nap(100)
        check("explanation over the film, with the film's own subtitle", both(), (text(".explain"), prop("sub-text")))
        check("panel shows how far it is", re.search(r"Explaining in Bangla: \d+ of 110 lines|Explanation ready", text(".exstate")) is not None, text(".exstate"))
        wait("/saved in Downloads/.test(document.querySelector('.exstate').innerText)", 60000); sf = Path.home() / ("Downloads" if WIN or (Path.home() / "Downloads").exists() else "") / "SAM Online TV" / "Hevc.Film.(2024).1080p_explained.bn.srt"; body = sf.read_text("utf-8-sig") if sf.exists() else ""; check("saved as .srt in Downloads", body.startswith("1\n00:00:00,") and body.count("💡 সে মারা গেছে") == 110 and "Line 110" in body, (sf, body[:200])); grab("12d-saved")
        key("Escape"); page.mouse.move(500, 300); page.mouse.move(520, 320); key("ArrowRight"); nap(200); grab("12e-both"); o = page.evaluate("(()=>{const r=s=>document.querySelector(s).getBoundingClientRect(),a=r('.explain'),b=r('.osd');return [a.bottom,b.top,r('.ptop').bottom,a.top]})()"); check("texts don't cover each other", o[1] >= o[0] and o[3] >= o[2], o)
        key("c"); nap(300); click('.side .seg button:has-text("Off")'); nap(500); check("explanation off", text(".explain") == "" and "Line" in (prop("sub-text") or ""), text(".explain")); key("Escape")
        # online subtitles: the right film, a title typed by hand, a file of one's own, and taking a wrong one away
        key("c"); nap(300); click('.side .btn:has-text("Search OpenSubtitles")'); nap(1500); check("the title is filled in", page.evaluate("document.querySelector('.find .field').value").endswith(" 2024"), page.evaluate("document.querySelector('.find .field').value")); check("other films are named", "similar name" in text(".results") and "The Movie (2023)" in text(".results"), text(".results"))
        loc(".find .field").fill("hail mary 2026"); key("Enter"); nap(1500); grab("12f-search"); check("the right film, not its famous namesake", text(".results .opt").startswith("Hail Mary 2026 AAC") and "Project" not in text(".results"), text(".results")); page.locator('.dlg .btn:has-text("Close")').click(); nap(300)
        mine = TMP / "my own.srt"; mine.write_text("1\n00:00:00,000 --> 00:10:00,000\nMy own line\n", "utf-8")
        with page.expect_file_chooser() as fc: click('.side .btn:has-text("Open a subtitle file")')
        fc.value.set_files(str(mine)); nap(1200); grab("12g-own"); check("own file is shown", prop("sub-text") == "My own line" and "my own.srt" in text(".side .opt.on"), (prop("sub-text"), text(".side .opt.on")))
        click('.side .drop'); nap(1200); check("removed, the film's own is back", "Line" in (prop("sub-text") or "") and "my own" not in text(".side"), (prop("sub-text"), text(".side"))); key("Escape")
        bottom(); click('.pctl .ib[title="Picture"]'); nap(300); click('.side .seg button:has-text("4:3")'); nap(300); check("picture shape", abs(prop("video-params/aspect") - 4 / 3) < .02, prop("video-params/aspect")); grab("13-picture"); click('.side .btn:has-text("Reset")'); key("Escape")
        b = loc(".seek").bounding_box(); page.mouse.move(b["x"] + b["width"] / 2 - 30, b["y"] + 8); nap(200); grab("14-timeline"); page.mouse.move(b["x"] + b["width"] / 2, b["y"] + 8); page.mouse.down(); page.mouse.up(); nap(1500); t = prop("time-pos"); check("click on the timeline jumps", 297 < t < 310, t)
        t = prop("time-pos"); key("ArrowRight"); nap(200); grab("14c-seek"); check("in a window a jump shows both bars", bars() == "true,true" and re.search(r"\+10 s\s+\d+:\d\d / 10:00", text(".osd.on")) is not None, (bars(), text(".osd.on"))); nap(500); check("arrow key jumps 10 s", prop("time-pos") > t + 9, prop("time-pos")); key("]"); nap(200); check("speed", abs(prop("speed") - 1.1) < .001, prop("speed")); key("\\")
        page.mouse.click(600, 330); nap(700); check("click pauses", prop("pause") is True); check("in a window pausing shows both bars", bars() == "true,true" and text(".osd.on").startswith("Pause"), (bars(), text(".osd.on"))); grab("14d-paused"); nap(3500); check("and they stay while paused", bars() == "true,true", bars()); key("Space"); nap(300); check("space plays", prop("pause") is False)
        page.mouse.wheel(0, 100); nap(300); check("wheel is the volume", prop("volume") == 95, prop("volume"))
        key("i"); nap(1500); grab("15-info"); check("playback information", "hevc" in text(".stats").lower(), text(".stats")); key("i")
        key("s"); wait("/saved/.test(document.querySelector('#notice').innerText)", 15000); check("picture saved", True)
        page.mouse.click(500, 300, button="right"); nap(300); grab("16-player-menu"); check("player menu", "Repeat a section" in text(".mi"), text(".mi")); key("Escape")
        page.mouse.move(520, 310); nap(4500); check("controls and pointer hide", page.evaluate("document.querySelector('.player').classList.contains('idle')")); grab("17-hidden")
        key("Enter"); nap(1500); check("Enter makes it full screen", page.evaluate("sam.window('isFullscreen')")); check("video still shows", colour()[0] > 150, colour()); check("full screen starts clear", bars() == "false,false", bars())
        page.mouse.move(600, 420); page.mouse.move(620, 440); nap(300); check("moving in the middle shows no bars", bars() == "false,false", bars())
        key("ArrowRight"); nap(150); grab("18a-seek"); check("jumping shows only text", bars() == "false,false" and re.search(r"\+10 s\s+\d+:\d\d / 10:00", text(".osd.on")) is not None, (bars(), text(".osd.on")))
        key("Space"); nap(300); grab("18b-paused"); check("pausing shows only text", prop("pause") is True and bars() == "false,false" and text(".osd.on").startswith("Pause"), (bars(), text(".osd.on"))); nap(1800); check("and stays clear", bars() == "false,false" and not text(".osd.on")); key("Space")
        page.mouse.move(600, 20); nap(300); check("top bar alone at the top edge", bars() == "true,false", bars()); page.mouse.move(600, 430); nap(300); check("it leaves with the pointer", bars() == "false,false", bars())
        bottom(); check("bottom bar alone at the bottom edge", bars() == "false,true", bars()); grab("18-fullscreen"); nap(6000); check("and leaves when the pointer rests", bars() == "false,false", bars()); key("Enter"); nap(1200); check("Enter again leaves it", not page.evaluate("sam.window('isFullscreen')")); key("f"); nap(1200); key("Escape"); nap(1200); page.mouse.move(500, 350); page.mouse.move(520, 360); nap(300); check("both bars again in the window", bars() == "true,true", bars()); check("Esc leaves full screen first", not page.evaluate("sam.window('isFullscreen')") and page.evaluate("document.documentElement.classList.contains('playing')"))
        key("Escape"); nap(700); check("back on the title page with Resume", "Resume" in text(".actions .primary") and not page.evaluate("document.documentElement.classList.contains('playing')"), text(".actions")); grab("19-resume")
        click(".actions .primary"); nap(2500); check("resumes there", prop("time-pos") > 300, prop("time-pos")); key("Backspace"); nap(400)
        nav("Home"); nap(400); check("continue watching", "Hevc Film" in text(".cont .name"), text(".cont")); grab("20-continue"); nav("History"); nap(300); check("history", "Hevc Film" in text(".hist .tr"), text(".hist"))
        # an MKV without an index
        play_title("noindex"); nap(3500); t0 = time.time(); page.mouse.move(500, 400); nap(200); b = loc(".seek").bounding_box(); page.mouse.click(b["x"] + b["width"] * .8, b["y"] + 8); nap(500); at = 0
        while time.time() - t0 < 45:
            at = prop("time-pos") or 0
            if at > 470 and not prop("seeking"): break
            nap(250)
        check(f"jump without an index ({time.time()-t0:.1f} s)", 470 < at < 500, at); nap(1500); check("and it goes on", (prop("time-pos") or 0) > at + .8 and not text(".perr"), (prop("time-pos"), text(".perr"))); key("Backspace"); nap(400)
        # a broken file is explained
        play_title("sample title 05"); wait("!document.querySelector('.perr')||!document.querySelector('.perr').hidden", 20000); nap(300); grab("21-error"); check("broken file explained", "didn't play" in text(".perr") and "Try again" in text(".perr"), text(".perr")); key("Escape"); nap(400)
        # series: playlist, next episode, watched
        find("some show"); click(".card"); wait("document.querySelectorAll('.file').length===3"); nap(400); grab("22-series"); click(".file", 0); nap(1500); key("l"); nap(300); grab("23-playlist"); check("playlist", text(".side .opt").count("E0") == 3, text(".side")); key("l")
        wait("!document.querySelector('.upnext').hidden", 30000); nap(300); grab("24-next"); click(".upnext .primary"); nap(2500); check("next episode", "E02" in (prop("path") or ""), prop("path")); key("Escape"); nap(600); check("first one is marked as watched", page.evaluate("document.querySelector('.file').classList.contains('done')"))
        if POT:
            print("PotPlayer", flush=True)
            def positions(): return page.evaluate("Object.values(JSON.parse(localStorage.getItem('progress')||'{}')).map(p=>[p.url.split('/').pop(),p.pos,p.dur])")
            find("noindex"); click(".card"); wait("document.querySelector('.actions .primary')"); nap(500); check("PotPlayer button", "Open in PotPlayer" in text(".actions"), text(".actions")); click('.btn:has-text("Open in PotPlayer")'); nap(16000)
            grab("25-potplayer"); p = [x for x in positions() if "Noindex" in x[0]][0]; check("real PotPlayer plays it from the saved place, and the place comes back", p[1] > 484000 and p[2] > 590000, p); check("status bar says so", "Playing in PotPlayer" in text(".status"), text(".status"))
            subprocess.run(["taskkill", "/IM", "PotPlayerMini64.exe", "/F"], capture_output=True); nap(1500); check("closing is noticed", "PotPlayer" not in text(".status"), text(".status"))
            find("some show"); click(".card"); wait("document.querySelectorAll('.file').length===3"); nap(300); loc(".file", 0).click(button="right"); nap(200); click('.mi:has-text("Open in PotPlayer")'); nap(20000)
            grab("26-potplayer-series"); p = [x for x in positions() if "E02" in x[0] or "E03" in x[0]]; check("episodes follow each other in PotPlayer", any("E02" in x[0] and x[1] >= 5000 for x in p), positions())
            subprocess.run(["taskkill", "/IM", "PotPlayerMini64.exe", "/F"], capture_output=True); nap(1500)
        # Natural BD: a catalogue behind a pass and a sign-in
        nav("Home"); nap(600); check("Natural BD's newest on the first page", "New movies on Natural BD" in text(".shelf h2") and "New series on Natural BD" in text(".shelf h2"), text(".shelf h2"))
        page.locator(".nav[data-id='natural:movie']").click(); wait("/152 titles/.test(document.querySelector('.count').innerText)"); nap(400); grab("30-natural"); check("filters of the site", len(page.locator(".sticky .pick >> visible=true").all()) == 4)
        for _ in range(8): page.evaluate("(()=>{const e=[...document.querySelectorAll('.page')].pop();e.scrollTop=e.scrollHeight})()"); nap(400)
        check("the list goes on while scrolling", "Natural Title 149" in text(".card .name"), text(".card .name")[-90:])
        click(".filter"); page.keyboard.type("part 2"); nap(900); check("searching in the list", text(".count") == "1 title" and "Part 2" in text(".card .name"), text(".count") + text(".card .name"))
        click(".card"); wait("document.querySelector('.actions .primary')"); nap(500); grab("31-natural-title"); check("a film of Natural BD", "Natural BD" in text(".facts") and "Part 2: The Test/Return (2025).mp4" in text(".file"), text(".facts") + text(".file"))
        click(".actions .primary"); wait("/482913/.test(document.querySelector('dialog').innerText)"); grab("32-code"); check("asks to sign in with a code", "Your password never comes into this app" in text("dialog") and "/link" in text("dialog"), text("dialog"))
        natural("/approve", True); wait("document.documentElement.classList.contains('playing')", 15000); wait("document.querySelector('.ptime b').innerText!=='0:00'", 20000); page.mouse.move(400, 300); page.mouse.move(420, 320); nap(300); c = colour(); grab("33-natural-player")
        check("plays after signing in, and goes on when the first server fails", c[1] > 90 and c[0] < 60 and "ebox-m2" in (prop("path") or ""), (c, prop("path")))
        check("its subtitle is on", "kicked the bucket" in (prop("sub-text") or "") or "close call" in (prop("sub-text") or ""), prop("sub-text"))
        key("Space"); page.mouse.move(430, 330); nap(200); page.evaluate("document.querySelector('.ib[title=\"Other versions of this video\"]').click()"); nap(300); grab("34-servers"); check("its servers can be chosen", "Server 1, 1080p" in text(".mi") and "Server 3, 720p" in text(".mi"), text(".mi")); click('.mi:has-text("Server 3")'); nap(2000)
        check("another server, same place", "ICCFTP-m2" in (prop("path") or "") and (prop("time-pos") or 0) > .5, (prop("path"), prop("time-pos"))); key("Escape"); nap(400)
        check("https videos can be opened", "https" in json.dumps(prop("protocol-list")), "")
        find("hevc film"); nap(900); check("a title on both is shown once", len(text(".card .name").split("|")) == 1, text(".card .name")); click(".card"); nap(1500); grab("35-versions"); check("Natural BD among the versions", "Natural BD" in text(".page .table"), text(".page"))
        find("natural show"); nap(900); click(".card"); wait("document.querySelectorAll('.file').length===3"); check("episodes", "S01 · E03" in text(".file") or "E03" in text(".file"), text(".file")); click(".file", 1); wait("document.documentElement.classList.contains('playing')"); nap(2500); check("an episode plays, from the server chosen before", "s3-1-2" in (prop("path") or ""), prop("path")); key("Escape"); nap(400)
        # live TV
        nav("Live TV"); wait("document.querySelectorAll('.channel').length>3"); grab("37-live"); check("channels in groups, without one that is off", "4 channels" in text(".count") and "Closed TV" not in text(".channel") and "Bangla" in text(".live h2") and "Live sport now" in text(".live h2"), text(".count") + text(".live h2"))
        check("what is on now", "Test Match" in text(".channel .sub") and "day 2" not in text(".channel .sub"), text(".channel .sub"))
        page.evaluate("document.querySelector('[data-c=Two] .star').click()"); nap(300); check("a favourite channel comes first", text(".live h2").startswith("Your channels"), text(".live h2"))
        click('.seg button:has-text("News")'); check("one group", "2 channels" in text(".count"), text(".count")); click('.seg button:has-text("All")')
        page.locator("[data-c=OneHD] >> visible=true").last.click(); wait("document.documentElement.classList.contains('playing')"); wait("/Live/.test(document.querySelector('.ptime').innerText)"); nap(5000); page.mouse.move(400, 300); page.mouse.move(420, 325); nap(300); c = colour(); grab("38-live-player")
        check("a channel plays", c[2] > 150 and c[0] < 60 and (prop("time-pos") or 0) > 1, (c, prop("time-pos"))); check("without a timeline", not page.locator(".seek").is_visible() and "Test Match, until" in text(".psub"), text(".psub"))
        t = natural("/state")["token"]; natural("/expire"); t0 = time.time()
        while natural("/state")["token"] == t and time.time() - t0 < 40: nap(300)
        gap = round(time.time() - t0); nap(3500); a = {prop("time-pos") for _ in range(6) if not nap(250)}; print("     new link after", gap, "s"); grab("39-live-again"); check("goes on with a new link when the old one runs out", natural("/state")["token"] > t and page.locator(".perr").is_hidden() and len(a) > 3, (t, natural("/state")["token"], a, text(".perr")))  # the pieces each count from zero, so only: does it move
        natural("/short"); key("n"); nap(2500); key("p"); nap(2500); t = natural("/state")["token"]; nap(10000); check("a new link before the old one runs out", natural("/state")["token"] > t and page.locator(".perr").is_hidden(), (t, natural("/state")["token"]))
        key("l"); nap(400); grab("40-channels"); check("the channel list", "Channel Two" in text(".side .opt") and "One Sports" in text(".side .opt"), text(".side .opt")); key("Escape"); key("Escape"); nap(500)
        page.evaluate("[...document.querySelectorAll('[data-c=Three]')].pop().click()"); nap(2500); key("n"); nap(1500); check("the next channel, and one that is off the air", "off the air" in text(".perr"), text(".perr")); key("n"); nap(3000); check("on to the next one", "OneHD" in (prop("path") or ""), prop("path")); key("Escape"); nap(400)
        check("channels aren't put in the history", page.evaluate("!/natural.sam.live/.test(localStorage.getItem('progress')||Object.values(localStorage).join())||!JSON.stringify(Object.entries(localStorage).filter(([k])=>/progress/.test(k))).includes('/live/')"))
        nav("Home"); nap(900); check("live TV on the first page", "Channel Two" in text(".home .channel") and "One Sports" in text(".home .channel"), text(".home .channel")); find("three news"); nap(500); check("channels are found by the search", "Three News" in text(".channel"), text(".channel"))
        nav("Settings"); nap(700); page.evaluate("document.querySelector('.page:last-child').scrollTop=500"); grab("36-natural-settings"); check("the account in Settings", "Signed in as Test Person" in text(".line p"), text(".line p")[:300]); click('.btn:has-text("Sign out")'); nap(900); check("signed out", "need an account" in text(".line p"), text(".line p")[:300])
        # the light theme
        nav("Settings"); page.evaluate("sam.window('theme','light')"); nap(700); nav("English Movies"); nap(700); grab("27-light"); page.evaluate("sam.window('theme','dark')"); nap(300)
        page.keyboard.press("F1"); nap(300); grab("28-shortcuts"); check("shortcut list", "Playback information" in text("dialog"), text("dialog")[:80]); key("Escape")
        check("no script errors", not errors, errors[:3])
        if WIN and os.environ.get("CI"): subprocess.run(["taskkill", "/IM", "mpv.exe", "/F"], capture_output=True); nap(500); play_title("hevc film"); nap(5000); check("mpv comes back after a crash", (prop("time-pos") or 0) > .5); key("Escape"); nap(300)
        if WIN and os.environ.get("SETUP"):
            import hashlib
            exe = Path(APP[0]); os.utime(exe, (1e9, 1e9)); sha = hashlib.sha256(Path(os.environ["SETUP"]).read_bytes()).hexdigest()
            releases["json"] = [{"tag_name": "windows-v9.9.9-1", "draft": False, "html_url": "x", "assets": [{"name": "SAM-Online-TV-Windows-Setup-v9.9.9.exe", "digest": "sha256:" + sha, "browser_download_url": HUB + "/setup.exe"}]}]
            nav("Settings"); click('.btn:has-text("Check for updates")'); nap(1500); grab("29-update"); check("update is offered", "9.9.9" in text(".status") and "ready to install" in text(".line p"), text(".status"))
            click('.btn:has-text("Install")'); proc.wait(90); print("the app closed for the update", flush=True); ok = False
            for _ in range(60):
                time.sleep(2)
                if exe.exists() and exe.stat().st_mtime > 1.1e9 and exe.name in tasks(): ok = True; break
            time.sleep(6); grab("30-updated"); check("updated, and started again by itself", ok and exe.name in tasks(), tasks()[-1500:])
            subprocess.run(["taskkill", "/IM", exe.name], capture_output=True); time.sleep(3); subprocess.run(["taskkill", "/IM", exe.name, "/F"], capture_output=True); time.sleep(2)
        else:
            try: page.evaluate("sam.window('quit')")
            except Exception: pass  # the window is gone before it can answer
            proc.wait(15); time.sleep(1); left = tasks(); check("closes completely", not [l for l in left.splitlines() if "mpv" in l and "defunct" not in l])
finally:
    if proc.poll() is None: proc.kill()
print(f"\n{len(fails)} failed: {fails}" if fails else "\nAll checks passed"); sys.exit(1 if fails else 0)
