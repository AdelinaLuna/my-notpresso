// Reordering a vertical list: hold and drag (the .drag-handle starts sooner), or arrow keys on the handle.

/** `onMove(from, to)` commits; `onCancel()` must re-render, as a cancelled drag has moved DOM nodes. */
export function bindReorder(list, { item, onMove, onCancel }) {
  let drag = null;
  const items = () => [...list.querySelectorAll(item)];

  function end(commit) {
    if (!drag) return;
    const { card, from, active, timer } = drag;
    clearTimeout(timer);
    drag = null;
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    removeEventListener('pointercancel', cancel);
    if (!active) return;
    card.classList.remove('is-dragging');
    const to = items().indexOf(card);
    if (commit && to !== -1 && to !== from) onMove(from, to);
    else onCancel();
  }

  function move(event) {
    if (event.pointerId !== drag.pointerId) return;
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 10) end(false); // a scroll, not a hold
      return;
    }
    if (event.clientY < 70) scrollBy(0, -10);
    else if (event.clientY > innerHeight - 70) scrollBy(0, 10);
    const others = items().filter((other) => other !== drag.card);
    const next = others.find((other) => {
      const box = other.getBoundingClientRect();
      return event.clientY < box.top + box.height / 2;
    });
    if (!next) {
      if (items().at(-1) !== drag.card) list.append(drag.card);
    } else if (drag.card.nextElementSibling !== next) {
      list.insertBefore(drag.card, next);
    }
  }

  const up = (event) => { if (event.pointerId === drag.pointerId) end(true); };
  const cancel = (event) => { if (event.pointerId === drag.pointerId) end(false); };

  list.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const onHandle = Boolean(event.target.closest('.drag-handle'));
    if (!onHandle && event.target.closest('button, input, a, select, m3e-button, m3e-icon-button, m3e-segmented-button')) return;
    const card = event.target.closest(item);
    if (!card) return;
    end(false);
    drag = {
      card, from: items().indexOf(card), pointerId: event.pointerId, x: event.clientX, y: event.clientY, active: false,
      timer: setTimeout(() => {
        drag.active = true;
        card.classList.add('is-dragging');
        navigator.vibrate?.(25);
      }, onHandle ? 150 : 300)
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', cancel);
  });

  list.addEventListener('touchmove', (event) => { if (drag?.active) event.preventDefault(); }, { passive: false });
  list.addEventListener('contextmenu', (event) => { if (drag) event.preventDefault(); });

  list.addEventListener('keydown', (event) => {
    const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (!step || !event.target.closest('.drag-handle')) return;
    event.preventDefault();
    const from = items().indexOf(event.target.closest(item));
    const to = from + step;
    if (to < 0 || to >= items().length) return;
    onMove(from, to);
    items()[to]?.querySelector('.drag-handle')?.focus();
  });
}
