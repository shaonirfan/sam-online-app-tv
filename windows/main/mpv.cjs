/** Runs the bundled mpv inside our window and talks to it over its JSON pipe. */
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const OBSERVE = ['time-pos', 'duration', 'pause', 'paused-for-cache', 'cache-buffering-state', 'seeking', 'track-list', 'chapter-list', 'demuxer-cache-time', 'speed', 'sub-delay', 'audio-delay', 'ab-loop-a', 'ab-loop-b'];
const win = process.platform === 'win32';

class Mpv {
  /** exe: path of mpv; wid: native handle of the window to draw in; emit(event) gets everything mpv reports. */
  constructor(exe, wid, emit) { this.exe = exe; this.wid = wid; this.emit = emit; this.n = 0; this.waiting = new Map(); }

  /** Starts mpv if needed; resolves when it takes commands. */
  start() {
    if (this.up) return this.up;
    const up = this.up = this.launch();
    up.catch(() => { if (this.up === up) this.up = null; });
    return up;
  }

  async launch() {
    const id = 'sam-online-mpv-' + process.pid + '-' + Date.now();
    const pipe = win ? '\\\\.\\pipe\\' + id : path.join(os.tmpdir(), id);
    const args = ['--no-config', '--idle=yes', '--force-window=yes', '--wid=' + this.wid, '--input-ipc-server=' + pipe,
      '--no-terminal', '--load-scripts=no', '--ytdl=no', '--osc=no', '--osd-level=0', '--osd-bar=no',
      '--input-default-bindings=no', '--input-vo-keyboard=no', '--cursor-autohide=no', '--keep-open=no',
      '--hwdec=auto-safe', '--sub-auto=no', '--sid=no', '--volume-max=130',
      '--sub-font=Segoe UI Semibold', '--sub-border-size=2.2', '--sub-shadow-offset=1', '--hr-seek=yes',
      '--cache=yes', '--demuxer-max-bytes=256MiB', '--demuxer-max-back-bytes=96MiB', '--demuxer-readahead-secs=60', '--network-timeout=20',
      ...(process.env.SAM_MPV_ARGS ? process.env.SAM_MPV_ARGS.split(' ') : [])];
    const p = this.proc = spawn(this.exe, args, { stdio: 'ignore', windowsHide: true });
    let gone = null;
    const ended = new Promise((_, no) => {
      const stop = (why) => { if (gone) return; gone = new Error(why); no(gone); this.closed(p, why); };
      p.on('error', (e) => stop('mpv could not start: ' + e.message));
      p.on('exit', (code) => stop('mpv stopped (' + code + ')'));
    });
    ended.catch(() => {});
    const sock = await Promise.race([ended, this.connect(pipe, () => gone)]);
    this.sock = sock;
    let rest = '';
    sock.setEncoding('utf8');
    sock.on('error', () => {});
    sock.on('data', (d) => {
      const lines = (rest + d).split('\n');
      rest = lines.pop();
      lines.forEach((l) => { let m; try { m = JSON.parse(l); } catch (e) { return; } this.message(m); });
    });
    OBSERVE.forEach((name, i) => this.write(['observe_property', i + 1, name]));
  }

  async connect(pipe, gone) {
    for (let i = 0; i < 200 && !gone(); i++) {
      const s = await new Promise((r) => { const c = net.connect(pipe); c.once('connect', () => r(c)); c.once('error', () => { c.destroy(); r(null); }); });
      if (s) return s;
      await new Promise((r) => setTimeout(r, 75));
    }
    throw gone() || new Error('mpv does not answer');
  }

  message(m) {
    const w = m.request_id && this.waiting.get(m.request_id);
    if (w) { this.waiting.delete(m.request_id); if (m.error === 'success') w.yes(m.data); else w.no(new Error(m.error)); return; }
    if (m.event) this.emit(m);
  }

  write(command) {
    return new Promise((yes, no) => {
      const id = ++this.n;
      this.waiting.set(id, { yes, no });
      if (!this.sock || this.sock.destroyed) { this.waiting.delete(id); no(new Error('mpv is not running')); return; }
      this.sock.write(JSON.stringify({ command, request_id: id }) + '\n');
    });
  }
  async command(command) { await this.start(); return this.write(command); }

  closed(p, why) {
    if (this.proc !== p) return;
    this.proc = this.sock = this.up = null;
    this.waiting.forEach((w) => w.no(new Error(why)));
    this.waiting.clear();
    if (!this.quitting) this.emit({ event: 'gone', reason: why });
  }
  quit() { this.quitting = true; if (this.proc) { const p = this.proc; if (this.sock) this.sock.destroy(); p.kill('SIGKILL'); } } // nothing to save in there, so don't wait for it
}

/** The mpv that came with the app, else the system's (development). */
function findMpv(resources) {
  const own = [path.join(resources || '', 'mpv', 'mpv.exe'), path.join(__dirname, '..', 'mpv', 'mpv.exe')];
  return process.env.SAM_MPV || (win && own.find((f) => fs.existsSync(f))) || 'mpv';
}
module.exports = { Mpv, findMpv };
