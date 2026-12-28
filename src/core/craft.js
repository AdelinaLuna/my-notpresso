// Craft rules both UIs share: the two-stage custom builder and bloom / cleaning cycles.
// Pure: no DOM, no storage. Callers persist state.savedRecipes after a save.

import { snapCoffeeVolume, snapWaterVolume, getRecipeTempKey } from './drinks.js';

// --- Custom builder ---

/** Snaps both amounts in place and returns what the builder says about them. */
export function settleCustomRecipe(state) {
  const coffee = state.customCoffeeMl = snapCoffeeVolume(state.customCoffeeMl);
  const water = state.customWaterMl = snapWaterVolume(state.customWaterMl);
  state.customSplitTemp = coffee > 0 && water > 0 && state.customCoffeeTemp !== state.customWaterTemp;
  const total = coffee + water;

  // EditableRecipeMapper.getMatchingVolume classification
  let profile;
  if (coffee === 0 && water > 0) profile = 'Pure Hot Water';
  else if (water === 0) profile = coffee <= 25 ? 'Ristretto (Pure)' : coffee <= 40 ? 'Espresso (Pure)' : 'Lungo (Pure)';
  else profile = `${state.customSequence === 'water-first' ? 'Long Black' : 'Americano'} (1:${(water / coffee).toFixed(1)})`;

  const actionText = state.customSplitTemp ? `Start 2-Stage Split-Temp (${total} ml)` : `Start Custom Extraction (${total} ml)`;
  return { total, profile, actionText };
}

/** The - / + buttons: they jump between 0 and the smallest amount the machine accepts. */
export function stepCustomVolume(state, kind, delta) {
  if (kind === 'coffee') {
    const ml = state.customCoffeeMl;
    const next = ml === 0 && delta > 0 ? 15 : ml === 15 && delta < 0 ? 0 : ml + delta;
    state.customCoffeeMl = Math.max(0, Math.min(130, next));
  } else {
    const ml = state.customWaterMl;
    const next = ml === 0 && delta > 0 ? 25 : ml <= 25 && delta < 0 ? 0 : ml + delta;
    state.customWaterMl = Math.max(0, Math.min(300, next));
  }
}

/** Returns the confirmation text. */
export function loadGreatAmericano(state) {
  Object.assign(state, {
    customCoffeeMl: 40, customWaterMl: 160, customCoffeeTemp: 2, customWaterTemp: 1,
    customSplitTemp: true, customSequence: 'water-first'
  });
  return 'Loaded Great Americano XL (160ml @ Warm → 40ml @ Max)';
}

export function loadCustomRecipe(state, r) {
  Object.assign(state, {
    customCoffeeMl: r.coffeeMl !== undefined ? r.coffeeMl : 40,
    customWaterMl: r.waterMl !== undefined ? r.waterMl : 160,
    customSplitTemp: !!r.splitTemp,
    customCoffeeTemp: r.coffeeTemp !== undefined ? r.coffeeTemp : (r.temp !== undefined ? r.temp : 2),
    customWaterTemp: r.waterTemp !== undefined ? r.waterTemp : (r.temp !== undefined ? r.temp : 1),
    customTemp: r.temp !== undefined ? r.temp : 0,
    customSequence: r.seq || 'coffee-first',
    editingRecipeId: r.id
  });
}

// The builder's fields in saved-recipe order.
function customFields(state) {
  const isSplit = state.customCoffeeMl > 0 && state.customWaterMl > 0 && state.customCoffeeTemp !== state.customWaterTemp;
  state.customSplitTemp = isSplit;
  return {
    coffeeMl: state.customCoffeeMl,
    waterMl: state.customWaterMl,
    splitTemp: isSplit,
    coffeeTemp: state.customCoffeeTemp,
    waterTemp: state.customWaterTemp,
    temp: state.customCoffeeMl === 0 ? state.customWaterTemp : state.customCoffeeTemp,
    seq: state.customSequence
  };
}

export function saveCustomRecipe(state, name) {
  const fields = customFields(state);
  const defaultName = fields.splitTemp
    ? 'Split-Temp Americano'
    : (state.customCoffeeMl === 0 ? 'Hot Water Dispense' : `${state.customCoffeeMl}ml Coffee Recipe`);
  const recipe = { id: Date.now().toString(), name: name || defaultName, kind: 'custom', ...fields };
  state.savedRecipes.unshift(recipe);
  state.editingRecipeId = recipe.id;
  return recipe;
}

/** Changes the recipe being edited in place; saves a new one when there is none. */
export function updateCustomRecipe(state, name) {
  const idx = state.editingRecipeId ? state.savedRecipes.findIndex((r) => r.id === state.editingRecipeId) : -1;
  if (idx === -1) return { recipe: saveCustomRecipe(state, name), updated: false };
  const recipe = state.savedRecipes[idx];
  Object.assign(recipe, { name: name || recipe.name }, customFields(state));
  delete state.recipeTempOverrides[getRecipeTempKey(recipe, idx)];
  return { recipe, updated: true };
}

// --- Bloom and cleaning cycles: { phase1Ml, waitSec, phase2Ml, temp } ---

export const CYCLE_TEMPLATES = {
  cleaning: { phase1Ml: 40, waitSec: 60, phase2Ml: 130, temp: 2 },
  bloomEspresso: { phase1Ml: 15, waitSec: 10, phase2Ml: 30, temp: 2 },
  bloomLungo: { phase1Ml: 15, waitSec: 12, phase2Ml: 95, temp: 0 }
};

export function cycleOfRecipe(r) {
  return {
    phase1Ml: r.phase1Ml || 40,
    waitSec: r.waitSec || 60,
    phase2Ml: r.phase2Ml || 130,
    temp: r.temp !== undefined ? r.temp : 2
  };
}

/** Updates the bloom recipe `editingId` in place, else saves a new one. */
export function saveCycle(state, editingId, name, cycle, defaultName = 'Cleaning Capsule Cycle') {
  const idx = editingId ? state.savedRecipes.findIndex((r) => r.id === editingId && r.kind === 'bloom') : -1;
  const fields = { phase1Ml: cycle.phase1Ml, waitSec: cycle.waitSec, phase2Ml: cycle.phase2Ml, temp: cycle.temp };
  if (idx !== -1) {
    const recipe = state.savedRecipes[idx];
    Object.assign(recipe, { name: name || recipe.name }, fields);
    delete state.recipeTempOverrides[getRecipeTempKey(recipe, idx)];
    return { recipe, updated: true };
  }
  const recipe = { id: Date.now().toString(), name: name || defaultName, kind: 'bloom', ...fields, mode: 'water-pause' };
  state.savedRecipes.unshift(recipe);
  return { recipe, updated: false };
}
