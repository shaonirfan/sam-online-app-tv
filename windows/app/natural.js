/** Natural BD in the Windows app: signing in with a code, and its two lists of titles. */
/* global sam */
import * as natural from '../../tizen/src/natural.js';
import { setRealUrl } from '../../tizen/src/opensubtitles.js';
import { button, dialog, h, notice, reason } from './ui.js';

export function setup(base) { natural.setTransport((o) => sam.natural(o), base); setRealUrl(natural.realUrl); }

/** Shows the code and waits until it was entered on the site; then done(). */
export function signIn(done) {
  const code = h('div.code', '······'), msg = h('p.msg', 'Asking for a code'), open = button('Open the page', 'external', () => sam.window('browse', now.link + '?code=' + now.code), 'primary');
  let now = null, over = false, timer = 0;
  open.disabled = true;
  const start = async () => {
    try {
      now = await natural.startSignIn('SAM Online TV on Windows');
      if (over) return;
      code.textContent = now.code; open.disabled = false; msg.textContent = 'Waiting for you to enter the code';
      const look = async () => {
        let s;
        try { s = Date.now() > now.until ? 'expired' : await now.poll(); } catch (e) { if (!over) { msg.textContent = reason(e); open.disabled = true; } return; }
        if (over) return;
        if (s === 'done') { d.close(); notice('Signed in to Natural BD.'); done(); return; }
        if (s === 'expired') { msg.textContent = 'The code ran out. Here is a new one.'; start(); return; }
        timer = setTimeout(look, now.every);
      };
      timer = setTimeout(look, now.every);
    } catch (e) { if (!over) msg.textContent = reason(e); }
  };
  const d = dialog('Sign in to Natural BD', [h('p', 'Natural BD gives out its videos only to people with an account. Open its page in your browser or on your phone, sign in there, and enter this code. Your password never comes into this app.'), code, h('p', ['On a phone: ', h('b', natural.site.base.replace(/^https?:\/\//, '') + '/link')]), msg],
    [button('Cancel', null, () => d.close()), open], () => { over = true; clearTimeout(timer); });
  start();
}

/** Makes sure a video of Natural BD can be opened, asking to sign in when that is what's missing. Others pass straight through. */
export async function allowed(url, go, again) {
  if (!natural.isNatural(url)) { go(); return; }
  try { await natural.streams(url); } catch (e) { if (e.code === 'SIGNIN') { if (again) throw new Error('Natural BD still gives no video link, though you are signed in.'); signIn(() => allowed(url, go, true).catch((x) => notice(reason(x), 8000))); return; } throw e; }
  go();
}
