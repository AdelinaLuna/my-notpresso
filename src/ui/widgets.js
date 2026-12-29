// Builders and small DOM helpers more than one view uses.
import { getShortTempLabel, getTempLabel } from '../core/drinks.js';
import { h } from './dom.js';

const TEMPS = [1, 0, 2];

export const button = (label, onclick, variant = 'outlined', attrs = {}) =>
  h('m3e-button', { variant, onclick, ...attrs }, label);

/** An outlined card; `contentClass` is the view's layout inside it. */
export const card = (contentClass, attrs, ...children) =>
  h('m3e-card', { variant: 'outlined', ...attrs }, h('div', { slot: 'content', class: contentClass }, ...children));

// A toggle button or filter chip flips its own "selected" after the click handler: set it again afterwards.
export const afterToggle = (sync) => setTimeout(sync);

/** A segmented temperature choice. `onPick` gets the segment's value as a string. Option 4 true: the words show where they fit (app.css). */
export function segments(label, options, onPick) {
  return h('m3e-segmented-button', { 'aria-label': label, onchange: (event) => onPick(event.target.value) },
    ...options.map(([value, text, title, words]) => h('m3e-button-segment', { value, title, 'aria-label': title },
      ...(words ? [h('span', { class: 'temp-words' }, title), h('span', { class: 'temp-deg' }, text)] : [text]))));
}
export const check = (group, value) => {
  for (const segment of group.querySelectorAll('m3e-button-segment')) segment.checked = segment.getAttribute('value') === String(value);
};
/** Degree picks. `words` also names each "Warm ~80°C"; the degrees alone show where the selector is narrow. */
export const tempOptions = ({ words = false } = {}) => TEMPS.map((t) => [String(t), getShortTempLabel(t), getTempLabel(t), words]);
export const setText = (element, text) => { if (element.textContent !== text) element.textContent = text; };
