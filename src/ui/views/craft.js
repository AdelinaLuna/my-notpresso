// Craft view: the two-stage custom builder, pre-infusion bloom and cleaning capsules. Mount contract: src/ui/context.js.
import {
  settleCustomRecipe, stepCustomVolume, loadGreatAmericano, loadCustomRecipe, saveCustomRecipe, updateCustomRecipe,
  CYCLE_TEMPLATES, cycleOfRecipe, saveCycle
} from '../../core/craft.js';
import { VOLUME_ML } from '../../core/protocol.js';
import { segments, check, tempOptions, setText, button, card, afterToggle } from '../widgets.js';
import { h } from '../dom.js';

const { coffee: COFFEE, water: WATER } = VOLUME_ML;
const STAGES = {
  coffee: { title: 'Coffee extraction', ...COFFEE, step: 1, chips: [0, COFFEE.min, 25, 40, 110, COFFEE.max] },
  water: { title: 'Hot water bypass', ...WATER, step: 5, chips: [0, WATER.min, 80, 125, 160, 200, WATER.max], extraLabels: { 160: 'XL' } }
};
const COFFEE_DIAL_CHIPS = [['Ristretto', 0], ['Espresso', 1], ['Lungo', 2]]; // [label, dial slot], at chip 2..4
const WAIT_CHIPS = [[10, '10 s (bloom)'], [15, '15 s'], [30, '30 s'], [60, '60 s (clean)'], [120, '120 s']];

const chip = (attrs, onclick, text) => h('m3e-assist-chip', { class: 'craft-chip', onclick, ...attrs }, text);

/** A labelled slider with its value on the right. `set(value)` moves it without firing onInput. */
function range(label, unit, { min, max, step }, onInput) {
  const output = h('output', {});
  const thumb = h('m3e-slider-thumb', { 'aria-label': `${label} in ${unit === 'ml' ? 'ml' : 'seconds'}` });
  const slider = h('m3e-slider', { min, max, step, oninput: () => onInput(Number(thumb.value)) }, thumb);
  return {
    output, slider,
    set(value) {
      if (thumb.value !== value) thumb.value = value;
      setText(output, `${value} ${unit}`);
    }
  };
}

function nameField(id, label, placeholder) {
  const input = h('input', { id, type: 'text', maxlength: 45, placeholder, autocomplete: 'off' });
  const element = h('m3e-form-field', { variant: 'outlined', 'hide-subscript': 'always' },
    h('label', { slot: 'label', for: id }, label), input);
  let shown = null; // the saved recipe the field is naming
  return {
    input,
    element,
    track(recipe) { shown = { id: recipe.id, name: recipe.name }; },
    // A rename made in Saved must reach the field, or the next save puts the old name back.
    follow(recipes) {
      const recipe = shown && recipes.find((r) => r.id === shown.id);
      if (!recipe || recipe.name === shown.name) return;
      if (input.value.trim() === shown.name) input.value = recipe.name;
      shown.name = recipe.name;
    }
  };
}

function builderCard(ctx) {
  const { state } = ctx;
  const stages = {};
  const change = (patch) => { Object.assign(state, patch); sync(); };

  function stage(kind) {
    const { title, min, max, step, chips, extraLabels } = STAGES[kind];
    const labels = { [min]: 'Min', ...extraLabels, [max]: 'Max' };
    const prop = kind === 'coffee' ? 'customCoffee' : 'customWater';
    const slider = range(`${title} volume`, 'ml', { min: 0, max, step: 1 }, (ml) => change({ [`${prop}Ml`]: ml }));
    const stepper = (direction, delta) => button(`${delta > 0 ? '+' : '−'}${step}`,
      () => { stepCustomVolume(state, kind, delta); sync(); }, 'tonal',
      { class: `craft-${direction}`, 'aria-label': `${step} ml ${direction} ${kind}` });
    const quick = chips.map((ml) => {
      const element = chip({ 'data-ml': ml }, () => change({ [`${prop}Ml`]: Number(element.dataset.ml) }),
        labels[ml] ? `${ml} ml (${labels[ml]})` : `${ml} ml`);
      return element;
    });
    const temps = segments(`${title} temperature`, tempOptions({ words: true }), (v) => change({ [`${prop}Temp`]: Number(v) }));
    const badge = h('span', { class: 'craft-badge' });
    const element = h('section', { class: 'craft-stage', 'data-stage': kind },
      h('h3', {}, badge, ` ${title}`),
      h('p', { class: 'craft-hint' }, `0 or ${min}–${max} ml`),
      h('div', { class: 'craft-stepper' }, stepper('less', -step), slider.output, stepper('more', step)),
      slider.slider,
      h('m3e-chip-set', { 'aria-label': `${title} quick volumes` }, ...quick),
      temps);
    stages[kind] = { element, badge, slider, temps, quick };
    return element;
  }

  const swap = button('Swap stage order',
    () => change({ customSequence: state.customSequence === 'water-first' ? 'coffee-first' : 'water-first' }),
    'outlined', { class: 'craft-swap' });
  const list = h('div', { class: 'craft-stages' }, stage('coffee'), swap, stage('water'));
  const total = h('dd', { class: 'craft-total' });
  const profile = h('dd', { class: 'craft-profile' });
  const name = nameField('craftName', 'Recipe name', 'e.g. Espresso Long Americano');
  const brew = button('', () => ctx.brew.custom(state.customCoffeeMl, state.customWaterMl), 'filled', { class: 'craft-brew' });
  const update = button('Update existing', () => {
    const { recipe, updated } = updateCustomRecipe(state, name.input.value.trim());
    done(recipe, updated ? `Updated "${recipe.name}"!` : `Saved "${recipe.name}" to Library!`);
  }, 'outlined', { class: 'craft-update', hidden: true });
  const save = button('Save to library', () => {
    const recipe = saveCustomRecipe(state, name.input.value.trim());
    done(recipe, `Saved "${recipe.name}" to Library!`);
  }, 'outlined', { class: 'craft-save' });

  function done(recipe, message) {
    update.hidden = false;
    name.track(recipe);
    ctx.saveRecipes();
    ctx.snackbar(message);
  }

  function sync() {
    const summary = settleCustomRecipe(state);
    const order = state.customSequence === 'water-first' ? ['water', 'coffee'] : ['coffee', 'water'];
    order.forEach((kind, i) => setText(stages[kind].badge, i ? '2nd' : '1st'));
    // Move blocks only when the order is wrong: re-inserting one mid-drag would drop the slider.
    if (list.firstElementChild !== stages[order[0]].element) {
      list.prepend(stages[order[0]].element);
      list.append(stages[order[1]].element);
    }
    stages.coffee.slider.set(state.customCoffeeMl);
    stages.water.slider.set(state.customWaterMl);
    check(stages.coffee.temps, state.customCoffeeTemp);
    check(stages.water.temps, state.customWaterTemp);
    setText(total, `${summary.total} ml`);
    setText(profile, summary.profile);
    setText(brew, summary.actionText);
  }

  // The quick volumes named after a dial position follow the size stored in the machine.
  function syncDialChips() {
    COFFEE_DIAL_CHIPS.forEach(([label, slot], i) => {
      const element = stages.coffee.quick[i + 2];
      const ml = state.machineDialVolumes[slot];
      element.dataset.ml = ml;
      setText(element, `${ml} ml (${label})`);
    });
  }

  const element = card('craft-card', { class: 'craft-builder' }, h('h2', {}, 'Custom recipe'),
    button('Load Great Americano', () => {
      const message = loadGreatAmericano(state);
      sync();
      ctx.snackbar(message);
    }, 'outlined', { class: 'craft-americano' }),
    list,
    h('dl', { class: 'craft-summary' },
      h('div', {}, h('dt', {}, 'Total cup volume'), total),
      h('div', {}, h('dt', {}, 'Profile and ratio'), profile)),
    name.element,
    brew,
    h('div', { class: 'craft-actions' }, save, update));

  ctx.on('dial', syncDialChips);
  ctx.on('recipes', () => name.follow(state.savedRecipes));
  ctx.on('new-recipe', () => {
    state.editingRecipeId = null;
    name.input.value = '';
    update.hidden = true;
  });
  syncDialChips();
  sync();

  return {
    element,
    load(recipe) {
      loadCustomRecipe(state, recipe);
      name.input.value = recipe.name;
      name.track(recipe);
      update.hidden = false;
      sync();
    }
  };
}

/** A bloom or cleaning soak. Each card keeps its own cycle and the saved recipe it is editing. */
function cycleCard(ctx, { key, title, intro, templates, defaultName, extra }) {
  const { state } = ctx;
  let cycle = { ...CYCLE_TEMPLATES[templates[0][0]] };
  let editingId = null;
  const change = (patch) => { Object.assign(cycle, patch); sync(); };

  const sliders = {
    phase1Ml: range('Phase 1 volume', 'ml', { ...COFFEE, step: 1 }, (v) => change({ phase1Ml: v })),
    waitSec: range('Soak pause', 'sec', { min: 5, max: 240, step: 5 }, (v) => change({ waitSec: v })),
    phase2Ml: range('Phase 2 volume', 'ml', { ...COFFEE, step: 1 }, (v) => change({ phase2Ml: v }))
  };
  const field = (label, prop, ...rest) => [
    h('div', { class: 'craft-label' }, h('span', {}, label), sliders[prop].output), sliders[prop].slider, ...rest
  ];
  const picks = templates.map(([id, label]) => ({
    id,
    element: button(label, () => {
      editingId = null;
      change(CYCLE_TEMPLATES[id]);
      afterToggle(sync);
    }, 'tonal', { class: 'craft-template', toggle: true, 'data-template': id })
  }));
  const temps = segments(`${title} temperature`, tempOptions({ words: true }), (v) => change({ temp: Number(v) }));
  const name = nameField(`craftCycle-${key}`, 'Cycle name', `e.g. ${defaultName}`);
  const args = () => [cycle.phase1Ml, cycle.waitSec, cycle.phase2Ml, cycle.temp];

  function sync() {
    for (const [prop, slider] of Object.entries(sliders)) slider.set(cycle[prop]);
    check(temps, cycle.temp);
    for (const { id, element } of picks) {
      element.toggleAttribute('selected', Object.entries(CYCLE_TEMPLATES[id]).every(([prop, v]) => cycle[prop] === v));
    }
  }

  function save() {
    const { recipe, updated } = saveCycle(state, editingId, name.input.value.trim(), cycle, defaultName);
    editingId = recipe.id;
    name.track(recipe);
    ctx.saveRecipes();
    ctx.snackbar(updated ? `Updated "${recipe.name}"` : `Saved "${recipe.name}"`);
  }

  const element = card('craft-card', { class: 'craft-cycle', 'data-cycle': key }, h('h2', {}, title),
    h('p', {}, intro),
    h('div', { class: 'craft-actions' }, ...picks.map((p) => p.element)),
    ...field(`Phase 1: wetting (${COFFEE.min}–${COFFEE.max} ml)`, 'phase1Ml'),
    ...field('Soak pause (5–240 sec)', 'waitSec',
      h('m3e-chip-set', { 'aria-label': `${title} quick pause times` },
        ...WAIT_CHIPS.map(([sec, text]) => chip({ 'data-sec': sec }, () => change({ waitSec: sec }), text))),
      h('p', { class: 'craft-hint' }, 'Paused by an empty water tank, the machine holds the capsule clamped for up to 300 seconds (5 minutes).')),
    ...field(`Phase 2: extract (${COFFEE.min}–${COFFEE.max} ml)`, 'phase2Ml'),
    h('span', { class: 'craft-label' }, 'Temperature'),
    temps,
    extra,
    name.element,
    button('Start water-pause soak', () => ctx.brew.waterPauseSoak(...args()), 'filled', { class: 'craft-pause' }),
    button('Run 2-stage macro', () => ctx.brew.bloom(...args()), 'outlined', { class: 'craft-macro' }),
    button('Save cycle to library', save, 'outlined', { class: 'craft-save' }));
  ctx.on('new-recipe', () => { editingId = null; }); // "New recipe" in Saved: the next save adds one
  ctx.on('recipes', () => name.follow(state.savedRecipes));
  sync();

  return {
    element,
    load(recipe) {
      cycle = cycleOfRecipe(recipe);
      editingId = recipe.id;
      name.input.value = recipe.name;
      name.track(recipe);
      sync();
    }
  };
}

const methods = () => h('m3e-expansion-panel', {},
  h('span', { slot: 'header' }, 'Keeping the same capsule'),
  h('ol', { class: 'craft-methods' },
    h('li', {}, h('strong', {}, 'Water-pause soak (recommended, never drops the capsule): '),
      'starts the Phase 2 volume. After the Phase 1 amount, lift the water tank about 1 cm or let it run out. The pump stops with the chamber clamped. The app times the pause; then tap Resume.'),
    h('li', {}, h('strong', {}, '2-stage macro: '),
      'sends Phase 1, counts down (re-drop the cleaning capsule and flick the slider if needed), then fires Phase 2 by itself.')));

export function mount(root, ctx) {
  const builder = builderCard(ctx);
  const bloom = cycleCard(ctx, {
    key: 'bloom',
    title: 'Pre-infusion bloom',
    intro: 'Wet the capsule, pause, then extract on the same capsule.',
    templates: [['bloomEspresso', 'Espresso bloom'], ['bloomLungo', 'Lungo bloom']],
    defaultName: 'Pre-Infusion Bloom',
    extra: methods()
  });
  const cleaning = cycleCard(ctx, {
    key: 'cleaning',
    title: 'Cleaning capsules',
    intro: 'Dissolve, soak, then flush one cleaning capsule.',
    templates: [['cleaning', 'Standard cycle']],
    defaultName: 'Cleaning Capsule Cycle',
    extra: methods()
  });
  root.append(builder.element, bloom.element, cleaning.element);

  ctx.on('edit-recipe', ({ id }) => {
    const recipe = ctx.state.savedRecipes.find((r) => r.id === id);
    if (!recipe) return;
    // Saved records do not say which kind of cycle they are: a long soak is a cleaning one.
    const target = recipe.kind !== 'bloom' ? builder : cycleOfRecipe(recipe).waitSec >= 30 ? cleaning : bloom;
    target.load(recipe);
    ctx.snackbar(`Loaded "${recipe.name}" for editing`);
    setTimeout(() => target.element.scrollIntoView()); // after the sender's showTab() scrolls to the top
  });
}
