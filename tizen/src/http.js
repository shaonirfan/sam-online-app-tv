/** Small HTTP helper over XHR (packaged Tizen apps may call any origin). Falls back to fetch in Node tests. */
export class HttpError extends Error {
  constructor(message, status, body) { super(message); this.status = status || 0; this.body = body; }
}

export function request(url, opt) {
  opt = opt || {};
  const method = opt.method || 'GET';
  const headers = opt.headers || {};
  const timeout = opt.timeout || 15000;
  if (typeof XMLHttpRequest === 'undefined') return nodeRequest(url, method, headers, opt);
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(method, url, true);
    x.timeout = timeout;
    if (opt.binary) x.responseType = 'arraybuffer';
    Object.keys(headers).forEach((k) => x.setRequestHeader(k, headers[k]));
    x.onload = () => resolve({
      status: x.status,
      data: opt.binary ? x.response : x.responseText,
      header: (n) => x.getResponseHeader(n),
    });
    x.onerror = () => reject(new HttpError("Can't reach the server"));
    x.ontimeout = () => reject(new HttpError('The server took too long to answer'));
    x.send(opt.body || null);
  });
}

async function nodeRequest(url, method, headers, opt) {
  const r = await fetch(url, { method, headers, body: opt.body, signal: AbortSignal.timeout(opt.timeout || 15000) });
  return {
    status: r.status,
    data: opt.binary ? await r.arrayBuffer() : await r.text(),
    header: (n) => r.headers.get(n),
  };
}

export async function getText(url, timeout) {
  const r = await request(url, { timeout });
  if (r.status < 200 || r.status > 299) throw new HttpError('Server HTTP ' + r.status, r.status);
  return r.data;
}

/** At most [n] of the wrapped jobs run at once. */
export function limiter(n) {
  let active = 0;
  const waiting = [];
  const next = () => {
    if (active >= n || !waiting.length) return;
    active++;
    const job = waiting.shift();
    const done = () => { active--; next(); };
    Promise.resolve().then(job.fn).then((v) => { done(); job.resolve(v); }, (e) => { done(); job.reject(e); });
  };
  /** first: ahead of everything that is waiting (something the person just opened). */
  return (fn, first) => new Promise((resolve, reject) => { waiting[first ? 'unshift' : 'push']({ fn, resolve, reject }); next(); });
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
