/**
 * Craft tests (#40). Loaded by test_app.js, which provides the Classic harness.
 * These pin the builder's volume rules, texts, toasts and saved records, so moving the logic cannot change them.
 */
import assert from 'node:assert/strict';

const KEY = 'notpresso_saved_recipes_v3';

export default function register(test, createAppHarness) {
  // A booted Classic app whose stepper and quick-volume buttons exist, so their listeners get bound.
  function rig() {
    const h = createAppHarness({ skipBoot: true });
    const button = (dataset) => Object.assign(h.doc.createElement('button'), { dataset });
    const steps = [['coffee', '-1'], ['coffee', '1'], ['water', '-5'], ['water', '5']].map(([target, delta]) => button({ target, delta }));
    const coffeeChip = button({ coffee: '110' });
    const waterChip = button({ water: '300' });
    h.rootGroups.set('.btn-step', steps);
    h.rootGroups.set('.chip-btn[data-coffee]', [coffeeChip]);
    h.rootGroups.set('.chip-btn[data-water]', [waterChip]);
    h.ctx.initListeners();
    const state = h.getState();
    const el = h.getEl();
    state.savedRecipes = [];
    el.inputCustomRecipeName.value = ''; // the mock starts inputs at '0'
    el.inputBloomRecipeName.value = '';
    const [coffeeLess, coffeeMore, waterLess, waterMore] = steps;
    return {
      h, state, el, coffeeChip, waterChip, coffeeLess, coffeeMore, waterLess, waterMore,
      set(coffee, water) {
        el.sliderCoffeeMl.value = coffee;
        el.sliderWaterMl.value = water;
        return el.sliderCoffeeMl.dispatchEvent('input');
      },
      amounts: () => [state.customCoffeeMl, state.customWaterMl],
      toast: () => el.toast.textContent,
      stored: () => h.storage.get(KEY)
    };
  }

  test('Craft [#40]: volumes snap, and the summary names the drink', async () => {
    const r = rig();
    for (const [coffee, water, amounts, total, profile, label] of [
      [7, 12, [0, 0], '0 ml', 'Lungo (Pure)', null],
      [8, 13, [15, 25], '40 ml', 'Americano (1:1.7)', 'Start 2-Stage Split-Temp (40 ml)'],
      [0, 160, [0, 160], '160 ml', 'Pure Hot Water', 'Start Custom Extraction (160 ml)'],
      [25, 0, [25, 0], '25 ml', 'Ristretto (Pure)', 'Start Custom Extraction (25 ml)'],
      [40, 0, [40, 0], '40 ml', 'Espresso (Pure)', 'Start Custom Extraction (40 ml)'],
      [41, 0, [41, 0], '41 ml', 'Lungo (Pure)', 'Start Custom Extraction (41 ml)'],
      [200, 400, [130, 300], '430 ml', 'Americano (1:2.3)', 'Start 2-Stage Split-Temp (430 ml)']
    ]) {
      await r.set(coffee, water);
      assert.deepEqual(r.amounts(), amounts);
      if (amounts[0] === 0 && amounts[1] === 0) continue;
      assert.equal(r.el.valTotalMl.textContent, total);
      assert.equal(r.el.valRatio.textContent, profile);
      assert.equal(r.el.btnBrewCustomLabel.textContent, label);
    }
    await r.el.btnSwapCustomStages.dispatchEvent('click');
    assert.equal(r.el.valRatio.textContent, 'Long Black (1:2.3)');
  });

  test('Craft [#40]: steppers jump between 0 and the minimum, and quick volumes set the amount', async () => {
    const r = rig();
    await r.set(0, 0);
    await r.coffeeMore.dispatchEvent('click');
    await r.waterMore.dispatchEvent('click');
    assert.deepEqual(r.amounts(), [15, 25]);
    await r.coffeeMore.dispatchEvent('click');
    await r.waterMore.dispatchEvent('click');
    assert.deepEqual(r.amounts(), [16, 30]);
    await r.coffeeLess.dispatchEvent('click');
    await r.waterLess.dispatchEvent('click');
    assert.deepEqual(r.amounts(), [15, 25]);
    await r.coffeeLess.dispatchEvent('click');
    await r.waterLess.dispatchEvent('click');
    assert.deepEqual(r.amounts(), [0, 0]);
    await r.coffeeLess.dispatchEvent('click');
    assert.deepEqual(r.amounts(), [0, 0]);
    await r.coffeeChip.dispatchEvent('click');
    await r.waterChip.dispatchEvent('click');
    assert.deepEqual(r.amounts(), [110, 300]);
    await r.waterMore.dispatchEvent('click');
    assert.deepEqual(r.amounts(), [110, 300]);
  });

  test('Craft [#40]: Load Great Americano sets water first at Warm, then coffee at Max', async () => {
    const r = rig();
    await r.set(25, 0);
    await r.el.btnLoadGreatAmericano.dispatchEvent('click');
    const s = r.state;
    assert.deepEqual(
      [s.customCoffeeMl, s.customWaterMl, s.customCoffeeTemp, s.customWaterTemp, s.customSplitTemp, s.customSequence],
      [40, 160, 2, 1, true, 'water-first']
    );
    assert.equal(r.toast(), 'Loaded Great Americano XL (160ml @ Warm → 40ml @ Max)');
  });

  test('Craft [#40]: a saved custom recipe keeps its record format, and Update changes it in place', async () => {
    const r = rig();
    r.h.ctx.Date = { now: () => 1000 };
    await r.set(40, 160);
    await r.el.btnSaveCustom.dispatchEvent('click');
    assert.equal(r.stored(), '[{"id":"1000","name":"Split-Temp Americano","kind":"custom","coffeeMl":40,"waterMl":160,"splitTemp":true,"coffeeTemp":2,"waterTemp":1,"temp":2,"seq":"coffee-first"}]');
    assert.equal(r.toast(), 'Saved "Split-Temp Americano" to Library!');
    assert.equal(r.el.btnUpdateCustom.classList.contains('hidden'), false);

    r.state.recipeTempOverrides['1000'] = 0;
    r.el.inputCustomRecipeName.value = '  Morning  ';
    await r.set(0, 200);
    await r.el.btnUpdateCustom.dispatchEvent('click');
    assert.equal(r.stored(), '[{"id":"1000","name":"Morning","kind":"custom","coffeeMl":0,"waterMl":200,"splitTemp":false,"coffeeTemp":2,"waterTemp":1,"temp":1,"seq":"coffee-first"}]');
    assert.equal(r.toast(), 'Updated "Morning"!');
    assert.equal(r.state.recipeTempOverrides['1000'], undefined);

    // Update without a name keeps the old one.
    r.el.inputCustomRecipeName.value = '';
    await r.el.btnUpdateCustom.dispatchEvent('click');
    assert.equal(r.toast(), 'Updated "Morning"!');

    // Default names, and Update saves anew when the edited recipe is gone.
    r.h.ctx.Date = { now: () => 2000 };
    r.state.savedRecipes = [];
    await r.el.btnUpdateCustom.dispatchEvent('click');
    assert.equal(r.toast(), 'Saved "Hot Water Dispense" to Library!');
    assert.equal(r.state.editingRecipeId, '2000');
    await r.set(40, 0);
    await r.el.btnSaveCustom.dispatchEvent('click');
    assert.equal(r.state.savedRecipes[0].name, '40ml Coffee Recipe');
    assert.equal(r.state.savedRecipes.length, 2);
  });

  test('Craft [#40]: cycle templates, and a saved cycle keeps its record format', async () => {
    const r = rig();
    r.h.ctx.Date = { now: () => 1000 };
    const cycle = () => [r.state.bloomPhase1Ml, r.state.bloomWaitSec, r.state.bloomPhase2Ml, r.state.bloomTemp];
    for (const [button, values] of [
      ['btnPresetBloomEsp', [15, 10, 30, 2]], ['btnPresetBloomLungo', [15, 12, 95, 0]], ['btnPresetCleaning', [40, 60, 130, 2]]
    ]) {
      r.state.editingRecipeId = 'x';
      await r.el[button].dispatchEvent('click');
      assert.deepEqual(cycle(), values);
      assert.equal(r.state.editingRecipeId, null);
    }

    await r.el.btnSaveBloomRecipe.dispatchEvent('click');
    assert.equal(r.stored(), '[{"id":"1000","name":"Cleaning Capsule Cycle","kind":"bloom","phase1Ml":40,"waitSec":60,"phase2Ml":130,"temp":2,"mode":"water-pause"}]');
    assert.equal(r.toast(), 'Saved "Cleaning Capsule Cycle"');

    r.state.recipeTempOverrides['1000'] = 0;
    r.state.bloomWaitSec = 90;
    await r.el.btnSaveBloomRecipe.dispatchEvent('click');
    assert.equal(r.stored(), '[{"id":"1000","name":"Cleaning Capsule Cycle","kind":"bloom","phase1Ml":40,"waitSec":90,"phase2Ml":130,"temp":2,"mode":"water-pause"}]');
    assert.equal(r.toast(), 'Updated "Cleaning Capsule Cycle"');
    assert.equal(r.state.recipeTempOverrides['1000'], undefined);
  });

  test('Craft [#40]: editing fills in defaults for what a saved recipe lacks', () => {
    const r = rig();
    r.state.savedRecipes = [{ id: 'a', name: 'Bare' }, { id: 'b', name: 'Cycle', kind: 'bloom' }];
    r.h.ctx.editRecipeInCustomTab(0);
    const s = r.state;
    assert.deepEqual(
      [s.customCoffeeMl, s.customWaterMl, s.customCoffeeTemp, s.customWaterTemp, s.customSequence, s.editingRecipeId],
      [40, 160, 2, 1, 'coffee-first', 'a']
    );
    assert.equal(r.toast(), 'Loaded "Bare" for editing');
    r.h.ctx.editRecipeInCustomTab(1);
    assert.deepEqual([s.bloomPhase1Ml, s.bloomWaitSec, s.bloomPhase2Ml, s.bloomTemp, s.editingRecipeId], [40, 60, 130, 2, 'b']);
    assert.equal(r.toast(), 'Loaded "Cycle" in Bloom/Clean tab');
  });
}
