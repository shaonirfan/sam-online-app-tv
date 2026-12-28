/**
 * Talks to Natural BD for the app. The site keeps its network pass and the sign-in in cookies, and a Samsung web app
 * can't send cookies to another site; this small helper, which the TV runs next to the app (Node.js), can.
 * It answers only to the app on this TV and keeps nothing: the app holds the sign-in and hands it over each time.
 * Old TVs run Node 4, so: no async, no destructuring, no default values.
 */
'use strict';
var http = require('http'), https = require('https'), tls = require('tls'), url = require('url');
var roots = '@ROOTS@'; // filled in by tools/build.mjs

var PORT = 37171, SITE = 'https://naturalbd.com', PASS = 'https://check.srzone.live/pass', VERSION = 1;
if (typeof process !== 'undefined' && process.env && process.env.SAM_SERVICE_TEST) { // the tests' fake site
  var t = JSON.parse(process.env.SAM_SERVICE_TEST); PORT = t.port; SITE = t.site; PASS = t.pass; if (t.ca) roots += t.ca;
}
var POST = /^\/api\/(streams\/(movie|episode)|v1\/livetv\/play\/[\w.%-]+|v1\/auth\/(logout|device\/(start|poll)))$/;
var server = null, context = null, agent = null, pass = '', got = 0;

function ask(o, done) { // o: {url, method, headers, body}
  var u = url.parse(o.url), secure = u.protocol === 'https:', ended = false;
  var end = function (e, r) { if (!ended) { ended = true; clearTimeout(timer); done(e, r); } };
  var opt = { hostname: u.hostname, port: u.port || (secure ? 443 : 80), path: u.path, method: o.method, headers: o.headers || {} };
  if (secure) {
    // The TV's own list of certificate authorities can be years old.
    if (!context) { context = tls.createSecureContext({ ca: roots.match(/-----BEGIN[^]+?END CERTIFICATE-----/g) }); agent = new https.Agent({ keepAlive: true, maxSockets: 6 }); }
    opt.secureContext = context; opt.agent = agent; opt.servername = u.hostname;
  }
  var q = (secure ? https : http).request(opt, function (r) {
    var parts = [];
    r.on('data', function (d) { parts.push(d); });
    r.on('end', function () { end(null, { status: r.statusCode, data: Buffer.concat(parts).toString('utf8'), cookies: r.headers['set-cookie'] || [] }); });
    r.on('error', end);
  });
  var timer = setTimeout(function () { end(new Error('Timed out')); q.abort(); }, 20000);
  q.on('error', end);
  q.end(o.body);
}
/** The site's own pass for this line, good for a few minutes. Without one the site itself says no. */
var waiting = null; // requests that come together share one new pass
function renew(used, done) { // used: the pass that was just refused
  if (pass && pass !== used && Date.now() - got < 480000) { done(); return; }
  if (waiting) { waiting.push(done); return; }
  waiting = [done];
  ask({ url: PASS, method: 'GET' }, function (e, r) {
    try { var p = JSON.parse(r.data).pass; if (p) { pass = String(p); got = Date.now(); } } catch (x) { /* asked again next time */ }
    var all = waiting;
    waiting = null;
    all.forEach(function (f) { f(); });
  });
}
/** o: {path, body?, jar: {name: value}} -> {status, data, set: {name: value or null}} */
function run(o, done) {
  var path = String(o.path), get = o.body === undefined, jar = o.jar || {};
  if (!/^\/[\w%]/.test(path) || (!get && !POST.test(path.split('?')[0]))) { done(new Error('Not allowed')); return; }
  var send = function (last) {
    var cookie = Object.keys(jar).filter(function (k) { return k !== 'net_pass' && /^[\w.-]+$/.test(k) && !/[;\r\n]/.test(jar[k]); }).map(function (k) { return k + '=' + jar[k]; });
    var used = pass;
    if (pass) cookie.push('net_pass=' + pass);
    var body = o.body == null ? undefined : JSON.stringify(o.body), headers = { Accept: '*/*', Cookie: cookie.join('; ') };
    if (body !== undefined) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(body); } else if (!get) headers['Content-Length'] = 0;
    ask({ url: SITE + path, method: get ? 'GET' : 'POST', headers: headers, body: body }, function (e, r) {
      if (e) { done(e); return; }
      if (r.status === 403 && !last) { renew(used, function () { send(true); }); return; } // the pass ran out, or belongs to another line
      var set = {};
      r.cookies.forEach(function (c) {
        var m = /^([\w.-]+)=([^;]*)/.exec(c), age = /;\s*max-age=(-?\d+)/i.exec(c), until = /;\s*expires=([^;]+)/i.exec(c);
        if (m) set[m[1]] = !m[2] || (age ? +age[1] <= 0 : until && Date.parse(until[1]) < Date.now()) ? null : m[2];
      });
      done(null, { status: r.status, data: r.data, set: set });
    });
  };
  renew(null, function () { send(false); });
}

function answer(req, res) {
  var origin = req.headers.origin, reply = function (code, o) {
    var b = JSON.stringify(o);
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(b), 'Access-Control-Allow-Origin': origin || '*', 'Access-Control-Allow-Headers': 'content-type', 'Cache-Control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : b);
  };
  // Web pages opened on this TV say where they come from; the app doesn't.
  if (origin && origin !== 'null' && !/^(file|app|wgt|wrt):/.test(origin)) { res.writeHead(403); res.end(); return; }
  if (req.method === 'OPTIONS') { reply(200, {}); return; }
  if (req.url === '/hello') { reply(200, { version: VERSION, node: process.version }); return; }
  if (req.url !== '/ask' || req.method !== 'POST') { reply(404, {}); return; }
  var parts = [], size = 0;
  req.on('data', function (d) { size += d.length; if (size < 100000) parts.push(d); });
  req.on('end', function () {
    var o;
    try { o = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch (e) { reply(400, { error: 'Bad request' }); return; }
    run(o, function (e, r) { if (e) reply(502, { error: String((e.code ? e.code + ' ' : '') + e.message) }); else reply(200, r); });
  });
}
function start() {
  if (server) return;
  server = http.createServer(answer);
  server.on('error', function () { server = null; }); // another copy is already answering
  server.listen(PORT, '127.0.0.1');
}
module.exports = { onStart: start, onRequest: start, onStop: function () {}, onExit: function () { if (server) server.close(); server = null; } };
if (typeof process !== 'undefined' && process.env && process.env.SAM_SERVICE_TEST) start();
