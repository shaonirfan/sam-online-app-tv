/** Asks for the Gemini API key and keeps it only if Google accepts it. */
/* global sam */
import { tryKey } from '../../tizen/src/explain.js';
import * as store from '../../tizen/src/store.js';
import { button, dialog, h, notice } from './ui.js';

export function keyDialog(done) {
  const field = h('input.field', { type: 'text', autocomplete: 'off', spellcheck: 'false' }), msg = h('p.msg');
  let busy = false;
  const go = async () => {
    const key = field.value.trim();
    if (!key || busy) return;
    busy = true; msg.textContent = 'Checking the key';
    const wrong = await tryKey(key);
    busy = false;
    if (!d.el.isConnected) return;
    if (wrong) { msg.textContent = wrong; return; }
    store.setSetting('geminiKey', key); d.close(); notice('Gemini key saved.');
    done();
  };
  field.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  const d = dialog('Gemini API key', [h('p', ['Explanations use your own key from Google. It is kept on this computer only. ', h('button.link', { onclick: () => sam.window('browse', 'https://aistudio.google.com/apikey') }, 'Get a key')]), h('label', ['Key', field]), msg], [button('Cancel', null, () => d.close()), button('Save key', null, go, 'primary')]);
  field.focus();
}
