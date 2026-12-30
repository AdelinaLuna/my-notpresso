// Settings sheet: auth key, pairing, appearance, help and factory reset. Mount contract: src/ui/context.js.
import { INVALID_AUTH_KEY_MESSAGE } from '../../core/session.js';
import { h } from '../dom.js';
import { afterToggle } from '../widgets.js';
import { getScheme, setScheme, getDrinkArt, setDrinkArt, getRememberLastUsed, setRememberLastUsed } from '../theme.js';

export function mount(root, ctx) {
  const sheet = root.closest('m3e-bottom-sheet');
  const input = h('input', {
    id: 'authKey', type: 'text', maxlength: 36, placeholder: 'e.g. 82C15F832A864437',
    autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
  });
  sheet.addEventListener('opening', () => { input.value = ctx.getAuthKey(); });

  function save() {
    const saved = ctx.saveAuthKey(input.value);
    if (saved === null) return ctx.confirm({ title: 'Invalid key', message: INVALID_AUTH_KEY_MESSAGE, cancelLabel: null });
    input.value = saved;
    sheet.hide();
    ctx.snackbar(`Saved Auth Key: ${saved}`);
  }

  async function pair() {
    const key = ctx.createPairingKey();
    input.value = key;
    if (!ctx.state.isConnected) return ctx.snackbar(`Generated ${key}! Now tap Connect.`);
    try {
      await ctx.authenticate(true);
      ctx.snackbar(`Onboarding complete! Key: ${key}`);
    } catch (err) {
      ctx.log(`Onboarding error: ${err.message}`, 'err');
      ctx.snackbar(`Onboarding error: ${err.message}`);
    }
  }

  async function factoryReset() {
    if (!ctx.requireConnection()) return;
    const ask = (message) => ctx.confirm({ title: 'Factory reset?', message, confirmLabel: 'Reset machine', danger: true });
    try {
      if (await ctx.factoryReset(ask)) ctx.snackbar('Factory Reset command sent!');
    } catch (err) {
      ctx.snackbar(`Error: ${err.message}`);
    }
  }

  const choices = [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].map(([scheme, label]) =>
    h('m3e-button', { toggle: true, variant: 'tonal', 'data-scheme': scheme, onclick: () => choose(scheme) }, label));
  const sync = () => choices.forEach((b) => b.toggleAttribute('selected', b.dataset.scheme === getScheme()));
  function choose(scheme) {
    setScheme(scheme);
    afterToggle(sync);
  }
  sync();

  const drinkIcons = h('m3e-switch', {
    checked: getDrinkArt(),
    onchange: (event) => {
      setDrinkArt(event.target.checked);
      ctx.emit('drink-art');
    }
  });

  const rememberLast = h('m3e-switch', {
    checked: getRememberLastUsed(),
    onchange: (event) => {
      setRememberLastUsed(event.target.checked);
      ctx.emit('remember');
    }
  });

  const code = (text) => h('code', {}, text);
  root.append(
    h('h3', {}, 'Auth key'),
    h('m3e-form-field', { class: 'auth-key', variant: 'outlined', 'hide-subscript': 'always' },
      h('label', { slot: 'label', for: 'authKey' }, '16 or 32 hex characters'), input),
    h('p', {}, 'Paste the 16-character BLE Auth Key (starts with ', code('8'), ') or the 32-character ',
      code('pairing_key'), ' hash, which is converted for you.'),
    h('div', { class: 'settings-actions' },
      h('m3e-button', { variant: 'filled', onclick: save }, 'Save key'),
      h('m3e-button', { variant: 'outlined', onclick: pair }, 'Generate and pair new key')),
    h('h3', {}, 'Recover your enrolled key without resetting'),
    h('ol', { class: 'recovery' },
      h('li', {}, 'On the phone already paired with your machine, run ', code('adb backup -f nespresso.ab -noapk com.nespresso.activities'), '.'),
      h('li', {}, 'Run ', code('python scripts/extract_auth_key.py nespresso.ab --save-env'), ' to extract the stored pairing key.'),
      h('li', {}, 'Paste the resulting 16-character key above and tap Connect.')),
    h('h3', {}, 'Appearance'),
    h('m3e-button-group', { 'aria-label': 'Colour scheme' }, ...choices),
    h('label', { class: 'setting-switch' }, drinkIcons, ' Drink icons and brew animation'),
    h('label', { class: 'setting-switch' }, rememberLast, ' Remember last used choices'),
    h('h3', {}, 'Help'),
    h('div', { class: 'settings-actions' },
      h('m3e-button', { variant: 'outlined', onclick: () => ctx.emit('open-manual') }, 'User manual'),
      h('m3e-button', { variant: 'outlined', onclick: () => ctx.emit('open-logs') }, 'BLE logs')),
    h('p', {}, 'You can also hold the Settings button for 3 seconds.'),
    // Deployed, this app is /next/ and Classic is one level up; a plain checkout has it as a file.
    h('p', {}, h('a', { href: location.pathname.includes('/next/') ? '../' : './classic.html' }, 'Switch to Classic UI')),
    h('h3', {}, 'Machine'),
    h('m3e-button', { variant: 'filled', class: 'danger', onclick: factoryReset }, 'Factory reset (03 07 00)'),
    h('p', { class: 'about' }, 'Notpresso M3 \u00b7 Offline BLE controller'));
}
