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

// Words for all three picks, or for none: measured, so it follows the device's font and text size.
const fitWords = new ResizeObserver((entries) => {
  for (const { target } of entries) {
    if (!target.clientWidth) continue; // hidden tab; fires again when shown
    target.classList.remove('degrees-only');
    // Exact widths: a fraction of a pixel short already draws an ellipsis. `.label` is m3e's own (vendored, pinned).
    const width = (element) => element?.getBoundingClientRect().width ?? 0;
    const tight = [...target.children].some((segment) =>
      width(segment.querySelector('.temp-words')) > width(segment.shadowRoot.querySelector('.label')) + 0.01);
    target.classList.toggle('degrees-only', tight);
  }
});

/** A segmented temperature choice. `onPick` gets the segment's value as a string. Option 4 true: the words show where they fit (app.css). */
export function segments(label, options, onPick) {
  const hasWords = options.some((o) => o[3]);
  const element = h('m3e-segmented-button', { 'aria-label': label, 'hide-selection-indicator': hasWords, onchange: (event) => onPick(event.target.value) },
    ...options.map(([value, text, title, words]) => h('m3e-button-segment', { value, title, 'aria-label': title },
      ...(words ? [h('span', { class: 'temp-words' }, title), h('span', { class: 'temp-deg' }, text)] : [text]))));
  if (hasWords) fitWords.observe(element);
  return element;
}
export const check = (group, value) => {
  for (const segment of group.querySelectorAll('m3e-button-segment')) segment.checked = segment.getAttribute('value') === String(value);
};
/** Degree picks. `words` also names each "Warm ~80°C"; the degrees alone show where the words would be cut off. */
export const tempOptions = ({ words = false } = {}) => TEMPS.map((t) => [String(t), getShortTempLabel(t), getTempLabel(t), words]);
export const setText = (element, text) => { if (element.textContent !== text) element.textContent = text; };
