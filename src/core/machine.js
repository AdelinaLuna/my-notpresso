// Machine controls: scheduled brew, auto-off and hardness, capsule stock and fault history, and what their
// readouts say. Pure: no DOM, no browser globals. Both UIs render from the return values and the state.

import { BLE_UUIDS, bytesToHex, buildSetRecipePayload, buildProgrammedBrewPayload } from './protocol.js';

/** A typed capsule count, kept within what the machine accepts (0..1000). */
export function clampCapsules(text, fallback) {
  const parsed = parseInt(text, 10);
  return Math.max(0, Math.min(1000, Number.isNaN(parsed) ? fallback : parsed));
}

/** The -10/+10/+50 buttons: from the typed count, else the machine's. */
export function stepCapsules(text, stored, delta) {
  const typed = parseInt(text, 10);
  return Math.max(0, Math.min(1000, (Number.isNaN(typed) ? (stored || 0) : typed) + delta));
}

export function isStockLow(state) {
  const count = state.capsuleStock;
  const threshold = state.capsuleStockThreshold;
  return count !== null && (count === 0 || state.capsuleStockLow || (threshold !== null && count <= threshold));
}

// level: '' (tracking off), 'empty', 'low' or 'ok'.
export function stockDisplay(state) {
  const count = state.capsuleStock;
  const threshold = state.capsuleStockThreshold;
  if (count === null) return { counter: 'Disabled', badge: 'Tracking Off', level: '', pct: 0 };
  if (count === 0) return { counter: '0 caps (LED ON)', badge: '0 left • LED ON', level: 'empty', pct: 0 };
  const low = isStockLow(state);
  const scaleMax = Math.max(100, (threshold || 0) * 4, count);
  return {
    counter: `${count} caps`,
    badge: low ? `${count} left • Low Alert` : `${count} left`,
    level: low ? 'low' : 'ok',
    pct: Math.max(4, Math.min(100, Math.round((count / scaleMax) * 100)))
  };
}

export const thresholdDisplay = (threshold) => ({
  value: threshold === null ? 'Off' : `${threshold} caps`,
  badge: threshold === null ? 'Alert Off' : `Alert ≤ ${threshold}`
});

export function pairingLabel(pairingState, stock = null) {
  if (pairingState !== 2) return `Unpaired (${pairingState})`;
  return stock !== null && stock < 1023 ? `Auth OK • ${stock}` : 'Auth OK (2)';
}

/** What to announce for a decoded value, or null. */
export const scheduleNotice = (value) => (value.type === 'schedule' && value.minutes !== null
  ? `Scheduled brew active: ${value.minutes} min remaining`
  : null);

/** The scheduled-timer readout after a decoded 'status' or 'schedule' value. */
export function scheduleBadge(badge, value) {
  if (value.type === 'schedule') return value.minutes === null ? 'No Timer' : `In ${value.minutes}m (0x0${value.typeCode})`;
  if (value.schedActive === null) return badge;
  if (!value.schedActive) return 'Idle';
  return badge.startsWith('In ') ? badge : 'Timer Active'; // the timer read has more detail than the status bit
}

// deps: state, log(msg, type), sleep(ms), read(uuid), write(uuid, bytes), toast(text),
// onValue(uuid, bytes) for a read result, start() from createBrew so a schedule follows the same rules as
// a brew (Cancel timer stops one still loading). Every call refuses with a toast while disconnected; none throws.
export function createMachineIo({ state, log, sleep, read, write, toast, onValue, start = (run) => run(() => true) }) {
  function connected() {
    if (!state.isConnected) toast('Please connect to the machine first!');
    return state.isConnected;
  }

  const fail = (context, err, prefix = 'Error') => {
    log(`${context}: ${err.message}`, 'err');
    toast(`${prefix}: ${err.message}`);
  };

  async function send(uuid, bytes, context) {
    try {
      await write(uuid, bytes);
      return true;
    } catch (err) {
      fail(context, err);
      return false;
    }
  }

  /** Resolves the new timer readout, or null when nothing was scheduled. */
  async function schedule(drinkCode, delaySec) {
    if (!connected()) return null;
    return start(async (live) => {
      try {
        if (drinkCode === 7) {
          const recipePayload = buildSetRecipePayload(state.customCoffeeMl, state.customWaterMl, state.customSequence);
          log(`Loading custom recipe before scheduling: ${bytesToHex(recipePayload)}`, 'tx');
          await write(BLE_UUIDS.CHAR_COMMAND, recipePayload);
          await sleep(250);
          if (!live()) return null;
        }
        const payload = buildProgrammedBrewPayload(drinkCode, state.selectedTemp, delaySec);
        log(`Scheduling hardware brew in ${delaySec}s (03 05 07 04): ${bytesToHex(payload)}`, 'tx');
        await write(BLE_UUIDS.CHAR_COMMAND, payload);
        if (!live()) return null;
        const minutes = Math.round(delaySec / 60);
        toast(`Scheduled brew on machine in ${minutes} min!`);
        return `In ${minutes}m`;
      } catch (err) {
        if (live()) fail('Schedule error', err, 'Schedule error'); // a cancelled one stays quiet
        return null;
      }
    });
  }

  async function readSchedule() {
    if (!connected()) return;
    try {
      const bytes = await read(BLE_UUIDS.CHAR_SCHEDULE);
      if (bytes) onValue(BLE_UUIDS.CHAR_SCHEDULE, bytes);
    } catch (err) {
      log(`Read schedule error: ${err.message}`, 'err');
    }
  }

  async function readUserSettings() {
    if (!connected()) return;
    try {
      const bytes = await read(BLE_UUIDS.CHAR_USER_SETTINGS);
      if (bytes) onValue(BLE_UUIDS.CHAR_USER_SETTINGS, bytes);
      toast('Read Standby & Water Hardness from machine');
    } catch (err) {
      log(`Read 06aa3a44 error: ${err.message}`, 'err');
    }
  }

  async function writeStandby(sec) {
    if (!connected()) return;
    // GeneralUserOperations.select: [secHi, secLo, 0xFF] (0xFF leaves water hardness unchanged)
    const payload = new Uint8Array([(sec >> 8) & 0xFF, sec & 0xFF, 0xFF]);
    log(`Writing Standby Delay (${sec}s) to 06aa3a44: ${bytesToHex(payload)}`, 'tx');
    if (await send(BLE_UUIDS.CHAR_USER_SETTINGS, payload, 'Write standby error')) {
      toast(`Auto-off timer set to ${Math.round(sec / 60)} min!`);
    }
  }

  async function writeHardness(level) {
    if (!connected()) return;
    // GeneralUserOperations.writeLevel: [0xFF, 0xFF, level] (0xFFFF leaves standby delay unchanged)
    const payload = new Uint8Array([0xFF, 0xFF, level & 0xFF]);
    log(`Writing Water Hardness (Level ${level}) to 06aa3a44: ${bytesToHex(payload)}`, 'tx');
    if (await send(BLE_UUIDS.CHAR_USER_SETTINGS, payload, 'Write water hardness error')) {
      toast(`Water hardness set to Level ${level}!`);
    }
  }

  // Reads a stock characteristic and reports what the state then says.
  async function report(uuid, name, message) {
    if (!connected()) return;
    try {
      const bytes = await read(uuid);
      if (bytes) {
        onValue(uuid, bytes);
        toast(message());
      }
    } catch (err) {
      fail(`Read ${name} error`, err);
    }
  }

  const readStock = () => report(BLE_UUIDS.CHAR_STOCK, '06aa3a15', () => (state.capsuleStock === null
    ? 'Capsule stock tracking is disabled (0xFFFF)'
    : `Capsule stock: ${state.capsuleStock} capsules`));

  const readThreshold = () => report(BLE_UUIDS.CHAR_STOCK_THRESHOLD, '06aa3a25', () => (state.capsuleStockThreshold === null
    ? 'Low-stock alert is disabled'
    : `Low-stock threshold: ${state.capsuleStockThreshold} capsules`));

  const u16 = (value) => new Uint8Array([(value >> 8) & 0xFF, value & 0xFF]);

  /** The three writes below resolve true once the machine took the value; the state then holds it. */
  async function writeStock(count) {
    if (!connected()) return false;
    const payload = u16(count);
    log(`Writing Capsule Stock (${count}) to 06aa3a15: ${bytesToHex(payload)}`, 'tx');
    if (!await send(BLE_UUIDS.CHAR_STOCK, payload, 'Write 06aa3a15 error')) return false;
    state.capsuleStock = count;
    toast(count === 0 ? 'Capsule stock set to 0 (Nespresso LED ON)!' : `Capsule stock set to ${count}!`);
    return true;
  }

  async function disableStock() {
    if (!connected()) return false;
    const payload = new Uint8Array([0xFF, 0xFF]);
    log(`Disabling Capsule Stock (0xFFFF) on 06aa3a15: ${bytesToHex(payload)}`, 'tx');
    if (!await send(BLE_UUIDS.CHAR_STOCK, payload, 'Disable 06aa3a15 error')) return false;
    state.capsuleStock = null;
    toast('Capsule stock tracking disabled');
    return true;
  }

  async function writeThreshold(threshold) {
    if (!connected()) return false;
    const payload = u16(threshold);
    log(`Writing Low-Stock Threshold (${threshold}) to 06aa3a25: ${bytesToHex(payload)}`, 'tx');
    if (!await send(BLE_UUIDS.CHAR_STOCK_THRESHOLD, payload, 'Write 06aa3a25 error')) return false;
    state.capsuleStockThreshold = threshold;
    toast(`Low-stock warning threshold set to ${threshold}!`);
    return true;
  }

  async function readErrorSlot(value) {
    if (!connected()) return;
    const parsed = parseInt(value, 10);
    const slot = Math.max(0, Math.min(9, Number.isNaN(parsed) ? 0 : parsed));
    state.selectedErrorSlot = slot;
    const payload = new Uint8Array([slot & 0xFF]);
    log(`Selecting Fault History slot ${slot} on 06aa3a13: ${bytesToHex(payload)}`, 'tx');
    try {
      await write(BLE_UUIDS.CHAR_ERROR_SELECT, payload);
      await sleep(80);
      const bytes = await read(BLE_UUIDS.CHAR_ERROR_INFO);
      if (bytes) {
        onValue(BLE_UUIDS.CHAR_ERROR_INFO, bytes);
        toast(state.lastErrorRecord ? state.lastErrorRecord.summary : `Read fault slot ${slot}`);
      }
    } catch (err) {
      fail('Read fault history 06aa1930 error', err, 'Fault log error');
    }
  }

  return {
    connected, schedule, readSchedule, readUserSettings, writeStandby, writeHardness,
    readStock, writeStock, disableStock, readThreshold, writeThreshold, readErrorSlot
  };
}
