// Rotary dial cup sizes (06aa3a14 + 06aa3a24): slot limits, calibration profiles and machine read/save.
// Pure: no DOM, no browser globals. The caller passes BLE I/O, storage and logging in.

import { BLE_UUIDS, bytesToHex, parseCupVolumeMl } from './protocol.js';
import { writeMachineDialVolumes } from './store.js';
import { applySavedDialVolumes } from './session.js';

// Indexed by CupTarget (0x0000..0x0005); limits from manual p. 14.
export const DIAL_SLOTS = [
  { label: 'Ristretto', min: 15, max: 30 },
  { label: 'Espresso', min: 30, max: 70 },
  { label: 'Lungo', min: 70, max: 130 },
  { label: 'Americano Coffee Part', min: 15, max: 110 },
  { label: 'Americano Water Part', min: 25, max: 300 },
  { label: 'Hot Water', min: 50, max: 300 }
];

export const DIAL_PROFILE_TEXT = {
  factory: 'Profile: Factory Defaults (25 / 40 / 110 / 25 / 125 / 200)',
  app: 'Profile: App Calibration (25 / 40 / 80 / 40 / 140 / 230)'
};

export function clampToSlot(slotIdx, volMl) {
  const { min, max } = DIAL_SLOTS[slotIdx];
  return Math.max(min, Math.min(max, volMl));
}

// Whether a profile's button is highlighted. `previewMl` is the unsaved slider value, or null.
export function dialProfileActive(state, profile, slotIdx, previewMl = null) {
  if (previewMl !== null) return previewMl === profile[slotIdx];
  const dial = state.machineDialVolumes;
  if (!dial) return false;
  if (state.isConnected) return dial[slotIdx] === profile[slotIdx];
  return DIAL_SLOTS.every((_, i) => dial[i] === profile[i]);
}

/**
 * Connected: previews the selected slot only, so machine-read sizes stay. Offline: applies all six through
 * apply(slotIdx, volMl) and persists when `storage` is given. Returns { preview: volMl | null, message }.
 */
export function applyDialProfile({ state, profile, slotIdx, apply, storage, log, text }) {
  let preview = null;
  if (state.isConnected) {
    preview = clampToSlot(slotIdx, profile[slotIdx]);
  } else {
    applySavedDialVolumes(profile, apply);
    if (storage && state.machineDialVolumes) writeMachineDialVolumes(storage, state.machineDialVolumes);
  }
  if (!text) return { preview, message: '' };
  log(`[DEBUG-cup] Quick profile UI-only (${text}); press "Save to Dial" to write BLE.`, 'info');
  return { preview, message: preview === null ? text : `Slider set to ${preview} ml for Dial ${slotIdx} — press "Save to Dial"` };
}

// deps: state, log(msg, type), sleep(ms), read(uuid), write(uuid, bytes), onValue(uuid, bytes) for a read result.
export function createDialIo({ state, log, sleep, read, write, onValue }) {
  // state.dialBusy: one dial operation at a time, the connect readout's walk included (session.js).
  let writing = false; // a save is verifying: its values must not move the slider

  const targetBytes = (slotIdx) => new Uint8Array([(slotIdx >> 8) & 0xFF, slotIdx & 0xFF]);
  const writeMode = (uuid) => (state.characteristics.get(uuid)?.writeValueWithResponse ? 'withResponse' : 'writeValue');

  // Selecting a slot now would have the walk and this operation read and program each other's slot.
  function refuseDuringInitialReads() {
    if (state.initialReads) throw new Error('Still reading the machine after connecting. Try again in a moment.');
  }

  async function logTarget(label) {
    if (!state.characteristics.get(BLE_UUIDS.CHAR_CUP_TARGET)?.properties?.read) return;
    try {
      const b = await read(BLE_UUIDS.CHAR_CUP_TARGET);
      log(`[DEBUG-cup] ${label} 06aa3a14=${bytesToHex(b)}`, 'rx');
    } catch (e) {
      log(`[DEBUG-cup] ${label} 06aa3a14 read failed: ${e.message}`, 'warn');
    }
  }

  /** Selects the slot and hands its size to onValue. Does nothing while another operation runs; throws during the initial reads. */
  async function readSlot(targetIdx) {
    refuseDuringInitialReads();
    if (state.dialBusy) return;
    state.dialBusy = true;
    state.lastCupTargetIdx = targetIdx;
    const targetPayload = targetBytes(targetIdx);
    try {
      const t0 = Date.now();
      await write(BLE_UUIDS.CHAR_CUP_TARGET, targetPayload);
      log(`Selecting CupTarget ${targetIdx} on 06aa3a14: ${bytesToHex(targetPayload)} (${Date.now() - t0}ms, ${writeMode(BLE_UUIDS.CHAR_CUP_TARGET)})`, 'tx');
      await logTarget('Read after 3a14');
      await sleep(200);
      const t1 = Date.now();
      const volBytes = await read(BLE_UUIDS.CHAR_CUP_VOLUME);
      log(`[DEBUG-cup] Read 06aa3a24 took ${Date.now() - t1}ms`, 'info');
      if (volBytes) onValue(BLE_UUIDS.CHAR_CUP_VOLUME, volBytes);
      const vol = parseCupVolumeMl(volBytes);
      if (vol === null || vol < 10 || vol > 500) throw new Error('Machine returned no usable dial size.');
    } catch (err) {
      log(`Cup size read error: ${err.message}`, 'err');
      throw err;
    } finally {
      state.dialBusy = false;
    }
  }

  /** Programs the slot and reads it back twice. Returns { finalVol (null if unread), message }, or null while another operation runs. */
  async function writeSlot(targetIdx, volMl) {
    refuseDuringInitialReads();
    if (state.dialBusy) return null;
    state.dialBusy = true;
    writing = true;
    state.lastCupTargetIdx = targetIdx;
    const targetPayload = targetBytes(targetIdx);
    const volPayload = new Uint8Array([(volMl >> 8) & 0xFF, volMl & 0xFF, 0xFF, 0xFF]);

    const probeReadback = async (tag, reselect = false) => {
      try {
        if (reselect) {
          await write(BLE_UUIDS.CHAR_CUP_TARGET, targetPayload);
          await sleep(150);
        }
        await logTarget(tag);
        const b = await read(BLE_UUIDS.CHAR_CUP_VOLUME);
        const v = parseCupVolumeMl(b);
        log(`[DEBUG-cup] ${tag}: Dial ${targetIdx} -> ${v !== null ? `${v} ml` : 'empty'} (${bytesToHex(b)}) vs req=${volMl} ml (${v === volMl ? 'MATCH' : 'MISMATCH'})`, v === volMl ? 'rx' : 'warn');
        return v;
      } catch (probeErr) {
        log(`[DEBUG-cup] ${tag} readback failed: ${probeErr.message}`, 'warn');
        return null;
      }
    };

    try {
      const t0 = Date.now();
      await write(BLE_UUIDS.CHAR_CUP_TARGET, targetPayload);
      log(`[06aa3a14] Select Dial ${targetIdx}: ${bytesToHex(targetPayload)} (${Date.now() - t0}ms, ${writeMode(BLE_UUIDS.CHAR_CUP_TARGET)})`, 'tx');
      await logTarget('after 3a14 TX');
      await sleep(200);

      const t1 = Date.now();
      await write(BLE_UUIDS.CHAR_CUP_VOLUME, volPayload);
      log(`[06aa3a24] Program Dial ${targetIdx} -> ${volMl} ml: ${bytesToHex(volPayload)} (${Date.now() - t1}ms, ${writeMode(BLE_UUIDS.CHAR_CUP_VOLUME)})`, 'tx');

      await sleep(250);
      const volImmediate = await probeReadback('Readback +250ms');
      await sleep(1000);
      const volSettled = await probeReadback('Re-select+Readback +1.4s', true);
      const verifiedVol = volSettled !== null ? volSettled : volImmediate;
      const message = verifiedVol === null
        ? `Could not confirm that dial ${targetIdx} saved ${volMl} ml.`
        : verifiedVol !== volMl
          ? `Dial ${targetIdx} mismatch: sent ${volMl} ml, machine read ${verifiedVol} ml!`
          : `Saved ${volMl} ml to rotary dial!`;
      return { finalVol: verifiedVol, message }; // null: unread, and applyDialVolume stores nothing
    } catch (err) {
      log(`Cup size write error: ${err.message}`, 'err');
      throw err;
    } finally {
      writing = false;
      state.dialBusy = false;
    }
  }

  /** The slot an incoming 06aa3a24 size belongs to, or null to ignore it. */
  function valueSlot(volMl, selectedIdx) {
    if (writing || !(volMl >= 10 && volMl <= 500)) return null;
    return state.lastCupTargetIdx ?? selectedIdx;
  }

  return { readSlot, writeSlot, valueSlot };
}
