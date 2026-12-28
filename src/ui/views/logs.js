// BLE logs sheet: copy, clear and the newest entries in view. Mount contract: src/ui/context.js.
import { h } from '../dom.js';
import { logEntries, onLog, clearLog, MAX_LOG_ENTRIES } from '../log.js';

export function mount(root, ctx) {
  const list = h('ol', { class: 'log', tabindex: '0', 'aria-label': 'Log entries' });
  const toEnd = () => { list.scrollTop = list.scrollHeight; };

  async function copy() {
    const text = logEntries().map((entry) => entry.text).join('\n');
    if (!text) return ctx.snackbar('No logs to copy');
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable');
      await navigator.clipboard.writeText(text);
      ctx.snackbar('Logs copied to clipboard');
    } catch (err) {
      ctx.snackbar(`Copy failed: ${err.message}`);
    }
  }

  const clear = h('m3e-button', {
    class: 'log-clear', variant: 'outlined',
    onclick: () => { clearLog(); list.replaceChildren(); count(); },
  });
  const count = () => { clear.textContent = `Clear ${logEntries().length} Events`; };

  const append = ({ type, text }) => {
    list.append(h('li', { 'data-type': type }, text));
    if (list.children.length > MAX_LOG_ENTRIES) list.firstElementChild.remove();
    count();
    toEnd();
  };
  count();
  logEntries().forEach(append);
  onLog(append);
  root.closest('m3e-bottom-sheet').addEventListener('opened', toEnd); // no scroll height while closed
  root.append(h('div', { class: 'log-toolbar' }, h('m3e-button', { variant: 'tonal', onclick: copy }, 'Copy logs'), clear), list);
}
