/** Optional external player: finds PotPlayer, starts it at a position and reports how far it got. */
const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const NAMES = /^PotPlayer(Mini)?(64)?\.exe$/i;

function reg(key, value) {
  return new Promise((r) => execFile('reg', ['query', key, ...(value ? ['/v', value] : ['/ve'])], { windowsHide: true }, (e, out) => { const m = !e && /REG_SZ\s+(.+?)\s*$/m.exec(out); r(m ? m[1].replace(/^"|"$/g, '') : null); }));
}
const isPot = (f) => !!f && NAMES.test(path.win32.basename(f)) && fs.existsSync(f);

async function find(chosen) {
  if (isPot(chosen)) return chosen;
  if (process.platform !== 'win32') return null;
  const list = [];
  for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')]) {
    if (base) for (const d of ['DAUM\\PotPlayer', 'PotPlayer', 'Kakao\\PotPlayer', 'PotPlayer64']) for (const f of ['PotPlayerMini64.exe', 'PotPlayer64.exe', 'PotPlayerMini.exe', 'PotPlayer.exe']) list.push(path.join(base, d, f));
  }
  const hit = list.find(isPot);
  if (hit) return hit;
  for (const exe of ['PotPlayerMini64.exe', 'PotPlayerMini.exe']) for (const hive of ['HKLM', 'HKCU']) {
    const f = await reg(hive + '\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\' + exe);
    if (isPot(f)) return f;
  }
  for (const k of ['PotPlayer64', 'PotPlayerMini64', 'PotPlayer', 'PotPlayerMini']) {
    const f = await reg('HKCU\\Software\\DAUM\\' + k, 'ProgramPath');
    if (isPot(f)) return f;
    const g = f && ['PotPlayerMini64.exe', 'PotPlayerMini.exe'].map((n) => path.join(f, n)).find(isPot);
    if (g) return g;
  }
  return null;
}

const clock = (ms) => { const t = Math.floor(ms / 1000), p = (n) => String(n).padStart(2, '0'); return p(Math.floor(t / 3600)) + ':' + p(Math.floor(t / 60) % 60) + ':' + p(t % 60); };

const web = (u) => { const x = new URL(u); if (!/^https?:$/.test(x.protocol)) throw new Error('Not a web address'); return x.href.replace(/"/g, '%22'); };

/** o: {items: [{url, title}], start (ms), sub}. One video opens directly; several go in as a playlist file. */
function commandLine(o, listFile) {
  const args = ['"' + (listFile || web(o.items[0].url)) + '"', '/new']; // a window of its own, so we can tell when it is closed
  if (!listFile && o.start > 0) args.push('/seek=' + clock(o.start));
  if (o.sub) args.push('/sub="' + web(o.sub) + '"');
  return args;
}
/** One line each and no two alike: PotPlayer's window title is all that tells which one is playing. */
function names(items) {
  const n = {};
  return items.map((i) => { const t = String(i.title).replace(/\s+/g, ' ').trim(); n[t] = (n[t] || 0) + 1; return n[t] > 1 ? t + ' (' + n[t] + ')' : t; });
}
const playlist = (items) => { const t = names(items); return '#EXTM3U\n' + items.map((i, k) => '#EXTINF:-1,' + t[k] + '\n' + web(i.url) + '\n').join(''); };
/** "Some Show E02 - PotPlayer" -> its place in the list; -1 when unsure, so nothing is saved for the wrong episode. */
const indexIn = (title, items) => (items.length === 1 ? 0 : names(items).indexOf(title.replace(/ - PotPlayer.*$/, '').replace(/\s+/g, ' ').trim()));

// PotPlayer answers WM_USER messages with its position; the script prints "position duration title" until it is closed.
// A playlist can't be told where to start, so the first position is set the same way once the video is open.
const WATCH = `$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type 'using System;using System.Text;using System.Runtime.InteropServices;public class W{public delegate bool F(IntPtr h,IntPtr l);[DllImport("user32.dll")]public static extern bool EnumWindows(F f,IntPtr l);[DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern int GetClassName(IntPtr h,StringBuilder s,int n);[DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern int GetWindowText(IntPtr h,StringBuilder s,int n);[DllImport("user32.dll")]public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);[DllImport("user32.dll")]public static extern IntPtr SendMessageTimeout(IntPtr h,uint m,IntPtr w,IntPtr l,uint f,uint t,out IntPtr r);
public static IntPtr Find(uint pid){IntPtr r=IntPtr.Zero;EnumWindows((h,l)=>{uint p;GetWindowThreadProcessId(h,out p);if(p!=pid)return true;var s=new StringBuilder(64);GetClassName(h,s,64);if(s.ToString().StartsWith("PotPlayer")){r=h;return false;}return true;},IntPtr.Zero);return r;}
public static string Title(IntPtr h){var s=new StringBuilder(400);GetWindowText(h,s,400);return s.ToString();}
public static long Ask(IntPtr h,int w,long l){IntPtr r;SendMessageTimeout(h,0x400,(IntPtr)w,(IntPtr)l,2,1000,out r);return r.ToInt64();}}'
$start=[long]$env:POT_START
while(Get-Process -Id $env:POT_PID -ErrorAction SilentlyContinue){$h=[W]::Find([uint32]$env:POT_PID);if($h -ne [IntPtr]::Zero){$d=[W]::Ask($h,0x5002,0);if($d -gt 0){if($start -gt 0){if([W]::Ask($h,0x5006,0) -eq 2){Start-Sleep -Milliseconds 700;[void][W]::Ask($h,0x5005,$start);$start=0}}else{[Console]::Out.WriteLine("$([W]::Ask($h,0x5004,0)) $d $([W]::Title($h))")}}};Start-Sleep -Milliseconds 600}`;

/** onProgress(index in items, pos, dur) while it plays; onExit() when PotPlayer is closed. */
function play(exe, o, tmp, onProgress, onExit) {
  let list = null;
  if (o.items.length > 1) { list = path.join(tmp, 'SAM Online TV.m3u8'); fs.writeFileSync(list, playlist(o.items), 'utf8'); }
  return new Promise((yes, no) => {
    // argv0 must be quoted by hand: with verbatim arguments Node leaves "C:\Program Files\…" bare and PotPlayer
    // then reads "Files\DAUM\…" as the thing to play.
    const p = spawn(exe, commandLine(o, list), { argv0: '"' + exe + '"', windowsVerbatimArguments: true, stdio: 'ignore' });
    p.once('error', no);
    p.once('spawn', () => {
      yes();
      if (process.platform !== 'win32') { p.once('exit', () => onExit()); return; }
      const w = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(WATCH, 'utf16le').toString('base64')], { windowsHide: true, env: { ...process.env, POT_PID: String(p.pid), POT_START: list ? String(Math.round(o.start || 0)) : '0' }, stdio: ['ignore', 'pipe', 'ignore'] });
      let rest = '';
      w.on('error', () => {});
      w.stdout.setEncoding('utf8');
      w.stdout.on('data', (d) => {
        const l = (rest + d).split(/\r?\n/);
        rest = l.pop();
        l.forEach((x) => { const m = /^\uFEFF?(\d+) (\d+) (.*)$/.exec(x), i = m ? indexIn(m[3], o.items) : -1; if (i >= 0) onProgress(i, +m[1], +m[2]); });
      });
      p.once('exit', () => { w.kill(); onExit(); });
    });
  });
}
module.exports = { find, play, commandLine, playlist, indexIn, isPot };
