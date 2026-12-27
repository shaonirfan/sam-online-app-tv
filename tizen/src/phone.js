/**
 * Subtitles sent from a phone. The TV can't be reached from outside, so both sides meet on ntfy.sh:
 * the phone's page (docs/index.html) uploads a file to a channel only this TV's code names, the TV listens there.
 */
import { decodeText, parseSubtitle } from './subtitles.js';
import { idbGet, idbSet, load, save } from './store.js';
import { request } from './http.js';

const real = { server: 'https://ntfy.sh', page: 'https://shaonirfan.github.io/sam-online-app-tv/' };
let at = real;
export const setPhoneServer = (x) => { at = x; }; // tests
const CHARS = '23456789abcdefghjkmnpqrstuvwxyz', MAX = 3 * 1024 * 1024;

export function randomCode() {
  const out = [], b = new Uint8Array(1);
  while (out.length < 12) { crypto.getRandomValues(b); if (b[0] < 248) out.push(CHARS[b[0] % 31]); } // 248 = 8 * 31: every letter equally likely
  return out.join('');
}
export function newCode() { const code = randomCode(); save('phone', { code }); return code; }
/** The code is made the first time it's shown; until then the TV talks to nobody. */
export const pairedCode = () => load('phone', {}).code || null;
export const showCode = (c) => c.replace(/(.{4})(?=.)/g, '$1-');
export const pageUrl = (c) => at.page + '#' + c;
const topic = (c) => 'sam-online-tv-' + c;

const key = (videoUrl) => 'phone|' + videoUrl;
export const cachedPhone = (videoUrl) => idbGet('kv', key(videoUrl));
export const savePhone = (videoUrl, sub) => idbSet('kv', key(videoUrl), sub);

/** Reads one announced file. Only files on the meeting server itself are fetched. */
export async function receive(m) {
  const a = m.attachment;
  if (!a || a.url.indexOf(at.server + '/file/') !== 0) throw new Error('No file arrived');
  if (a.size > MAX) throw new Error('The file is too big for a subtitle');
  const r = await request(a.url, { binary: true, timeout: 20000 });
  if (r.status !== 200) throw new Error('The file could not be fetched (HTTP ' + r.status + ')');
  const text = decodeText(r.data);
  if (!parseSubtitle(text).length) throw new Error('No subtitle lines found in it');
  return { name: String(a.name || 'Subtitle').slice(0, 120), text, offset: 0 };
}

/** Listens until close(). on: {file(sub), failed(error, name), state(bool connected)} */
export function listen(code, on) {
  const seen = load('phoneSeen', []);
  let es = null, timer = 0, closed = false;
  const open = () => {
    es = new EventSource(at.server + '/' + topic(code) + '/sse?since=10m');
    es.addEventListener('open', () => on.state(true));
    es.onmessage = async (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch (x) { return; }
      if (m.event !== 'message' || seen.indexOf(m.id) >= 0) return;
      seen.push(m.id);
      if (seen.length > 40) seen.shift();
      save('phoneSeen', seen);
      try { const s = await receive(m); if (!closed) on.file(s); } catch (x) { if (!closed) on.failed(x, m.attachment && m.attachment.name); }
    };
    es.onerror = () => {
      if (closed) return;
      on.state(false);
      if (es.readyState === 2) { clearTimeout(timer); timer = setTimeout(open, 15000); } // refused: the browser doesn't retry that itself
    };
  };
  open();
  return { close() { closed = true; clearTimeout(timer); es.close(); } };
}

// ---------------------------------------------------------------- a Gemini key pasted on the phone
/*
 * ntfy.sh passes the message on, so it must not be able to read it. The QR code carries a one-time pad that only
 * the TV and the phone that scanned it know; the part of an address after # is never sent to any server.
 */
const PAD = 96, B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const to64 = (b) => { let s = ''; for (let i = 0; i < b.length; i += 3) { const n = (b[i] << 16) | ((b[i + 1] || 0) << 8) | (b[i + 2] || 0); s += B64[n >> 18] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : '') + (i + 2 < b.length ? B64[n & 63] : ''); } return s; };
const from64 = (s) => { const out = []; let n = 0, bits = 0; for (let i = 0; i < s.length; i++) { const v = B64.indexOf(s[i]); if (v < 0) return []; n = ((n << 6) | v) & 0xffffff; bits += 6; if (bits >= 8) { bits -= 8; out.push((n >> bits) & 255); } } return out; };

/** A one-time meeting point for one key: {link, close()}. on: {state(bool), key(text) -> Promise of null or what is wrong} */
export function receiveKey(on) {
  const code = randomCode(), pad = new Uint8Array(PAD), t = topic(code) + '-key';
  crypto.getRandomValues(pad);
  const es = new EventSource(at.server + '/' + t + '/sse');
  let used = false;
  es.addEventListener('open', () => on.state(true));
  es.onerror = () => on.state(false);
  es.onmessage = async (e) => {
    let c;
    try { const m = JSON.parse(e.data); if (m.event !== 'message') return; c = from64(JSON.parse(m.message).key); } catch (x) { return; }
    if (used || c.length !== PAD) return;
    used = true; // a pad is good for one message only
    es.close();
    const p = c.map((v, i) => v ^ pad[i]), key = String.fromCharCode.apply(null, p.slice(1, 1 + p[0]));
    const wrong = /^[\x21-\x7e]{10,95}$/.test(key) ? await on.key(key) : "That doesn't look like a key";
    request(at.server + '/' + t + '-tv', { method: 'POST', body: JSON.stringify(wrong ? { ok: false, text: wrong } : { ok: true }), timeout: 10000 }).catch(() => {});
  };
  return { link: at.page + '#k=' + code + '.' + to64(pad), close() { used = true; es.close(); } };
}

/** Tells the phone what happened. */
export function answer(code, what) {
  return request(at.server + '/' + topic(code) + '-tv', { method: 'POST', body: JSON.stringify(what), timeout: 10000 }).catch(() => {});
}
