// Preset and saved-recipe rules both UIs share: labels, volume limits, temperature picks, detail texts and library edits.
// Pure: no DOM, no storage, no I/O.

import { PRESET_DRINK_DEFAULTS, VOLUME_ML } from './protocol.js';
import { DEFAULT_FAVORITE_RECIPES } from './store.js';
import { DIAL_PROFILE_FACTORY } from './session.js';

export const TEMP_MODES = {
  1: { label: 'Warm ~80°C', short: '80°C' },
  0: { label: 'Hot ~85°C',  short: '85°C' },
  2: { label: 'Max ~90°C',  short: '90°C' }
};

export function getTempLabel(tempCode) {
  return (TEMP_MODES[tempCode] || TEMP_MODES[0]).label;
}

export function getShortTempLabel(tempCode) {
  return (TEMP_MODES[tempCode] || TEMP_MODES[0]).short;
}

export function formatMmSs(totalSec) {
  const m = Math.floor(totalSec / 60).toString().padStart(2, '0');
  const s = Math.floor(totalSec % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

// ZeroOrRangeValue snapping: 0 or 15..130 ml coffee, 0 or 25..300 ml water.
export function snapCoffeeVolume(rawVal) {
  const v = parseInt(rawVal, 10) || 0;
  if (v <= 7) return 0;
  if (v < VOLUME_ML.coffee.min) return VOLUME_ML.coffee.min;
  return Math.min(VOLUME_ML.coffee.max, v);
}

export function snapWaterVolume(rawVal) {
  const v = parseInt(rawVal, 10) || 0;
  if (v <= 12) return 0;
  if (v < VOLUME_ML.water.min) return VOLUME_ML.water.min;
  return Math.min(VOLUME_ML.water.max, v);
}

// --- Presets ---

export function isTwoStagePreset(def) {
  return Boolean(def && def.coffeeMl > 0 && def.waterMl > 0);
}

export function resetPresetTweak(state, drinkKey) {
  const def = PRESET_DRINK_DEFAULTS[drinkKey];
  if (!def) return;
  state.presetTweaks[drinkKey] = JSON.parse(JSON.stringify(def));
}

function presetVolumeTag(state, kind, ml) {
  const dial = state.machineDialVolumes || DIAL_PROFILE_FACTORY;
  if (kind === 'coffee') {
    if (ml === VOLUME_ML.coffee.min) return 'Min';
    if (ml === VOLUME_ML.coffee.max) return 'Max';
    if (ml === dial[0]) return 'Ristretto';
    if (ml === dial[1]) return 'Espresso';
    if (ml === dial[2]) return 'Lungo';
    if (ml === dial[3]) return 'Americano';
    return '';
  }
  if (kind === 'water') {
    if (ml === VOLUME_ML.water.min) return 'Min';
    if (ml === VOLUME_ML.water.max) return 'Max';
    if (ml === dial[5]) return 'Hot Water';
    if (ml === dial[4]) return 'Americano';
    if (ml === 160) return 'XL';
    return '';
  }
  return '';
}

export function presetVolumeLabel(state, kind, ml) {
  const tag = presetVolumeTag(state, kind, ml);
  return tag ? `(${tag}) ${ml} ml` : `${ml} ml`;
}

/** Whether a card's volumes, temperatures or stage order differ from `base` (the drink's own by default). */
export function isPresetEdited(drinkKey, cfg, base = PRESET_DRINK_DEFAULTS[drinkKey]) {
  return Object.entries(base).some(([prop, value]) => cfg[prop] !== value);
}

const SEQUENCES = ['coffee-first', 'water-first'];

// The props a card's controls change: what its last brew remembers (Last used). Two-stage cards never change temp.
function choiceProps(def) {
  return isTwoStagePreset(def) ? ['coffeeMl', 'waterMl', 'coffeeTemp', 'waterTemp', 'seq'] : ['coffeeMl', 'waterMl', 'temp'];
}

/** The part of a card's config that its last brew remembers. */
export function choiceOf(drinkKey, cfg) {
  return Object.fromEntries(choiceProps(PRESET_DRINK_DEFAULTS[drinkKey]).map((prop) => [prop, cfg[prop]]));
}

function validChoice(def, prop, value) {
  if (prop === 'seq') return SEQUENCES.includes(value);
  if (prop === 'temp' || prop.endsWith('Temp')) return [0, 1, 2].includes(value);
  if (def[prop] === 0) return value === 0; // an ingredient this card does not brew
  const { min, max } = VOLUME_ML[prop === 'coffeeMl' ? 'coffee' : 'water'];
  return Number.isInteger(value) && value >= min && value <= max;
}

/**
 * Reads back stored last-used choices: { drinkKey: cfg } for each card whose stored values are all valid and
 * differ from its defaults. Anything else is dropped, so bad storage never breaks a card.
 */
export function sanitizeLastUsed(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const key of Object.keys(PRESET_DRINK_DEFAULTS)) {
    const choice = raw[key];
    if (!choice || typeof choice !== 'object') continue;
    const def = PRESET_DRINK_DEFAULTS[key];
    const props = choiceProps(def);
    if (!props.every((prop) => validChoice(def, prop, choice[prop]))) continue;
    const cfg = { ...def, ...Object.fromEntries(props.map((prop) => [prop, choice[prop]])) };
    if (isPresetEdited(key, cfg)) out[key] = cfg;
  }
  return out;
}

/**
 * The line under a preset's name. It is all a collapsed card shows, so edits must appear in it.
 * `remembered` is the card's last brew (cfg of the same shape), or null. While cfg still equals it, the card says Last used.
 */
export function presetSubtitle(drinkKey, cfg, remembered = null) {
  const def = PRESET_DRINK_DEFAULTS[drinkKey];
  const temp = (code) => getTempLabel(code).replace('~', '');
  const lastUsed = !!remembered && !isPresetEdited(drinkKey, cfg, remembered);
  if (!isTwoStagePreset(def)) {
    const vol = `${def.coffeeMl > 0 ? cfg.coffeeMl : cfg.waterMl} ml • ${temp(cfg.temp)}`;
    if (lastUsed) return drinkKey === 'hotwater' ? `Clean Bypass Spout (Last used ${vol})` : `Rotary Dial Preset (Last used ${vol})`;
    if (isPresetEdited(drinkKey, cfg)) return `Adjusted: ${vol}`;
    return drinkKey === 'hotwater' ? 'Clean Bypass Spout (Default 250 ml • Max 90°C)' : `Rotary Dial Preset (${def.coffeeMl} ml)`;
  }
  const waterFirst = cfg.seq === 'water-first';
  const cDesc = `${cfg.coffeeMl}ml Coffee (${temp(cfg.coffeeTemp)})`;
  const wDesc = `${cfg.waterMl}ml Water (${temp(cfg.waterTemp)})`;
  const stages = waterFirst ? `${wDesc} → ${cDesc}` : `${cDesc} → ${wDesc}`;
  if (lastUsed) return `Last used ${stages}`;
  if (drinkKey === 'americano' && ['coffeeMl', 'waterMl', 'coffeeTemp', 'waterTemp'].every((p) => cfg[p] === def[p])) {
    return waterFirst
      ? `Rotary Dial Preset (${def.waterMl}ml + ${def.coffeeMl}ml)`
      : `Rotary Dial Preset (${def.coffeeMl}ml + ${def.waterMl}ml)`;
  }
  return stages;
}

/** Classic's brew sheet icon per phase. Kept here, not in src/ui, so the shell stays emoji-free (tests/test_app.js). */
export const BREW_PHASE_ICON = { brewing: '☕', soaking: '⏱️', done: '✨' };

/** The icon on a collapsed preset card when drink icons are on. Two-stage cards follow the stage order (Classic's icons). */
export function presetIcon(drinkKey, cfg) {
  if (drinkKey === 'hotwater') return '💧';
  if (!isTwoStagePreset(PRESET_DRINK_DEFAULTS[drinkKey])) return '☕';
  return cfg.seq === 'water-first' ? '💧☕' : '☕💧';
}

/** Label of the "brew with these settings" button. `stageText(kind, ml, tempCode)` words one stage. */
export function presetActionText(def, cfg, stageText) {
  if (isTwoStagePreset(def)) {
    const coffee = stageText('coffee', cfg.coffeeMl, cfg.coffeeTemp !== undefined ? cfg.coffeeTemp : 0);
    const water = stageText('water', cfg.waterMl, cfg.waterTemp !== undefined ? cfg.waterTemp : 0);
    const ordered = cfg.seq === 'water-first' ? `${water} → ${coffee}` : `${coffee} → ${water}`;
    return `${def.actionLabel} (${ordered})`;
  }
  const parts = [];
  if (def.coffeeMl > 0) parts.push(`${cfg.coffeeMl}ml`);
  if (def.waterMl > 0) parts.push(`${cfg.waterMl}ml`);
  return `${def.actionLabel} (${parts.join(' + ')} • ${getTempLabel(cfg.temp)})`;
}

// --- Saved recipes ---

export function getRecipeTempKey(recipe, fallbackIdx = '') {
  return recipe && recipe.id ? recipe.id : `idx-${fallbackIdx}`;
}

/** The temperature a saved recipe brews at: the per-cup pick (1, 0, 2 or 'split'), else what was saved. */
export function effectiveRecipeTempMode(state, recipe, fallbackIdx = '') {
  const key = getRecipeTempKey(recipe, fallbackIdx);
  const ov = state.recipeTempOverrides && state.recipeTempOverrides[key];
  if (ov === 0 || ov === 1 || ov === 2) return ov;
  if (ov === 'split' && recipe.splitTemp) return 'split';
  return recipe.splitTemp ? 'split' : (recipe.temp !== undefined ? recipe.temp : 0);
}

// The library edits below change state only; the caller confirms, persists and renders.

/** Returns the trimmed name, or null when it is empty or there is no such recipe. */
export function renameRecipe(state, idx, rawName) {
  const recipe = state.savedRecipes[idx];
  const name = rawName.trim();
  if (!recipe || !name) return null;
  recipe.name = name;
  return name;
}

/** Returns the removed recipe, or null when there is no such recipe. */
export function deleteRecipe(state, idx) {
  const recipe = state.savedRecipes[idx];
  if (!recipe) return null;
  delete state.recipeTempOverrides[getRecipeTempKey(recipe, idx)];
  state.savedRecipes.splice(idx, 1);
  if (state.editingRecipeId === recipe.id) state.editingRecipeId = null;
  if (state.editingBloomId === recipe.id) state.editingBloomId = null;
  return recipe;
}

export function restoreCuratedRecipes(state) {
  state.savedRecipes = JSON.parse(JSON.stringify(DEFAULT_FAVORITE_RECIPES));
  state.recipeTempOverrides = {};
  // Restored ids are fixed: an Update must not overwrite one.
  state.editingRecipeId = null;
  state.editingBloomId = null;
}

export function recipeTotalMl(recipe) {
  return recipe.kind === 'bloom'
    ? (recipe.phase1Ml || 0) + (recipe.phase2Ml || 0)
    : (recipe.coffeeMl || 0) + (recipe.waterMl || 0);
}

/** `splitText(coffeeTempLabel, waterTempLabel)` words a split temperature; each UI marks the stages its way. */
export function recipeDetailText(state, recipe, { splitText, includeTotal = true, compactSeq = true, fallbackIdx = '' }) {
  const mode = effectiveRecipeTempMode(state, recipe, fallbackIdx);
  const tempDesc = mode === 'split'
    ? splitText(getTempLabel(recipe.coffeeTemp), getTempLabel(recipe.waterTemp))
    : getTempLabel(mode);
  const totalPart = includeTotal ? ` (${recipeTotalMl(recipe)}ml)` : '';

  if (recipe.kind === 'bloom') {
    return `${recipe.phase1Ml}ml Phase 1 → ${recipe.waitSec}s Soak → ${recipe.phase2Ml}ml Phase 2${totalPart} • ${tempDesc}`;
  }

  const seqLabel = compactSeq
    ? (recipe.seq === 'water-first' ? 'Water→Coffee' : 'Coffee→Water')
    : (recipe.seq === 'water-first' ? 'Water first' : 'Coffee first');
  return `${recipe.coffeeMl}ml coffee + ${recipe.waterMl}ml water${totalPart} • ${tempDesc} • ${seqLabel}`;
}
