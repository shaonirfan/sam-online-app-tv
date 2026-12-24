import ctypes, os, re, subprocess, sys, tempfile, time, http.server, threading, glob
from ctypes import wintypes as W
from pathlib import Path
from PIL import ImageGrab
O = Path(sys.argv[1]); O.mkdir(exist_ok=True); u = ctypes.windll.user32
print(subprocess.run('reg query HKCU\\Software\\DAUM /s /f ProgramPath & reg query "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths" /f Pot /k & reg query HKLM\\SOFTWARE\\DAUM /s', shell=True, capture_output=True, text=True).stdout[:3000])
E = [f for b in (r"C:\Program Files", r"C:\Program Files (x86)", os.environ["LOCALAPPDATA"]) for f in glob.glob(b + r"\**\PotPlayer*.exe", recursive=True)]
print("EXES", E, flush=True)
exe = [e for e in E if "Mini" in e][0]
T = Path(tempfile.mkdtemp()); d = T / "Movies" / "(2024)" / "Red Film (2024) [Dual Audio]"; d.mkdir(parents=True); f = d / "Red.Film.(2024).[1080p].mkv"
subprocess.run(["ffmpeg","-loglevel","error","-y","-f","lavfi","-i","color=c=red:s=1280x720:r=24:d=600","-f","lavfi","-i","sine=d=600","-c:v","libx264","-preset","ultrafast","-c:a","aac",str(f)],check=True)
(d/"a.srt").write_text("1\n00:00:01,000 --> 00:09:50,000\nHELLO SUB\n")
class H(http.server.SimpleHTTPRequestHandler):
    protocol_version="HTTP/1.1"
    def __init__(s,*a,**k): super().__init__(*a,directory=str(T),**k)
    def log_message(s,f,*a): print("   srv",*a,s.headers.get("Range"),s.headers.get("User-Agent"),flush=True)
    def do_GET(s):
        p=s.translate_path(s.path)
        if not os.path.isfile(p): return super().do_GET()
        n=os.path.getsize(p); m=re.match(r"bytes=(\d+)-(\d*)",s.headers.get("Range","")); a=int(m[1]) if m else 0; z=min(int(m[2] or n-1),n-1) if m else n-1
        s.send_response(206 if m else 200); s.send_header("Accept-Ranges","bytes"); s.send_header("Content-Length",str(z-a+1))
        if m: s.send_header("Content-Range",f"bytes {a}-{z}/{n}")
        s.end_headers()
        try:
            with open(p,"rb") as g: g.seek(a); s.wfile.write(g.read(z-a+1))
        except OSError: s.close_connection=True
s=http.server.ThreadingHTTPServer(("127.0.0.1",0),H); threading.Thread(target=s.serve_forever,daemon=True).start()
b=f"http://127.0.0.1:{s.server_port}/Movies/%282024%29/Red%20Film%20%282024%29%20%5BDual%20Audio%5D/"; U=b+"Red.Film.%282024%29.%5B1080p%5D.mkv"
def wins():
    L=[]
    @ctypes.WINFUNCTYPE(W.BOOL,W.HWND,W.LPARAM)
    def cb(h,l):
        c=ctypes.create_unicode_buffer(99);u.GetClassNameW(h,c,99);t=ctypes.create_unicode_buffer(200);u.GetWindowTextW(h,t,200);p=W.DWORD();u.GetWindowThreadProcessId(h,ctypes.byref(p))
        if "Pot" in c.value or "Pot" in t.value: L.append((h,c.value,t.value,p.value,u.IsWindowVisible(h)))
        return True
    u.EnumWindows(cb,0); return L
def run(n,line,wait=14):
    print("=====",n,line,flush=True); p=subprocess.Popen('"'+exe+'" '+line)
    time.sleep(wait); print("  started pid",p.pid,"exit",p.poll())
    for h,c,t,pid,v in wins():
        q=[u.SendMessageW(h,0x400,w,0) for w in (0x5004,0x5002,0x5006)] if c.startswith("PotPlayer") else None
        print("  ",c,"|",t,"|",pid,v,q)
    ImageGrab.grab().save(O/(n+".png")); 
    try: print("  pixel", ImageGrab.grab().convert("RGB").getpixel((512,300)),flush=True)
    except Exception as e: print(e)
def kill(): subprocess.run("taskkill /F /IM PotPlayerMini64.exe & taskkill /F /IM PotPlayer64.exe & taskkill /F /IM PotPlayerMini.exe",shell=True,capture_output=True); time.sleep(1)
run("0first",f'"{U}"',20); kill()
run("1plain",f'"{U}"'); kill()
run("2new_seek",f'"{U}" /new /seek=00:03:00'); kill()
run("3seek",f'"{U}" /seek=00:03:00'); kill()
run("4seek_sub",f'"{U}" /seek=00:03:00 /sub="{b}a.srt"'); 
run("5second_while_open",f'"{U}" /current /seek=00:05:00'); kill()
run("6new_sub",f'"{U}" /new /seek=00:03:00 /sub="{b}a.srt"'); kill()
m=T/"list.m3u8"; m.write_text(f"#EXTM3U\n#EXTINF:600,Red Film One\n{U}\n#EXTINF:600,Second One\n{U}?2\n",encoding="utf-8"); run("7m3u",f'"{m}" /seek=00:03:00'); kill()
