/** Video backends with one interface: Samsung's AVPlay on the TV, an HTML5 <video> in the browser preview. */
/* global webapis */
export const hasAvplay = () => typeof webapis !== 'undefined' && !!webapis.avplay;

const quiet = (fn) => { try { return fn(); } catch (e) { return undefined; } };

export class AvplayBackend {
  constructor(cb) { this.cb = cb; this.av = webapis.avplay; this.gen = 0; this.seeking = false; this.surface(); }

  /** The element Samsung's player shows its picture through. */
  surface() {
    if (typeof document === 'undefined') return;
    this.el = document.createElement('object');
    this.el.setAttribute('type', 'application/avplayer');
    document.body.insertBefore(this.el, document.body.firstChild);
  }

  open(url, startMs) {
    const gen = ++this.gen, av = this.av, live = () => gen === this.gen;
    this.seeking = false; this.nextSeek = null;
    quiet(() => av.stop()); quiet(() => av.close());
    try {
      av.open(url);
      av.setListener({
        onbufferingstart: () => live() && this.cb.buffering(true),
        onbufferingcomplete: () => live() && this.cb.buffering(false),
        onstreamcompleted: () => { if (live()) { quiet(() => av.stop()); this.cb.ended(); } },
        onerror: (e) => live() && this.cb.error(String(e)),
        onerrormsg: () => {},
        onsubtitlechange: (duration, text) => live() && this.cb.subtitle(text || '', +duration || 4000),
      });
      av.setDisplayRect(0, 0, 1920, 1080);
      quiet(() => av.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX'));
      quiet(() => { if (webapis.productinfo.isUdPanelSupported()) av.setStreamingProperty('SET_MODE_4K', 'TRUE'); });
      av.prepareAsync(() => {
        if (!live()) return;
        const go = () => { if (!live()) return; quiet(() => av.play()); this.cb.ready(); };
        // Resume point: seek while READY so the start of the film never flashes up.
        if (startMs > 0) { try { av.seekTo(startMs, go, go); } catch (e) { go(); } } else go();
      }, (e) => live() && this.cb.error(String((e && (e.name || e.message)) || e)));
    } catch (e) { setTimeout(() => live() && this.cb.error(String((e && (e.name || e.message)) || e)), 0); }
  }

  state() { return quiet(() => this.av.getState()) || 'NONE'; }
  playing() { return this.state() === 'PLAYING'; }
  play() { quiet(() => this.av.play()); }
  pause() { quiet(() => this.av.pause()); }
  time() { return quiet(() => this.av.getCurrentTime()) || 0; }
  duration() { return quiet(() => this.av.getDuration()) || 0; }

  /** AVPlay rejects overlapping seeks: the newest request waits for the running one. */
  seek(ms) {
    if (this.seeking) { this.nextSeek = ms; return; }
    this.seeking = true;
    const gen = this.gen;
    const done = () => {
      if (gen !== this.gen) return;
      this.seeking = false;
      if (this.nextSeek != null) { const n = this.nextSeek; this.nextSeek = null; this.seek(n); }
    };
    try { this.av.seekTo(ms, done, done); } catch (e) { done(); }
  }

  /** [{type, index, lang, channels, codec, name}] */
  tracks() {
    return (quiet(() => this.av.getTotalTrackInfo()) || []).filter((t) => t.type === 'AUDIO' || t.type === 'TEXT').map((t) => {
      const x = quiet(() => JSON.parse(t.extra_info)) || {};
      return { type: t.type, index: +t.index, lang: x.language || x.track_lang || '', channels: +x.channels || 0, codec: x.fourCC || x.codec_type || '', name: x.track_name || x.title || '' };
    });
  }
  currentAudio() {
    const c = (quiet(() => this.av.getCurrentStreamInfo()) || []).filter((t) => t.type === 'AUDIO')[0];
    return c ? +c.index : -1;
  }
  /** Audio can only be switched while playing; returns whether the TV accepted it. */
  select(type, index) { try { this.av.setSelectTrack(type, index); return true; } catch (e) { return false; } }

  suspend() { quiet(() => this.av.suspend()); }
  restore() { quiet(() => this.av.restore()); }
  close() {
    this.gen++;
    quiet(() => this.av.stop()); quiet(() => this.av.close());
    if (this.el) { this.el.parentNode.removeChild(this.el); this.el = null; }
  }
}

export class Html5Backend {
  constructor(cb) {
    this.cb = cb;
    const v = this.v = document.createElement('video');
    v.className = 'preview-video';
    document.body.insertBefore(v, document.body.firstChild);
    v.onwaiting = () => cb.buffering(true);
    v.onplaying = () => cb.buffering(false);
    v.onended = () => cb.ended();
    v.onerror = () => { if (v.getAttribute('src')) cb.error('PLAYER_ERROR_NOT_SUPPORTED_FILE'); };
  }
  open(url, startMs) {
    const v = this.v;
    v.src = url;
    v.onloadedmetadata = () => { if (startMs) v.currentTime = startMs / 1000; quiet(() => v.play().catch(() => {})); this.cb.ready(); };
  }
  playing() { return !this.v.paused && !this.v.ended; }
  play() { this.v.play().catch(() => {}); }
  pause() { this.v.pause(); }
  time() { return this.v.currentTime * 1000; }
  duration() { return (this.v.duration || 0) * 1000; }
  seek(ms) { this.v.currentTime = ms / 1000; }
  tracks() { return window.__previewTracks || []; }
  currentAudio() { return this.audio || 0; }
  select(type, index) { if (type === 'AUDIO') this.audio = index; return true; }
  suspend() { this.v.pause(); }
  restore() {}
  close() { this.v.removeAttribute('src'); this.v.load(); this.v.remove(); }
}
