/**
 * Requests to Natural BD, with cookies of their own that stay on this computer. The site hands out a short pass to
 * people on its partner lines (it looks at the line, nobody can ask for more) and a sign-in through a code; both are
 * fetched here exactly as its own pages do it.
 */
const { session } = require('electron');

const at = (() => { try { return JSON.parse(process.env.SAM_PREVIEW || '{}').natural; } catch (e) { return null; } })() || {};
const BASE = at.base || 'https://naturalbd.com', PASS = at.pass || 'https://check.srzone.live/pass';
const RENEW = 8 * 60 * 1000, POST = /^\/api\/(streams\/(movie|episode)|v1\/livetv\/play\/[\w.%-]+|v1\/auth\/(logout|device\/(start|poll)))$/;
let got = 0, asking = null;

const jar = () => session.fromPartition('persist:naturalbd');
async function pass(again) {
  if (!again && Date.now() - got < RENEW) return;
  if (!asking) {
    asking = (async () => {
      const r = await jar().fetch(PASS, { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(12000) });
      const p = r.ok ? (await r.json()).pass : null;
      if (!p) return;
      await jar().cookies.set({ url: BASE, name: 'net_pass', value: String(p), path: '/', secure: BASE.startsWith('https:'), sameSite: 'lax', expirationDate: Date.now() / 1000 + 840 });
      got = Date.now();
    })().catch(() => {}).finally(() => { asking = null; });
  }
  await asking;
}

/** o: {path, body}: a path on the site, sent as JSON when there is a body (null: a POST without one). -> {status, data} */
async function request(o) {
  const url = new URL(String(o.path), BASE);
  if (url.origin !== new URL(BASE).origin || (o.body !== undefined && !POST.test(url.pathname))) throw new Error('Not allowed');
  const send = async () => {
    const r = await jar().fetch(url.href, { method: o.body === undefined ? 'GET' : 'POST', credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(20000), ...(o.body == null ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o.body) }) });
    return { status: r.status, data: await r.text() };
  };
  await pass();
  const r = await send();
  if (r.status !== 403) return r;
  await pass(true); // the pass may have run out, or belong to the line used before
  return send();
}
module.exports = { BASE, request };
