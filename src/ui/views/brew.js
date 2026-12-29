// Brew view: the six presets, favourites and suggestions, and the active brew sheet. Mount contract: src/ui/context.js.
import { PRESET_DRINK_DEFAULTS } from '../../core/protocol.js';
import { moveRecipe } from '../../core/store.js';
import {
  getShortTempLabel, getTempLabel, formatMmSs, isTwoStagePreset, resetPresetTweak, presetVolumeLabel, presetSubtitle,
  presetActionText, getRecipeTempKey, effectiveRecipeTempMode, recipeTotalMl, recipeDetailText
} from '../../core/drinks.js';
import { bindReorder } from '../reorder.js';
import { icon } from '../icons.js';
import { describeStatus } from '../status.js';
import { h } from '../dom.js';

const RANGE = { coffee: [15, 130], water: [25, 300] };
const STAGE_NAME = { coffee: 'Coffee', water: 'Water' };
const TEMPS = [1, 0, 2];
const stageText = (kind, ml, temp) => `${ml}ml ${kind} ${getShortTempLabel(temp)}`;
const splitText = (coffee, water) => `Split: coffee ${coffee} / water ${water}`;

/** A segmented temperature choice. `onPick` gets the segment's value as a string. */
export function segments(label, options, onPick) {
  return h('m3e-segmented-button', { 'aria-label': label, onchange: (event) => onPick(event.target.value) },
    ...options.map(([value, text, title]) => h('m3e-button-segment', { value, title, 'aria-label': title }, text)));
}
export const check = (group, value) => {
  for (const segment of group.querySelectorAll('m3e-button-segment')) segment.checked = segment.getAttribute('value') === String(value);
};
export const tempOptions = () => TEMPS.map((t) => [String(t), getShortTempLabel(t), getTempLabel(t)]);
export const setText = (element, text) => { if (element.textContent !== text) element.textContent = text; };

function presetCard(ctx, key, onToggle) {
  const { state } = ctx;
  const def = PRESET_DRINK_DEFAULTS[key];
  const twoStage = isTwoStagePreset(def);
  const tweak = () => state.presetTweaks[key];
  if (!tweak()) resetPresetTweak(state, key);
  const change = (patch) => { Object.assign(tweak(), patch); sync(); };

  const sliders = {};
  const temps = {};

  function volume(kind) {
    const [min, max] = RANGE[kind];
    const value = h('output', { class: 'preset-value' });
    const thumb = h('m3e-slider-thumb', { 'aria-label': `${def.name} ${kind} volume in ml`, value: tweak()[`${kind}Ml`] });
    const slider = h('m3e-slider', {
      min, max, step: 5, 'data-kind': kind,
      oninput: () => change({ [`${kind}Ml`]: Number(thumb.value) })
    }, thumb);
    sliders[kind] = { thumb, value };
    return [h('div', { class: 'preset-label' }, h('span', {}, `${STAGE_NAME[kind]} volume`), value), slider];
  }

  function temperature(stage, prop) {
    temps[prop] = segments(`${def.name} ${stage === 'drink' ? '' : `${stage} `}temperature`, tempOptions(), (v) => {
      if (stage === 'drink') state.selectedTemp = Number(v);
      change({ [prop]: Number(v) });
    });
    temps[prop].dataset.stage = stage;
    return temps[prop];
  }

  let stages = null;
  const stageBlocks = {};
  const badges = {};
  let body;
  if (twoStage) {
    for (const kind of ['coffee', 'water']) {
      badges[kind] = h('span', { class: 'stage-badge' });
      stageBlocks[kind] = h('div', { class: 'preset-stage', 'data-stage': kind },
        h('h3', {}, badges[kind], ` ${STAGE_NAME[kind]} stage`), ...volume(kind), temperature(kind, `${kind}Temp`));
    }
    const swap = h('m3e-button', {
      class: 'preset-swap', variant: 'outlined',
      onclick: () => change({ seq: tweak().seq === 'water-first' ? 'coffee-first' : 'water-first' })
    }, 'Swap stage order');
    stages = h('div', { class: 'preset-stages' }, stageBlocks.coffee, swap, stageBlocks.water);
    body = [stages, h('p', { class: 'hint' }, 'Different stage temperatures brew as two stages.')];
  } else {
    body = [
      def.coffeeMl > 0 && volume('coffee'),
      def.waterMl > 0 && volume('water'),
      h('span', { class: 'preset-label' }, 'Brew temperature'),
      temperature('drink', 'temp')
    ].flat();
  }

  const summary = h('p', { class: 'preset-summary' }); // too long for a button at 360px
  const action = h('m3e-button', { class: 'preset-brew', variant: 'filled', onclick: () => ctx.brew.drink(key, true) }, def.actionLabel);
  const panel = h('div', { class: 'preset-panel', id: `preset-panel-${key}`, hidden: true }, ...body, summary,
    h('div', { class: 'preset-actions' },
      h('m3e-button', { class: 'preset-reset', variant: 'text', onclick: () => { resetPresetTweak(state, key); sync(); } }, 'Reset default'),
      action));
  const subtitle = h('span', { class: 'preset-sub' });
  const toggle = h('button', {
    type: 'button', class: 'preset-toggle', 'aria-controls': panel.id, onclick: () => onToggle(key)
  }, h('span', { class: 'preset-name' }, def.name), subtitle);
  const quick = h('m3e-button', {
    class: 'preset-quick', variant: 'tonal', 'aria-label': `${def.actionLabel} ${def.name}`,
    onclick: () => ctx.brew.drink(key, state.expandedPresetDrink === key)
  }, def.actionLabel);

  const element = h('m3e-card', { class: 'preset', variant: 'outlined', 'data-drink': key },
    h('div', { slot: 'content' }, h('div', { class: 'preset-row' }, toggle, quick), panel));

  function sync() {
    const cfg = tweak();
    setText(subtitle, presetSubtitle(key, cfg));
    for (const [kind, { thumb, value }] of Object.entries(sliders)) {
      if (Number(thumb.value) !== cfg[`${kind}Ml`]) thumb.value = cfg[`${kind}Ml`];
      setText(value, presetVolumeLabel(state, kind, cfg[`${kind}Ml`]));
    }
    for (const [prop, group] of Object.entries(temps)) check(group, cfg[prop]);
    if (twoStage) {
      const order = cfg.seq === 'water-first' ? ['water', 'coffee'] : ['coffee', 'water'];
      order.forEach((kind, i) => setText(badges[kind], i ? '2nd' : '1st'));
      // Move blocks only when the order is wrong: re-inserting one mid-drag would drop the slider.
      if (stages.firstElementChild !== stageBlocks[order[0]]) {
        stages.prepend(stageBlocks[order[0]]);
        stages.append(stageBlocks[order[1]]);
      }
    }
    const text = presetActionText(def, cfg, stageText);
    setText(summary, text);
    action.setAttribute('aria-label', text);
    const open = state.expandedPresetDrink === key;
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  }

  return { element, sync };
}

/**
 * The saved recipes as reorderable cards, shared with the Saved view. `side(recipe)` sits beside the name,
 * `actions(recipe)` follow Edit, and `detail` goes to recipeDetailText().
 */
export function recipeList(ctx, { itemClass, empty, detail, side, actions = () => [] }) {
  const { state } = ctx;
  const list = h('ul', { class: 'favorites' });
  let temps = []; // one updater per card, for temperature picks made here or in another view
  const syncTemps = () => temps.forEach((update) => update());

  function card(recipe, idx) {
    const desc = h('span', { class: 'fav-desc' });
    const options = [...tempOptions()];
    if (recipe.splitTemp) options.push(['split', 'Split', 'Saved split temperature']);
    const group = segments(`${recipe.name} temperature`, options, (value) => {
      state.recipeTempOverrides[getRecipeTempKey(recipe, idx)] = value === 'split' ? 'split' : Number(value);
      ctx.emit('temps');
    });
    temps.push(() => {
      check(group, effectiveRecipeTempMode(state, recipe, idx));
      setText(desc, recipeDetailText(state, recipe, { splitText, ...detail, fallbackIdx: idx }));
    });
    return h('li', { class: `recipe-card ${itemClass}`, 'data-idx': idx },
      h('button', { type: 'button', class: 'drag-handle', 'aria-label': `Reorder ${recipe.name}: hold and drag, or use arrow keys` }, icon('drag')),
      h('div', { class: 'fav-info' },
        h('span', { class: 'fav-name' }, recipe.name),
        side(recipe),
        desc),
      h('div', { class: 'fav-actions' },
        group,
        h('m3e-button', { class: 'fav-brew', variant: 'filled', 'aria-label': `Brew ${recipe.name}`, onclick: () => ctx.brew.saved(idx) }, 'Brew'),
        h('m3e-icon-button', {
          class: 'fav-edit', 'aria-label': `Edit ${recipe.name} in Craft`,
          onclick: () => { ctx.emit('edit-recipe', { id: recipe.id }); ctx.showTab('craft'); }
        }, icon('craft')),
        ...actions(recipe)));
  }

  function render() {
    temps = [];
    if (!state.savedRecipes.length) {
      list.replaceChildren(h('li', { class: 'hint' }, empty));
      return;
    }
    list.replaceChildren(...state.savedRecipes.map(card));
    syncTemps();
  }

  bindReorder(list, {
    item: `.${itemClass}`,
    onCancel: render,
    onMove: (from, to) => {
      const moved = moveRecipe(state.savedRecipes, from, to);
      if (!moved) return render();
      ctx.saveRecipes();
      ctx.snackbar(`Moved "${moved.name}"`);
    }
  });
  ctx.on('recipes', render);
  ctx.on('temps', syncTemps);

  return { element: list, render };
}

function favorites(ctx) {
  const list = recipeList(ctx, {
    itemClass: 'favorite',
    empty: 'No favorites yet. Add one in Craft or restore them in Saved.',
    detail: { includeTotal: false, compactSeq: false },
    side: (recipe) => h('span', { class: 'fav-vol' }, `${recipeTotalMl(recipe)} ml`)
  });
  const element = h('section', { class: 'favorites-section', 'aria-label': 'Favorites and suggestions' },
    h('div', { class: 'section-head' },
      h('h2', {}, 'Favorites and suggestions'),
      h('m3e-button', { class: 'fav-manage', variant: 'text', onclick: () => ctx.showTab('saved') }, 'Manage in library')),
    h('p', { class: 'hint' }, 'One tap to brew. Hold and drag to reorder.'),
    list.element);
  return { element, render: list.render };
}

/** The sheet over the whole app while something brews. It only closes when the workflow does. */
function brewSheet(ctx) {
  const sheet = ctx.sheet('sheet-brew', 'Brewing', { dismissible: false });
  const detail = h('p', { class: 'brew-detail', 'aria-live': 'polite' });
  const progress = h('m3e-linear-progress-indicator', { class: 'brew-progress', max: 100, 'aria-label': 'Brew progress' });
  const timer = h('div', { class: 'soak-timer', role: 'timer' });
  const clamp = h('p', { class: 'hint' });
  const soak = h('div', { class: 'brew-soak', hidden: true }, timer,
    h('div', { class: 'brew-actions' },
      h('m3e-button', { class: 'soak-start', variant: 'outlined', onclick: () => ctx.brew.startSoakTimer() }, 'Tank lifted: start timer'),
      h('m3e-button', { class: 'soak-resume', variant: 'filled', onclick: () => ctx.brew.resume() }, 'Resume extraction now')),
    clamp);
  // The sheet covers the app bar and the LED banner, so faults are repeated here.
  const fault = h('p', { class: 'brew-fault', role: 'alert', hidden: true });
  // Faults and the soak buttons come first: on a short screen the rest scrolls, or sits under a snackbar.
  sheet.body.append(fault, soak, detail, progress);
  const showFault = () => {
    const { health, summary } = describeStatus(ctx.state);
    fault.hidden = health !== 'error';
    setText(fault, summary);
  };
  ctx.on('value', showFault);
  // In the header: always in view on a short screen, and clear of the snackbar.
  sheet.heading.after(h('m3e-button', { class: 'brew-stop danger', variant: 'filled', onclick: () => ctx.brew.stop() }, 'Stop brew'));

  let shown = false;
  ctx.on('brew', () => {
    const view = ctx.brew.view;
    setText(sheet.heading, view.title);
    sheet.element.setAttribute('aria-label', view.title);
    setText(detail, view.detail);
    progress.setAttribute('value', view.progress);
    soak.hidden = !view.soak;
    setText(timer, view.soakSec === null ? '' : formatMmSs(view.soakSec));
    setText(clamp, view.clampSec === null
      ? 'Machine chamber clamp timeout: 300s (5:00) max'
      : `Firmware LONG_BREW_TIMEOUT window remaining: ${formatMmSs(view.clampSec)}`);
    if (view.open === shown) return;
    shown = view.open;
    if (shown) {
      showFault();
      sheet.open();
    }
    else sheet.close();
  });
}

export function mount(root, ctx) {
  const { state } = ctx;
  const cards = Object.keys(PRESET_DRINK_DEFAULTS).map((key) => presetCard(ctx, key, (toggled) => {
    state.expandedPresetDrink = state.expandedPresetDrink === toggled ? null : toggled;
    syncPresets();
  }));
  const syncPresets = () => cards.forEach((card) => card.sync());
  const saved = favorites(ctx);
  root.append(h('div', { class: 'presets' }, ...cards.map((card) => card.element)), saved.element);
  brewSheet(ctx);
  ctx.on('dial', syncPresets); // dial cup sizes read on connect change the preset defaults
  syncPresets();
  saved.render();
}
