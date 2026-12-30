// Post-emptying hardware lockout (manual p. 16): UI warning only, no BLE writes or button changes.
// Pure: no DOM. The caller passes storage and logging in.

import { readEmptyingLockout, writeEmptyingLockout, clearEmptyingLockout } from './store.js';

export const EMPTYING_LOCKOUT_MS = 10 * 60 * 1000;

function announcement(remainingMs) {
  const mins = Math.ceil(remainingMs / 60000);
  return `Machine blocked for ${mins} ${mins === 1 ? 'minute' : 'minutes'} after emptying. Brewing unavailable until the timer ends.`;
}

// deps: state, storage, log(msg, type), announce(text) for screen readers (start, restore and end only),
// onChange(countdown): 'mm:ss' every second while blocked, null once it ends.
export function createEmptyingLockout({ state, storage, log, announce, onChange }) {
  let timer = null;

  function tick() {
    const remainingMs = state.emptyingLockoutUntil - Date.now();
    if (remainingMs > 0) {
      const totalSec = Math.ceil(remainingMs / 1000);
      const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
      const ss = String(totalSec % 60).padStart(2, '0');
      onChange(`${mm}:${ss}`);
      return;
    }
    clearInterval(timer);
    timer = null;
    state.emptyingLockoutUntil = 0;
    clearEmptyingLockout(storage);
    announce('Emptying lockout ended. Brewing available again.');
    log('[Lockout] Emptying lockout ended', 'info');
    onChange(null);
  }

  function run() {
    clearInterval(timer);
    timer = setInterval(tick, 1000);
    tick();
  }

  /** Call when emptying finished (status value `emptyingFinished`). */
  function start() {
    state.emptyingLockoutUntil = Date.now() + EMPTYING_LOCKOUT_MS;
    writeEmptyingLockout(storage, state.emptyingLockoutUntil);
    log('[Lockout] Emptying complete: machine blocked for 10 min', 'warn');
    announce(announcement(EMPTYING_LOCKOUT_MS));
    run();
  }

  /** At startup: resumes a stored lockout; drops one that is unreadable, over, or longer than a lockout. */
  function restore() {
    const raw = readEmptyingLockout(storage);
    if (raw === null) return;
    const until = Number(raw);
    const remainingMs = until - Date.now();
    if (!Number.isFinite(until) || remainingMs <= 0 || remainingMs > EMPTYING_LOCKOUT_MS) {
      clearEmptyingLockout(storage);
      return;
    }
    state.emptyingLockoutUntil = until;
    announce(announcement(remainingMs));
    run();
  }

  return { start, restore, tick };
}
