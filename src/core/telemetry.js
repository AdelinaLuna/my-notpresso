// Notpresso telemetry decoding: characteristic bytes -> state updates + a described event.
// Pure: no DOM, no browser globals. Both UIs render from the returned event and the state.

import { BLE_UUIDS, bytesToHex, selectBit, getBitBoolean, parseStockThresholdBytes, parseFaultRecordBytes } from './protocol.js';

/**
 * Machine operational state enum (Byte 1 & 0x0F of 06aa3a12, bits 12..15)
 */
export const MACHINE_STATES = {
  0:  { label: 'Resetting',         isBusy: false },
  1:  { label: 'Heating Up',        isBusy: true  },
  2:  { label: 'Ready',             isBusy: false },
  3:  { label: 'Descale Ready',     isBusy: false },
  4:  { label: 'Brewing',           isBusy: true  },
  5:  { label: 'Advanced Menu',     isBusy: false },
  6:  { label: 'Descaling',         isBusy: true  },
  7:  { label: 'Steaming Out',      isBusy: true  },
  8:  { label: 'Error',             isBusy: false },
  9:  { label: 'Standby (Sleep)',   isBusy: false },
  10: { label: 'Overheated',        isBusy: false },
  11: { label: 'Diagnostic Mode',   isBusy: false },
  12: { label: 'BLE Settings',      isBusy: false },
  13: { label: 'Factory Resetting', isBusy: true  },
  14: { label: 'Hardness Menu',     isBusy: false },
  15: { label: 'Standby Menu',      isBusy: false }
};

/**
 * CommandResponse (06aa3a52) rejection subcodes when responseCode == 0x24 (CONDITIONS_NOT_FULFILLED)
 */
export const CONDITION_NOT_FULFILLED_REASONS = {
  0x01: 'Invalid machine state for this command.',
  0x02: 'Invalid machine state (standby or busy).',
  0x03: 'Spent capsule container is full! Please empty the bin.',
  0x04: 'Obstacle detected in slider or brewing unit!',
  0x05: 'Descaling mode is active.',
  0x06: 'Previous action has not finished yet.',
  0x07: 'Current action cannot be aborted.',
  0x08: 'Capsule slider is OPEN — please close the slider!',
  0x09: 'No scheduled brew is active.',
  0x10: 'Pump is already running.',
  0x11: 'Brewing unit motor is currently moving.',
  0x12: 'Capsule not changed — open & close the slider to insert a fresh capsule!'
};

export function parseCommandResponse(bytes) {
  const hex = bytesToHex(bytes);
  // Check both 20-byte SDK layout (bytes[3]=code, bytes[4]=subcode) and 4-byte layout (bytes[2]=code, bytes[3]=subcode)
  const respCode = bytes.length >= 5 ? bytes[3] : (bytes.length >= 4 ? bytes[2] : bytes[0]);
  const subCode = bytes.length >= 5 ? bytes[4] : (bytes.length >= 4 ? bytes[3] : 0);
  let rejection = null; // user-facing reason when the machine refused the command
  if (respCode === 0x36) {
    rejection = 'Command rejected: Volume out of hardware range (0x36).';
  } else if (respCode === 0x24) {
    rejection = CONDITION_NOT_FULFILLED_REASONS[subCode] || `Condition not fulfilled (0x24, subcode 0x${subCode.toString(16)})`;
  }
  const ack = !rejection && (respCode === 0x20 || (bytes[0] & 0xF0) === 0x80);
  // 0x24 0x12: a two-stage brew pauses for a slider cycle instead of failing.
  const needsSliderCycle = respCode === 0x24 && subCode === 0x12;
  return { hex, respCode, subCode, rejection, ack, needsSliderCycle };
}

export function statusWarnings(state) {
  const warnings = [];
  if (state.waterTankEmpty) warnings.push('Water Empty');
  if (state.capsuleContainerFull) warnings.push('Bin Full');
  if (state.descalingNeeded) warnings.push('Descale');
  if (state.errorPresent) warnings.push('Error');
  if (state.obstacleDetected) warnings.push('Obstacle');
  return warnings;
}

export function machineStatusLabel(state) {
  const mState = MACHINE_STATES[state.machineState] || { label: `State ${state.machineState}` };
  const warnings = statusWarnings(state);
  return warnings.length > 0 ? `${mState.label} (${warnings.join(', ')})` : mState.label;
}

export function describeLedTelematics({ stateCode, descalingNeeded, waterTankEmpty, capsuleContainerFull, sliderOpen, capsuleStockLow, errorPresent, obstacleDetected, lockoutActive }) {
  if (stateCode === 8 || errorPresent || obstacleDetected) {
    return {
      level: 'err', blink: true, showDescale: !!descalingNeeded,
      title: obstacleDetected ? 'Maintenance LED Alert — Obstacle Detected' : 'Maintenance LED Alert — Hardware Error',
      desc: obstacleDetected
        ? 'Obstacle detected in slider or brewing unit. Open slider and clear chamber.'
        : 'Fault detected. Check capsule chamber/water tank or power-cycle machine.'
    };
  }
  if (stateCode === 10) {
    return {
      level: 'err', blink: true, showDescale: false,
      title: 'Maint LED ON • Brew OFF • Temp Fast Blink',
      desc: 'Machine overheating or below 0°C — wait a few minutes to stabilize.'
    };
  }
  if (lockoutActive && !(MACHINE_STATES[stateCode] || {}).isBusy) {
    return {
      level: 'warn', blink: false, showDescale: !!descalingNeeded,
      title: 'Emptying Lockout Active — Machine Blocked',
      desc: 'Hardware blocks brewing for 10 minutes after emptying. Wait for the countdown to end.'
    };
  }
  if (stateCode === 6) {
    return {
      level: 'warn', blink: true, showDescale: true,
      title: 'Ristretto Blink • Maint LED Steady ON',
      desc: 'Descaling / Rinsing pump active. Press Brew anytime to pause.'
    };
  }
  if (stateCode === 3) {
    return {
      level: 'warn', blink: true, showDescale: true,
      title: 'Ristretto Blink • Maint LED Blinking',
      desc: waterTankEmpty
        ? 'Descaling paused — tank empty. Empty tray, rinse & refill 1.2 L fresh water, then press Brew.'
        : 'Descaling Mode Ready / Paused — press Brew on machine to start or resume.'
    };
  }
  if (stateCode === 5) {
    return {
      level: 'warn', blink: true, showDescale: true,
      title: 'Both Dials Flashing — Settings Mode Active',
      desc: 'Ristretto=Descale • Espresso=Empty System • Lungo=Reset • Americano=Hardness • Drop=Auto-Off • All=BT.'
    };
  }
  if (waterTankEmpty || capsuleContainerFull) {
    const reasons = [];
    if (waterTankEmpty) reasons.push('water tank is empty');
    if (capsuleContainerFull) reasons.push('capsule container is full');
    return {
      level: 'err', blink: false, showDescale: !!descalingNeeded,
      title: 'Brew OFF • Maintenance LED Steady ON',
      desc: `Action required: ${reasons.join(' and ')}.`
    };
  }
  if (descalingNeeded) {
    return {
      level: 'warn', blink: true, showDescale: true,
      title: 'Brew ON • Maintenance LED Slow Blinking',
      desc: 'Descaling is required (~20 min cycle with 2 Nespresso descaling units).'
    };
  }
  if (sliderOpen) {
    return {
      level: 'warn', blink: false, showDescale: false,
      title: 'Capsule Slider OPEN',
      desc: 'Slide closed before starting or scheduling any brew.'
    };
  }
  if (capsuleStockLow) {
    return {
      level: 'warn', blink: false, showDescale: false,
      title: 'Nespresso Front LED ON — Low Capsule Stock',
      desc: 'Remaining capsule stock is at or below the configured alert threshold.'
    };
  }
  if (stateCode === 1) {
    return {
      level: 'ok', blink: true, showDescale: false,
      title: 'Lights Blinking — Heating Up (~25–30s)',
      desc: 'Thermoblock warming; steady lights indicate ready.'
    };
  }
  if (stateCode === 4) {
    return {
      level: 'ok', blink: true, showDescale: false,
      title: 'Brewing in Progress',
      desc: 'Extraction active. Keep cup under outlet until complete.'
    };
  }
  if (stateCode === 7) {
    return {
      level: 'warn', blink: true, showDescale: false,
      title: 'Steaming Out / Emptying System',
      desc: 'Purging internal circuit (machine remains locked 10 min after emptying).'
    };
  }
  if (stateCode === 9) {
    return {
      level: 'ok', blink: false, showDescale: !!descalingNeeded,
      title: 'LEDs Off — Standby / OFF Mode',
      desc: 'Machine is OFF. Hold Brew 6s for Settings Mode or turn dial/press Brew to wake.'
    };
  }
  return {
    level: 'ok', blink: false, showDescale: false,
    title: 'Steady Lights — Machine is Ready',
    desc: 'All sensors normal. Ready to brew.'
  };
}

/** The LED banner for the current state; logs it when its title changes. */
export function ledTelematics(state, log) {
  const info = describeLedTelematics({ ...state, stateCode: state.machineState, lockoutActive: state.emptyingLockoutUntil > Date.now() });
  if (state.lastTelematicsTitle !== info.title) {
    state.lastTelematicsTitle = info.title;
    log(`[Telematics] ${info.title} (${info.level}): ${info.desc}`, info.level === 'err' ? 'err' : (info.level === 'warn' ? 'warn' : 'info'));
  }
  return info;
}

/** What the LED banner says after a refused command, until the next telemetry. */
export const rejectionBanner = (reason) => ({ level: 'err', blink: true, title: 'Brew Command Rejected by Machine', desc: reason });

/**
 * Applies one characteristic value to `state`, logs it, and returns what happened (null if unusable).
 * CUP_VOLUME is only reported: whether to apply it depends on the caller's dial-write sequence.
 * A command response is only reported too: the brew workflow decides what it means.
 */
export function decodeValue(state, uuid, bytes, log) {
  if (!bytes || bytes.length === 0) {
    log(`[BLE RX ${uuid ? uuid.substring(4, 8) : '?'}] Empty payload`, 'warn');
    return null;
  }

  if (uuid === BLE_UUIDS.CHAR_MACHINE_STATUS && bytes.length >= 2) {
    // Decode 48-bit MachineStatus bitfield (06aa3a12)
    const bootloaderActive = getBitBoolean(bytes, 0);
    const pairingState = selectBit(bytes, 1, 2);
    const errorPresent = getBitBoolean(bytes, 3);
    const descalingNeeded = getBitBoolean(bytes, 5);
    const waterTankEmpty = getBitBoolean(bytes, 7);
    const capsuleContainerFull = getBitBoolean(bytes, 9);
    const stateCode = selectBit(bytes, 12, 15);
    const capsuleStockLow = bytes.length >= 4 ? getBitBoolean(bytes, 16) : false;

    const prevState = state.machineState;
    state.machineState = stateCode;
    state.waterTankEmpty = waterTankEmpty;
    state.capsuleContainerFull = capsuleContainerFull;
    state.descalingNeeded = descalingNeeded;
    state.errorPresent = errorPresent;
    state.capsuleStockLow = capsuleStockLow;

    let schedActive = null; // null = this payload does not report it
    if (bytes.length >= 4) {
      const stockCount = selectBit(bytes, 17, 26);
      state.capsuleStock = stockCount < 1023 ? stockCount : null;
      schedActive = getBitBoolean(bytes, 27);
    }
    const hasSlider = bytes.length >= 6;
    if (hasSlider) {
      state.sliderOpen = !getBitBoolean(bytes, 46);
      state.obstacleDetected = getBitBoolean(bytes, 47);
    }

    const label = machineStatusLabel(state);
    const fields = [
      `lid=${state.sliderOpen ? 'OPEN' : 'CLOSED'}`,
      `tank=${waterTankEmpty ? 'EMPTY' : 'OK'}`,
      `bin=${capsuleContainerFull ? 'FULL' : 'OK'}`,
      `stock=${state.capsuleStock === null ? 'OFF' : state.capsuleStock}${capsuleStockLow ? '!' : ''}`,
      `sched=${schedActive ? 1 : 0}`,
      `pair=${pairingState}`,
      `obs=${state.obstacleDetected ? 1 : 0}`,
      `boot=${bootloaderActive ? 1 : 0}`
    ];
    if (bytes.length >= 5) {
      fields.push(`evt=${selectBit(bytes, 28, 29)}/${selectBit(bytes, 30, 31)}/${selectBit(bytes, 32, 33)}`);
    }
    log(`[06aa3a12 Status] ${bytesToHex(bytes)} -> ${label} | ${fields.join(', ')}`, 'rx');

    return {
      type: 'status', prevState, stateCode, waterTankEmpty, descalingNeeded, pairingState, schedActive, hasSlider, label,
      emptyingFinished: prevState === 7 && stateCode === 9
    };
  }

  if (uuid === BLE_UUIDS.CHAR_SLIDER) {
    const open = bytes[0] === 0x00;
    state.sliderOpen = open;
    const stateLabel = (MACHINE_STATES[state.machineState] || {}).label || `State ${state.machineState}`;
    log(`[06aa3a22 Slider] ${open ? 'OPEN' : 'CLOSED'} (${bytesToHex(bytes)}) | lid=${open ? 'OPEN' : 'CLOSED'}, state=${stateLabel}`, 'rx');
    return { type: 'slider', open };
  }

  if (uuid === BLE_UUIDS.CHAR_AUTH_TYPE) {
    const code = bytes[0];
    state.pairingKeyStateByte = code;
    log(`[06aa3a51 PairingKeyState] ${code} (${code === 2 ? 'PRESENT' : 'ABSENT'})`, 'rx');
    return { type: 'auth-type', code };
  }

  if (uuid === BLE_UUIDS.CHAR_CMD_RESPONSE) {
    return { type: 'command-response', ...parseCommandResponse(bytes) }; // the brew workflow logs and judges it
  }

  if (uuid === BLE_UUIDS.CHAR_SCHEDULE && bytes.length >= 6) {
    // Active scheduled brew (06aa3a32): 4B seconds BE, 1B temp, 1B scheduleType
    const seconds = ((bytes[0] & 0xFF) << 24) | ((bytes[1] & 0xFF) << 16) | ((bytes[2] & 0xFF) << 8) | (bytes[3] & 0xFF);
    const tempCode = bytes[4] & 0xFF;
    const typeCode = bytes[5] & 0xFF;
    const minutes = seconds > 0 && seconds < 86400 ? Math.ceil(seconds / 60) : null;
    log(`[06aa3a32 Schedule] ${seconds}s remaining, temp=${tempCode}, type=${typeCode}`, 'rx');
    return { type: 'schedule', seconds, tempCode, typeCode, minutes };
  }

  if (uuid === BLE_UUIDS.CHAR_USER_SETTINGS && bytes.length >= 3) {
    // User configuration (06aa3a44): [standbyHi, standbyLo, waterHardness]
    const standbySec = ((bytes[0] & 0xFF) << 8) | (bytes[1] & 0xFF);
    const hardness = bytes[2] & 0xFF;
    if (hardness >= 0 && hardness <= 4) state.waterHardnessLevel = hardness;
    log(`[06aa3a44 UserSettings] Standby=${standbySec}s (${Math.round(standbySec / 60)}m), WaterHardness=Level ${hardness}`, 'rx');
    return { type: 'user-settings', standbySec, hardness };
  }

  if (uuid === BLE_UUIDS.CHAR_CUP_VOLUME && bytes.length >= 2) {
    const volMl = ((bytes[0] & 0xFF) << 8) | (bytes[1] & 0xFF);
    log(`[06aa3a24 CupVolume] ${volMl} ml (${bytesToHex(bytes)})`, 'rx');
    return { type: 'cup-volume', volMl };
  }

  if (uuid === BLE_UUIDS.CHAR_SERIAL) {
    const ascii = Array.from(bytes).map(b => (b >= 32 && b <= 126) ? String.fromCharCode(b) : '').join('').trim();
    state.serialNumber = ascii || bytesToHex(bytes);
    log(`[06aa3a31 Serial] ${state.serialNumber}`, 'rx');
    return { type: 'serial' };
  }

  if (uuid === BLE_UUIDS.CHAR_MACHINE_INFO && bytes.length >= 8) {
    const hw = `${bytes[0]}.${bytes[1]}`;
    const fw = `${bytes[4]}.${bytes[5]} (BLE ${bytes[6]}.${bytes[7]})`;
    state.firmwareVersion = `FW ${fw} / HW ${hw}`;
    log(`[06aa3a21 MachineInfo] ${state.firmwareVersion}`, 'rx');
    return { type: 'machine-info' };
  }

  if (uuid === BLE_UUIDS.CHAR_STOCK && bytes.length >= 2) {
    // CapsuleStock (06aa3a15): 2B BE uint16 (0..1000 active, 0xFFFF disabled)
    const raw = ((bytes[0] & 0xFF) << 8) | (bytes[1] & 0xFF);
    state.capsuleStock = (raw === 0xFFFF || raw > 1000) ? null : raw;
    log(`[06aa3a15 CapsuleStock] ${state.capsuleStock === null ? 'DISABLED (0xFFFF)' : `${state.capsuleStock} capsules`}`, 'rx');
    return { type: 'stock' };
  }

  if (uuid === BLE_UUIDS.CHAR_STOCK_THRESHOLD && bytes.length >= 2) {
    state.capsuleStockThreshold = parseStockThresholdBytes(bytes);
    log(`[06aa3a25 StockThreshold] ${state.capsuleStockThreshold === null ? 'DISABLED' : `${state.capsuleStockThreshold} capsules`} (${bytesToHex(bytes)})`, 'rx');
    return { type: 'threshold' };
  }

  if (uuid === BLE_UUIDS.CHAR_ERROR_INFO && bytes.length >= 2) {
    const record = parseFaultRecordBytes(bytes, state.selectedErrorSlot);
    state.lastErrorRecord = record;
    log(`[06aa3a23 ErrorInfo] ${record ? record.summary : '--'} (${bytesToHex(bytes)})`, 'rx');
    return { type: 'error-record', record };
  }

  log(`[BLE RX ${uuid ? uuid.substring(4, 8) : '?'}] Unhandled/short (${bytes.length}B): ${bytesToHex(bytes)}`, 'warn');
  return null;
}
