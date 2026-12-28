// Settings sheet. Mount contract: src/ui/context.js. Auth key, pairing and factory reset arrive with #44.
import { h } from '../dom.js';
import { getScheme, setScheme } from '../theme.js';

export function mount(root, ctx) {
  const choices = [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].map(([scheme, label]) =>
    h('m3e-button', { toggle: true, variant: 'tonal', 'data-scheme': scheme, onclick: () => choose(scheme) }, label));
  const sync = () => choices.forEach((b) => b.toggleAttribute('selected', b.dataset.scheme === getScheme()));
  function choose(scheme) {
    setScheme(scheme);
    setTimeout(sync); // a toggle button flips its own "selected" after the click handler
  }
  sync();

  root.append(
    h('h3', {}, 'Appearance'),
    h('m3e-button-group', { 'aria-label': 'Colour scheme' }, ...choices),
    h('h3', {}, 'Help'),
    h('m3e-button', { variant: 'outlined', onclick: () => ctx.emit('open-logs') }, 'BLE logs'),
    h('p', {}, 'You can also hold the Settings button for 3 seconds.'),
    h('p', {}, h('a', { href: '../' }, 'Switch to Classic UI')));
}
