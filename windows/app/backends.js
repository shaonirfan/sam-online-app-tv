/** mpv behind the page, with the same interface as the TV's AVPlay (tizen/src/backends.js). */
/* global sam */
const quiet = (p) => p.catch(() => {});
const set = (name, value) => quiet(sam.mpv('set_property', name, value));

export const hasAvplay = () => true;
export const sound = { volume: 100, mute: false };

export class AvplayBackend {
  constructor(cb) {
    this.cb = cb; this.p = {}; this.at = 0;
    this.all = true; // plays every container, codec and subtitle by itself
    this.off = sam.onMpv((e) => this.event(e));
  }

  async open(url, startMs) {
    const mine = this.gen = (this.gen || 0) + 1;
    this.entry = null; this.started = false; this.done = false; this.loaded = false; this.p = { pause: false };
    this.startMs = startMs || 0;
    try {
      await sam.mpv('set_property', 'pause', false);
      await sam.mpv('set_property', 'sid', 'no');
      await sam.mpv('set_property', 'aid', 'auto');
      await sam.mpv('set_property', 'start', startMs > 0 ? (startMs / 1000).toFixed(3) : 'none');
      set('volume', sound.volume); set('mute', sound.mute);
      const r = await sam.mpv('loadfile', url, 'replace');
      if (mine === this.gen && !this.closed) this.entry = r && r.playlist_entry_id;
    } catch (e) { if (mine === this.gen && !this.closed) this.cb.error('PLAYER_ERROR_' + e.message); }
  }

  event(e) {
    if (this.closed) return;
    if (e.event === 'property-change') {
      this.p[e.name] = e.data;
      if (e.name === 'time-pos') { if (e.data != null) { this.pos = e.data * 1000; this.at = Date.now(); } } else if (e.name === 'pause') this.at = Date.now();
      if (e.name === 'paused-for-cache' || e.name === 'seeking') { this.at = Date.now(); if (this.started) this.wait(); }
      return;
    }
    // Late news about the file before this one.
    if (e.event === 'start-file') { this.current = e.playlist_entry_id; return; }
    if (e.event === 'file-loaded') { this.loaded = true; return; }
    if (e.event === 'playback-restart' && this.loaded && !this.started) { this.started = true; this.cb.ready(); this.wait(); return; }
    if (e.event === 'end-file') {
      if (this.entry != null && e.playlist_entry_id !== this.entry) return;
      if (e.reason === 'eof') { this.done = true; this.cb.ended(); }
      if (e.reason === 'error') { this.done = true; this.cb.error(/loading failed/.test(e.file_error || '') ? 'PLAYER_ERROR_CONNECTION_FAILED' : 'PLAYER_ERROR_NOT_SUPPORTED_FILE'); }
      return;
    }
    if (e.event === 'gone') { this.done = true; this.cb.error('PLAYER_ERROR_' + e.reason); }
  }
  /** Short jumps shouldn't flash the waiting dots. */
  wait() {
    const busy = !!(this.p['paused-for-cache'] || this.p.seeking);
    clearTimeout(this.timer);
    if (busy) this.timer = setTimeout(() => { if (!this.closed) this.cb.buffering(true); }, 350); else this.cb.buffering(false);
  }

  running() { return this.started && !this.done && !this.p.pause && !this.p['paused-for-cache'] && !this.p.seeking; }
  playing() { return this.started && !this.done && !this.p.pause; }
  play() { this.p.pause = false; this.at = Date.now(); set('pause', false); }
  pause() { this.pos = this.time(); this.p.pause = true; set('pause', true); }
  time() { return this.pos == null || !this.started ? this.startMs : this.pos + (this.running() ? Math.min(500, Date.now() - this.at) : 0); }
  duration() { return (this.p.duration || 0) * 1000; }
  seek(ms) { quiet(sam.mpv('seek', ms / 1000, 'absolute')); }

  tracks() {
    return (this.p['track-list'] || []).filter((t) => t.type === 'audio' || t.type === 'sub').map((t) => {
      const c = t.codec || '', picture = /pgs|dvd|dvb|xsub/.test(c);
      return { type: t.type === 'sub' ? 'TEXT' : 'AUDIO', index: t.id, lang: t.lang || '', channels: t['demux-channel-count'] || t['audio-channels'] || 0, codec: c, name: t.title || '', forced: !!t.forced, isDefault: !!t.default, text: !picture, picture };
    });
  }
  currentAudio() { const a = (this.p['track-list'] || []).filter((t) => t.type === 'audio' && t.selected)[0]; return a ? a.id : -1; }
  select(type, index) { set(type === 'AUDIO' ? 'aid' : 'sid', index); return true; }
  hideSubs() { set('sid', 'no'); }
  subDelay(ms) { set('sub-delay', ms / 1000); }
  /** Keeps mpv's own subtitles clear of the buttons. */
  raiseSubs(up) { if (up !== this.up) { this.up = up; set('sub-pos', up ? 72 : 97); } }

  suspend() {} // a covered window keeps playing, as people expect on a computer
  restore() {}
  close() { this.closed = true; this.off(); clearTimeout(this.timer); quiet(sam.mpv('stop')); }
}
export { AvplayBackend as Html5Backend };
