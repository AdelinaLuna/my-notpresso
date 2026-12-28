/**
 * Notpresso Expert - Offline BLE Controller for Nespresso Expert EN 350.G (D80)
 *
 * Implements the Nespresso Expert BLE GATT protocol, custom volumetric recipes,
 * split-temperature two-stage orchestration, and in-chamber soak workflows.
 * See documentation/01-ble-gatt-protocol-reference.md for full byte tables.
 */

import {
  BLE_UUIDS, PRESET_DRINK_DEFAULTS,
  bytesToHex, buildSetRecipePayload, buildProgrammedBrewPayload
} from './src/core/protocol.js';

import { state, DEFAULT_FAVORITE_RECIPES, loadSavedRecipes, saveSavedRecipes, readMachineDialVolumes, writeMachineDialVolumes, readEmptyingLockout, writeEmptyingLockout, clearEmptyingLockout, moveRecipe } from './src/core/store.js';
import { createBle } from './src/core/ble.js';
import { APP_VERSION } from './src/core/version.js';
import { MACHINE_STATES, decodeValue, parseCommandResponse, describeLedTelematics } from './src/core/telemetry.js';
import { createSession, applyDialVolume, applySavedDialVolumes, resetConnectionState, DIAL_PROFILE_FACTORY, DIAL_PROFILE_APP, INVALID_AUTH_KEY_MESSAGE } from './src/core/session.js';
import { createDialIo, applyDialProfile, dialProfileActive, DIAL_PROFILE_TEXT } from './src/core/dial.js';
import { descaleView, goToDescaleStep, nextDescaleStep, syncDescaleStep, descaleOfflineText, descaleReadyText, prepareDescale } from './src/core/descale.js';
import { isManualSectionShown, manualPdfUrl } from './src/core/manual.js';
import { createBrew } from './src/core/brew.js';
import {
  TEMP_MODES, getTempLabel, getShortTempLabel, formatMmSs, snapCoffeeVolume, snapWaterVolume, isTwoStagePreset,
  resetPresetTweak, presetVolumeLabel, presetSubtitle, presetActionText, getRecipeTempKey, effectiveRecipeTempMode,
  recipeTotalMl, recipeDetailText
} from './src/core/drinks.js';

const LOGO_HOLD_REFRESH_SEC = 3;
// M3-only settings live here; recipes and the auth key stay on their Classic keys.
const M3_PREFS_STORAGE_KEY = 'notpresso_m3_prefs';



// 3. DOM Elements Cache
const el = {
  connDot: document.getElementById('connDot'),
  connStatusText: document.getElementById('connStatusText'),
  deviceSubtext: document.getElementById('deviceSubtext'),
  btnConnect: document.getElementById('btnConnect'),
  btnConnectText: document.getElementById('btnConnectText'),
  telemetryRow: document.getElementById('telemetryRow'),
  chipMachineState: document.getElementById('chipMachineState'),
  chipSliderState: document.getElementById('chipSliderState'),
  chipPairingState: document.getElementById('chipPairingState'),
  ledTelematicsBanner: document.getElementById('ledTelematicsBanner'),
  ledBannerDot: document.getElementById('ledBannerDot'),
  ledBannerTitle: document.getElementById('ledBannerTitle'),
  ledBannerDesc: document.getElementById('ledBannerDesc'),
  btnJumpToDescale: document.getElementById('btnJumpToDescale'),
  emptyingLockoutBanner: document.getElementById('emptyingLockoutBanner'),
  emptyingLockoutCountdown: document.getElementById('emptyingLockoutCountdown'),
  emptyingLockoutAnnounce: document.getElementById('emptyingLockoutAnnounce'),

  navTabs: document.querySelectorAll('.nav-tab'),
  tabPanes: document.querySelectorAll('.tab-pane'),

  // Tab 1: Presets & Schedule
  presetDrinkCards: document.querySelectorAll('.drink-card[data-drink]'),
  homeFavoritesList: document.getElementById('homeFavoritesList'),
  btnJumpToLibrary: document.getElementById('btnJumpToLibrary'),
  badgeScheduleStatus: document.getElementById('badgeScheduleStatus'),
  selectScheduleDrink: document.getElementById('selectScheduleDrink'),
  selectScheduleDelay: document.getElementById('selectScheduleDelay'),
  btnScheduleBrew: document.getElementById('btnScheduleBrew'),
  btnReadSchedule: document.getElementById('btnReadSchedule'),
  btnCancelSchedule: document.getElementById('btnCancelSchedule'),

  // Tab 2: Custom Recipe & Split-Temp
  btnLoadGreatAmericano: document.getElementById('btnLoadGreatAmericano'),
  customStagesList: document.getElementById('customStagesList'),
  btnSwapCustomStages: document.getElementById('btnSwapCustomStages'),
  customStageCoffee: document.getElementById('customStageCoffee'),
  customStageWater: document.getElementById('customStageWater'),
  badgeCustomCoffeeOrder: document.getElementById('badgeCustomCoffeeOrder'),
  badgeCustomWaterOrder: document.getElementById('badgeCustomWaterOrder'),
  tempButtonsCoffee: document.querySelectorAll('.temp-btn-coffee'),
  tempButtonsWater: document.querySelectorAll('.temp-btn-water'),
  sliderCoffeeMl: document.getElementById('sliderCoffeeMl'),
  sliderWaterMl: document.getElementById('sliderWaterMl'),
  valCoffeeMl: document.getElementById('valCoffeeMl'),
  valWaterMl: document.getElementById('valWaterMl'),
  valTotalMl: document.getElementById('valTotalMl'),
  valRatio: document.getElementById('valRatio'),
  inputCustomRecipeName: document.getElementById('inputCustomRecipeName'),
  btnBrewCustom: document.getElementById('btnBrewCustom'),
  btnBrewCustomLabel: document.getElementById('btnBrewCustomLabel'),
  btnSaveCustom: document.getElementById('btnSaveCustom'),
  btnUpdateCustom: document.getElementById('btnUpdateCustom'),

  // Tab 3: Bloom & Cleaning Capsule Lab
  btnPresetCleaning: document.getElementById('btnPresetCleaning'),
  btnPresetBloomEsp: document.getElementById('btnPresetBloomEsp'),
  btnPresetBloomLungo: document.getElementById('btnPresetBloomLungo'),
  sliderBloomPhase1Ml: document.getElementById('sliderBloomPhase1Ml'),
  valBloomPhase1Ml: document.getElementById('valBloomPhase1Ml'),
  sliderBloomWaitSec: document.getElementById('sliderBloomWaitSec'),
  valBloomWaitSec: document.getElementById('valBloomWaitSec'),
  sliderBloomPhase2Ml: document.getElementById('sliderBloomPhase2Ml'),
  valBloomPhase2Ml: document.getElementById('valBloomPhase2Ml'),
  tempButtonsBloom: document.querySelectorAll('.temp-btn-bloom'),
  inputBloomRecipeName: document.getElementById('inputBloomRecipeName'),
  btnStartWaterPauseCycle: document.getElementById('btnStartWaterPauseCycle'),
  btnStartTwoStageMacro: document.getElementById('btnStartTwoStageMacro'),
  btnSaveBloomRecipe: document.getElementById('btnSaveBloomRecipe'),

  // Tab 4: Saved Library
  libraryList: document.getElementById('libraryList'),
  libraryCount: document.getElementById('libraryCount'),
  btnLibAddCustom: document.getElementById('btnLibAddCustom'),
  btnRestoreCurated: document.getElementById('btnRestoreCurated'),

  // Tab 5: Machine & Dial Config
  selectCupTarget: document.getElementById('selectCupTarget'),
  inputCupVolume: document.getElementById('inputCupVolume'),
  valCupTargetMl: document.getElementById('valCupTargetMl'),
  hintCupRange: document.getElementById('hintCupRange'),
  btnReadCupSize: document.getElementById('btnReadCupSize'),
  btnWriteCupSize: document.getElementById('btnWriteCupSize'),
  btnProfileFactoryDefaults: document.getElementById('btnProfileFactoryDefaults'),
  btnProfileAppCalibration: document.getElementById('btnProfileAppCalibration'),
  btnReadUserSettings: document.getElementById('btnReadUserSettings'),
  selectStandbyDelay: document.getElementById('selectStandbyDelay'),
  btnWriteStandby: document.getElementById('btnWriteStandby'),
  selectWaterHardness: document.getElementById('selectWaterHardness'),
  btnWriteHardness: document.getElementById('btnWriteHardness'),
  valSerial: document.getElementById('valSerial'),
  valFirmware: document.getElementById('valFirmware'),
  valStockCounter: document.getElementById('valStockCounter'),
  valDescaleStatus: document.getElementById('valDescaleStatus'),
  valStockThreshold: document.getElementById('valStockThreshold'),
  valFaultRecord: document.getElementById('valFaultRecord'),
  stockPanel: document.getElementById('stockPanel'),
  badgeStockStatus: document.getElementById('badgeStockStatus'),
  stockGaugeFill: document.getElementById('stockGaugeFill'),
  badgeThresholdStatus: document.getElementById('badgeThresholdStatus'),
  inputStockCount: document.getElementById('inputStockCount'),
  btnReadStock: document.getElementById('btnReadStock'),
  btnWriteStock: document.getElementById('btnWriteStock'),
  btnDisableStock: document.getElementById('btnDisableStock'),
  inputStockThreshold: document.getElementById('inputStockThreshold'),
  btnReadStockThreshold: document.getElementById('btnReadStockThreshold'),
  btnWriteStockThreshold: document.getElementById('btnWriteStockThreshold'),
  selectErrorSlot: document.getElementById('selectErrorSlot'),
  btnReadErrorSlot: document.getElementById('btnReadErrorSlot'),
  badgeRinseStatus: document.getElementById('badgeRinseStatus'),
  btnStartSystemRinse: document.getElementById('btnStartSystemRinse'),
  btnStopSystemRinse: document.getElementById('btnStopSystemRinse'),
  rinseStatusText: document.getElementById('rinseStatusText'),
  btnBleFactoryReset: document.getElementById('btnBleFactoryReset'),
  cardDescalingGuide: document.getElementById('cardDescalingGuide'),
  badgeDescalePhase: document.getElementById('badgeDescalePhase'),
  btnBlePrepDescale: document.getElementById('btnBlePrepDescale'),
  descalePrepStatus: document.getElementById('descalePrepStatus'),
  descaleSteps: document.querySelectorAll('#descaleStepsList .descale-step'),
  btnDescalePrevStep: document.getElementById('btnDescalePrevStep'),
  btnDescaleNextStep: document.getElementById('btnDescaleNextStep'),
  btnDescaleResetSteps: document.getElementById('btnDescaleResetSteps'),
  visSlider: document.getElementById('visSlider'),
  visBrewBtn: document.getElementById('visBrewBtn'),
  visMaintLed: document.getElementById('visMaintLed'),
  visBevDial: document.getElementById('visBevDial'),
  visTempDial: document.getElementById('visTempDial'),
  visOutlet: document.getElementById('visOutlet'),
  visTank: document.getElementById('visTank'),
  visTankLabel: document.getElementById('visTankLabel'),
  visStepTitle: document.getElementById('visStepTitle'),
  visBleStateTag: document.getElementById('visBleStateTag'),
  visWhatToDo: document.getElementById('visWhatToDo'),
  visWhatToExpect: document.getElementById('visWhatToExpect'),

  // Active Brew / Soak Modal
  brewModal: document.getElementById('brewModal'),
  brewCupGraphic: document.getElementById('brewCupGraphic'),
  brewModalTitle: document.getElementById('brewModalTitle'),
  brewModalSub: document.getElementById('brewModalSub'),
  brewProgressBar: document.getElementById('brewProgressBar'),
  soakControlBox: document.getElementById('soakControlBox'),
  soakTimerDisplay: document.getElementById('soakTimerDisplay'),
  soakTimeoutHint: document.getElementById('soakTimeoutHint'),
  btnTriggerSoakTimer: document.getElementById('btnTriggerSoakTimer'),
  btnResumeAfterSoak: document.getElementById('btnResumeAfterSoak'),
  postBrewBox: document.getElementById('postBrewBox'),
  postBrewTimerBadge: document.getElementById('postBrewTimerBadge'),
  btnTopUpCoffee: document.getElementById('btnTopUpCoffee'),
  btnTopUpWater: document.getElementById('btnTopUpWater'),
  btnDismissPostBrew: document.getElementById('btnDismissPostBrew'),
  btnStopBrew: document.getElementById('btnStopBrew'),

  // Rename Modal
  renameModal: document.getElementById('renameModal'),
  inputRenameName: document.getElementById('inputRenameName'),
  btnSaveRename: document.getElementById('btnSaveRename'),
  btnCancelRename: document.getElementById('btnCancelRename'),
  btnCloseRename: document.getElementById('btnCloseRename'),

  // Settings & Logs Modals
  btnSettings: document.getElementById('btnSettings'),
  btnManual: document.getElementById('btnManual'),
  btnOpenManualDescale: document.getElementById('btnOpenManualDescale'),
  manualModal: document.getElementById('manualModal'),
  btnCloseManual: document.getElementById('btnCloseManual'),
  btnManualModeReader: document.getElementById('btnManualModeReader'),
  btnManualModePdf: document.getElementById('btnManualModePdf'),
  inputManualSearch: document.getElementById('inputManualSearch'),
  manualJumpChips: document.querySelectorAll('.manual-jump-chip'),
  manualReaderPane: document.getElementById('manualReaderPane'),
  manualSecCards: document.querySelectorAll('#manualReaderPane .manual-sec-card'),
  manualPdfPane: document.getElementById('manualPdfPane'),
  manualPdfFrame: document.getElementById('manualPdfFrame'),
  manualPdfPageTag: document.getElementById('manualPdfPageTag'),
  settingsModal: document.getElementById('settingsModal'),
  btnCloseSettings: document.getElementById('btnCloseSettings'),
  btnLogoRefresh: document.getElementById('btnLogoRefresh'),
  logoHoldCountdown: document.getElementById('logoHoldCountdown'),
  badgeAppVersion: document.getElementById('badgeAppVersion'),
  initLogEntry: document.getElementById('initLogEntry'),
  inputAuthKey: document.getElementById('inputAuthKey'),
  btnSaveAuthKey: document.getElementById('btnSaveAuthKey'),
  btnPairNewDevice: document.getElementById('btnPairNewDevice'),

  btnLogs: document.getElementById('btnLogs'),
  logsDrawer: document.getElementById('logsDrawer'),
  btnCloseLogs: document.getElementById('btnCloseLogs'),
  btnCopyLogs: document.getElementById('btnCopyLogs'),
  btnClearLogs: document.getElementById('btnClearLogs'),
  logConsole: document.getElementById('logConsole'),

  toast: document.getElementById('toast')
};

// 4. Logging & Toast Utilities
const MAX_LOG_ENTRIES = 500;
let logCount = 1;
function log(msg, type = 'info') {
  const time = new Date().toLocaleTimeString('en-GB', { hour12: false });
  const div = document.createElement('div');
  div.className = `log-entry ${type}`;
  div.textContent = `[${time}] ${msg}`;
  el.logConsole.appendChild(div);
  while (el.logConsole.children.length > MAX_LOG_ENTRIES && el.logConsole.firstElementChild) {
    el.logConsole.removeChild(el.logConsole.firstElementChild);
  }
  el.logConsole.scrollTop = el.logConsole.scrollHeight;
  logCount = el.logConsole.children.length;
  if (el.btnClearLogs) el.btnClearLogs.textContent = `Clear ${logCount} Events`;
  console.log(`[Notpresso:${type.toUpperCase()}] ${msg}`);
  if (typeof window !== 'undefined' && window.location && /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname) && typeof fetch === 'function') {
    fetch('/__debug_log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ line: `${type.toUpperCase()} ${div.textContent}` }) }).catch(() => {});
  }
}

async function copyLogsToClipboard() {
  if (!el.logConsole) return;
  const text = Array.from(el.logConsole.children || []).map(n => n.textContent).filter(Boolean).join('\n');
  if (!text) {
    showToast('No logs to copy');
    return;
  }
  try {
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
      throw new Error('Clipboard API unavailable');
    }
    await navigator.clipboard.writeText(text);
    showToast('Logs copied to clipboard');
  } catch (err) {
    showToast(`Copy failed: ${err.message}`);
  }
}

let toastTimeout = null;
function showToast(message) {
  el.toast.textContent = message;
  el.toast.classList.remove('hidden');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    el.toast.classList.add('hidden');
  }, 3400);
}

const sleep = (ms) => new Promise(res => setTimeout(res, ms));


function normalizeAuthKeyInput(rawInput) {
  return session.normalizeAuthKey(rawInput);
}

function getStoredAuthKey() {
  return session.getAuthKey();
}

function setStoredAuthKey(hexStr) {
  return session.setAuthKey(hexStr);
}

// 6. Saved library persistence (state and storage live in src/core/store.js)
function persistSavedRecipes() {
  saveSavedRecipes(localStorage, state.savedRecipes);
}

// 7. BLE Read / Write / Connect (Web Bluetooth I/O lives in src/core/ble.js)
const ble = createBle({
  state,
  log: (msg, type) => log(msg, type),
  sleep: (ms) => sleep(ms),
  getBluetooth: () => navigator.bluetooth,
  warnUser: (msg) => alert(msg),
  toast: (msg) => showToast(msg),
  render: () => updateConnectionUI(),
  onValue: (uuid, bytes) => handleRawCharacteristicBytes(uuid, bytes),
  onDisconnected: () => onDisconnected(),
  authenticate: (forceOnboarding) => performAuthHandshake(forceOnboarding),
  afterConnect: () => readInitialTelemetry()
});

// Auth handshake and initial reads live in src/core/session.js.
const session = createSession({
  state,
  storage: localStorage,
  log: (msg, type) => log(msg, type),
  sleep: (ms) => sleep(ms),
  read: (uuid) => readBleCharacteristic(uuid),
  write: (uuid, bytes) => writeBleCharacteristic(uuid, bytes),
  onValue: (uuid, bytes) => handleRawCharacteristicBytes(uuid, bytes),
  onDialVolume: (targetIdx, volMl) => applyMachineCupTargetVolume(targetIdx, volMl)
});

// Brew workflows live in src/core/brew.js; this renders its sheet and rinse status.
const brew = createBrew({
  state,
  write: (uuid, bytes) => writeBleCharacteristic(uuid, bytes),
  sleep: (ms) => sleep(ms),
  log: (msg, type) => log(msg, type),
  toast: (msg) => showToast(msg),
  onChange: () => renderBrewSheet(),
  onRinse: () => renderSystemRinse(),
  onRejected: (reason) => showRejectionBanner(reason),
  onStopped: () => { el.badgeScheduleStatus.textContent = 'Idle'; }
});

const BREW_GRAPHIC = { brewing: '☕', soaking: '⏱️', done: '✨' };
function renderBrewSheet() {
  const view = brew.view;
  el.brewModal.classList.toggle('hidden', !view.open);
  el.brewCupGraphic.textContent = BREW_GRAPHIC[view.phase];
  el.brewModalTitle.textContent = view.title;
  el.brewModalSub.textContent = view.detail;
  el.brewProgressBar.style.width = `${view.progress}%`;
  el.soakControlBox.classList.toggle('hidden', !view.soak);
  if (view.soakSec !== null) el.soakTimerDisplay.textContent = formatMmSs(view.soakSec);
  if (view.clampSec !== null) el.soakTimeoutHint.textContent = `Firmware LONG_BREW_TIMEOUT window remaining: ${formatMmSs(view.clampSec)}`;
}

function renderSystemRinse() {
  const { badge, detail, running } = brew.rinse;
  if (el.badgeRinseStatus) el.badgeRinseStatus.textContent = badge;
  if (el.rinseStatusText) el.rinseStatusText.textContent = detail;
  if (el.btnStartSystemRinse) el.btnStartSystemRinse.disabled = running;
  if (el.btnStopSystemRinse) el.btnStopSystemRinse.disabled = !running;
}

function showRejectionBanner(reason) {
  if (!el.ledTelematicsBanner) return;
  el.ledTelematicsBanner.classList.remove('hidden', 'led-state-warn');
  el.ledTelematicsBanner.classList.add('led-state-err');
  el.ledBannerDot.className = 'led-dot led-err led-blink';
  el.ledBannerTitle.textContent = 'Brew Command Rejected by Machine';
  el.ledBannerDesc.textContent = reason;
}

function writeBleCharacteristic(uuid, uint8Bytes) { return ble.write(uuid, uint8Bytes); }
function readBleCharacteristic(uuid) { return ble.read(uuid); }
function clearCharacteristicListeners() { ble.clearListeners(); }
function discoverAllCharacteristics(server, opts) { return ble.discoverAll(server, opts); }

async function connectBle() {
  if (state.isConnected) {
    await disconnectBle();
    return;
  }
  if (state.isScanning) return;
  return ble.connect();
}

function performAuthHandshake(forceOnboarding = false) {
  return session.authenticate(forceOnboarding);
}

function readInitialTelemetry() {
  return session.readInitialTelemetry();
}


function updateCapsuleStockDisplay(stockVal, syncInput = false) {
  state.capsuleStock = stockVal;
  const isDisabled = stockVal === null;
  const thresh = state.capsuleStockThreshold;
  const isLow = !isDisabled && stockVal > 0 && ((thresh !== null && stockVal <= thresh) || state.capsuleStockLow);

  if (el.valStockCounter) {
    if (isDisabled) {
      el.valStockCounter.textContent = 'Disabled';
    } else {
      el.valStockCounter.textContent = stockVal === 0 ? '0 caps (LED ON)' : `${stockVal} caps`;
    }
  }

  if (el.stockPanel) {
    el.stockPanel.classList.toggle('is-disabled', isDisabled);
  }

  let statusClass = '';
  let statusText = 'Tracking Off';
  if (!isDisabled) {
    if (stockVal === 0) {
      statusClass = 'stock-empty';
      statusText = '0 left • LED ON';
    } else if (isLow) {
      statusClass = 'stock-low';
      statusText = `${stockVal} left • Low Alert`;
    } else {
      statusClass = 'stock-ok';
      statusText = `${stockVal} left`;
    }
  }
  if (el.badgeStockStatus) {
    el.badgeStockStatus.textContent = statusText;
    el.badgeStockStatus.className = `stock-badge${statusClass ? ` ${statusClass}` : ''}`;
  }
  if (el.stockGaugeFill) {
    const scaleMax = Math.max(100, (thresh || 0) * 4, isDisabled ? 0 : stockVal);
    const pct = isDisabled || stockVal === 0 ? 0 : Math.max(4, Math.min(100, Math.round((stockVal / scaleMax) * 100)));
    el.stockGaugeFill.style.width = `${pct}%`;
    el.stockGaugeFill.className = `stock-gauge-fill${statusClass ? ` ${statusClass}` : ''}`;
  }

  const inputNotFocused = typeof document === 'undefined' || document.activeElement !== el.inputStockCount;
  if ((syncInput || inputNotFocused) && el.inputStockCount) {
    el.inputStockCount.value = isDisabled ? '' : String(stockVal);
  }

  if (el.chipPairingState && state.pairingKeyStateByte === 2) {
    el.chipPairingState.textContent = !isDisabled && stockVal < 1023 ? `Auth OK • ${stockVal}` : 'Auth OK (2)';
  }
}


function updateStockThresholdDisplay(threshVal, syncInput = false) {
  state.capsuleStockThreshold = threshVal;
  if (el.valStockThreshold) {
    el.valStockThreshold.textContent = threshVal === null ? 'Off' : `${threshVal} caps`;
  }
  if (el.badgeThresholdStatus) {
    el.badgeThresholdStatus.textContent = threshVal === null ? 'Alert Off' : `Alert ≤ ${threshVal}`;
  }
  const inputNotFocused = typeof document === 'undefined' || document.activeElement !== el.inputStockThreshold;
  if ((syncInput || inputNotFocused) && el.inputStockThreshold) {
    el.inputStockThreshold.value = threshVal === null ? '' : String(threshVal);
  }
  if (state.capsuleStock !== null) {
    updateCapsuleStockDisplay(state.capsuleStock, false);
  }
}


const DIAL_COFFEE_CHIP_LABELS = { 0: 'Ristretto', 1: 'Espresso', 2: 'Lungo' };

function syncCupTargetOptionUI(targetIdx, volMl) {
  if (!el.selectCupTarget) return;
  const opt = Array.from(el.selectCupTarget.options || []).find(o => parseInt(o.value, 10) === targetIdx);
  if (!opt) return;
  opt.dataset.def = String(volMl);
  if (opt.textContent) {
    opt.textContent = opt.textContent.replace(/Default \d+ml/, `Default ${volMl}ml`);
  }
}

function loadMachineDialVolumes() {
  return applySavedDialVolumes(readMachineDialVolumes(localStorage), (i, vol) => applyMachineCupTargetVolume(i, vol, false));
}

function applyMachineCupTargetVolume(targetIdx, volMl, persist = true) {
  const applied = applyDialVolume(state, targetIdx, volMl, persist ? localStorage : null);
  if (!applied) return;
  const { updatedDrink } = applied;

  syncCupTargetOptionUI(targetIdx, volMl);
  if (el.selectCupTarget && parseInt(el.selectCupTarget.value, 10) === targetIdx) {
    updateCupRangeHint();
  }
  syncDialProfileChipUI();

  if (DIAL_COFFEE_CHIP_LABELS[targetIdx] && typeof document !== 'undefined') {
    const chip = document.querySelector(`.chip-btn[data-dial-target="${targetIdx}"]`);
    if (chip) {
      chip.dataset.coffee = String(volMl);
      chip.textContent = `${volMl}ml (${DIAL_COFFEE_CHIP_LABELS[targetIdx]})`;
    }
  }

  Array.from(el.presetDrinkCards || []).forEach(card => {
    const key = card.dataset && card.dataset.drink;
    if (!key) return;
    if (updatedDrink === 'americano' && key === 'americano') {
      const volLabel = card.querySelector('.drink-vol');
      if (volLabel) {
        volLabel.textContent = `Rotary Dial Preset (${PRESET_DRINK_DEFAULTS.americano.coffeeMl}ml + ${PRESET_DRINK_DEFAULTS.americano.waterMl}ml)`;
      }
    }
    syncPresetCardUI(card, key);
  });
}

// Decoding lives in src/core/telemetry.js; this renders each decoded value into the Classic DOM.
function handleRawCharacteristicBytes(uuid, bytes) {
  if (uuid === BLE_UUIDS.CHAR_CMD_RESPONSE && bytes && bytes.length) {
    decodeCommandResponse(bytes);
    return;
  }
  const value = decodeValue(state, uuid, bytes, log);
  if (!value) return;

  if (value.type === 'status') {
    const { prevState, stateCode, pairingState, schedActive, waterTankEmpty, descalingNeeded } = value;
    if (value.emptyingFinished) startEmptyingLockout();

    if (schedActive !== null) {
      updateCapsuleStockDisplay(state.capsuleStock, false);
      if (!schedActive) {
        el.badgeScheduleStatus.textContent = 'Idle';
      } else if (!el.badgeScheduleStatus.textContent.startsWith('In ')) {
        el.badgeScheduleStatus.textContent = 'Timer Active';
      }
    }
    if (value.hasSlider) el.chipSliderState.textContent = state.sliderOpen ? 'Open' : 'Closed';

    el.valDescaleStatus.textContent = descalingNeeded ? 'Descale Needed!' : 'OK';
    el.chipMachineState.textContent = value.label;
    el.chipPairingState.textContent = pairingState === 2
      ? (state.capsuleStock !== null && state.capsuleStock < 1023 ? `Auth OK • ${state.capsuleStock}` : 'Auth OK (2)')
      : `Unpaired (${pairingState})`;

    refreshLedTelematicsBanner();
    syncDescaleStepFromTelemetry(prevState, stateCode, waterTankEmpty, descalingNeeded);

    // Handle active multi-stage workflows on state transitions!
    handleWorkflowStatusUpdate(prevState, stateCode, waterTankEmpty);

  } else if (value.type === 'slider') {
    const isOpen = value.open;
    el.chipSliderState.textContent = isOpen ? 'Open' : 'Closed';
    refreshLedTelematicsBanner();
    updateDescaleGuideUI();
    brew.slider(isOpen);

  } else if (value.type === 'auth-type') {
    el.chipPairingState.textContent = value.code === 2 ? 'Auth OK (2)' : `Unpaired (${value.code})`;

  } else if (value.type === 'schedule') {
    if (value.minutes !== null) {
      el.badgeScheduleStatus.textContent = `In ${value.minutes}m (0x0${value.typeCode})`;
      showToast(`Scheduled brew active: ${value.minutes} min remaining`);
    } else {
      el.badgeScheduleStatus.textContent = 'No Timer';
    }

  } else if (value.type === 'user-settings') {
    if ([540, 1800, 7200, 28800].includes(value.standbySec)) {
      el.selectStandbyDelay.value = String(value.standbySec);
    }
    if (value.hardness >= 0 && value.hardness <= 4) el.selectWaterHardness.value = String(value.hardness);

  } else if (value.type === 'cup-volume') {
    const vol = value.volMl;
    const targetIdx = dialIo.valueSlot(vol, parseInt(el.selectCupTarget.value, 10));
    if (targetIdx !== null) {
      applyMachineCupTargetVolume(targetIdx, vol);
      el.inputCupVolume.value = vol;
      el.valCupTargetMl.textContent = `${vol} ml`;
      showToast(`Dial volume read: ${vol} ml`);
    }

  } else if (value.type === 'serial') {
    el.valSerial.textContent = state.serialNumber;

  } else if (value.type === 'machine-info') {
    el.valFirmware.textContent = state.firmwareVersion;

  } else if (value.type === 'stock') {
    updateCapsuleStockDisplay(state.capsuleStock, true);

  } else if (value.type === 'threshold') {
    updateStockThresholdDisplay(state.capsuleStockThreshold, true);

  } else if (value.type === 'error-record') {
    if (el.valFaultRecord && value.record) el.valFaultRecord.textContent = value.record.summary;
  }
}

function decodeCommandResponse(bytes) {
  brew.commandResponse(parseCommandResponse(bytes));
}

async function disconnectBle() {
  ble.disconnect();
  onDisconnected();
}

function onDisconnected() {
  if (!resetConnectionState(state)) return;
  brew.reset();
  clearCharacteristicListeners();
  updateConnectionUI();
  log('Disconnected from machine.', 'warn');
}

function updateConnectionUI() {
  if (state.isConnected) {
    el.connDot.className = 'status-dot connected';
    el.connStatusText.textContent = state.device ? (state.device.name || 'Connected') : 'Connected';
    el.deviceSubtext.textContent = 'Web Bluetooth GATT Authenticated';
    el.btnConnect.className = 'btn btn-outline';
    el.btnConnectText.textContent = 'Disconnect';
    el.telemetryRow.classList.remove('hidden');
  } else if (state.isScanning) {
    el.connDot.className = 'status-dot scanning';
    el.connStatusText.textContent = 'Scanning...';
    el.deviceSubtext.textContent = 'Select your Expert EN 350.G';
    el.btnConnectText.textContent = 'Scanning...';
    el.telemetryRow.classList.add('hidden');
    if (el.ledTelematicsBanner) el.ledTelematicsBanner.classList.add('hidden');
  } else {
    el.connDot.className = 'status-dot disconnected';
    el.connStatusText.textContent = 'Disconnected';
    el.deviceSubtext.textContent = 'Tap Connect to scan for Expert EN 350.G';
    el.btnConnect.className = 'btn btn-connect';
    el.btnConnectText.textContent = 'Connect';
    el.telemetryRow.classList.add('hidden');
    if (el.ledTelematicsBanner) el.ledTelematicsBanner.classList.add('hidden');
  }
}


// Names the Classic handlers and tests use; the behaviour is in src/core/brew.js.
function brewPreset(drinkName, sizeCode, tempCode) { return brew.preset(drinkName, sizeCode, tempCode); }
function brewCustomRecipe(coffeeMl, waterMl, options) { return brew.custom(coffeeMl, waterMl, options); }
function startWaterPauseSoakWorkflow(p1, wait, p2, temp) { return brew.waterPauseSoak(p1, wait, p2, temp); }
function startTwoStageBloomMacro(p1, wait, p2, temp) { return brew.bloom(p1, wait, p2, temp); }
function resumePhase2Extraction() { return brew.resume(); }
function launchSplitTempStage2(wf, withSettleDelay) { return brew.launchStage2(wf, withSettleDelay); }
function handleWorkflowStatusUpdate(prevState, newState, waterTankEmpty) { return brew.status(prevState, newState, waterTankEmpty); }
function startBrewTracking(title, subtitle, durationSec) { brew.track(title, subtitle, durationSec); }
function finishBrewTracking(options) { brew.finish(options); }
function startSystemRinseWorkflow() { return brew.startRinse(); }
function stopSystemRinseWorkflow() { return brew.stopRinse(); }
function executeSavedRecipe(idx) { return brew.saved(idx); }
function executePresetDrink(drinkKey, useTweaks) { return brew.drink(drinkKey, useTweaks); }

// 11. Hardware Scheduled Brew, Rotary Dial Cup Sizes & User Settings (06aa3a44)
async function scheduleHardwareBrew() {
  if (!state.isConnected) {
    showToast('Please connect to the machine first!');
    return;
  }
  const drinkCode = parseInt(el.selectScheduleDrink.value, 10);
  const delaySec = parseInt(el.selectScheduleDelay.value, 10);

  try {
    if (drinkCode === 7) {
      const recipePayload = buildSetRecipePayload(state.customCoffeeMl, state.customWaterMl, state.customSequence);
      log(`Loading custom recipe before scheduling: ${bytesToHex(recipePayload)}`, 'tx');
      await writeBleCharacteristic(BLE_UUIDS.CHAR_COMMAND, recipePayload);
      await sleep(250);
    }

    const schedPayload = buildProgrammedBrewPayload(drinkCode, state.selectedTemp, delaySec);
    log(`Scheduling hardware brew in ${delaySec}s (03 05 07 04): ${bytesToHex(schedPayload)}`, 'tx');
    await writeBleCharacteristic(BLE_UUIDS.CHAR_COMMAND, schedPayload);
    el.badgeScheduleStatus.textContent = `In ${Math.round(delaySec / 60)}m`;
    showToast(`Scheduled brew on machine in ${Math.round(delaySec / 60)} min!`);
  } catch (err) {
    log(`Schedule error: ${err.message}`, 'err');
    showToast(`Schedule error: ${err.message}`);
  }
}

async function readScheduledBrew() {
  if (!state.isConnected) {
    showToast('Please connect to the machine first!');
    return;
  }
  try {
    const bytes = await readBleCharacteristic(BLE_UUIDS.CHAR_SCHEDULE);
    if (bytes) handleRawCharacteristicBytes(BLE_UUIDS.CHAR_SCHEDULE, bytes);
  } catch (err) {
    log(`Read schedule error: ${err.message}`, 'err');
  }
}

const dialIo = createDialIo({
  state,
  log: (message, type) => log(message, type),
  sleep: (ms) => sleep(ms),
  read: (uuid) => readBleCharacteristic(uuid),
  write: (uuid, bytes) => writeBleCharacteristic(uuid, bytes),
  onValue: (uuid, bytes) => handleRawCharacteristicBytes(uuid, bytes)
});

async function readDialCupSize() {
  if (!state.isConnected) {
    showToast('Please connect to the machine first!');
    return;
  }
  try {
    await dialIo.readSlot(parseInt(el.selectCupTarget.value, 10));
  } catch (err) {
    showToast(`Error: ${err.message}`);
  }
}

async function writeDialCupSize() {
  if (!state.isConnected) {
    showToast('Please connect to the machine first!');
    return;
  }
  const targetIdx = parseInt(el.selectCupTarget.value, 10);
  try {
    const saved = await dialIo.writeSlot(targetIdx, parseInt(el.inputCupVolume.value, 10));
    if (!saved) return;
    applyMachineCupTargetVolume(targetIdx, saved.finalVol);
    showToast(saved.message);
  } catch (err) {
    showToast(`Error: ${err.message}`);
  }
}

async function readUserSettings() {
  if (!state.isConnected) {
    showToast('Please connect to the machine first!');
    return;
  }
  try {
    const bytes = await readBleCharacteristic(BLE_UUIDS.CHAR_USER_SETTINGS);
    if (bytes) handleRawCharacteristicBytes(BLE_UUIDS.CHAR_USER_SETTINGS, bytes);
    showToast('Read Standby & Water Hardness from machine');
  } catch (err) {
    log(`Read 06aa3a44 error: ${err.message}`, 'err');
  }
}

async function writeStandbyDelay() {
  if (!state.isConnected) {
    showToast('Please connect to the machine first!');
    return;
  }
  const sec = parseInt(el.selectStandbyDelay.value, 10);
  // GeneralUserOperations.select: [secHi, secLo, 0xFF] (0xFF leaves water hardness unchanged)
  const payload = new Uint8Array([(sec >> 8) & 0xFF, sec & 0xFF, 0xFF]);
  log(`Writing Standby Delay (${sec}s) to 06aa3a44: ${bytesToHex(payload)}`, 'tx');
  try {
    await writeBleCharacteristic(BLE_UUIDS.CHAR_USER_SETTINGS, payload);
    showToast(`Auto-off timer set to ${Math.round(sec / 60)} min!`);
  } catch (err) {
    log(`Write standby error: ${err.message}`, 'err');
    showToast(`Error: ${err.message}`);
  }
}

async function writeWaterHardness() {
  if (!state.isConnected) {
    showToast('Please connect to the machine first!');
    return;
  }
  const level = parseInt(el.selectWaterHardness.value, 10);
  // GeneralUserOperations.writeLevel: [0xFF, 0xFF, level] (0xFFFF leaves standby delay unchanged)
  const payload = new Uint8Array([0xFF, 0xFF, level & 0xFF]);
  log(`Writing Water Hardness (Level ${level}) to 06aa3a44: ${bytesToHex(payload)}`, 'tx');
  try {
    await writeBleCharacteristic(BLE_UUIDS.CHAR_USER_SETTINGS, payload);
    showToast(`Water hardness set to Level ${level}!`);
  } catch (err) {
    log(`Write water hardness error: ${err.message}`, 'err');
    showToast(`Error: ${err.message}`);
  }
}

async function readCapsuleStock() {
  if (!state.isConnected) {
    showToast('Please connect to the machine first!');
    return;
  }
  try {
    const bytes = await readBleCharacteristic(BLE_UUIDS.CHAR_STOCK);
    if (bytes) {
      handleRawCharacteristicBytes(BLE_UUIDS.CHAR_STOCK, bytes);
      showToast(state.capsuleStock === null
        ? 'Capsule stock tracking is disabled (0xFFFF)'
        : `Capsule stock: ${state.capsuleStock} capsules`);
    }
  } catch (err) {
    log(`Read 06aa3a15 error: ${err.message}`, 'err');
    showToast(`Error: ${err.message}`);
  }
}

async function writeCapsuleStock() {
  if (!state.isConnected) {
    showToast('Please connect to the machine first!');
    return;
  }
  const parsed = parseInt(el.inputStockCount ? el.inputStockCount.value : '0', 10);
  const count = Math.max(0, Math.min(1000, Number.isNaN(parsed) ? 0 : parsed));
  if (el.inputStockCount) el.inputStockCount.value = count;
  const payload = new Uint8Array([(count >> 8) & 0xFF, count & 0xFF]);
  log(`Writing Capsule Stock (${count}) to 06aa3a15: ${bytesToHex(payload)}`, 'tx');
  try {
    await writeBleCharacteristic(BLE_UUIDS.CHAR_STOCK, payload);
    updateCapsuleStockDisplay(count, false);
    showToast(count === 0
      ? 'Capsule stock set to 0 (Nespresso LED ON)!'
      : `Capsule stock set to ${count}!`);
  } catch (err) {
    log(`Write 06aa3a15 error: ${err.message}`, 'err');
    showToast(`Error: ${err.message}`);
  }
}

async function disableCapsuleStock() {
  if (!state.isConnected) {
    showToast('Please connect to the machine first!');
    return;
  }
  const payload = new Uint8Array([0xFF, 0xFF]);
  log(`Disabling Capsule Stock (0xFFFF) on 06aa3a15: ${bytesToHex(payload)}`, 'tx');
  try {
    await writeBleCharacteristic(BLE_UUIDS.CHAR_STOCK, payload);
    updateCapsuleStockDisplay(null, true);
    showToast('Capsule stock tracking disabled');
  } catch (err) {
    log(`Disable 06aa3a15 error: ${err.message}`, 'err');
    showToast(`Error: ${err.message}`);
  }
}

async function readStockThreshold() {
  if (!state.isConnected) {
    showToast('Please connect to the machine first!');
    return;
  }
  try {
    const bytes = await readBleCharacteristic(BLE_UUIDS.CHAR_STOCK_THRESHOLD);
    if (bytes) {
      handleRawCharacteristicBytes(BLE_UUIDS.CHAR_STOCK_THRESHOLD, bytes);
      showToast(state.capsuleStockThreshold === null
        ? 'Low-stock alert is disabled'
        : `Low-stock threshold: ${state.capsuleStockThreshold} capsules`);
    }
  } catch (err) {
    log(`Read 06aa3a25 error: ${err.message}`, 'err');
    showToast(`Error: ${err.message}`);
  }
}

async function writeStockThreshold() {
  if (!state.isConnected) {
    showToast('Please connect to the machine first!');
    return;
  }
  const parsed = parseInt(el.inputStockThreshold ? el.inputStockThreshold.value : '10', 10);
  const thresh = Math.max(0, Math.min(1000, Number.isNaN(parsed) ? 10 : parsed));
  const payload = new Uint8Array([(thresh >> 8) & 0xFF, thresh & 0xFF]);
  log(`Writing Low-Stock Threshold (${thresh}) to 06aa3a25: ${bytesToHex(payload)}`, 'tx');
  try {
    await writeBleCharacteristic(BLE_UUIDS.CHAR_STOCK_THRESHOLD, payload);
    updateStockThresholdDisplay(thresh, true);
    showToast(`Low-stock warning threshold set to ${thresh}!`);
  } catch (err) {
    log(`Write 06aa3a25 error: ${err.message}`, 'err');
    showToast(`Error: ${err.message}`);
  }
}

async function readErrorLogSlot() {
  if (!state.isConnected) {
    showToast('Please connect to the machine first!');
    return;
  }
  const parsed = parseInt(el.selectErrorSlot ? el.selectErrorSlot.value : '0', 10);
  const slot = Math.max(0, Math.min(9, Number.isNaN(parsed) ? 0 : parsed));
  state.selectedErrorSlot = slot;
  const selPayload = new Uint8Array([slot & 0xFF]);
  log(`Selecting Fault History slot ${slot} on 06aa3a13: ${bytesToHex(selPayload)}`, 'tx');
  try {
    await writeBleCharacteristic(BLE_UUIDS.CHAR_ERROR_SELECT, selPayload);
    await sleep(80);
    const bytes = await readBleCharacteristic(BLE_UUIDS.CHAR_ERROR_INFO);
    if (bytes) {
      handleRawCharacteristicBytes(BLE_UUIDS.CHAR_ERROR_INFO, bytes);
      showToast(state.lastErrorRecord ? state.lastErrorRecord.summary : `Read fault slot ${slot}`);
    }
  } catch (err) {
    log(`Read fault history 06aa1930 error: ${err.message}`, 'err');
    showToast(`Fault log error: ${err.message}`);
  }
}

async function sendBleFactoryReset() {
  if (!state.isConnected) {
    showToast('Please connect to the machine first!');
    return;
  }
  try {
    if (await session.factoryReset((warning) => confirm(warning))) showToast('Factory Reset command sent!');
  } catch (err) {
    showToast(`Error: ${err.message}`);
  }
}

// 12. Brewing Progress Overlay Tracking
async function triggerPostBrewTopUp(kind) {
  if (!state.isConnected) {
    showToast('Please connect to the machine first!');
    return;
  }
  clearInterval(state.postBrewInterval);
  state.postBrewRemainingSec = 0;
  if (el.postBrewBox) el.postBrewBox.classList.add('hidden');
  if (el.btnStopBrew) el.btnStopBrew.classList.remove('hidden');

  const temp = state.lastBrewTemp ?? 0;
  try {
    if (kind === 'water') {
      await brew.single(0, 25, temp, 'coffee-first', `Top-Up: +25 ml Hot Water (${getTempLabel(temp)})`);
    } else {
      await brew.single(15, 0, temp, 'coffee-first', `Top-Up: +15 ml Coffee (${getTempLabel(temp)})`);
    }
  } catch (err) {
    log(`Top-up error: ${err.message}`, 'err');
    showToast(`Top-up error: ${err.message}`);
  }
}

// 13. Custom Recipe & ZeroOrRangeValue Snap Logic (0 or 15..130ml Coffee, 0 or 25..300ml Water)
function updateCustomRecipeSummary() {
  const coffee = snapCoffeeVolume(el.sliderCoffeeMl.value);
  const water = snapWaterVolume(el.sliderWaterMl.value);
  el.sliderCoffeeMl.value = coffee;
  el.sliderWaterMl.value = water;

  state.customCoffeeMl = coffee;
  state.customWaterMl = water;

  el.valCoffeeMl.textContent = `${coffee} ml`;
  el.valWaterMl.textContent = `${water} ml`;

  const total = coffee + water;
  el.valTotalMl.textContent = `${total} ml`;

  // EditableRecipeMapper.getMatchingVolume classification
  let profile = '';
  if (coffee === 0 && water > 0) {
    profile = 'Pure Hot Water';
  } else if (water === 0) {
    if (coffee <= 25) profile = 'Ristretto (Pure)';
    else if (coffee <= 40) profile = 'Espresso (Pure)';
    else profile = 'Lungo (Pure)';
  } else {
    const ratio = (water / coffee).toFixed(1);
    const kind = state.customSequence === 'water-first' ? 'Long Black' : 'Americano';
    profile = `${kind} (1:${ratio})`;
  }
  el.valRatio.textContent = profile;

  const isSplit = coffee > 0 && water > 0 && state.customCoffeeTemp !== state.customWaterTemp;
  state.customSplitTemp = isSplit;
  el.btnBrewCustomLabel.textContent = isSplit
    ? `Start 2-Stage Split-Temp (${total} ml)`
    : `Start Custom Extraction (${total} ml)`;
}

function updateCupRangeHint() {
  const opt = el.selectCupTarget.options[el.selectCupTarget.selectedIndex];
  const min = parseInt(opt.dataset.min, 10);
  const max = parseInt(opt.dataset.max, 10);
  const def = parseInt(opt.dataset.def, 10);
  el.inputCupVolume.min = min;
  el.inputCupVolume.max = max;
  const clamped = Math.max(min, Math.min(max, def));
  el.inputCupVolume.value = clamped;
  el.valCupTargetMl.textContent = `${clamped} ml`;
  el.hintCupRange.textContent = `Hardware allowed range: ${min} ml – ${max} ml (Default: ${def} ml)`;
  syncDialProfileChipUI();
}

// 14. Saved Library & Favorites UI
function getRecipeDetailText(recipe, options = {}) {
  return recipeDetailText(state, recipe, { ...options, splitText: (coffee, water) => `Split: ☕${coffee} / 💧${water}` });
}

function renderRecipeTempPillsHtml(recipe, fallbackIdx = '') {
  const key = escapeHtml(getRecipeTempKey(recipe, fallbackIdx));
  const mode = effectiveRecipeTempMode(state, recipe, fallbackIdx);
  const options = [
    { mode: 1, label: '80°', title: 'Warm ~80°C (Low)' },
    { mode: 0, label: '85°', title: 'Hot ~85°C (Medium)' },
    { mode: 2, label: '90°', title: 'Max ~90°C (High)' }
  ];
  if (recipe.splitTemp) {
    options.push({ mode: 'split', label: 'Split', title: 'Saved Split Temperature' });
  }
  const buttons = options.map(opt => {
    const isActive = mode === opt.mode;
    return `<button type="button" class="recipe-temp-pill${isActive ? ' active' : ''}" data-recipe-key="${key}" data-temp-mode="${opt.mode}" title="${opt.title}" aria-pressed="${isActive}">${opt.label}</button>`;
  }).join('');
  return `<div class="recipe-temp-pills" role="group" aria-label="Per-cup temperature">${buttons}</div>`;
}

function bindSavedRecipeCardActions(container) {
  if (!container || (container.dataset && container.dataset.actionsBound === '1')) return;
  if (container.dataset) container.dataset.actionsBound = '1';

  container.addEventListener('click', (e) => {
    const tempPill = e.target.closest('.recipe-temp-pill');
    if (tempPill) {
      e.stopPropagation();
      const key = tempPill.dataset.recipeKey;
      const rawMode = tempPill.dataset.tempMode;
      state.recipeTempOverrides[key] = rawMode === 'split' ? 'split' : parseInt(rawMode, 10);
      renderLibrary();
      renderFavoritesOnHome();
      return;
    }

    const renameBtn = e.target.closest('.btn-inline-rename');
    if (renameBtn) {
      e.stopPropagation();
      openRenameModal(parseInt(renameBtn.dataset.idx, 10));
      return;
    }

    const brewBtn = e.target.closest('.btn-brew-saved, .btn-home-fav-brew');
    if (brewBtn) {
      executeSavedRecipe(parseInt(brewBtn.dataset.idx, 10));
      return;
    }

    const editBtn = e.target.closest('.btn-edit-saved, .btn-home-fav-edit');
    if (editBtn) {
      editRecipeInCustomTab(parseInt(editBtn.dataset.idx, 10));
      return;
    }

    const delBtn = e.target.closest('.btn-del-saved');
    if (delBtn) {
      const idx = parseInt(delBtn.dataset.idx, 10);
      const r = state.savedRecipes[idx];
      if (r && confirm(`Delete "${r.name}" from library?`)) {
        delete state.recipeTempOverrides[getRecipeTempKey(r, idx)];
        state.savedRecipes.splice(idx, 1);
        persistSavedRecipes();
        renderLibrary();
        renderFavoritesOnHome();
        showToast('Recipe deleted');
      }
    }
  });
}

function renderLibrary() {
  if (!el.libraryList) return;
  el.libraryList.innerHTML = '';
  el.libraryCount.textContent = `${state.savedRecipes.length} items`;

  if (state.savedRecipes.length === 0) {
    el.libraryList.innerHTML = '<div class="alert alert-warning" style="text-align:center;">No saved recipes. Craft one in Custom or tap "Restore Nespresso App Favorites"!</div>';
    return;
  }

  state.savedRecipes.forEach((recipe, idx) => {
    const item = document.createElement('div');
    item.className = 'recipe-item';
    item.dataset.idx = String(idx);

    const details = getRecipeDetailText(recipe, { includeTotal: true, compactSeq: true, fallbackIdx: idx });

    item.innerHTML = `
      <div class="recipe-drag-handle" title="Hold and drag to reorder" aria-label="Hold and drag to reorder">⋮⋮</div>
      <div class="recipe-info-col">
        <div class="recipe-name-row">
          <span class="recipe-meta-name">${escapeHtml(recipe.name)}</span>
          <button class="btn-inline-rename" data-idx="${idx}" title="Rename">✏️</button>
        </div>
        <div class="recipe-meta-details">${escapeHtml(details)}</div>
      </div>
      <div class="recipe-actions">
        ${renderRecipeTempPillsHtml(recipe, idx)}
        <button class="btn btn-connect btn-brew-saved" data-idx="${idx}">Brew</button>
        <button class="icon-btn btn-edit-saved" data-idx="${idx}" title="Edit / Tweak in Custom Tab">🎛️</button>
        <button class="icon-btn btn-del-saved" data-idx="${idx}" title="Delete">🗑️</button>
      </div>
    `;
    el.libraryList.appendChild(item);
  });

  // Delegated card actions & long-press drag reordering
  bindSavedRecipeCardActions(el.libraryList);
  bindLongPressReorder(el.libraryList, '.recipe-item');
}

function renderFavoritesOnHome() {
  if (!el.homeFavoritesList) return;
  el.homeFavoritesList.innerHTML = '';

  if (state.savedRecipes.length === 0) {
    el.homeFavoritesList.innerHTML = '<div class="card-desc" style="text-align:center; padding:12px;">No favorites yet. Add one in Custom or restore from Library!</div>';
    return;
  }

  state.savedRecipes.forEach((recipe, idx) => {
    const card = document.createElement('div');
    card.className = 'home-favorite-card';
    card.dataset.idx = String(idx);

    const totalMl = recipeTotalMl(recipe);
    const desc = getRecipeDetailText(recipe, { includeTotal: false, compactSeq: false, fallbackIdx: idx });

    card.innerHTML = `
      <div class="recipe-drag-handle" title="Hold and drag to reorder" aria-label="Hold and drag to reorder">⋮⋮</div>
      <div class="home-fav-info">
        <div class="home-fav-top">
          <span class="home-fav-name">${escapeHtml(recipe.name)}</span>
          <span class="home-fav-vol">${totalMl} ml</span>
        </div>
        <div class="home-fav-desc">${escapeHtml(desc)}</div>
      </div>
      <div class="home-fav-actions">
        ${renderRecipeTempPillsHtml(recipe, idx)}
        <button class="btn btn-connect btn-home-fav-brew" data-idx="${idx}" style="padding:6px 14px; font-size:12px;">Brew</button>
        <button class="icon-btn btn-home-fav-edit" data-idx="${idx}" title="Edit in Custom Tab">🎛️</button>
      </div>
    `;
    el.homeFavoritesList.appendChild(card);
  });

  bindSavedRecipeCardActions(el.homeFavoritesList);
  bindLongPressReorder(el.homeFavoritesList, '.home-favorite-card');
}

function moveRecipeFromTo(fromIdx, toIdx) {
  const moved = moveRecipe(state.savedRecipes, fromIdx, toIdx);
  if (!moved) return false;
  persistSavedRecipes();
  renderLibrary();
  renderFavoritesOnHome();
  showToast(`Moved "${moved.name}"`);
  return true;
}

function orderTwoStageElements(listEl, coffeeEl, waterEl, coffeeBadgeEl, waterBadgeEl, seq) {
  const waterFirst = seq === 'water-first';
  if (listEl && coffeeEl && waterEl) {
    const first = waterFirst ? waterEl : coffeeEl;
    const second = waterFirst ? coffeeEl : waterEl;
    const swapRow = listEl.querySelector ? listEl.querySelector('.stage-swap-row') : null;
    const desired = swapRow ? [first, swapRow, second] : [first, second];
    const current = Array.from(listEl.children);
    // Only touch the DOM when order is wrong: re-inserting a node mid-drag kills desktop range-slider drags.
    if (desired.some((node, i) => current[i] !== node)) {
      desired.forEach(node => listEl.appendChild(node));
    }
  }
  if (coffeeBadgeEl) coffeeBadgeEl.textContent = waterFirst ? '2nd' : '1st';
  if (waterBadgeEl) waterBadgeEl.textContent = waterFirst ? '1st' : '2nd';
}

function setCustomStageOrder(seq) {
  state.customSequence = seq === 'water-first' ? 'water-first' : 'coffee-first';
  syncCustomRecipeUI();
}

function setPresetStageOrder(drinkKey, seq) {
  if (!state.presetTweaks[drinkKey]) resetPresetTweak(state, drinkKey);
  state.presetTweaks[drinkKey].seq = seq === 'water-first' ? 'water-first' : 'coffee-first';
  const card = Array.from(el.presetDrinkCards || []).find(c => c.dataset && c.dataset.drink === drinkKey);
  if (card) syncPresetCardUI(card, drinkKey);
}

function bindLongPressReorder(container, itemSelector, options = {}) {
  if (!container || (container.dataset && container.dataset.dragBound === '1')) return;
  if (container.dataset) container.dataset.dragBound = '1';

  let dragSession = null;

  const cleanup = (commit) => {
    if (!dragSession) return;
    clearTimeout(dragSession.timer);
    const { card, fromIdx, active } = dragSession;
    dragSession = null;

    card.classList.remove('is-dragging');
    container.classList.remove('is-reordering');

    if (active) {
      const ordered = Array.from(container.querySelectorAll(itemSelector));
      const toIdx = ordered.indexOf(card);
      if (options.onCommit) {
        if (commit) options.onCommit({ card, fromIdx, toIdx, ordered });
      } else if (commit && toIdx !== -1 && toIdx !== fromIdx) {
        moveRecipeFromTo(fromIdx, toIdx);
      } else {
        renderLibrary();
        renderFavoritesOnHome();
      }
    }
  };

  container.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('button, input, a, select, .recipe-temp-pill')) return;
    const card = e.target.closest(itemSelector);
    if (!card || !container.contains(card)) return;

    const fromIdx = options.onCommit
      ? Array.from(container.querySelectorAll(itemSelector)).indexOf(card)
      : parseInt(card.dataset.idx, 10);
    if (Number.isNaN(fromIdx) || fromIdx < 0) return;

    const onHandle = Boolean(e.target.closest('.recipe-drag-handle'));
    dragSession = {
      card,
      fromIdx,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      timer: setTimeout(() => {
        if (!dragSession || dragSession.pointerId !== e.pointerId) return;
        dragSession.active = true;
        card.classList.add('is-dragging');
        container.classList.add('is-reordering');
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(25);
        }
        try {
          card.setPointerCapture?.(e.pointerId);
        } catch (_) {}
      }, onHandle ? 150 : 300)
    };
  });

  container.addEventListener('pointermove', (e) => {
    if (!dragSession || e.pointerId !== dragSession.pointerId) return;

    if (!dragSession.active) {
      if (Math.hypot(e.clientX - dragSession.startX, e.clientY - dragSession.startY) > 10) {
        cleanup(false);
      }
      return;
    }

    if (typeof window !== 'undefined' && typeof window.scrollBy === 'function' && window.innerHeight) {
      if (e.clientY < 70) window.scrollBy(0, -10);
      else if (e.clientY > window.innerHeight - 70) window.scrollBy(0, 10);
    }

    const siblings = Array.from(container.querySelectorAll(itemSelector));
    const nextSibling = siblings.find((sib) => {
      if (sib === dragSession.card) return false;
      const rect = sib.getBoundingClientRect();
      return e.clientY < rect.top + rect.height / 2;
    });

    if (nextSibling) {
      if (dragSession.card.nextElementSibling !== nextSibling) {
        container.insertBefore(dragSession.card, nextSibling);
      }
    } else if (siblings[siblings.length - 1] !== dragSession.card) {
      container.appendChild(dragSession.card);
    }
  });

  container.addEventListener('touchmove', (e) => {
    if (dragSession && dragSession.active) {
      e.preventDefault();
    }
  }, { passive: false });

  container.addEventListener('pointerup', (e) => {
    if (dragSession && e.pointerId === dragSession.pointerId) cleanup(true);
  });

  container.addEventListener('pointercancel', (e) => {
    if (dragSession && e.pointerId === dragSession.pointerId) cleanup(false);
  });

  container.addEventListener('contextmenu', (e) => {
    if (dragSession && dragSession.active) e.preventDefault();
  });
}

function openRenameModal(idx) {
  const r = state.savedRecipes[idx];
  if (!r) return;
  state.renamingRecipeIndex = idx;
  el.inputRenameName.value = r.name;
  el.renameModal.classList.remove('hidden');
  el.inputRenameName.focus();
  el.inputRenameName.select();
}

function closeRenameModal() {
  el.renameModal.classList.add('hidden');
  state.renamingRecipeIndex = null;
}

function saveRename() {
  if (state.renamingRecipeIndex === null) return;
  const newName = el.inputRenameName.value.trim();
  if (!newName) {
    showToast('Please enter a recipe name');
    return;
  }
  const r = state.savedRecipes[state.renamingRecipeIndex];
  r.name = newName;
  persistSavedRecipes();
  renderLibrary();
  renderFavoritesOnHome();
  closeRenameModal();
  showToast(`Renamed to "${newName}"`);
}

function switchTab(tabId) {
  el.navTabs.forEach(t => t.classList.toggle('active', t.dataset.tab === tabId));
  el.tabPanes.forEach(p => p.classList.toggle('active', p.id === tabId));
}

function syncCustomRecipeUI() {
  el.sliderCoffeeMl.value = state.customCoffeeMl;
  el.sliderWaterMl.value = state.customWaterMl;
  state.customSplitTemp = state.customCoffeeMl > 0 && state.customWaterMl > 0 && state.customCoffeeTemp !== state.customWaterTemp;
  state.customTemp = state.customCoffeeTemp;
  orderTwoStageElements(
    el.customStagesList,
    el.customStageCoffee,
    el.customStageWater,
    el.badgeCustomCoffeeOrder,
    el.badgeCustomWaterOrder,
    state.customSequence
  );
  if (el.tempButtonsCoffee) el.tempButtonsCoffee.forEach(b => b.classList.toggle('active', parseInt(b.dataset.temp, 10) === state.customCoffeeTemp));
  if (el.tempButtonsWater) el.tempButtonsWater.forEach(b => b.classList.toggle('active', parseInt(b.dataset.temp, 10) === state.customWaterTemp));
  updateCustomRecipeSummary();
}

function editRecipeInCustomTab(idx) {
  const r = state.savedRecipes[idx];
  if (!r) return;

  if (r.kind === 'bloom') {
    state.bloomPhase1Ml = r.phase1Ml || 40;
    state.bloomWaitSec = r.waitSec || 60;
    state.bloomPhase2Ml = r.phase2Ml || 130;
    state.bloomTemp = r.temp !== undefined ? r.temp : 2;
    state.editingRecipeId = r.id;

    el.sliderBloomPhase1Ml.value = state.bloomPhase1Ml;
    el.valBloomPhase1Ml.textContent = `${state.bloomPhase1Ml} ml`;
    el.sliderBloomWaitSec.value = state.bloomWaitSec;
    el.valBloomWaitSec.textContent = `${state.bloomWaitSec} sec`;
    el.sliderBloomPhase2Ml.value = state.bloomPhase2Ml;
    el.valBloomPhase2Ml.textContent = `${state.bloomPhase2Ml} ml`;
    if (el.inputBloomRecipeName) el.inputBloomRecipeName.value = r.name;

    el.tempButtonsBloom.forEach(b => {
      b.classList.toggle('active', parseInt(b.dataset.temp, 10) === state.bloomTemp);
    });

    switchTab('tab-bloom');
    showToast(`Loaded "${r.name}" in Bloom/Clean tab`);
    return;
  }

  // Custom recipe
  state.customCoffeeMl = r.coffeeMl !== undefined ? r.coffeeMl : 40;
  state.customWaterMl = r.waterMl !== undefined ? r.waterMl : 160;
  state.customSplitTemp = !!r.splitTemp;
  state.customCoffeeTemp = r.coffeeTemp !== undefined ? r.coffeeTemp : (r.temp !== undefined ? r.temp : 2);
  state.customWaterTemp = r.waterTemp !== undefined ? r.waterTemp : (r.temp !== undefined ? r.temp : 1);
  state.customTemp = r.temp !== undefined ? r.temp : 0;
  state.customSequence = r.seq || 'coffee-first';
  state.editingRecipeId = r.id;

  if (el.inputCustomRecipeName) el.inputCustomRecipeName.value = r.name;
  if (el.btnUpdateCustom) el.btnUpdateCustom.classList.remove('hidden');

  syncCustomRecipeUI();
  switchTab('tab-custom');
  showToast(`Loaded "${r.name}" for editing`);
}

function saveCurrentCustomRecipe() {
  const inputName = el.inputCustomRecipeName ? el.inputCustomRecipeName.value.trim() : '';
  const isSplit = state.customCoffeeMl > 0 && state.customWaterMl > 0 && state.customCoffeeTemp !== state.customWaterTemp;
  state.customSplitTemp = isSplit;
  const defaultName = isSplit
    ? 'Split-Temp Americano'
    : (state.customCoffeeMl === 0 ? 'Hot Water Dispense' : `${state.customCoffeeMl}ml Coffee Recipe`);
  const name = inputName || defaultName;

  const newRecipe = {
    id: Date.now().toString(),
    name: name,
    kind: 'custom',
    coffeeMl: state.customCoffeeMl,
    waterMl: state.customWaterMl,
    splitTemp: isSplit,
    coffeeTemp: state.customCoffeeTemp,
    waterTemp: state.customWaterTemp,
    temp: state.customCoffeeMl === 0 ? state.customWaterTemp : state.customCoffeeTemp,
    seq: state.customSequence
  };

  state.savedRecipes.unshift(newRecipe);
  state.editingRecipeId = newRecipe.id;
  if (el.btnUpdateCustom) el.btnUpdateCustom.classList.remove('hidden');
  persistSavedRecipes();
  renderLibrary();
  renderFavoritesOnHome();
  showToast(`Saved "${newRecipe.name}" to Library!`);
}

function updateCurrentCustomRecipe() {
  if (!state.editingRecipeId) {
    saveCurrentCustomRecipe();
    return;
  }
  const idx = state.savedRecipes.findIndex(r => r.id === state.editingRecipeId);
  if (idx === -1) {
    saveCurrentCustomRecipe();
    return;
  }

  const inputName = el.inputCustomRecipeName ? el.inputCustomRecipeName.value.trim() : '';
  const existing = state.savedRecipes[idx];
  existing.name = inputName || existing.name;
  const isSplit = state.customCoffeeMl > 0 && state.customWaterMl > 0 && state.customCoffeeTemp !== state.customWaterTemp;
  state.customSplitTemp = isSplit;
  existing.coffeeMl = state.customCoffeeMl;
  existing.waterMl = state.customWaterMl;
  existing.splitTemp = isSplit;
  existing.coffeeTemp = state.customCoffeeTemp;
  existing.waterTemp = state.customWaterTemp;
  existing.temp = state.customCoffeeMl === 0 ? state.customWaterTemp : state.customCoffeeTemp;
  existing.seq = state.customSequence;
  delete state.recipeTempOverrides[getRecipeTempKey(existing, idx)];

  persistSavedRecipes();
  renderLibrary();
  renderFavoritesOnHome();
  showToast(`Updated "${existing.name}"!`);
}

function saveCurrentBloomRecipe() {
  const inputName = el.inputBloomRecipeName ? el.inputBloomRecipeName.value.trim() : '';
  const existingIdx = state.editingRecipeId
    ? state.savedRecipes.findIndex(r => r.id === state.editingRecipeId && r.kind === 'bloom')
    : -1;

  if (existingIdx !== -1) {
    const existing = state.savedRecipes[existingIdx];
    existing.name = inputName || existing.name;
    existing.phase1Ml = state.bloomPhase1Ml;
    existing.waitSec = state.bloomWaitSec;
    existing.phase2Ml = state.bloomPhase2Ml;
    existing.temp = state.bloomTemp;
    delete state.recipeTempOverrides[getRecipeTempKey(existing, existingIdx)];
    persistSavedRecipes();
    renderLibrary();
    renderFavoritesOnHome();
    showToast(`Updated "${existing.name}"`);
    return;
  }

  const name = inputName || 'Cleaning Capsule Cycle';
  const newRecipe = {
    id: Date.now().toString(),
    name: name,
    kind: 'bloom',
    phase1Ml: state.bloomPhase1Ml,
    waitSec: state.bloomWaitSec,
    phase2Ml: state.bloomPhase2Ml,
    temp: state.bloomTemp,
    mode: 'water-pause'
  };

  state.savedRecipes.unshift(newRecipe);
  state.editingRecipeId = newRecipe.id;
  persistSavedRecipes();
  renderLibrary();
  renderFavoritesOnHome();
  showToast(`Saved "${newRecipe.name}"`);
}

function restoreCuratedFavorites() {
  if (confirm('Restore the official Nespresso app favorites + multi-stage cycles to your library?')) {
    state.savedRecipes = JSON.parse(JSON.stringify(DEFAULT_FAVORITE_RECIPES));
    state.recipeTempOverrides = {};
    persistSavedRecipes();
    renderLibrary();
    renderFavoritesOnHome();
    showToast('Restored Nespresso app favorites!');
  }
}

// Machine Dial Quick Profiles (values in src/core/session.js, rules in src/core/dial.js)

function syncDialProfileChipUI(overrideVal = null) {
  const selectedIdx = el.selectCupTarget ? parseInt(el.selectCupTarget.value, 10) : 1;
  const slotIdx = Number.isInteger(selectedIdx) ? selectedIdx : 1;
  const factoryVal = DIAL_PROFILE_FACTORY[slotIdx];
  const appVal = DIAL_PROFILE_APP[slotIdx];
  if (el.btnProfileFactoryDefaults && typeof factoryVal === 'number') {
    el.btnProfileFactoryDefaults.textContent = `🏭 Factory Default: ${factoryVal} ml`;
    el.btnProfileFactoryDefaults.classList.toggle('active-chip', dialProfileActive(state, DIAL_PROFILE_FACTORY, slotIdx, overrideVal));
  }
  if (el.btnProfileAppCalibration && typeof appVal === 'number') {
    el.btnProfileAppCalibration.textContent = `📱 App Calibration: ${appVal} ml`;
    el.btnProfileAppCalibration.classList.toggle('active-chip', dialProfileActive(state, DIAL_PROFILE_APP, slotIdx, overrideVal));
  }
}

function applyDialProfileUI(profile, toastText, persist = true) {
  const { preview, message } = applyDialProfile({
    state,
    profile,
    slotIdx: parseInt(el.selectCupTarget.value, 10),
    apply: (i, vol) => applyMachineCupTargetVolume(i, vol, false),
    storage: persist ? localStorage : null,
    log,
    text: toastText
  });
  if (preview !== null) {
    el.inputCupVolume.value = preview;
    el.valCupTargetMl.textContent = `${preview} ml`;
    syncDialProfileChipUI(preview);
  } else {
    updateCupRangeHint();
  }
  if (message) showToast(message);
}

function applyFactoryDefaultsProfile() {
  applyDialProfileUI(DIAL_PROFILE_FACTORY, DIAL_PROFILE_TEXT.factory);
}

function applyAppCalibrationProfile() {
  applyDialProfileUI(DIAL_PROFILE_APP, DIAL_PROFILE_TEXT.app);
}

// 14b. Live LED Telematics Decoder & Interactive Descaling Guide
function refreshLedTelematicsBanner() {
  updateLedTelematicsBanner({
    stateCode: state.machineState,
    descalingNeeded: state.descalingNeeded,
    waterTankEmpty: state.waterTankEmpty,
    capsuleContainerFull: state.capsuleContainerFull,
    sliderOpen: state.sliderOpen,
    capsuleStockLow: state.capsuleStockLow,
    errorPresent: state.errorPresent,
    obstacleDetected: state.obstacleDetected
  });
}

function updateLedTelematicsBanner(statusObj) {
  if (!el.ledTelematicsBanner) return;
  const info = describeLedTelematics({ ...statusObj, lockoutActive: isEmptyingLockoutActive() });
  el.ledTelematicsBanner.classList.remove('hidden', 'led-state-warn', 'led-state-err');
  if (info.level === 'warn') el.ledTelematicsBanner.classList.add('led-state-warn');
  if (info.level === 'err') el.ledTelematicsBanner.classList.add('led-state-err');

  el.ledBannerDot.className = `led-dot led-${info.level}${info.blink ? ' led-blink' : ''}`;
  el.ledBannerTitle.textContent = info.title;
  el.ledBannerDesc.textContent = info.desc;
  el.btnJumpToDescale.classList.toggle('hidden', !info.showDescale);
  if (state.lastTelematicsTitle !== info.title) {
    state.lastTelematicsTitle = info.title;
    log(`[Telematics] ${info.title} (${info.level}): ${info.desc}`, info.level === 'err' ? 'err' : (info.level === 'warn' ? 'warn' : 'info'));
  }
}

// Post-emptying hardware lockout (manual p. 16): UI warning only, no BLE writes or button changes.
const EMPTYING_LOCKOUT_MS = 10 * 60 * 1000;
let emptyingLockoutTimer = null;

function isEmptyingLockoutActive() {
  return state.emptyingLockoutUntil > Date.now();
}

function emptyingLockoutAnnouncement(remainingMs) {
  const mins = Math.ceil(remainingMs / 60000);
  return `Machine blocked for ${mins} ${mins === 1 ? 'minute' : 'minutes'} after emptying. Brewing unavailable until the timer ends.`;
}

function startEmptyingLockout() {
  state.emptyingLockoutUntil = Date.now() + EMPTYING_LOCKOUT_MS;
  writeEmptyingLockout(localStorage, state.emptyingLockoutUntil);
  log('[Lockout] Emptying complete: machine blocked for 10 min', 'warn');
  el.emptyingLockoutAnnounce.textContent = emptyingLockoutAnnouncement(EMPTYING_LOCKOUT_MS);
  startEmptyingLockoutTicker();
}

function loadEmptyingLockout() {
  const raw = readEmptyingLockout(localStorage);
  if (raw === null) return;
  const until = Number(raw);
  const remainingMs = until - Date.now();
  if (!Number.isFinite(until) || remainingMs <= 0 || remainingMs > EMPTYING_LOCKOUT_MS) {
    clearEmptyingLockout(localStorage);
    return;
  }
  state.emptyingLockoutUntil = until;
  el.emptyingLockoutAnnounce.textContent = emptyingLockoutAnnouncement(remainingMs);
  startEmptyingLockoutTicker();
}

function startEmptyingLockoutTicker() {
  if (emptyingLockoutTimer) clearInterval(emptyingLockoutTimer);
  emptyingLockoutTimer = setInterval(tickEmptyingLockout, 1000);
  tickEmptyingLockout();
}

function tickEmptyingLockout() {
  const remainingMs = state.emptyingLockoutUntil - Date.now();
  if (remainingMs > 0) {
    const totalSec = Math.ceil(remainingMs / 1000);
    const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const ss = String(totalSec % 60).padStart(2, '0');
    el.emptyingLockoutCountdown.textContent = `${mm}:${ss}`;
    el.emptyingLockoutBanner.classList.remove('hidden');
    return;
  }
  clearInterval(emptyingLockoutTimer);
  emptyingLockoutTimer = null;
  state.emptyingLockoutUntil = 0;
  clearEmptyingLockout(localStorage);
  el.emptyingLockoutBanner.classList.add('hidden');
  el.emptyingLockoutAnnounce.textContent = 'Emptying lockout ended. Brewing available again.';
  log('[Lockout] Emptying lockout ended', 'info');
  if (state.isConnected) refreshLedTelematicsBanner(); // disconnect hides the LED banner; do not reveal it
}

function updateDescaleGuideUI() {
  if (!el.descaleSteps) return;
  el.descaleSteps.forEach(stepEl => {
    const num = parseInt(stepEl.dataset.step, 10);
    stepEl.classList.toggle('done-step', state.descaleDone ? true : num < state.descaleStep);
    stepEl.classList.toggle('active-step', !state.descaleDone && num === state.descaleStep);
  });
  const info = descaleView(state);
  if (el.badgeDescalePhase) el.badgeDescalePhase.textContent = info.phase;
  if (el.visSlider) {
    el.visSlider.textContent = state.sliderOpen ? 'Slider: OPEN ⚠️' : 'Slider: CLOSED 🔒';
    el.visSlider.className = `vis-deck-pill ${state.sliderOpen ? 'vis-led-warn' : 'vis-led-on'}`;
  }
  if (el.visBrewBtn) {
    el.visBrewBtn.textContent = info.brewLed;
    el.visBrewBtn.className = `vis-deck-pill ${info.brewClass}`.trim();
  }
  if (el.visMaintLed) {
    el.visMaintLed.textContent = info.maintLed;
    el.visMaintLed.className = `vis-deck-pill ${info.maintClass}`.trim();
  }
  if (el.visBevDial) {
    el.visBevDial.textContent = info.bevDial;
    el.visBevDial.className = `vis-dial-val${info.bevBlink ? ' vis-dial-blink' : ''}`;
  }
  if (el.visTempDial) el.visTempDial.textContent = info.tempDial;
  if (el.visOutlet) el.visOutlet.textContent = info.outlet;
  if (el.visTank) {
    el.visTank.style.height = `${info.tankPct}%`;
    el.visTank.className = `vis-tank-fill ${info.tankClass}`.trim();
  }
  if (el.visTankLabel) el.visTankLabel.textContent = info.tankLabel;
  if (el.visStepTitle) el.visStepTitle.textContent = info.title;
  if (el.visBleStateTag) el.visBleStateTag.textContent = info.bleTag;
  if (el.visWhatToDo) el.visWhatToDo.textContent = info.todo;
  if (el.visWhatToExpect) el.visWhatToExpect.textContent = info.expect;
}

function syncDescaleStepFromTelemetry(prevState, newState, waterTankEmpty, descalingNeeded) {
  const message = syncDescaleStep(state, prevState, newState, waterTankEmpty, descalingNeeded);
  if (message) showToast(message);
  updateDescaleGuideUI();
}

function jumpToDescaleGuide() {
  switchTab('tab-machine');
  setTimeout(() => {
    if (el.cardDescalingGuide) el.cardDescalingGuide.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 50);
}

async function prepareDescaleViaBle() {
  goToDescaleStep(state, 1);
  updateDescaleGuideUI();

  if (!state.isConnected) {
    const hLevel = parseInt(el.selectWaterHardness ? el.selectWaterHardness.value : '3', 10);
    if (el.descalePrepStatus) el.descalePrepStatus.textContent = descaleOfflineText(hLevel);
    showToast('Checklist reset to Step 1 (Connect BLE for live tracking)');
    return;
  }

  try {
    await prepareDescale({
      log,
      sleep,
      read: (uuid) => readBleCharacteristic(uuid),
      write: (uuid, bytes) => writeBleCharacteristic(uuid, bytes),
      onValue: (uuid, bytes) => handleRawCharacteristicBytes(uuid, bytes)
    });
    if (el.descalePrepStatus) el.descalePrepStatus.textContent = descaleReadyText(state, ' ⚠️');
    showToast('Machine checked & timers cleared via BLE!');
  } catch (err) {
    log(`Pre-descale prep note: ${err.message}`, 'warn');
    showToast(`Prep check note: ${err.message}`);
  }
}

// 14c. In-App Official Manual Modal (Reader + Embedded PDF View)
let manualActiveSection = 'all';
let manualCurrentPage = 1;
let manualViewMode = 'reader';

function setManualMode(mode, page = manualCurrentPage) {
  manualViewMode = mode;
  manualCurrentPage = page || 1;
  const isPdf = mode === 'pdf';
  if (el.btnManualModeReader) el.btnManualModeReader.classList.toggle('active', !isPdf);
  if (el.btnManualModePdf) el.btnManualModePdf.classList.toggle('active', isPdf);
  if (el.manualReaderPane) el.manualReaderPane.classList.toggle('hidden', isPdf);
  if (el.manualPdfPane) el.manualPdfPane.classList.toggle('hidden', !isPdf);
  if (el.manualPdfPageTag) el.manualPdfPageTag.textContent = `Page ${manualCurrentPage}`;
  if (isPdf && el.manualPdfFrame) {
    el.manualPdfFrame.src = manualPdfUrl(manualCurrentPage);
  }
}

function filterManualSections() {
  if (!el.manualSecCards) return;
  const query = el.inputManualSearch ? el.inputManualSearch.value : '';
  el.manualSecCards.forEach(card => {
    card.classList.toggle('hidden', !isManualSectionShown(card.dataset.manualSec || '', card.textContent, manualActiveSection, query));
  });
}

function openManualModal(targetSection = 'all', targetPage = 1) {
  if (!el.manualModal) return;
  manualActiveSection = targetSection;
  if (el.inputManualSearch) el.inputManualSearch.value = '';
  if (el.manualJumpChips) {
    el.manualJumpChips.forEach(chip => {
      chip.classList.toggle('active-chip', chip.dataset.sec === targetSection);
    });
  }
  setManualMode(manualViewMode, targetPage);
  filterManualSections();
  el.manualModal.classList.remove('hidden');
}

function closeManualModal() {
  if (el.manualModal) el.manualModal.classList.add('hidden');
}

// 15. Formatting & Byte Helpers
function escapeHtml(str) {
  return String(str).replace(/[&<>'"]/g, tag => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
  }[tag] || tag));
}

const presetStageText = (kind, ml, temp) => `${ml}ml${kind === 'coffee' ? '☕' : '💧'} ${getShortTempLabel(temp)}`;

function formatPresetVolumeLabel(kind, ml) {
  return presetVolumeLabel(state, kind, ml);
}

function syncPresetCardUI(card, drinkKey) {
  const def = PRESET_DRINK_DEFAULTS[drinkKey];
  const cfg = state.presetTweaks[drinkKey] || def;
  if (!card || !def) return;

  const cSlider = card.querySelector('.preset-coffee-slider');
  const cVal = card.querySelector('.preset-coffee-val');
  if (cSlider) cSlider.value = cfg.coffeeMl;
  if (cVal) cVal.textContent = formatPresetVolumeLabel('coffee', cfg.coffeeMl);

  const wSlider = card.querySelector('.preset-water-slider');
  const wVal = card.querySelector('.preset-water-val');
  if (wSlider) wSlider.value = cfg.waterMl;
  if (wVal) wVal.textContent = formatPresetVolumeLabel('water', cfg.waterMl);

  const subtitle = presetSubtitle(drinkKey, cfg);
  const subtitleEl = card.querySelector('.drink-vol');
  if (subtitle && subtitleEl) subtitleEl.textContent = subtitle;

  if (isTwoStagePreset(def)) {
    const iconEl = card.querySelector('.drink-icon');
    if (iconEl) {
      iconEl.textContent = cfg.seq === 'water-first' ? '💧☕' : '☕💧';
    }
    const stagesList = card.querySelector('.preset-stages-list');
    const coffeeStage = card.querySelector('.preset-stage-item[data-stage="coffee"]');
    const waterStage = card.querySelector('.preset-stage-item[data-stage="water"]');
    const cBadge = card.querySelector('[data-stage-badge="coffee"]');
    const wBadge = card.querySelector('[data-stage-badge="water"]');
    orderTwoStageElements(stagesList, coffeeStage, waterStage, cBadge, wBadge, cfg.seq || 'coffee-first');

    card.querySelectorAll('.preset-coffee-temp-btn').forEach(btn => {
      btn.classList.toggle('active', parseInt(btn.dataset.temp, 10) === cfg.coffeeTemp);
    });
    card.querySelectorAll('.preset-water-temp-btn').forEach(btn => {
      btn.classList.toggle('active', parseInt(btn.dataset.temp, 10) === cfg.waterTemp);
    });
  } else {
    card.querySelectorAll('.preset-temp-btn').forEach(btn => {
      btn.classList.toggle('active', parseInt(btn.dataset.temp, 10) === cfg.temp);
    });
  }

  const brewBtn = card.querySelector('.btn-preset-brew-tweaked');
  if (brewBtn) brewBtn.textContent = presetActionText(def, cfg, presetStageText);
}

function renderStageTempButtonsHtml(btnClass, selectedTemp) {
  const classes = btnClass === 'preset-temp-btn' ? 'preset-temp-btn' : `preset-temp-btn ${btnClass}`;
  return [1, 0, 2].map(mode => (
    `<button type="button" class="${classes}${selectedTemp === mode ? ' active' : ''}" data-temp="${mode}">${TEMP_MODES[mode].label}</button>`
  )).join('');
}

function initPresetDrinkCards() {
  if (!el.presetDrinkCards) return;
  el.presetDrinkCards.forEach(card => {
    const drinkKey = card.dataset.drink;
    const def = PRESET_DRINK_DEFAULTS[drinkKey];
    if (!def) return;
    if (!state.presetTweaks[drinkKey]) resetPresetTweak(state, drinkKey);

    const panel = card.querySelector('.drink-expand-panel');
    const mainRow = card.querySelector('.drink-card-main');
    const quickBtn = card.querySelector('.btn-preset-quick');

    if (panel) {
      const cfg = state.presetTweaks[drinkKey];
      if (isTwoStagePreset(def)) {
        const cStageHtml = `
          <div class="preset-stage-item" data-stage="coffee">
            <div class="preset-stage-body">
              <div class="slider-header" style="margin-bottom:0;">
                <span class="form-label"><span class="stage-order-badge" data-stage-badge="coffee">1st</span> ☕ Coffee Stage</span>
                <span class="slider-badge preset-coffee-val">${formatPresetVolumeLabel('coffee', cfg.coffeeMl)}</span>
              </div>
              <input type="range" class="styled-slider preset-coffee-slider" min="15" max="130" step="5" value="${cfg.coffeeMl}">
              <div class="preset-temp-row">
                <span class="form-label" style="display:block; margin-bottom:6px;">Brew Temperature</span>
                <div class="temp-toggle-group compact">
                  ${renderStageTempButtonsHtml('preset-coffee-temp-btn', cfg.coffeeTemp)}
                </div>
              </div>
            </div>
          </div>`;
        const swapRowHtml = `
          <div class="stage-swap-row">
            <button type="button" class="btn-xs btn-swap-stages btn-preset-swap-stages">⇅ Swap Stage Order (1st ↔ 2nd)</button>
          </div>`;
        const wStageHtml = `
          <div class="preset-stage-item" data-stage="water">
            <div class="preset-stage-body">
              <div class="slider-header" style="margin-bottom:0;">
                <span class="form-label"><span class="stage-order-badge" data-stage-badge="water">2nd</span> 💧 Water Stage</span>
                <span class="slider-badge preset-water-val">${formatPresetVolumeLabel('water', cfg.waterMl)}</span>
              </div>
              <input type="range" class="styled-slider preset-water-slider" min="25" max="300" step="5" value="${cfg.waterMl}">
              <div class="preset-temp-row">
                <span class="form-label" style="display:block; margin-bottom:6px;">Brew Temperature</span>
                <div class="temp-toggle-group compact">
                  ${renderStageTempButtonsHtml('preset-water-temp-btn', cfg.waterTemp)}
                </div>
              </div>
            </div>
          </div>`;

        panel.innerHTML = `
          <div class="preset-stages-list">${cfg.seq === 'water-first' ? (wStageHtml + swapRowHtml + cStageHtml) : (cStageHtml + swapRowHtml + wStageHtml)}</div>
          <small class="field-hint">Tap <strong>Swap Stage Order</strong> to flip Coffee vs Water first. Distinct temps auto-run 2 stages.</small>
          <div class="drink-expand-actions">
            <button type="button" class="btn-sm btn-preset-reset">Reset Default</button>
            <button type="button" class="btn btn-connect btn-preset-brew-tweaked" style="padding:7px 14px; font-size:12px;">${presetActionText(def, cfg, presetStageText)}</button>
          </div>`;

        const swapBtn = panel.querySelector('.btn-preset-swap-stages');
        if (swapBtn) {
          swapBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const nextSeq = state.presetTweaks[drinkKey].seq === 'water-first' ? 'coffee-first' : 'water-first';
            setPresetStageOrder(drinkKey, nextSeq);
          });
        }

        panel.querySelectorAll('.preset-coffee-temp-btn').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            state.presetTweaks[drinkKey].coffeeTemp = parseInt(btn.dataset.temp, 10);
            syncPresetCardUI(card, drinkKey);
          });
        });

        panel.querySelectorAll('.preset-water-temp-btn').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            state.presetTweaks[drinkKey].waterTemp = parseInt(btn.dataset.temp, 10);
            syncPresetCardUI(card, drinkKey);
          });
        });
      } else {
        panel.innerHTML = `
          ${def.coffeeMl > 0 ? `
          <div class="preset-slider-row">
            <div class="slider-header" style="margin-bottom:4px;">
              <span class="form-label">☕ Coffee Volume</span>
              <span class="slider-badge preset-coffee-val">${formatPresetVolumeLabel('coffee', cfg.coffeeMl)}</span>
            </div>
            <input type="range" class="styled-slider preset-coffee-slider" min="15" max="130" step="5" value="${cfg.coffeeMl}">
          </div>` : ''}
          ${def.waterMl > 0 ? `
          <div class="preset-slider-row">
            <div class="slider-header" style="margin-bottom:4px;">
              <span class="form-label">💧 Water Volume</span>
              <span class="slider-badge preset-water-val">${formatPresetVolumeLabel('water', cfg.waterMl)}</span>
            </div>
            <input type="range" class="styled-slider preset-water-slider" min="25" max="300" step="5" value="${cfg.waterMl}">
          </div>` : ''}
          <div class="preset-temp-row">
            <span class="form-label" style="display:block; margin-bottom:6px;">Brew Temperature</span>
            <div class="temp-toggle-group compact">
              ${renderStageTempButtonsHtml('preset-temp-btn', cfg.temp)}
            </div>
          </div>
          <div class="drink-expand-actions">
            <button type="button" class="btn-sm btn-preset-reset">Reset Default</button>
            <button type="button" class="btn btn-connect btn-preset-brew-tweaked" style="padding:7px 14px; font-size:12px;">${presetActionText(def, cfg, presetStageText)}</button>
          </div>`;

        panel.querySelectorAll('.preset-temp-btn').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const mode = parseInt(btn.dataset.temp, 10);
            state.presetTweaks[drinkKey].temp = mode;
            state.selectedTemp = mode;
            syncPresetCardUI(card, drinkKey);
          });
        });
      }

      syncPresetCardUI(card, drinkKey);

      const cSlider = panel.querySelector('.preset-coffee-slider');
      if (cSlider) {
        cSlider.addEventListener('input', () => {
          state.presetTweaks[drinkKey].coffeeMl = parseInt(cSlider.value, 10);
          syncPresetCardUI(card, drinkKey);
        });
      }

      const wSlider = panel.querySelector('.preset-water-slider');
      if (wSlider) {
        wSlider.addEventListener('input', () => {
          state.presetTweaks[drinkKey].waterMl = parseInt(wSlider.value, 10);
          syncPresetCardUI(card, drinkKey);
        });
      }

      const resetBtn = panel.querySelector('.btn-preset-reset');
      if (resetBtn) {
        resetBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          resetPresetTweak(state, drinkKey);
          syncPresetCardUI(card, drinkKey);
        });
      }

      const brewTweakedBtn = panel.querySelector('.btn-preset-brew-tweaked');
      if (brewTweakedBtn) {
        brewTweakedBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          executePresetDrink(drinkKey, true);
        });
      }
    }

    if (quickBtn) {
      quickBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        executePresetDrink(drinkKey, card.classList.contains('expanded'));
      });
    }

    if (mainRow && panel) {
      mainRow.addEventListener('click', (e) => {
        if (e.target.closest('.btn-preset-quick')) return;
        const willExpand = !card.classList.contains('expanded');
        el.presetDrinkCards.forEach(other => {
          if (other !== card) {
            other.classList.remove('expanded');
            const otherPanel = other.querySelector('.drink-expand-panel');
            if (otherPanel) otherPanel.classList.add('hidden');
          }
        });
        card.classList.toggle('expanded', willExpand);
        panel.classList.toggle('hidden', !willExpand);
        state.expandedPresetDrink = willExpand ? drinkKey : null;
      });
    }
  });
}

// 16. Event Listeners Initialization
function initListeners() {
  el.btnConnect.addEventListener('click', connectBle);

  // Navigation Tabs
  el.navTabs.forEach(tab => {
    tab.addEventListener('click', () => {
      el.navTabs.forEach(t => t.classList.remove('active'));
      el.tabPanes.forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(tab.dataset.tab).classList.add('active');
    });
  });

  // Tab 1: Presets & Schedule (expandable drink cards with per-drink volume & temperature)
  initPresetDrinkCards();

  el.btnScheduleBrew.addEventListener('click', scheduleHardwareBrew);
  el.btnReadSchedule.addEventListener('click', readScheduledBrew);
  el.btnCancelSchedule.addEventListener('click', brew.stop);

  // Tab 2: Custom Recipe & Two-Phase Stage Builder
  if (el.btnSwapCustomStages) {
    el.btnSwapCustomStages.addEventListener('click', () => {
      setCustomStageOrder(state.customSequence === 'water-first' ? 'coffee-first' : 'water-first');
    });
  }

  el.btnLoadGreatAmericano.addEventListener('click', () => {
    state.customCoffeeMl = 40;
    state.customWaterMl = 160;
    state.customCoffeeTemp = 2;
    state.customWaterTemp = 1;
    state.customSplitTemp = true;
    setCustomStageOrder('water-first');
    showToast('Loaded Great Americano XL (160ml @ Warm → 40ml @ Max)');
  });

  el.tempButtonsCoffee.forEach(btn => {
    btn.addEventListener('click', () => {
      state.customCoffeeTemp = parseInt(btn.dataset.temp, 10);
      syncCustomRecipeUI();
    });
  });

  el.tempButtonsWater.forEach(btn => {
    btn.addEventListener('click', () => {
      state.customWaterTemp = parseInt(btn.dataset.temp, 10);
      syncCustomRecipeUI();
    });
  });

  el.sliderCoffeeMl.addEventListener('input', updateCustomRecipeSummary);
  el.sliderWaterMl.addEventListener('input', updateCustomRecipeSummary);

  // Fine-tune +/- buttons
  document.querySelectorAll('.btn-step').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.target;
      const delta = parseInt(btn.dataset.delta, 10);
      if (target === 'coffee') {
        let next = state.customCoffeeMl + delta;
        if (state.customCoffeeMl === 0 && delta > 0) next = 15;
        else if (state.customCoffeeMl === 15 && delta < 0) next = 0;
        el.sliderCoffeeMl.value = Math.max(0, Math.min(130, next));
      } else {
        let next = state.customWaterMl + delta;
        if (state.customWaterMl === 0 && delta > 0) next = 25;
        else if (state.customWaterMl <= 25 && delta < 0) next = 0;
        el.sliderWaterMl.value = Math.max(0, Math.min(300, next));
      }
      updateCustomRecipeSummary();
    });
  });

  // Quick volume chips
  document.querySelectorAll('.chip-btn[data-coffee]').forEach(chip => {
    chip.addEventListener('click', () => {
      el.sliderCoffeeMl.value = parseInt(chip.dataset.coffee, 10);
      updateCustomRecipeSummary();
    });
  });
  document.querySelectorAll('.chip-btn[data-water]').forEach(chip => {
    chip.addEventListener('click', () => {
      el.sliderWaterMl.value = parseInt(chip.dataset.water, 10);
      updateCustomRecipeSummary();
    });
  });

  el.btnBrewCustom.addEventListener('click', () => {
    brewCustomRecipe(state.customCoffeeMl, state.customWaterMl);
  });
  el.btnSaveCustom.addEventListener('click', saveCurrentCustomRecipe);
  if (el.btnUpdateCustom) el.btnUpdateCustom.addEventListener('click', updateCurrentCustomRecipe);
  if (el.btnJumpToLibrary) el.btnJumpToLibrary.addEventListener('click', () => switchTab('tab-saved'));
  if (el.btnLibAddCustom) el.btnLibAddCustom.addEventListener('click', () => {
    state.editingRecipeId = null;
    if (el.btnUpdateCustom) el.btnUpdateCustom.classList.add('hidden');
    if (el.inputCustomRecipeName) el.inputCustomRecipeName.value = '';
    switchTab('tab-custom');
  });
  if (el.btnRestoreCurated) el.btnRestoreCurated.addEventListener('click', restoreCuratedFavorites);

  // Tab 3: Bloom & Cleaning Capsule Lab
  function applyBloomTemplate(p1, wait, p2, temp, activeBtn) {
    state.editingRecipeId = null;
    [el.btnPresetCleaning, el.btnPresetBloomEsp, el.btnPresetBloomLungo].forEach(b => b.classList.remove('active-chip'));
    if (activeBtn) activeBtn.classList.add('active-chip');
    state.bloomPhase1Ml = p1;
    state.bloomWaitSec = wait;
    state.bloomPhase2Ml = p2;
    state.bloomTemp = temp;
    el.sliderBloomPhase1Ml.value = p1;
    el.valBloomPhase1Ml.textContent = `${p1} ml`;
    el.sliderBloomWaitSec.value = wait;
    el.valBloomWaitSec.textContent = `${wait} sec`;
    el.sliderBloomPhase2Ml.value = p2;
    el.valBloomPhase2Ml.textContent = `${p2} ml`;
    el.tempButtonsBloom.forEach(b => b.classList.toggle('active', parseInt(b.dataset.temp, 10) === temp));
  }

  el.btnPresetCleaning.addEventListener('click', () => applyBloomTemplate(40, 60, 130, 2, el.btnPresetCleaning));
  el.btnPresetBloomEsp.addEventListener('click', () => applyBloomTemplate(15, 10, 30, 2, el.btnPresetBloomEsp));
  el.btnPresetBloomLungo.addEventListener('click', () => applyBloomTemplate(15, 12, 95, 0, el.btnPresetBloomLungo));

  el.sliderBloomPhase1Ml.addEventListener('input', () => {
    state.bloomPhase1Ml = parseInt(el.sliderBloomPhase1Ml.value, 10);
    el.valBloomPhase1Ml.textContent = `${state.bloomPhase1Ml} ml`;
  });
  el.sliderBloomWaitSec.addEventListener('input', () => {
    state.bloomWaitSec = parseInt(el.sliderBloomWaitSec.value, 10);
    el.valBloomWaitSec.textContent = `${state.bloomWaitSec} sec`;
  });
  document.querySelectorAll('.chip-btn[data-bloomwait]').forEach(chip => {
    chip.addEventListener('click', () => {
      state.bloomWaitSec = parseInt(chip.dataset.bloomwait, 10);
      el.sliderBloomWaitSec.value = state.bloomWaitSec;
      el.valBloomWaitSec.textContent = `${state.bloomWaitSec} sec`;
    });
  });
  el.sliderBloomPhase2Ml.addEventListener('input', () => {
    state.bloomPhase2Ml = parseInt(el.sliderBloomPhase2Ml.value, 10);
    el.valBloomPhase2Ml.textContent = `${state.bloomPhase2Ml} ml`;
  });
  el.tempButtonsBloom.forEach(btn => {
    btn.addEventListener('click', () => {
      el.tempButtonsBloom.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.bloomTemp = parseInt(btn.dataset.temp, 10);
    });
  });

  el.btnStartWaterPauseCycle.addEventListener('click', () => {
    startWaterPauseSoakWorkflow(state.bloomPhase1Ml, state.bloomWaitSec, state.bloomPhase2Ml, state.bloomTemp);
  });
  el.btnStartTwoStageMacro.addEventListener('click', () => {
    startTwoStageBloomMacro(state.bloomPhase1Ml, state.bloomWaitSec, state.bloomPhase2Ml, state.bloomTemp);
  });
  el.btnSaveBloomRecipe.addEventListener('click', saveCurrentBloomRecipe);

  // Modal Soak Controls
  el.btnTriggerSoakTimer.addEventListener('click', brew.startSoakTimer);
  el.btnResumeAfterSoak.addEventListener('click', brew.resume);
  el.btnStopBrew.addEventListener('click', brew.stop);
  if (el.btnTopUpCoffee) el.btnTopUpCoffee.addEventListener('click', () => triggerPostBrewTopUp('coffee'));
  if (el.btnTopUpWater) el.btnTopUpWater.addEventListener('click', () => triggerPostBrewTopUp('water'));
  if (el.btnDismissPostBrew) el.btnDismissPostBrew.addEventListener('click', brew.dismiss);

  // Tab 5: Machine & Dial Config
  el.selectCupTarget.addEventListener('change', updateCupRangeHint);
  el.inputCupVolume.addEventListener('input', () => {
    const val = parseInt(el.inputCupVolume.value, 10);
    el.valCupTargetMl.textContent = `${val} ml`;
    syncDialProfileChipUI(val);
  });
  el.btnReadCupSize.addEventListener('click', readDialCupSize);
  el.btnWriteCupSize.addEventListener('click', writeDialCupSize);
  if (el.btnProfileFactoryDefaults) el.btnProfileFactoryDefaults.addEventListener('click', applyFactoryDefaultsProfile);
  if (el.btnProfileAppCalibration) el.btnProfileAppCalibration.addEventListener('click', applyAppCalibrationProfile);
  el.btnReadUserSettings.addEventListener('click', readUserSettings);
  el.btnWriteStandby.addEventListener('click', writeStandbyDelay);
  el.btnWriteHardness.addEventListener('click', writeWaterHardness);
  if (el.btnReadStock) el.btnReadStock.addEventListener('click', readCapsuleStock);
  if (el.btnWriteStock) el.btnWriteStock.addEventListener('click', writeCapsuleStock);
  if (el.btnDisableStock) el.btnDisableStock.addEventListener('click', disableCapsuleStock);
  document.querySelectorAll('.stock-step-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!el.inputStockCount) return;
      const cur = parseInt(el.inputStockCount.value, 10);
      const base = Number.isNaN(cur) ? (state.capsuleStock || 0) : cur;
      const next = Math.max(0, Math.min(1000, base + parseInt(btn.dataset.stockDelta, 10)));
      el.inputStockCount.value = String(next);
    });
  });
  if (el.btnReadStockThreshold) el.btnReadStockThreshold.addEventListener('click', readStockThreshold);
  if (el.btnWriteStockThreshold) el.btnWriteStockThreshold.addEventListener('click', writeStockThreshold);
  if (el.btnReadErrorSlot) el.btnReadErrorSlot.addEventListener('click', readErrorLogSlot);
  if (el.btnStartSystemRinse) el.btnStartSystemRinse.addEventListener('click', startSystemRinseWorkflow);
  if (el.btnStopSystemRinse) el.btnStopSystemRinse.addEventListener('click', stopSystemRinseWorkflow);
  el.btnBleFactoryReset.addEventListener('click', sendBleFactoryReset);

  // LED Telematics Banner & Descaling Guide
  if (el.btnJumpToDescale) el.btnJumpToDescale.addEventListener('click', jumpToDescaleGuide);
  if (el.btnBlePrepDescale) el.btnBlePrepDescale.addEventListener('click', prepareDescaleViaBle);
  if (el.btnDescalePrevStep) {
    el.btnDescalePrevStep.addEventListener('click', () => {
      goToDescaleStep(state, state.descaleStep - 1);
      updateDescaleGuideUI();
    });
  }
  if (el.btnDescaleNextStep) {
    el.btnDescaleNextStep.addEventListener('click', () => {
      nextDescaleStep(state);
      updateDescaleGuideUI();
    });
  }
  if (el.btnDescaleResetSteps) {
    el.btnDescaleResetSteps.addEventListener('click', () => {
      goToDescaleStep(state, 1);
      updateDescaleGuideUI();
    });
  }
  if (el.descaleSteps) {
    el.descaleSteps.forEach(stepEl => {
      stepEl.addEventListener('click', () => {
        goToDescaleStep(state, parseInt(stepEl.dataset.step, 10));
        updateDescaleGuideUI();
      });
    });
  }

  // Rename Modal
  if (el.btnSaveRename) el.btnSaveRename.addEventListener('click', saveRename);
  if (el.btnCancelRename) el.btnCancelRename.addEventListener('click', closeRenameModal);
  if (el.btnCloseRename) el.btnCloseRename.addEventListener('click', closeRenameModal);
  if (el.renameModal) {
    el.renameModal.addEventListener('click', (e) => {
      if (e.target === el.renameModal) closeRenameModal();
    });
  }
  if (el.inputRenameName) {
    el.inputRenameName.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') saveRename();
      else if (e.key === 'Escape') closeRenameModal();
    });
  }

  // Settings Modal
  el.btnSettings.addEventListener('click', () => {
    el.inputAuthKey.value = getStoredAuthKey();
    el.settingsModal.classList.remove('hidden');
  });
  el.btnCloseSettings.addEventListener('click', () => {
    el.settingsModal.classList.add('hidden');
  });
  el.btnSaveAuthKey.addEventListener('click', () => {
    const saved = session.saveAuthKey(el.inputAuthKey.value);
    if (saved === null) {
      alert(INVALID_AUTH_KEY_MESSAGE);
      return;
    }
    el.inputAuthKey.value = saved;
    el.settingsModal.classList.add('hidden');
    showToast(`Saved Auth Key: ${saved}`);
  });

  el.btnPairNewDevice.addEventListener('click', async () => {
    const newKey = session.createPairingKey();
    el.inputAuthKey.value = newKey;
    if (state.isConnected) {
      try {
        await performAuthHandshake(true);
        showToast(`Onboarding complete! Key: ${newKey}`);
      } catch (e) {
        log(`Onboarding error: ${e.message}`, 'err');
      }
    } else {
      showToast(`Generated ${newKey}! Now tap Connect.`);
    }
  });

  // Manual Modal
  if (el.btnManual) el.btnManual.addEventListener('click', () => openManualModal('all', 1));
  if (el.btnOpenManualDescale) el.btnOpenManualDescale.addEventListener('click', () => openManualModal('descaling', 19));
  if (el.btnCloseManual) el.btnCloseManual.addEventListener('click', closeManualModal);
  if (el.btnManualModeReader) el.btnManualModeReader.addEventListener('click', () => setManualMode('reader'));
  if (el.btnManualModePdf) el.btnManualModePdf.addEventListener('click', () => setManualMode('pdf'));
  if (el.inputManualSearch) el.inputManualSearch.addEventListener('input', filterManualSections);
  if (el.manualJumpChips) {
    el.manualJumpChips.forEach(chip => {
      chip.addEventListener('click', () => {
        manualActiveSection = chip.dataset.sec || 'all';
        manualCurrentPage = parseInt(chip.dataset.page || '1', 10);
        if (el.inputManualSearch) el.inputManualSearch.value = '';
        el.manualJumpChips.forEach(c => c.classList.toggle('active-chip', c === chip));
        if (manualViewMode === 'pdf') setManualMode('pdf', manualCurrentPage);
        filterManualSections();
      });
    });
  }

  // Logs Drawer
  el.btnLogs.addEventListener('click', () => el.logsDrawer.classList.remove('hidden'));
  el.btnCloseLogs.addEventListener('click', () => el.logsDrawer.classList.add('hidden'));
  if (el.btnCopyLogs) {
    el.btnCopyLogs.addEventListener('click', copyLogsToClipboard);
  }
  el.btnClearLogs.addEventListener('click', () => {
    el.logConsole.innerHTML = '';
    logCount = 0;
    el.btnClearLogs.textContent = 'Clear 0 Events';
  });

  [el.settingsModal, el.logsDrawer, el.manualModal].filter(Boolean).forEach(m => {
    m.addEventListener('click', (e) => {
      if (e.target === m) m.classList.add('hidden');
    });
  });
}

// 17. Service Worker Registration & Version Propagation
function applyAppVersion() {
  if (el.badgeAppVersion) el.badgeAppVersion.textContent = `v${APP_VERSION}`;
  if (el.initLogEntry) el.initLogEntry.textContent = `[System] Notpresso Expert v${APP_VERSION} ready to connect to EN 350.G`;
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register(`sw.js?v=${APP_VERSION}`, { updateViaCache: 'none' }).catch(() => {});
  }
}

let logoHoldInterval = null;
let logoHoldRemaining = 0;

async function forceAppCacheUpdate() {
  if (el.badgeAppVersion) el.badgeAppVersion.textContent = '↻ Updating...';
  if (el.logoHoldCountdown) el.logoHoldCountdown.textContent = '↻';
  showToast('Clearing app cache & Service Worker — reloading...');
  try {
    if ('serviceWorker' in navigator && typeof navigator.serviceWorker.getRegistrations === 'function') {
      const regs = await navigator.serviceWorker.getRegistrations();
      const ownScope = new URL('./', window.location.href).href;
      await Promise.all(regs.filter(r => r.scope === ownScope).map(r => r.unregister()));
    }
    if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
      const keys = await caches.keys();
      await Promise.all(keys.filter(k => k.startsWith('notpresso-next-')).map(k => caches.delete(k)));
    }
    if (typeof fetch === 'function') {
      await Promise.all(['./', './index.html', './app.js', './styles.css', './manifest.json', './src/core/protocol.js', './src/core/store.js', './src/core/ble.js'].map(u => fetch(u, { cache: 'reload' }).catch(() => {})));
    }
  } catch (_) {}
  const basePath = (window.location && window.location.pathname) ? window.location.pathname : './';
  const targetUrl = `${basePath}?refresh=${Date.now()}`;
  if (window.location && typeof window.location.replace === 'function') {
    window.location.replace(targetUrl);
  } else if (window.location && typeof window.location.reload === 'function') {
    window.location.reload();
  }
}

function startLogoHoldRefresh(e) {
  if (e && e.button !== undefined && e.button !== 0) return;
  if (logoHoldInterval) clearInterval(logoHoldInterval);
  logoHoldRemaining = LOGO_HOLD_REFRESH_SEC;
  if (el.btnLogoRefresh) el.btnLogoRefresh.classList.add('is-holding');
  if (el.logoHoldCountdown) {
    el.logoHoldCountdown.textContent = `${LOGO_HOLD_REFRESH_SEC}s`;
    el.logoHoldCountdown.classList.remove('hidden');
  }
  if (el.badgeAppVersion) el.badgeAppVersion.textContent = `↻ ${LOGO_HOLD_REFRESH_SEC}s`;

  logoHoldInterval = setInterval(() => {
    logoHoldRemaining -= 1;
    if (logoHoldRemaining > 0) {
      if (el.logoHoldCountdown) el.logoHoldCountdown.textContent = `${logoHoldRemaining}s`;
      if (el.badgeAppVersion) el.badgeAppVersion.textContent = `↻ ${logoHoldRemaining}s`;
    } else {
      clearInterval(logoHoldInterval);
      logoHoldInterval = null;
      forceAppCacheUpdate();
    }
  }, 1000);
}

function cancelLogoHoldRefresh() {
  if (!logoHoldInterval) return;
  clearInterval(logoHoldInterval);
  logoHoldInterval = null;
  logoHoldRemaining = 0;
  if (el.btnLogoRefresh) el.btnLogoRefresh.classList.remove('is-holding');
  if (el.logoHoldCountdown) el.logoHoldCountdown.classList.add('hidden');
  if (el.badgeAppVersion) el.badgeAppVersion.textContent = `v${APP_VERSION}`;
}

function initLogoHoldRefresh() {
  if (!el.btnLogoRefresh) return;
  el.btnLogoRefresh.title = `Hold ${LOGO_HOLD_REFRESH_SEC}s to force app & cache update`;
  if (el.logoHoldCountdown) el.logoHoldCountdown.textContent = `${LOGO_HOLD_REFRESH_SEC}s`;
  el.btnLogoRefresh.addEventListener('contextmenu', (e) => e.preventDefault());
  el.btnLogoRefresh.addEventListener('pointerdown', startLogoHoldRefresh);
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => {
    el.btnLogoRefresh.addEventListener(ev, cancelLogoHoldRefresh);
  });
}

// Boot
window.addEventListener('DOMContentLoaded', () => {
  applyAppVersion();
  initLogoHoldRefresh();
  const hasSavedDial = loadMachineDialVolumes();
  if (!hasSavedDial) {
    applyDialProfileUI(DIAL_PROFILE_APP, '', false);
  }
  initListeners();
  state.savedRecipes = loadSavedRecipes(localStorage);
  renderLibrary();
  renderFavoritesOnHome();
  syncCustomRecipeUI();
  updateCupRangeHint();
  syncDialProfileChipUI();
  updateDescaleGuideUI();
  loadEmptyingLockout();
  registerServiceWorker();
  log(`Notpresso Expert v${APP_VERSION} initialized (AuthKey: ${getStoredAuthKey()}).`, 'info');
});
