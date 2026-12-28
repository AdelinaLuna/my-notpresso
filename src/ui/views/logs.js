// BLE logs sheet. Mount contract: src/ui/context.js. Copy and clear arrive with #44.
import { h } from '../dom.js';
import { logEntries, onLog, MAX_LOG_ENTRIES } from '../log.js';

export function mount(root) {
  const list = h('ol', { class: 'log' });
  const append = ({ type, text }) => {
    list.append(h('li', { 'data-type': type }, text));
    if (list.children.length > MAX_LOG_ENTRIES) list.firstElementChild.remove();
  };
  logEntries().forEach(append);
  onLog(append);
  root.append(list);
}
