// Notpresso connection session: auth key, handshake, initial reads, dial calibration and disconnect reset.
// Pure: no DOM, no browser globals. The caller passes BLE I/O, storage and logging in.

import { BLE_UUIDS, DEFAULT_AUTH_KEY, PRESET_DRINK_DEFAULTS, VOLUME_ML, parseAuthKeyInput, generateValidNespressoKeyHex, hexToBytes, bytesToHex } from './protocol.js';
import { readStoredAuthKey, writeStoredAuthKey, readMachineDialVolumes, writeMachineDialVolumes } from './store.js';

export const DIAL_PROFILE_FACTORY = { 0: 25, 1: 40, 2: 110, 3: 25, 4: 125, 5: 200 };
export const DIAL_PROFILE_APP = { 0: 25, 1: 40, 2: 80, 3: 40, 4: 140, 5: 230 };
export const DIAL_COFFEE_DRINK_MAP = { 0: 'ristretto', 1: 'espresso', 2: 'lungo', 3: 'americano' };
export const INVALID_AUTH_KEY_MESSAGE = 'Please enter either a 16-character BLE Auth Key (starting with 8) OR a 32-character Nespresso SQLite pairing_key.';
export const FACTORY_RESET_WARNING = 'Send BLE Factory Reset [03 07 00] to the Nespresso Expert? This clears the stored pairing key and resets rotary dial cup volumes to factory defaults.';

/**
 * Records one dial cup size and updates the matching preset defaults. Returns null when the volume is
 * out of range, else { updatedDrink } (the preset key that changed, or null). Persists when `storage` is given.
 */
export function applyDialVolume(state, targetIdx, volMl, storage = null) {
  if (typeof volMl !== 'number' || Number.isNaN(volMl) || volMl < 10 || volMl > 500) return null;
  if (state.machineDialVolumes) state.machineDialVolumes[targetIdx] = volMl;
  if (storage && state.machineDialVolumes) writeMachineDialVolumes(storage, state.machineDialVolumes);

  let updatedDrink = null;
  const coffeeDrink = DIAL_COFFEE_DRINK_MAP[targetIdx];
  // A card with a remembered choice keeps its tweak (what it shows and brews); the dial moves only its default.
  if (coffeeDrink && volMl >= VOLUME_ML.coffee.min && volMl <= VOLUME_ML.coffee.max) {
    PRESET_DRINK_DEFAULTS[coffeeDrink].coffeeMl = volMl;
    if (state.presetTweaks && state.presetTweaks[coffeeDrink] && !state.presetLastUsed?.[coffeeDrink]) {
      state.presetTweaks[coffeeDrink].coffeeMl = volMl;
    }
    updatedDrink = coffeeDrink;
  } else if (targetIdx === 4 && volMl >= VOLUME_ML.water.min && volMl <= VOLUME_ML.water.max) {
    PRESET_DRINK_DEFAULTS.americano.waterMl = volMl;
    if (state.presetTweaks && state.presetTweaks.americano && !state.presetLastUsed?.americano) {
      state.presetTweaks.americano.waterMl = volMl;
    }
    updatedDrink = 'americano';
  }
  return { updatedDrink };
}

// Calls apply(targetIdx, volMl) for each saved dial slot; false when none was saved.
export function applySavedDialVolumes(saved, apply) {
  let any = false;
  if (!saved) return any;
  for (let i = 0; i <= 5; i += 1) {
    if (typeof saved[i] === 'number') {
      apply(i, saved[i]);
      any = true;
    }
  }
  return any;
}

// Startup calibration: the saved dial sizes, else the app calibration profile (not persisted).
export function loadDialVolumes(state, storage) {
  const apply = (i, v) => applyDialVolume(state, i, v);
  if (!applySavedDialVolumes(readMachineDialVolumes(storage), apply)) applySavedDialVolumes(DIAL_PROFILE_APP, apply);
}

// Clears connection-bound state. False when there was nothing to clear.
export function resetConnectionState(state) {
  if (!state.isConnected && !state.isScanning && !state.isBrewing && !state.activeWorkflow && state.characteristics.size === 0) {
    return false;
  }
  state.isConnected = false;
  state.isScanning = false;
  state.isBrewing = false;
  state.activeWorkflow = null;
  state.pendingStage2Split = null;
  state.lastTelematicsTitle = null;
  if (state.machineState === 7) state.machineState = 2; // stale STEAM_OUT must not pair with a later 9 into a false lockout
  return true;
}

// deps: state, storage, log(msg, type), sleep(ms), read(uuid), write(uuid, bytes),
// onValue(uuid, bytes) for initial reads, onDialVolume(targetIdx, volMl) for the initial dial walk.
export function createSession(deps) {
  const { state, storage, log, sleep, read, write, onValue, onDialVolume } = deps;

  function normalizeAuthKey(rawInput) {
    const { key, fromDbHash } = parseAuthKeyInput(rawInput);
    if (fromDbHash) log(`Converted 32-char DB pairing_key -> 16-char BLE Auth Key: ${key}`, 'info');
    return key;
  }

  function getAuthKey() {
    const stored = readStoredAuthKey(storage);
    return stored ? normalizeAuthKey(stored) : DEFAULT_AUTH_KEY;
  }

  function setAuthKey(hexStr) {
    const normalized = normalizeAuthKey(hexStr);
    writeStoredAuthKey(storage, normalized);
    return normalized;
  }

  // A key typed by the user: null (nothing stored) unless it has 16 or 32 hex characters.
  function saveAuthKey(rawInput) {
    const clean = rawInput.replace(/[^A-Fa-f0-9]/g, '');
    if (clean.length !== 16 && clean.length !== 32) return null;
    const saved = setAuthKey(clean);
    log(`Saved Auth Key: ${saved}`, 'info');
    return saved;
  }

  // Stores a new random key; authenticate(true) then enrols it.
  function createPairingKey() {
    const key = generateValidNespressoKeyHex();
    setAuthKey(key);
    log(`Generated new Nespresso 0x8X PairingKey: ${key}`, 'info');
    return key;
  }

  // The only sender of the reset command: nothing is written unless `confirm(warning)` resolves true.
  async function factoryReset(confirm) {
    if ((await confirm(FACTORY_RESET_WARNING)) !== true) return false;
    const payload = new Uint8Array([0x03, 0x07, 0x00]);
    log(`Sending FactoryResetAdapter.PAYLOAD to 06aa3a42: ${bytesToHex(payload)}`, 'tx');
    try {
      await write(BLE_UUIDS.CHAR_COMMAND, payload);
    } catch (err) {
      log(`Factory reset error: ${err.message}`, 'err');
      throw err;
    }
    return true;
  }

  async function authenticate(forceOnboarding = false) {
    const authKeyHex = getAuthKey();

    // Check 06aa3a51 PairingKeyState
    try {
      const keyBytes = await read(BLE_UUIDS.CHAR_AUTH_TYPE);
      if (keyBytes && keyBytes.length >= 1) {
        state.pairingKeyStateByte = keyBytes[0];
        log(`[06aa3a51] PairingKeyState = ${keyBytes[0]} (${keyBytes[0] === 2 ? 'PRESENT' : 'ABSENT'})`, 'rx');
      } else {
        log('[06aa3a51] Empty PairingKeyState response', 'warn');
      }
    } catch (e) {
      log(`[06aa3a51] Read failed: ${e.message}`, 'warn');
    }

    if (forceOnboarding || state.pairingKeyStateByte === 0 || state.pairingKeyStateByte === 1) {
      log('Writing TX Level [0x01] (LOW_LEVEL) to 06aa3a61 for onboarding...', 'tx');
      try {
        await write(BLE_UUIDS.CHAR_TX_LEVEL, new Uint8Array([0x01]));
        await sleep(200);
      } catch (e) {
        log(`TX Level [0x01] note: ${e.message}`, 'warn');
      }
    }

    const authBytes = hexToBytes(authKeyHex);
    if (authBytes.length === 8) {
      authBytes[0] = (authBytes[0] & 0x0F) | 0x80;
    }

    log(`Writing 8-byte Auth Key to 06aa3a41: ${bytesToHex(authBytes)}`, 'tx');
    await write(BLE_UUIDS.CHAR_AUTH, authBytes);
    await sleep(200);

    if (forceOnboarding || state.pairingKeyStateByte === 0 || state.pairingKeyStateByte === 1) {
      log('Writing TX Level [0x00] (DEFAULT_LEVEL) to 06aa3a61 to commit onboarding...', 'tx');
      try {
        await write(BLE_UUIDS.CHAR_TX_LEVEL, new Uint8Array([0x00]));
        await sleep(150);
      } catch (e) {
        log(`TX Level [0x00] note: ${e.message}`, 'warn');
      }
    }
  }

  // state.initialReads counts readouts under way: the dial walk at their end moves the machine's
  // selected slot, so dial.js refuses its own reads and saves until then.
  async function readInitialTelemetry() {
    state.initialReads = (state.initialReads || 0) + 1;
    try {
      await readAll();
    } finally {
      state.initialReads -= 1;
    }
  }

  async function readAll() {
    for (const uuid of [
      BLE_UUIDS.CHAR_MACHINE_STATUS,
      BLE_UUIDS.CHAR_SLIDER,
      BLE_UUIDS.CHAR_AUTH_TYPE,
      BLE_UUIDS.CHAR_SERIAL,
      BLE_UUIDS.CHAR_MACHINE_INFO,
      BLE_UUIDS.CHAR_USER_SETTINGS,
      BLE_UUIDS.CHAR_SCHEDULE,
      BLE_UUIDS.CHAR_STOCK,
      BLE_UUIDS.CHAR_STOCK_THRESHOLD
    ]) {
      try {
        const bytes = await read(uuid);
        if (bytes) onValue(uuid, bytes);
        await sleep(120);
      } catch (err) {
        log(`Initial read ${uuid.substring(4, 8)} failed: ${err.message}`, 'warn');
      }
    }

    if (state.characteristics.has(BLE_UUIDS.CHAR_CUP_TARGET) && state.characteristics.has(BLE_UUIDS.CHAR_CUP_VOLUME)) {
      // A save still verifying would select another slot under the walk. New ones are refused meanwhile.
      while (state.dialBusy) await sleep(100);
      state.dialBusy = true;
      try {
        for (const targetIdx of [0, 1, 2, 3, 4, 5]) {
          try {
            state.lastCupTargetIdx = targetIdx;
            const targetPayload = new Uint8Array([(targetIdx >> 8) & 0xFF, targetIdx & 0xFF]);
            log(`[06aa3a14] Select Dial ${targetIdx}: ${bytesToHex(targetPayload)}`, 'tx');
            await write(BLE_UUIDS.CHAR_CUP_TARGET, targetPayload);
            await sleep(120);
            const volBytes = await read(BLE_UUIDS.CHAR_CUP_VOLUME);
            if (volBytes && volBytes.length >= 2) {
              const vol = ((volBytes[0] & 0xFF) << 8) | (volBytes[1] & 0xFF);
              onDialVolume(targetIdx, vol);
              log(`[06aa3a24 Dial ${targetIdx}] ${vol} ml (${bytesToHex(volBytes)})`, 'rx');
            } else {
              log(`[06aa3a24 Dial ${targetIdx}] Empty/short response (${volBytes ? volBytes.length : 0}B)`, 'warn');
            }
          } catch (err) {
            log(`Initial dial ${targetIdx} read failed: ${err.message}`, 'warn');
          }
        }
        state.lastCupTargetIdx = null;
      } finally {
        state.dialBusy = false;
      }
    } else {
      log('Rotary dial characteristics (3a14/3a24) not available on this GATT connection.', 'warn');
    }
  }

  return { getAuthKey, setAuthKey, normalizeAuthKey, saveAuthKey, createPairingKey, factoryReset, authenticate, readInitialTelemetry };
}
