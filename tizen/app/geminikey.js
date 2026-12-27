/** Asks for the Gemini API key: pasted on a phone after scanning the code, or typed with the remote. */
import { receiveKey } from '../src/phone.js';
import { tryKey } from '../src/explain.js';
import * as store from '../src/store.js';
import { qrCanvas } from './qr.js';
import { closeModal, formDialog, h, panelDialog, toast } from './ui.js';

/** Null when Google accepts the key (it is kept then), else what's wrong. */
async function keep(key) {
  const wrong = await tryKey(key);
  if (!wrong) store.setSetting('geminiKey', key);
  return wrong;
}

export function keyDialog(done, closed) {
  const state = h('p', 'pstate', 'Connecting to ntfy.sh. The TV needs internet for this.'), had = !!store.settings.geminiKey;
  let offer = null, box = null;
  const saved = () => { toast('Gemini key saved', 4000); if (done) done(); if (closed) closed(); };
  const end = () => { if (offer) offer.close(); offer = null; };
  const quit = () => { end(); if (closed) closed(); };
  const holder = h('div', 'qrbox');
  const listen = (note) => {
    end();
    offer = receiveKey({
      state: (ok) => { if (ok && !note) state.textContent = 'Ready. Paste the key on your phone.'; else if (!ok) state.textContent = 'Connecting to ntfy.sh. The TV needs internet for this.'; },
      key: async (key) => {
        state.textContent = 'Checking the key';
        const wrong = await keep(key);
        if (wrong) { state.textContent = wrong + '. Scan the new code to try again.'; if (offer) listen(true); return wrong; }
        end();
        closeModal(box);
        saved();
        return null;
      },
    });
    holder.textContent = '';
    holder.appendChild(qrCanvas(offer.link, 500, 'L'));
  };
  listen(false);
  const buttons = [{ label: 'Type it here', icon: 'search', ok: () => { end(); type(saved, closed); } }];
  if (had) buttons.push({ label: 'Remove key', icon: 'close', ok: () => { store.setSetting('geminiKey', ''); quit(); } });
  buttons.push({ label: 'Close', icon: 'check', primary: true, ok: quit });
  box = panelDialog('Gemini API key', h('div', 'pair', [holder, h('div', '', [h('p', '', '1. Get a key at aistudio.google.com/apikey and copy it.\n2. Scan this with your phone and paste the key there.\nIt reaches the TV encrypted and stays on this TV.'), state])]), buttons, quit);
}

function type(saved, closed) {
  let busy = false;
  formDialog('Gemini API key', 'From aistudio.google.com/apikey. The key stays on this TV.', [{ label: 'Key' }], (f) => [
    { label: 'Save key', icon: 'check', primary: true, ok: async () => {
      const key = f.values()[0].trim();
      if (busy || !key) return;
      busy = true;
      f.status('Checking the key');
      const wrong = await keep(key);
      busy = false;
      if (wrong) f.status(wrong); else { f.close(); saved(); }
    } },
    { label: 'Close', icon: 'close', ok: () => { f.close(); if (closed) closed(); } }]);
}
