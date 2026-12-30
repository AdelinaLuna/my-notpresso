// Brew view: the six presets, favourites and suggestions, and the active brew sheet. Mount contract: src/ui/context.js.
import { PRESET_DRINK_DEFAULTS, VOLUME_ML } from '../../core/protocol.js';
import {
  getShortTempLabel, formatMmSs, isTwoStagePreset, resetPresetTweak, presetVolumeLabel, presetSubtitle,
  presetActionText, presetIcon, BREW_PHASE_ICON, recipeTotalMl, choiceOf, sanitizeLastUsed, isPresetEdited
} from '../../core/drinks.js';
import { segments, check, tempOptions, setText } from '../widgets.js';
import { getDrinkArt, getRememberLastUsed, readPrefs, savePrefs } from '../theme.js';
import { recipeList } from '../recipe-list.js';
import { describeStatus } from '../status.js';
import { h } from '../dom.js';

const STAGE_NAME = { coffee: 'Coffee', water: 'Water' };
const stageText = (kind, ml, temp) => `${ml}ml ${kind} ${getShortTempLabel(temp)}`;

// Last used: each card's last brew, remembered per device in notpresso_m3_prefs.lastUsed. Never sent to the machine.
function loadLastUsed(state) {
  if (!getRememberLastUsed()) return;
  state.presetLastUsed = sanitizeLastUsed(readPrefs()?.lastUsed);
  for (const [key, cfg] of Object.entries(state.presetLastUsed)) state.presetTweaks[key] = { ...cfg };
}

function saveLastUsed(state) {
  const choices = Object.fromEntries(Object.entries(state.presetLastUsed).map(([key, cfg]) => [key, choiceOf(key, cfg)]));
  savePrefs({ lastUsed: Object.keys(choices).length ? choices : undefined });
}

// A brew from a card that matches the defaults is no choice to remember: the card goes back to its default text.
function rememberChoice(state, key, cfg) {
  if (!getRememberLastUsed()) return;
  const before = state.presetLastUsed[key];
  if (isPresetEdited(key, cfg)) state.presetLastUsed[key] = { ...PRESET_DRINK_DEFAULTS[key], ...choiceOf(key, cfg) };
  else delete state.presetLastUsed[key];
  if (before || state.presetLastUsed[key]) saveLastUsed(state);
}

function forgetChoice(state, key) {
  if (!state.presetLastUsed[key]) return;
  delete state.presetLastUsed[key];
  saveLastUsed(state);
}

// The Settings switch is off: every card goes back to its default (dial sizes included) and nothing is kept.
function forgetAllChoices(state) {
  for (const key of Object.keys(state.presetLastUsed)) resetPresetTweak(state, key);
  state.presetLastUsed = {};
  saveLastUsed(state);
}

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
    const { min, max } = VOLUME_ML[kind];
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
    temps[prop] = segments(`${def.name} ${stage === 'drink' ? '' : `${stage} `}temperature`, tempOptions({ words: true }), (v) => {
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
      h('m3e-button', { class: 'preset-reset', variant: 'text', onclick: () => { resetPresetTweak(state, key); forgetChoice(state, key); sync(); } }, 'Reset default'),
      action));
  const subtitle = h('span', { class: 'preset-sub' });
  const icon = h('span', { class: 'preset-icon', 'aria-hidden': 'true', hidden: true }); // drink icons setting
  const toggle = h('button', {
    type: 'button', class: 'preset-toggle', 'aria-controls': panel.id, onclick: () => onToggle(key)
  }, h('span', { class: 'preset-name' }, icon, def.name), subtitle);
  const quick = h('m3e-button', {
    class: 'preset-quick', variant: 'tonal', 'aria-label': `${def.actionLabel} ${def.name}`,
    onclick: () => ctx.brew.drink(key, state.expandedPresetDrink === key)
  }, def.actionLabel);

  const element = h('m3e-card', { class: 'preset', variant: 'outlined', 'data-drink': key },
    h('div', { slot: 'content' }, h('div', { class: 'preset-row' }, toggle, quick), panel));

  function sync() {
    const cfg = tweak();
    setText(subtitle, presetSubtitle(key, cfg, state.presetLastUsed[key]));
    icon.hidden = !getDrinkArt();
    setText(icon, presetIcon(key, cfg));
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
  // Drink icons setting: the steaming cup and the phase icon, decorative. Last, so faults and soak buttons stay first.
  const cup = h('span', { class: 'cup-graphic' });
  const art = h('div', { class: 'brew-art', 'aria-hidden': 'true', hidden: true },
    h('span', { class: 'steam-wrap' }, h('span', { class: 'steam' }), h('span', { class: 'steam' }), h('span', { class: 'steam' })),
    cup);
  const showArt = () => {
    art.hidden = !getDrinkArt();
    setText(cup, BREW_PHASE_ICON[ctx.brew.view.phase] ?? '');
  };
  // Faults and the soak buttons come first: on a short screen the rest scrolls, or sits under a snackbar.
  sheet.body.append(fault, soak, detail, progress, art);
  ctx.on('drink-art', showArt);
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
    showArt();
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
  loadLastUsed(state); // before the cards read their tweaks; the dial walk on connect leaves a remembered choice alone
  const cards = Object.keys(PRESET_DRINK_DEFAULTS).map((key) => presetCard(ctx, key, (toggled) => {
    state.expandedPresetDrink = state.expandedPresetDrink === toggled ? null : toggled;
    syncPresets();
  }));
  const syncPresets = () => cards.forEach((card) => card.sync());
  const saved = favorites(ctx);
  root.append(h('div', { class: 'presets' }, ...cards.map((card) => card.element)), saved.element);
  brewSheet(ctx);
  ctx.on('dial', syncPresets); // dial cup sizes read on connect change the preset defaults
  ctx.on('drink-art', syncPresets);
  ctx.on('preset-started', ({ key, cfg }) => {
    rememberChoice(state, key, cfg);
    syncPresets();
  });
  ctx.on('remember', () => {
    if (!getRememberLastUsed()) forgetAllChoices(state);
    syncPresets();
  });
  syncPresets();
  saved.render();
}
