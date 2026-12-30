// Descaling guide (manual pp. 19-20): step content, step tracking from machine status, and the BLE preparation.
// Pure: no DOM, no browser globals. The caller passes BLE I/O and logging in.

import { BLE_UUIDS } from './protocol.js';

export const WATER_HARDNESS_INFO = {
  0: { label: 'Level 0: Very Soft (<5 °fH / <3 °dH / < 50 mg/l)', cups: 4000 },
  1: { label: 'Level 1: Soft (>7 °fH / >4 °dH / > 70 mg/l)', cups: 3000 },
  2: { label: 'Level 2: Medium (>13 °fH / >7 °dH / > 130 mg/l)', cups: 2000 },
  3: { label: 'Level 3: Hard (Default, >25 °fH / >14 °dH / > 250 mg/l)', cups: 1500 },
  4: { label: 'Level 4: Very Hard (>38 °fH / >21 °dH / > 380 mg/l)', cups: 1000 }
};

export const DESCALE_STEPS_DATA = {
  1: {
    title: 'Step 1 of 8 — Empty Tray & Capsule Bin',
    bleTag: '06aa3a12: READY / STANDBY',
    brewLed: 'Brew LED: ON', brewClass: 'vis-led-on',
    maintLed: 'Maint: Slow Blink', maintClass: 'vis-led-warn vis-led-blink',
    bevDial: 'Any', bevBlink: false,
    tempDial: 'Any',
    outlet: 'Tray & Bin Emptied',
    tankLabel: 'Empty 0%', tankPct: 0, tankClass: '',
    todo: 'Remove and empty the drip tray and used capsule container, reinsert them, and push the capsule slider fully closed.',
    expect: 'Machine can be ON or OFF; if ON with descalingNeeded, Brew LED stays ON and Maintenance LED blinks slowly (Bit 5 = 1, Bit 46 = 1).'
  },
  2: {
    title: 'Step 2 of 8 — Mix Descaling Solution',
    bleTag: 'waterTankEmpty: 0',
    brewLed: 'Brew LED: ON', brewClass: 'vis-led-on',
    maintLed: 'Maint: Slow Blink', maintClass: 'vis-led-warn vis-led-blink',
    bevDial: 'Any', bevBlink: false,
    tempDial: 'Any',
    outlet: 'No Flow',
    tankLabel: 'Descaler MAX', tankPct: 100, tankClass: 'tank-acid',
    todo: 'Pour 2 pouches of Nespresso liquid descaler into the water tank, fill with potable water up to MAX (~1.1–1.2 L), and seat the tank.',
    expect: 'Water tank empty bit clears (0); tank is full of descaling solution ready to prime.'
  },
  3: {
    title: 'Step 3 of 8 — Place 1.2 L Container & Turn OFF',
    bleTag: 'state = 9 (POWER_SAVE)',
    brewLed: 'Brew LED: OFF', brewClass: '',
    maintLed: 'Maint LED: OFF', maintClass: '',
    bevDial: 'Any', bevBlink: false,
    tempDial: '0 (OFF) ←',
    outlet: 'Container >= 1.2 L',
    tankLabel: 'Descaler 100%', tankPct: 100, tankClass: 'tank-acid',
    todo: 'Place a container (minimum 1.2 L / 41 oz) under the coffee and hot water outlets. Turn the Temperature dial anti-clockwise to 0.',
    expect: 'Lights blink for 5 seconds, then all machine LEDs switch OFF into Standby (06aa3a12 state = 9 POWER_SAVE).'
  },
  4: {
    title: 'Step 4 of 8 — Enter Descaling Mode (Handshake)',
    bleTag: 'state = 5 -> 3 (DESCALING_READY)',
    brewLed: 'Hold 6s -> Confirm', brewClass: 'vis-led-blink',
    maintLed: 'Maint: Wait', maintClass: 'vis-led-warn',
    bevDial: '☕ Ristretto', bevBlink: true,
    tempDial: 'High (I) ✓',
    outlet: 'Ready >= 1.2 L',
    tankLabel: 'Descaler 100%', tankPct: 100, tankClass: 'tank-acid',
    todo: '1) Hold Brew 6s (both dials flash). 2) Select Ristretto + press Brew. 3) Turn Temp dial to High (I) + press Brew to confirm (Low O cancels).',
    expect: 'Both dials flash in Settings Mode (state = 5), then only Ristretto blinks (state = 3 DESCALING_READY). Once confirmed with High (I), mode is locked.'
  },
  5: {
    title: 'Step 5 of 8 — Run Descaling Pass (Acid)',
    bleTag: 'state = 6 (DESCALING)',
    brewLed: 'Press to Pause', brewClass: 'vis-led-on',
    maintLed: 'Maint: STEADY ON', maintClass: 'vis-led-warn',
    bevDial: '☕ Ristretto', bevBlink: true,
    tempDial: 'High (I)',
    outlet: '💧 Acid Flowing',
    tankLabel: 'Draining...', tankPct: 45, tankClass: 'tank-acid',
    todo: 'Press Brew to start. If machine pauses and Maintenance LED blinks, empty tray/container, replace, and press Brew until tank empties.',
    expect: 'Ristretto blinks and Maintenance LED stays steady ON (state = 6) as acid alternates between coffee and hot water spouts, then pauses with Maintenance LED blinking on empty tank.'
  },
  6: {
    title: 'Step 6 of 8 — Rinse Tank, Tray & Support',
    bleTag: 'state = 3 + waterEmpty = 1',
    brewLed: 'Paused', brewClass: 'vis-led-warn',
    maintLed: 'Maint: BLINKING', maintClass: 'vis-led-warn vis-led-blink',
    bevDial: '☕ Ristretto', bevBlink: true,
    tempDial: 'Locked',
    outlet: 'Wash & Empty',
    tankLabel: 'Rinse 0%', tankPct: 0, tankClass: '',
    todo: 'Remove the empty water tank, drip tray, and cup support. Rinse all three thoroughly with fresh tap water to remove acid residue.',
    expect: 'Machine waits in paused descaling state with Ristretto blinking and Maintenance LED blinking (state = 3, waterTankEmpty = 1).'
  },
  7: {
    title: 'Step 7 of 8 — Refill 1.2 L Fresh Potable Water',
    bleTag: 'state = 3 (DESCALING_READY)',
    brewLed: 'Ready for Rinse', brewClass: 'vis-led-blink',
    maintLed: 'Maint: BLINKING', maintClass: 'vis-led-warn vis-led-blink',
    bevDial: '☕ Ristretto', bevBlink: true,
    tempDial: 'Locked',
    outlet: 'Empty Cont. Placed',
    tankLabel: 'Fresh 1.2 L', tankPct: 100, tankClass: 'tank-fresh',
    todo: 'Fill the rinsed water tank with at least 1.2 L (41 oz) fresh potable water, seat it, and place the emptied container back under the outlet.',
    expect: 'waterTankEmpty clears (0); Ristretto icon keeps blinking while waiting for Brew press to start the final rinse.'
  },
  8: {
    title: 'Step 8 of 8 — Run Rinse Cycle & Auto-Off',
    bleTag: 'state = 6 -> 9 (POWER_SAVE)',
    brewLed: 'Rinsing -> OFF', brewClass: 'vis-led-on',
    maintLed: 'Steady -> OFF', maintClass: 'vis-led-on',
    bevDial: '☕ Ristretto', bevBlink: true,
    tempDial: 'Auto OFF',
    outlet: '💧 Clear Rinse',
    tankLabel: 'Fresh -> 0%', tankPct: 30, tankClass: 'tank-fresh',
    todo: 'Press Brew to start rinsing until the tank empties, wait for automatic shut-off, then empty the drip tray.',
    expect: 'Ristretto blinks and Maintenance LED stays steady ON during rinse, then machine turns OFF automatically (state = 9, descalingNeeded = 0). If Maint LED still blinks, < 1.2 L was added — repeat Steps 7–8.'
  }
};

// What the simulator shows for the current step, or the finished state.
export function descaleView(state) {
  const info = DESCALE_STEPS_DATA[state.descaleStep] || DESCALE_STEPS_DATA[1];
  if (!state.descaleDone) return { ...info, phase: `Step ${state.descaleStep} / 8 (~20 min)` };
  return {
    phase: 'Done ✓',
    title: 'Descaling Complete ✓',
    bleTag: 'descalingNeeded = 0',
    brewLed: 'Brew LED: OFF', brewClass: '',
    maintLed: 'Maint LED: OFF ✓', maintClass: 'vis-led-on',
    bevDial: '✓ Complete', bevBlink: false,
    tempDial: '0 (OFF)',
    outlet: 'Tray Clean ✓',
    tankLabel: 'Done 0%', tankPct: 0, tankClass: '',
    todo: 'Empty the drip tray and discard rinse water. Machine is ready for normal coffee use.',
    expect: 'All LEDs OFF in standby; Maintenance LED descaling alert is cleared.'
  };
}

export function goToDescaleStep(state, step) {
  state.descaleStep = Math.max(1, Math.min(8, step));
  state.descaleDone = false;
}

export function nextDescaleStep(state) {
  if (state.descaleStep >= 8) state.descaleDone = true;
  else state.descaleStep += 1;
}

// Follows a status change. Returns the message to show, or null.
export function syncDescaleStep(state, prevState, newState, waterTankEmpty, descalingNeeded) {
  if ((newState === 5 || newState === 3) && state.descaleStep < 4) {
    goToDescaleStep(state, 4);
  } else if (newState === 6) {
    goToDescaleStep(state, state.descaleStep >= 6 ? 8 : 5);
  } else if ((newState === 3 || prevState === 6) && waterTankEmpty && state.descaleStep === 5) {
    state.descaleStep = 6;
    return 'Tank emptied! Rinse parts & refill 1.2 L fresh water (Steps 6–7).';
  } else if (prevState === 6 && newState === 9 && state.descaleStep >= 7 && !descalingNeeded) {
    state.descaleStep = 8;
    state.descaleDone = true;
    return 'Descaling & Rinsing complete! Machine switched OFF.';
  }
  return null;
}

export function descaleOfflineText(hardnessLevel) {
  const info = WATER_HARDNESS_INFO[hardnessLevel] || WATER_HARDNESS_INFO[3];
  return `Offline checklist ready • Configured hardness: ${info.label} (${info.cups} cups interval). Connect via BLE for live sensor checks & step tracking.`;
}

// `warnMark` follows "Needed" when descaling is due.
export function descaleReadyText(state, warnMark = '') {
  const info = WATER_HARDNESS_INFO[state.waterHardnessLevel] || WATER_HARDNESS_INFO[3];
  const sliderTxt = state.sliderOpen ? 'OPEN ✗ (Close slider!)' : 'Closed ✓';
  const binTxt = state.capsuleContainerFull ? 'FULL ✗ (Empty bin!)' : 'OK ✓';
  const descaleTxt = state.descalingNeeded ? `Needed${warnMark}` : 'OK ✓';
  return `BLE Ready • Timers cleared • Slider: ${sliderTxt} • Bin: ${binTxt} • ${info.label} (${info.cups} cups) • Flag: ${descaleTxt}`;
}

// Clears any scheduled brew (03 06 01 02), then re-reads status and settings through onValue.
export async function prepareDescale({ log, sleep, read, write, onValue }) {
  const stopPayload = new Uint8Array([0x03, 0x06, 0x01, 0x02]);
  log(`Pre-descale BLE prep: clearing timers (03 06 01 02)`, 'tx');
  await write(BLE_UUIDS.CHAR_COMMAND, stopPayload).catch((e) => {
    log(`Pre-descale stop note: ${e.message}`, 'warn');
  });
  await sleep(150);

  for (const uuid of [BLE_UUIDS.CHAR_MACHINE_STATUS, BLE_UUIDS.CHAR_USER_SETTINGS]) {
    const bytes = await read(uuid).catch((e) => {
      log(`Pre-descale read ${uuid.substring(4, 8)} note: ${e.message}`, 'warn');
      return null;
    });
    if (bytes) onValue(uuid, bytes);
    await sleep(100);
  }
}
