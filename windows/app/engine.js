/** The mpv process behind the page, as one object with properties and events. */
/* global sam */
export const quiet = (p) => p.catch(() => {});
export const set = (name, value) => quiet(sam.mpv('set_property', name, value));
export const get = (name) => sam.mpv('get_property', name).catch(() => null);

export class Engine {
  /** on: {ready(), waiting(bool), ended(), failed(code), change(name)} */
  constructor(on) { this.on = on; this.p = {}; this.at = 0; this.off = sam.onMpv((e) => this.event(e)); }

  async open(url, startMs, props) {
    const mine = this.gen = (this.gen || 0) + 1;
    this.entry = null; this.started = this.done = this.loaded = false; this.pos = null; this.startMs = startMs || 0;
    this.p = { pause: false, speed: this.p.speed };
    try {
      const all = { pause: false, sid: 'no', aid: 'auto', 'sub-delay': 0, 'audio-delay': 0, 'ab-loop-a': 'no', 'ab-loop-b': 'no', start: startMs > 0 ? (startMs / 1000).toFixed(3) : 'none', ...props };
      for (const [k, v] of Object.entries(all)) await sam.mpv('set_property', k, v);
      if (mine !== this.gen || this.closed) return;
      const r = await sam.mpv('loadfile', url, 'replace');
      if (mine === this.gen) this.entry = r && r.playlist_entry_id;
    } catch (e) { if (mine === this.gen && !this.closed) this.on.failed('ENGINE ' + e.message); }
  }

  event(e) {
    if (this.closed) return;
    if (e.event === 'property-change') {
      this.p[e.name] = e.data;
      if (e.name === 'time-pos') { if (e.data != null) { this.pos = e.data * 1000; this.at = Date.now(); } return; }
      if (e.name === 'pause' || e.name === 'seeking' || e.name === 'paused-for-cache') this.at = Date.now();
      if ((e.name === 'paused-for-cache' || e.name === 'seeking') && this.started) this.wait();
      this.on.change(e.name);
      return;
    }
    if (e.event === 'file-loaded') { this.loaded = true; return; }
    if (e.event === 'playback-restart' && this.loaded && !this.started) { this.started = true; this.on.ready(); this.wait(); return; }
    if (e.event === 'end-file') {
      if (this.entry != null && e.playlist_entry_id !== this.entry) return; // late news about the file before this one
      if (e.reason === 'eof') { this.done = true; this.on.ended(); }
      if (e.reason === 'error') { this.done = true; this.on.failed(/loading failed/.test(e.file_error || '') ? 'CONNECTION' : 'FORMAT'); }
      return;
    }
    if (e.event === 'gone') { this.done = true; this.on.failed('ENGINE ' + e.reason); }
  }
  /** Short jumps shouldn't flash the waiting sign. */
  wait() {
    const busy = !!(this.p['paused-for-cache'] || this.p.seeking);
    clearTimeout(this.timer);
    if (busy) this.timer = setTimeout(() => { if (!this.closed) this.on.waiting(true); }, 350); else this.on.waiting(false);
  }

  get playing() { return !!this.started && !this.done && !this.p.pause; }
  get time() {
    if (this.pos == null || !this.started) return this.startMs || 0;
    return this.pos + (this.playing && !this.p['paused-for-cache'] && !this.p.seeking ? Math.min(400, Date.now() - this.at) * (this.p.speed || 1) : 0);
  }
  get duration() { return (this.p.duration || 0) * 1000; }
  get buffered() { return (this.p['demuxer-cache-time'] || 0) * 1000; }
  pause(on) { this.pos = this.time; this.at = Date.now(); this.p.pause = on; set('pause', on); this.on.change('pause'); }
  seek(ms) { this.pos = ms; this.at = Date.now(); quiet(sam.mpv('seek', ms / 1000, 'absolute')); }

  tracks(type) {
    return (this.p['track-list'] || []).filter((t) => t.type === type).map((t) => {
      const c = t.codec || '', picture = /pgs|dvd|dvb|xsub/.test(c);
      return { type: type === 'sub' ? 'TEXT' : 'AUDIO', index: t.id, lang: t.lang || '', channels: t['demux-channel-count'] || 0, codec: c, name: t.title || '', forced: !!t.forced, isDefault: !!t.default, text: !picture, picture, selected: !!t.selected, added: !!t.external };
    });
  }
  close() { this.closed = true; this.off(); clearTimeout(this.timer); quiet(sam.mpv('stop')); }
}
