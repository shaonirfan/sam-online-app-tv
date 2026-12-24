#!/usr/bin/env python3
"""
Drives the real app (Electron + mpv) with a mouse and keyboard against fake servers.
  python3 test/e2e.py OUT_DIR [path of the app's .exe]      (without a path: electron from node_modules)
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

env = dict(os.environ, SAM_PREVIEW=json.dumps({"categories": cats}), SAM_DATA=str(TMP / "data"))
if not WIN or os.environ.get("CI"): env["SAM_MPV_ARGS"] = "--ao=null" + ("" if WIN else " --vo=x11")
if not WIN:  # a window manager and see-through windows for the virtual screen
    for c in (["openbox"], ["picom", "--backend", "xrender"]):
        if shutil.which(c[0]): subprocess.Popen(c, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
POT = None
if WIN and os.environ.get("CI"):
    POT = Path(os.environ["LOCALAPPDATA"]) / "Programs/DAUM/PotPlayer/PotPlayerMini64.exe"; POT.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["gcc", str(HERE / "fakepot.c"), "-o", str(POT), "-mwindows"], check=True)
proc = subprocess.Popen(APP + ["--remote-debugging-port=9333"], env=env)
def grab(name):
    im = ImageGrab.grab(); im.save(OUT / f"{name}.png"); return im.convert("RGB")
try:
    with sync_playwright() as pw:
        for _ in range(60):
            try: br = pw.chromium.connect_over_cdp("http://127.0.0.1:9333"); break
            except Exception: time.sleep(1)
        page = br.contexts[0].pages[0]; errors = []; page.on("pageerror", lambda e: (errors.append(str(e)), print("page error:", (e.stack or str(e))[:900], flush=True)))
        wait = lambda js, ms=20000: page.wait_for_function(js, timeout=ms)
        text = lambda sel: page.evaluate("s=>[...document.querySelectorAll(s)].filter(e=>e.offsetParent).map(e=>e.textContent.trim()).join('|')", sel)
        key = lambda *ks: [(page.keyboard.press(k), page.wait_for_timeout(200)) for k in ks]
        def mid(sel, i=0): b = page.locator(sel + " >> visible=true").nth(i).bounding_box(); return b["x"] + b["width"] / 2, b["y"] + b["height"] / 2
        def click(sel, i=0): x, y = mid(sel, i); page.mouse.move(x, y); page.wait_for_timeout(120); page.mouse.click(x, y)
        def prop(name): return page.evaluate("n=>sam.mpv('get_property',n)", name)
        def colour():  # what's really on the screen in the middle of the window
            b = page.evaluate("[screenX,screenY,outerWidth,outerHeight,devicePixelRatio,document.documentElement.clientWidth]"); im = ImageGrab.grab().convert("RGB")
            k = im.width / page.evaluate("screen.width") ; return im.getpixel((int(min(im.width - 1, (b[0] + b[2] * .5) * k)), int(min(im.height - 1, (b[1] + b[3] * .42) * k))))
        page.on("console", lambda m: print("console:", m.text) if m.type in ("error", "warning") else None)
        try: wait("document.querySelectorAll('.home .card').length>8")
        except Exception: grab("00-stuck"); print(page.evaluate("u=>fetch(u).then(r=>r.text()).catch(String)", base+'/Movies/')[:400]); print(page.evaluate("document.body.innerText.slice(0,500)"), page.evaluate("document.querySelectorAll('.home .card').length"), errors); raise
        page.wait_for_timeout(1800); grab("01-home")
        check("page fills the window", page.evaluate("Math.min(innerWidth/1920,innerHeight/1080)") > 0.98, page.evaluate("[innerWidth,innerHeight]"))
        # mouse: hover, arrows, wheel, menu
        page.mouse.move(900, 300)
        page.mouse.wheel(0, 500); page.wait_for_timeout(500); check("wheel scrolls the page", page.evaluate("/, ?-[1-9]/.test(document.querySelector('.home .content').style.transform)"), page.evaluate("document.querySelector('.home .content').style.transform"))
        x, y = mid(".home .posters:not([style*=none]) .card", 2); page.mouse.move(x, y, steps=3); page.wait_for_timeout(300)
        check("hover focuses a poster", page.evaluate("document.querySelectorAll('.focus').length") == 1 and page.evaluate("document.querySelector('.card.focus')!=null"), text(".focus")); grab("02-hover")
        click(".arrow.r"); page.wait_for_timeout(500); check("arrow moves the row", page.evaluate("[...document.querySelectorAll('.home .track')].some(t=>/3d\\(-[1-9]/.test(t.style.transform))"), "")
        click(".ritem", 2); page.wait_for_timeout(600); check("menu by mouse", "Categories" in text(".pagetitle"), text(".pagetitle"))
        click(".ritem", 4); page.wait_for_timeout(500); grab("03-settings"); check("settings for a PC", "Video player: Built-in" in text(".stitle"), text(".stitle"))
        # search with the real keyboard
        click(".ritem", 0); page.wait_for_timeout(400); page.keyboard.type("hevc film", delay=40); wait("document.querySelectorAll('.results .card').length===1", 60000); page.wait_for_timeout(700); grab("04-search")
        click(".results .card"); wait("document.querySelector('.dhead .btn')"); page.wait_for_timeout(700); grab("05-title")
        click(".dhead .btn"); page.mouse.move(400, 300)
        wait("document.documentElement.classList.contains('playing')"); page.wait_for_timeout(4000); c = colour(); grab("06-player")
        check("HEVC picture is visible through the page", c[0] > 150 and c[1] < 90 and c[2] < 90, c)
        t = prop("time-pos"); page.wait_for_timeout(1500); check("it plays", prop("time-pos") > t + 1, t); check("codecs", prop("track-list/0/codec") == "hevc", prop("track-list/0/codec"))
        check("the file's own subtitles are on", bool(prop("sid")) and "Line" in (prop("sub-text") or ""), (prop("sid"), prop("sub-text")))
        key("a"); page.wait_for_timeout(400); grab("07-audio"); check("audio list", "Hindi" in text(".opt") and "English" in text(".opt") and "DTS" in text(".opt"), text(".opt")); click(".opt", 1); page.wait_for_timeout(600); check("audio switched", prop("aid") == 2, prop("aid"))
        b = page.locator(".pbar").bounding_box(); page.mouse.move(b["x"] + 50, b["y"] + 20); page.mouse.click(b["x"] + b["width"] / 2, b["y"] + b["height"] / 2); page.wait_for_timeout(1800); t = prop("time-pos"); check("click on the bar jumps", 297 < t < 310, t)
        page.mouse.move(600, 420); page.mouse.click(600, 420); page.wait_for_timeout(700); check("click pauses", prop("pause") is True); key("Space"); page.wait_for_timeout(300); check("space plays", prop("pause") is False)
        page.mouse.wheel(0, 100); page.wait_for_timeout(300); check("wheel is the volume", prop("volume") == 95, prop("volume")); page.wait_for_timeout(6200)
        check("buttons and pointer hide", page.evaluate("document.documentElement.classList.contains('idle')")); grab("08-hidden")
        key("f"); page.wait_for_timeout(1500); check("full screen", page.evaluate("sam.window('isFullscreen')")); check("video still shows", colour()[0] > 150, colour()); grab("09-fullscreen"); key("Escape"); page.wait_for_timeout(1200); check("Esc leaves full screen first", not page.evaluate("sam.window('isFullscreen')") and page.evaluate("document.documentElement.classList.contains('playing')"))
        key("Backspace"); page.wait_for_timeout(900); check("back on the title page with Resume", "Resume" in text(".dhead .btn") and not page.evaluate("document.documentElement.classList.contains('playing')"), text(".dhead .btn")); grab("10-resume")
        # an MKV without an index
        click(".dhead .btn"); page.wait_for_timeout(2500); check("resumes there", prop("time-pos") > 300, prop("time-pos")); key("Backspace"); page.wait_for_timeout(500); key("Backspace"); page.wait_for_timeout(600)
        page.keyboard.press("Control+f"); page.wait_for_timeout(300); page.evaluate("0"); [page.keyboard.press("Backspace") for _ in range(12)]; page.keyboard.type("noindex", delay=40); page.wait_for_timeout(1200); click(".results .card"); wait("document.querySelector('.dhead .btn')"); page.wait_for_timeout(500); click(".dhead .btn"); page.wait_for_timeout(3500)
        t0 = time.time(); page.mouse.move(500, 400); page.wait_for_timeout(200); b = page.locator(".pbar").bounding_box(); page.mouse.click(b["x"] + b["width"] * .8, b["y"] + b["height"] / 2)
        page.wait_for_timeout(500); at = 0
        while time.time() - t0 < 45:
            at = prop("time-pos") or 0
            if at > 470 and not prop("seeking"): break
            page.wait_for_timeout(250)
        check(f"jump without an index ({time.time()-t0:.1f} s)", 470 < at < 500, at); page.wait_for_timeout(1500); check("and it goes on", (prop("time-pos") or 0) > at + .8 and not text(".pfail.show"), (prop("time-pos"), text(".pfail"))); grab("11-noindex")
        key("Backspace"); page.wait_for_timeout(500)
        # series: the next episode follows
        page.evaluate("0"); key("Escape"); page.wait_for_timeout(400); click(".ritem", 2); page.wait_for_timeout(400); click(".tile", 1); page.wait_for_timeout(900); click(".card"); wait("document.querySelectorAll('.erow').length>0"); page.mouse.wheel(0, 300); page.wait_for_timeout(600); grab("12-episodes"); click(".erow", 0)
        wait("document.querySelector('.upnext.show')", 30000); page.wait_for_timeout(300); grab("13-next"); click(".upnext .btn"); page.wait_for_timeout(2500); check("next episode", "E02" in (prop("path") or ""), prop("path")); key("Backspace"); page.wait_for_timeout(600)
        if POT:  # a stand-in that answers like PotPlayer
            click(".ritem", 4) if text(".ritem") else [key("Escape"), key("Escape"), click(".ritem", 4)]; page.wait_for_timeout(700)
            check("PotPlayer is found", "PotPlayer opens" in text(".ssub"), text(".ssub")); click(".setting", 3); page.wait_for_timeout(500); check("PotPlayer chosen", "Video player: PotPlayer" in text(".stitle"), text(".stitle"))
            page.keyboard.press("Control+f"); page.wait_for_timeout(300); [page.keyboard.press("Backspace") for _ in range(12)]; page.keyboard.type("noindex", delay=40); page.wait_for_timeout(1200); click(".results .card"); wait("document.querySelector('.dhead .btn')"); page.wait_for_timeout(500); click(".dhead .btn"); page.wait_for_timeout(1500)
            check("message while PotPlayer plays", "Playing in PotPlayer" in text(".modal"), text(".modal")); grab("14-potplayer"); wait("!document.querySelector('.modal')", 40000); page.wait_for_timeout(600)
            a = (POT.parent / "args.txt").read_text(); print("PotPlayer got:", a); check("address and place handed over", re.search(r'"http://127[^"]+Noindex[^"]+\.mkv" /new /seek=00:0[78]:', a) is not None, a)
            check("its place came back", "7:00 left" in text(".leftover"), text(".leftover"))
        check("no script errors", not errors, errors[:3])
        if WIN and os.environ.get("CI"): subprocess.run(["taskkill", "/IM", "mpv.exe", "/F"], capture_output=True); page.wait_for_timeout(500); page.evaluate("sam.mpv('loadfile','%s/TV/Some%%20Show%%20%%282020%%29/Season%%201/Some.Show.S01E02.mp4','replace')" % base); page.wait_for_timeout(4000); check("mpv comes back after a crash", (prop("time-pos") or 0) > .5)
        try: page.evaluate("sam.window('quit')")
        except Exception: pass  # the window is gone before it can answer
        proc.wait(15); time.sleep(1)
        left = subprocess.run(["tasklist"] if WIN else ["ps", "-A"], capture_output=True, text=True).stdout
        check("closes completely", not [l for l in left.splitlines() if "mpv" in l and "defunct" not in l], left)
finally:
    if proc.poll() is None: proc.kill()
print(f"\n{len(fails)} failed: {fails}" if fails else "\nAll checks passed"); sys.exit(1 if fails else 0)
