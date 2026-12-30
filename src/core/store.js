// Notpresso state store: app state, default library, and storage read/write for saved data.
// Pure: no DOM, no browser globals. The caller passes storage in (the app passes its local storage).
// Storage keys and JSON shapes are the saved-data format; do not rename them.

import { PRESET_DRINK_DEFAULTS } from './protocol.js';

export const AUTH_KEY_STORAGE_KEY = 'notpresso_auth_key';
export const SAVED_RECIPES_STORAGE_KEY = 'notpresso_saved_recipes_v3';
export const MACHINE_DIAL_STORAGE_KEY = 'notpresso_machine_dial_v2';
export const EMPTYING_LOCKOUT_STORAGE_KEY = 'notpresso_emptying_lockout_until';

// 2. Application State
export const state = {
  isConnected: false,
  isScanning: false,
  device: null,
  server: null,
  characteristics: new Map(),

  // Presets tab temperature & per-card ad-hoc tweaks (TemperatureConversion: 1=LOW/Warm, 0=MEDIUM/Hot, 2=HIGH/Max)
  selectedTemp: 0,
  expandedPresetDrink: null,
  presetTweaks: JSON.parse(JSON.stringify(PRESET_DRINK_DEFAULTS)),
  presetLastUsed: {}, // Brew cards' remembered choice (full cfg, same shape as a tweak); empty unless the setting is on

  // Custom Recipe Builder state
  customTemp: 0,
  customSplitTemp: true,
  customCoffeeTemp: 2, // Default Max 90°C for Coffee stage
  customWaterTemp: 1,  // Default Warm 80°C for Water stage
  customSequence: 'coffee-first',
  customCoffeeMl: 40,
  customWaterMl: 160,

  // Bloom & Cleaning Capsule Lab state
  bloomPhase1Ml: 40,
  bloomWaitSec: 60,
  bloomPhase2Ml: 130,
  bloomTemp: 2,

  // Active Brew / Multi-stage / Soak state
  isBrewing: false,
  brewInterval: null,
  brewDurationSec: 30,
  brewStartTime: 0,
  lastBrewTemp: 0,
  postBrewInterval: null,
  postBrewRemainingSec: 0,
  activeWorkflow: null, // null | 'two-stage-split' | 'water-pause-soak' | 'two-stage-bloom' | 'system-rinse'
  workflowStage: 0,
  soakInterval: null,
  soakRemainingSec: 0,
  clampTimeoutRemainingSec: 300,

  // Telemetry state
  machineState: 2,
  waterTankEmpty: false,
  capsuleContainerFull: false,
  descalingNeeded: false,
  waterHardnessLevel: 3,
  waterHardnessShown: 3, // Machine tab's hardness dropdown: last read or unsaved pick. Offline descale text only, never sent
  sliderOpen: false,
  obstacleDetected: false,
  errorPresent: false,
  capsuleStockLow: false,
  pairingKeyStateByte: -1,
  capsuleStock: null,
  capsuleStockThreshold: null,
  selectedErrorSlot: 0,
  lastErrorRecord: null,
  machineDialVolumes: { 0: 25, 1: 40, 2: 110, 3: 25, 4: 125, 5: 200 },
  lastCupTargetIdx: null,
  initialReads: 0,
  dialBusy: false,
  lastTelematicsTitle: null,
  emptyingLockoutUntil: 0,
  serialNumber: '--',
  firmwareVersion: '--',

  descaleStep: 1,
  descaleDone: false,

  savedRecipes: [],
  recipeTempOverrides: {}, // Transient per-cup temperature overrides keyed by recipe.id: 1 (80°C), 0 (85°C), 2 (90°C), or 'split'
  editingRecipeId: null, // record loaded in the custom builder
  editingBloomId: null, // record loaded on Classic's Bloom/Clean tab (the new UI's cycle cards keep their own)
  renamingRecipeIndex: null
};


// 6. Curated Favorites (from Nespresso App setup + advanced cycles)
export const DEFAULT_FAVORITE_RECIPES = [
  {
    id: 'fav-water-lungo-extra-hot',
    name: 'Water Lungo Extra Hot',
    kind: 'custom',
    coffeeMl: 0,
    waterMl: 270,
    splitTemp: false,
    temp: 2, // Extra Hot ~90°C
    seq: 'coffee-first'
  },
  {
    id: 'fav-water-lazy-hot-pots',
    name: 'Water Lazy Hot Pots',
    kind: 'custom',
    coffeeMl: 0,
    waterMl: 200,
    splitTemp: false,
    temp: 2, // Extra Hot ~90°C
    seq: 'coffee-first'
  },
  {
    id: 'fav-espresso-long-americano',
    name: 'Espresso Long Americano',
    kind: 'custom',
    coffeeMl: 40,
    waterMl: 160,
    splitTemp: false,
    temp: 2, // Extra Hot ~90°C
    seq: 'coffee-first'
  },
  {
    id: 'fav-espresso-medium-americano',
    name: 'Espresso Medium Americano',
    kind: 'custom',
    coffeeMl: 40,
    waterMl: 120,
    splitTemp: false,
    temp: 0, // Hot ~85°C
    seq: 'coffee-first'
  },
  {
    id: 'fav-espresso-short-americano',
    name: 'Espresso Short Americano',
    kind: 'custom',
    coffeeMl: 40,
    waterMl: 70,
    splitTemp: false,
    temp: 1, // Warm ~80°C
    seq: 'coffee-first'
  },
  {
    id: 'fav-ristretto-lungo-americano',
    name: 'Ristretto Lungo Americano',
    kind: 'custom',
    coffeeMl: 25,
    waterMl: 115,
    splitTemp: false,
    temp: 0, // Hot ~85°C
    seq: 'coffee-first'
  },
  {
    id: 'fav-ristretto-medium-american',
    name: 'Ristretto Medium American',
    kind: 'custom',
    coffeeMl: 25,
    waterMl: 85,
    splitTemp: false,
    temp: 0, // Hot ~85°C
    seq: 'coffee-first'
  },
  {
    id: 'fav-ristretto-short-americano',
    name: 'Ristretto Short Americano',
    kind: 'custom',
    coffeeMl: 25,
    waterMl: 55,
    splitTemp: false,
    temp: 1, // Warm ~80°C
    seq: 'coffee-first'
  },
  {
    id: 'fav-cleaning-capsules',
    name: 'Cleaning Capsules',
    kind: 'custom',
    coffeeMl: 130,
    waterMl: 0,
    splitTemp: false,
    temp: 2, // Extra Hot ~90°C
    seq: 'coffee-first'
  },
  {
    id: 'preset-great-americano',
    name: 'Great Americano XL (Split-Temp)',
    kind: 'custom',
    coffeeMl: 40,
    waterMl: 160,
    splitTemp: true,
    coffeeTemp: 2, // Extra Hot 90°C
    waterTemp: 1,  // Warm 80°C
    temp: 0,
    seq: 'coffee-first'
  },
  {
    id: 'preset-cleaning-capsule-soak',
    name: 'Cleaning Capsule (40ml → 60s → 130ml)',
    kind: 'bloom',
    phase1Ml: 40,
    waitSec: 60,
    phase2Ml: 130,
    temp: 2,
    mode: 'water-pause'
  },
  {
    id: 'preset-bloom-espresso',
    name: 'Pre-Infusion Bloom Espresso (15ml → 10s → 30ml)',
    kind: 'bloom',
    phase1Ml: 15,
    waitSec: 10,
    phase2Ml: 30,
    temp: 2,
    mode: 'water-pause'
  }
];

export function readStoredAuthKey(storage) {
  return storage.getItem(AUTH_KEY_STORAGE_KEY);
}

export function writeStoredAuthKey(storage, hexStr) {
  storage.setItem(AUTH_KEY_STORAGE_KEY, hexStr);
}

export function loadSavedRecipes(storage) {
  try {
    const raw = storage.getItem(SAVED_RECIPES_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
    const defaults = JSON.parse(JSON.stringify(DEFAULT_FAVORITE_RECIPES));
    saveSavedRecipes(storage, defaults);
    return defaults;
  } catch (e) {
    return JSON.parse(JSON.stringify(DEFAULT_FAVORITE_RECIPES));
  }
}

export function saveSavedRecipes(storage, recipes) {
  storage.setItem(SAVED_RECIPES_STORAGE_KEY, JSON.stringify(recipes));
}

// Reorders in place. Returns the moved recipe, or null when there is nothing to move.
export function moveRecipe(recipes, fromIdx, toIdx) {
  if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= recipes.length || toIdx >= recipes.length) return null;
  const [moved] = recipes.splice(fromIdx, 1);
  recipes.splice(toIdx, 0, moved);
  return moved;
}

// Returns the parsed volume map, or null when nothing valid is stored.
export function readMachineDialVolumes(storage) {
  try {
    const raw = storage.getItem(MACHINE_DIAL_STORAGE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    return saved && typeof saved === 'object' ? saved : null;
  } catch (_) {
    return null;
  }
}

export function writeMachineDialVolumes(storage, volumes) {
  try { storage.setItem(MACHINE_DIAL_STORAGE_KEY, JSON.stringify(volumes)); } catch (_) {}
}

export function readEmptyingLockout(storage) {
  try { return storage.getItem(EMPTYING_LOCKOUT_STORAGE_KEY); } catch (_) { return null; }
}

export function writeEmptyingLockout(storage, until) {
  try { storage.setItem(EMPTYING_LOCKOUT_STORAGE_KEY, String(until)); } catch (_) {}
}

export function clearEmptyingLockout(storage) {
  try { storage.removeItem(EMPTYING_LOCKOUT_STORAGE_KEY); } catch (_) {}
}
