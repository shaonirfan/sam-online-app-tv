import ctypes, os, subprocess, sys, tempfile, time, json, functools, http.server, threading
from ctypes import wintypes as W
from pathlib import Path
from PIL import ImageGrab
from playwright.sync_api import sync_playwright
u = ctypes.windll.user32; OUT = Path(sys.argv[1]); OUT.mkdir(exist_ok=True, parents=True); EXE = sys.argv[2]
T = Path(tempfile.mkdtemp()); subprocess.run(["ffmpeg","-loglevel","error","-y","-f","lavfi","-i","color=c=red:s=1280x720:r=24:d=300","-c:v","libx264","-preset","ultrafast",str(T/"r.mp4")],check=True)
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
s = http.server.ThreadingHTTPServer(("127.0.0.1",0), functools.partial(H, directory=str(T))); threading.Thread(target=s.serve_forever,daemon=True).start()
u.GetWindow.restype = W.HWND; u.GetWindow.argtypes=[W.HWND,W.UINT]; u.SetWindowPos.argtypes=[W.HWND,W.HWND,ctypes.c_int,ctypes.c_int,ctypes.c_int,ctypes.c_int,W.UINT]
def info(h):
    c = ctypes.create_unicode_buffer(99); u.GetClassNameW(h,c,99); r=W.RECT(); u.GetWindowRect(h,ctypes.byref(r)); p=W.DWORD(); u.GetWindowThreadProcessId(h,ctypes.byref(p))
    return f"{h:x} {c.value} pid{p.value} vis{u.IsWindowVisible(h)} {r.left},{r.top},{r.right},{r.bottom} st{u.GetWindowLongW(h,-16)&0xffffffff:x} ex{u.GetWindowLongW(h,-20)&0xffffffff:x}"
def kids(h, d=1):
    c = u.GetWindow(h,5)
    while c: print("  "*d, info(c)); kids(c,d+1); c = u.GetWindow(c,2)
def tops():
    L=[]
    @ctypes.WINFUNCTYPE(W.BOOL,W.HWND,W.LPARAM)
    def f(h,l):
        t=ctypes.create_unicode_buffer(99); u.GetWindowTextW(h,t,99)
        if u.IsWindowVisible(h) and t.value=="SAM Online TV": L.append(h)
        return True
    u.EnumWindows(f,0); return L
def run(name, args="", appargs=(), extra={}):
    print("=====",name,args,appargs,extra,flush=True)
    log=T/(name+".log"); env=dict(os.environ,SAM_PREVIEW='{"categories":[]}',SAM_DATA=str(T/name),SAM_MPV_ARGS=("--ao=null --log-file="+str(log)+" "+args).strip(),**extra)
    p=subprocess.Popen([EXE,"--remote-debugging-port=9333",*appargs],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        with sync_playwright() as pw:
            for _ in range(40):
                try: b=pw.chromium.connect_over_cdp("http://127.0.0.1:9333"); break
                except Exception: time.sleep(1)
            g=b.contexts[0].pages[0]; time.sleep(4)
            g.evaluate("u=>{document.documentElement.classList.add('playing');document.getElementById('app').style.opacity=0;return sam.mpv('loadfile',u,'replace')}", f"http://127.0.0.1:{s.server_port}/r.mp4"); time.sleep(4)
            for q in ("current-vo","current-gpu-context","vo-configured","osd-width","osd-height","hwdec-current"):
                try: print(q, g.evaluate("n=>sam.mpv('get_property',n)",q))
                except Exception as e: print(q,"-",str(e)[:80])
            for h in tops(): print(info(h)); kids(h)
            im=ImageGrab.grab().convert("RGB"); im.save(OUT/f"{name}.png"); print("PIXEL",im.getpixel((512,350)),flush=True)
            for h in tops():
                c=u.GetWindow(h,5)
                while c:
                    t=ctypes.create_unicode_buffer(99); u.GetClassNameW(c,t,99)
                    if t.value=="mpv": u.SetWindowPos(c,0,0,0,0,0,0x13)
                    c=u.GetWindow(c,2)
            time.sleep(1); print("PIXEL after raise",ImageGrab.grab().convert("RGB").getpixel((512,350)),flush=True)
    except Exception as e: print("ERR",str(e)[:300])
    finally: subprocess.run(["taskkill","/PID",str(p.pid),"/T","/F"],capture_output=True); time.sleep(2)
    if log.exists(): print("\n".join(l for l in log.read_text(errors="replace").splitlines() if any(k in l for k in ("[e]","[w]","vo/","[f]")))[:1800])
run("default")
run("bitblt","--d3d11-flip=no")
run("d3d9","--vo=direct3d")
run("warp","--gpu-api=d3d11 --d3d11-warp=yes")
run("nodcomp","",("--disable-direct-composition",))
run("nogpu","",("--disable-gpu",))
