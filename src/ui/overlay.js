// Bottom sheets and dialogs. Android Back closes the top one instead of leaving the app:
// while any is open there is exactly one extra history entry.
import { h } from './dom.js';
import { icon } from './icons.js';

const stack = [];
const tracked = new WeakSet();
let marker = false;    // our history entry exists
let returning = false; // our own history.back() is in flight

function sync() {
  if (returning) return; // popstate syncs again
  if (stack.length && !marker) {
    history.pushState({ overlay: true }, '');
    marker = true;
  } else if (!stack.length && marker) {
    returning = true;
    history.back();
  }
}

function drop(element) {
  const i = stack.indexOf(element);
  if (i !== -1) stack.splice(i, 1);
}

window.addEventListener('popstate', () => {
  if (returning) {
    returning = false;
    marker = false;
  } else if (marker) {
    marker = false;
    // A locked overlay (the brew sheet) swallows Back; sync() restores the history entry.
    if (!stack.at(-1)?.hasAttribute('data-locked')) stack.pop()?.hide();
  }
  sync();
});

// Over a sheet, a dialog's own Escape is swallowed (and focus may sit on the body): close the top dialog here.
window.addEventListener('keydown', (event) => {
  const top = stack.at(-1);
  if (event.key === 'Escape' && top?.tagName === 'M3E-DIALOG') top.hide();
});

/** Shows an m3e-dialog or m3e-bottom-sheet that is already in the document. */
export function openOverlay(element) {
  if (!tracked.has(element)) {
    tracked.add(element);
    // A sheet treats a click or Escape aimed at a dialog above it as "outside": only the top one may cancel.
    element.addEventListener('cancel', (event) => {
      if (stack.at(-1) !== element || element.hasAttribute('data-locked')) event.preventDefault();
    });
    element.addEventListener('closed', (event) => {
      if (event.target !== element) return;
      // Deferred: a dialog button closes its dialog synchronously, and the sheet's outside-click
      // check above runs later in that same click.
      setTimeout(() => {
        if (element.open) return;
        drop(element);
        sync();
      });
    });
  }
  if (!stack.includes(element)) stack.push(element);
  element.show();
  sync();
}

const host = () => document.querySelector('m3e-theme');

/**
 * A modal bottom sheet with a title and Close button. Opening one replaces any other open sheet.
 * `dismissible: false` leaves closing to the caller: no Close button, swipe, outside tap, Escape or Back.
 */
export function createSheet(id, title, { dismissible = true } = {}) {
  const body = h('div', { class: 'sheet-body' });
  // Without a "fit" detent the sheet opens at half height and clips on a short screen.
  const heading = h('h2', {}, title);
  const element = h('m3e-bottom-sheet', { id, modal: true, handle: dismissible, hideable: dismissible, detents: 'fit', 'data-locked': !dismissible },
    h('div', { slot: 'header', class: 'sheet-header' },
      heading,
      dismissible && h('m3e-icon-button', { 'aria-label': 'Close', onclick: () => element.hide() }, icon('close'))),
    body);
  element.setAttribute('aria-label', title);
  host().append(element);
  return {
    element,
    body,
    heading,
    open() {
      for (const other of stack.filter((o) => o !== element && o.tagName === 'M3E-BOTTOM-SHEET')) {
        drop(other);
        other.hide();
      }
      openOverlay(element);
    },
    close: () => element.hide(),
  };
}

/** Resolves true on confirm; false on cancel, Escape or Back. `cancelLabel: null` makes it a plain alert. */
export function confirmDialog({ title, message, confirmLabel = 'OK', cancelLabel = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    let confirmed = false;
    const dialog = h('m3e-dialog', { alert: true },
      h('span', { slot: 'header' }, title),
      h('p', {}, message),
      h('div', { slot: 'actions', end: true },
        cancelLabel && h('m3e-button', { onclick: () => dialog.hide() }, cancelLabel),
        h('m3e-button', { variant: 'filled', class: danger && 'danger', onclick: () => { confirmed = true; dialog.hide(); } }, confirmLabel)));
    host().append(dialog);
    openOverlay(dialog);
    dialog.addEventListener('closed', (event) => {
      if (event.target !== dialog || dialog.open) return;
      dialog.remove();
      resolve(confirmed);
    });
  });
}
