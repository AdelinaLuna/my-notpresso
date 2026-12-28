// Maintenance view: dial cup sizes, descaling guide and emptying guide. Mount contract: src/ui/context.js.
import { h } from '../dom.js';
import { applyDialVolume, DIAL_PROFILE_FACTORY, DIAL_PROFILE_APP } from '../../core/session.js';
import {
  createDialIo, applyDialProfile, clampToSlot, dialProfileActive, DIAL_SLOTS, DIAL_PROFILE_TEXT
} from '../../core/dial.js';
import {
  descaleView, goToDescaleStep, nextDescaleStep, syncDescaleStep, descaleOfflineText, descaleReadyText, prepareDescale
} from '../../core/descale.js';

const CHECKLIST = [
  ['Empty Tray & Capsule Bin', 'Remove and empty the drip tray and used capsule container. Ensure the capsule slider is closed.'],
  ['Mix Descaling Solution', 'Fill water tank with 2 units of Nespresso descaling liquid and potable water up to the MAX level.'],
  ['Place 1.2 L Container & Turn Machine OFF', 'Place a ≥ 1.2 L (41 oz) container under the outlet. Turn Temp dial anti-clockwise to 0 (light blinks 5s before OFF).'],
  ['Enter Descaling Mode (DESCALING_READY)', 'Hold Brew 6s (both dials flash) → select Ristretto + press Brew → set Temp dial to High (I) + press Brew (Low O cancels). Ristretto blinks to confirm. Once validated, cycle cannot be exited until complete.'],
  ['Run Descaling Pass (DESCALING)', 'Press Brew to start (Maintenance LED steady ON). Solution flows through coffee & hot water outlets. If paused & Maintenance LED blinks, empty drip tray, replace, and press Brew until tank empties. (Press Brew anytime to pause).'],
  ['Thoroughly Rinse Parts', 'Remove and rinse the water tank, drip tray, and cup support with fresh water to remove all acid residue.'],
  ['Refill Tank with 1.2 L Fresh Water', 'Fill water tank with 1.2 L (41 oz) fresh potable water and place the empty container back under the outlet.'],
  ['Run Rinse Pass & Auto-Off', 'Press Brew to rinse until tank empties. Machine switches OFF automatically when done. (If Maintenance LED still blinks afterward, < 1.2 L was added — repeat Steps 7–8.)']
];

const HANDSHAKE = [
  ['1. OFF', 'Turn Temp → 0'],
  ['2. Hold 6s', 'Brew Btn (Dials Flash)'],
  ['3. Ristretto', 'Dial + Press Brew'],
  ['4. Confirm', 'Temp High (I) + Brew']
];

const LED_REFERENCE = [
  ['Steady Lights', 'Ready to brew (READY)'],
  ['All Lights Blink (~25–30s)', 'Heating up (HEAT_UP)'],
  ['Brew ON + Maint LED Slow Blink', 'Descaling required (descalingNeeded)'],
  ['Brew OFF + Maint LED Steady ON', 'Water tank empty and/or capsule bin full'],
  ['Ristretto Blink + Maint LED Blink', 'Descaling Ready / Paused — user action needed'],
  ['Ristretto Blink + Maint LED Steady', 'Descaling / Rinsing active (Brew to pause)'],
  ['Maint ON + Brew OFF + Temp Fast Blink', 'Overheating or < 0°C — wait a few minutes'],
  ['Nespresso Front Light ON', 'Capsule stock empty (capsuleStockLow)']
];

const SETTINGS_REFERENCE = [
  ['Ristretto / Espresso / Lungo', 'Descaling / Empty System / Factory Reset'],
  ['Americano / Hot Water / All Lights', 'Water Hardness / Auto-Off / Bluetooth'],
  ['Hardness Levels 0–4 (40 ml cups)', '4000 / 3000 / 2000 / 1500 / 1000 cups']
];

const EMPTYING_STEPS = [
  'Remove the water tank.',
  'Place a container under the coffee outlet.',
  'Empty and replace the drip tray.',
  'Turn the machine OFF with the capsule slider closed.',
  'Hold the Brew button for 6 seconds.',
  'Select Espresso and press Brew.',
  'Turn the Temperature dial to maximum and press Brew.',
  'The machine turns OFF automatically.'
];

// The shared step data carries emoji for Classic.
const plain = (text) => text.replace(/\p{Extended_Pictographic}\uFE0F?\s*/gu, '');

const button = (label, onclick, variant = 'outlined', attrs = {}) =>
  h('m3e-button', { variant, onclick, ...attrs }, label);

const card = (title, ...children) =>
  h('m3e-card', { variant: 'outlined' },
    h('div', { slot: 'content', class: 'maint-card' }, h('h2', {}, title), ...children));

function dialCard(ctx) {
  const { state } = ctx;
  const io = createDialIo({
    state, log: ctx.log, sleep: ctx.sleep, read: ctx.read, write: ctx.write, onValue: ctx.handleValue
  });

  const options = DIAL_SLOTS.map((_, i) => h('m3e-option', { value: String(i), selected: i === 1 }));
  const select = h('m3e-select', { id: 'dialTarget', onchange: () => showSlot() }, ...options);
  const output = h('output', { class: 'maint-badge' });
  const thumb = h('m3e-slider-thumb', { 'aria-label': 'Programmed dial volume in ml' });
  const slider = h('m3e-slider', {
    step: '1',
    oninput: () => { output.textContent = `${thumb.value} ml`; renderProfiles(thumb.value); }
  }, thumb);
  const hint = h('p', { class: 'maint-hint' });
  const profiles = [['Factory default', DIAL_PROFILE_FACTORY, DIAL_PROFILE_TEXT.factory], ['App calibration', DIAL_PROFILE_APP, DIAL_PROFILE_TEXT.app]]
    .map(([label, volumes, text]) => ({
      label, volumes,
      element: button('', () => useProfile(volumes, text), 'tonal', { toggle: true })
    }));

  // The select's value is unset until the component upgrades.
  const selected = () => Number(select.value ?? 1);
  const sizeOf = (i) => state.machineDialVolumes[i];
  let shownSize = null;

  function renderProfiles(previewMl = null) {
    for (const { label, volumes, element } of profiles) {
      element.textContent = `${label}: ${volumes[selected()]} ml`;
      element.toggleAttribute('selected', dialProfileActive(state, volumes, selected(), previewMl));
    }
  }

  function setSlider(volMl) {
    thumb.value = volMl;
    output.textContent = `${volMl} ml`;
  }

  function renderOptions() {
    options.forEach((option, i) => {
      const text = `${DIAL_SLOTS[i].label} (default ${sizeOf(i)} ml)`;
      if (option.textContent !== text) option.textContent = text;
    });
  }

  function showSlot() {
    const i = selected();
    const { min, max } = DIAL_SLOTS[i];
    shownSize = sizeOf(i);
    slider.setAttribute('min', min);
    slider.setAttribute('max', max);
    setSlider(clampToSlot(i, shownSize));
    hint.textContent = `Hardware allowed range: ${min} ml – ${max} ml (Default: ${shownSize} ml)`;
    renderProfiles();
  }

  function apply(i, volMl) {
    if (!applyDialVolume(state, i, volMl, ctx.storage)) return;
    if (i === selected()) showSlot();
    ctx.emit('dial');
  }

  async function read() {
    if (!ctx.requireConnection()) return;
    try {
      await io.readSlot(selected());
    } catch (err) {
      ctx.snackbar(`Error: ${err.message}`);
    }
  }

  async function save() {
    if (!ctx.requireConnection()) return;
    const i = selected();
    try {
      const saved = await io.writeSlot(i, thumb.value);
      if (!saved) return;
      apply(i, saved.finalVol);
      ctx.snackbar(saved.message);
    } catch (err) {
      ctx.snackbar(`Error: ${err.message}`);
    }
  }

  function useProfile(volumes, text) {
    const { preview, message } = applyDialProfile({
      state, profile: volumes, slotIdx: selected(), storage: ctx.storage, log: ctx.log, text,
      apply: (i, volMl) => applyDialVolume(state, i, volMl)
    });
    if (preview === null) {
      showSlot();
      ctx.emit('dial');
    } else {
      setSlider(preview);
    }
    setTimeout(() => renderProfiles(preview)); // a toggle button flips its own "selected" after the click handler
    ctx.snackbar(message);
  }

  ctx.on('value', (value) => {
    if (value.type !== 'cup-volume') return;
    const i = io.valueSlot(value.volMl, selected());
    if (i === null) return;
    apply(i, value.volMl);
    ctx.snackbar(`Dial volume read: ${value.volMl} ml`);
  });
  ctx.on('dial', () => {
    renderOptions();
    if (sizeOf(selected()) !== shownSize) showSlot(); // keep an unsaved slider value otherwise
    else renderProfiles();
  });
  ctx.on('connection', () => renderProfiles());

  renderOptions();
  showSlot();

  return card('Dial cup sizes',
    h('p', {}, 'Read or overwrite the volumes stored in the machine for physical dial presses.'),
    h('m3e-form-field', {}, h('label', { slot: 'label', for: 'dialTarget' }, 'Rotary dial target'), select),
    h('div', { class: 'maint-head' }, h('span', {}, 'Programmed dial volume'), output),
    slider,
    hint,
    h('div', { class: 'maint-actions' }, button('Read from machine', read), button('Save to dial', save, 'filled')),
    h('h3', {}, 'Quick cup size calibration profiles'),
    h('div', { class: 'maint-actions' }, ...profiles.map((p) => p.element)),
    h('p', { class: 'maint-hint' }, 'Known values for the selected dial slot. Tap to load, or Read/Save to match.'));
}

function descaleCard(ctx) {
  const { state } = ctx;
  const phase = h('span', { class: 'maint-badge' });
  const prep = h('p', { class: 'maint-hint descale-prep', role: 'status' },
    'Checks slider state, capsule bin, water hardness interval, and clears pending scheduled brews.');
  const slider = h('li');
  const brewLed = h('li');
  const maintLed = h('li');
  const bevDial = h('dd');
  const tempDial = h('dd');
  const outlet = h('dd');
  const tankLabel = h('span');
  const tank = h('m3e-linear-progress-indicator', { 'aria-label': 'Water tank level', max: '100' });
  const title = h('h3', { class: 'descale-title' });
  const bleTag = h('p', { class: 'maint-hint' });
  const todo = h('dd');
  const expected = h('dd');
  const steps = CHECKLIST.map(([name, text], i) =>
    h('button', { type: 'button', class: 'descale-step', onclick: () => change(() => goToDescaleStep(state, i + 1)) },
      h('span', { class: 'descale-num' }, String(i + 1)),
      h('span', {}, h('strong', {}, name), h('span', {}, text))));

  function render() {
    const view = descaleView(state);
    phase.textContent = view.phase;
    slider.textContent = `Slider: ${state.sliderOpen ? 'OPEN' : 'CLOSED'}`;
    slider.className = state.sliderOpen ? 'vis-led-warn' : 'vis-led-on';
    brewLed.textContent = view.brewLed;
    brewLed.className = view.brewClass;
    maintLed.textContent = view.maintLed;
    maintLed.className = view.maintClass;
    bevDial.textContent = plain(view.bevDial);
    bevDial.className = view.bevBlink ? 'vis-dial-blink' : '';
    tempDial.textContent = view.tempDial;
    outlet.textContent = plain(view.outlet);
    tankLabel.textContent = view.tankLabel;
    tank.setAttribute('value', view.tankPct);
    tank.className = view.tankClass;
    title.textContent = view.title;
    bleTag.textContent = view.bleTag;
    todo.textContent = view.todo;
    expected.textContent = view.expect;
    steps.forEach((step, i) => {
      const active = !state.descaleDone && i + 1 === state.descaleStep;
      step.toggleAttribute('data-done', state.descaleDone || i + 1 < state.descaleStep);
      if (active) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
    });
  }

  function change(update) {
    update();
    render();
  }

  async function prepare() {
    change(() => goToDescaleStep(state, 1));
    if (!state.isConnected) {
      prep.textContent = descaleOfflineText(state.waterHardnessLevel);
      ctx.snackbar('Checklist reset to Step 1 (Connect BLE for live tracking)');
      return;
    }
    try {
      await prepareDescale({ log: ctx.log, sleep: ctx.sleep, read: ctx.read, write: ctx.write, onValue: ctx.handleValue });
      prep.textContent = descaleReadyText(state);
      ctx.snackbar('Machine checked & timers cleared via BLE!');
    } catch (err) {
      ctx.log(`Pre-descale prep note: ${err.message}`, 'warn');
      ctx.snackbar(`Prep check note: ${err.message}`);
    }
  }

  ctx.on('value', (value) => {
    if (value.type === 'status') {
      const message = syncDescaleStep(state, value.prevState, value.stateCode, value.waterTankEmpty, value.descalingNeeded);
      if (message) ctx.snackbar(message);
    } else if (value.type !== 'slider') {
      return;
    }
    render();
  });
  render();

  const dial = (name, value) => h('div', {}, h('dt', {}, name), value);
  const table = (head, rows) => h('table', {},
    h('thead', {}, h('tr', {}, ...head.map((text) => h('th', { scope: 'col' }, text)))),
    h('tbody', {}, ...rows.map((row) => h('tr', {}, ...row.map((text) => h('td', {}, text))))));

  return card('Descaling guide',
    h('div', { class: 'maint-head' }, h('span', {}, 'Progress'), phase),
    h('p', {}, 'Hardware firmware requires the physical 6s dial handshake to arm the acid pump (BLE cannot trigger Descaling remotely for safety). Notpresso prepares the machine via BLE and auto-tracks every phase live from 06aa3a12.'),
    button('Prepare machine', prepare, 'filled'),
    prep,
    h('div', { class: 'descale-stage' },
      h('ul', { class: 'descale-leds' }, slider, brewLed, maintLed),
      h('dl', { class: 'descale-dials' },
        dial('Beverage dial', bevDial),
        dial('Temp dial', tempDial),
        dial('Outlet / tray', outlet),
        dial('Water tank', h('dd', {}, tankLabel, tank))),
      title,
      bleTag,
      h('dl', { class: 'descale-expect' }, h('dt', {}, 'What to do'), todo, h('dt', {}, 'What to expect'), expected)),
    h('h3', {}, 'Quick dial handshake (step 4)'),
    h('ul', { class: 'descale-handshake' }, ...HANDSHAKE.map(([name, text]) => h('li', {}, h('strong', {}, name), text))),
    h('h3', {}, 'Checklist'),
    h('ol', { class: 'descale-steps' }, ...steps.map((step) => h('li', {}, step))),
    h('div', { class: 'maint-actions' },
      button('Previous step', () => change(() => goToDescaleStep(state, state.descaleStep - 1))),
      button('Next step', () => change(() => nextDescaleStep(state)), 'filled'),
      button('Reset steps', () => change(() => goToDescaleStep(state, 1)), 'text')),
    h('m3e-button', { variant: 'outlined', onclick: () => ctx.emit('open-manual', { section: 'descaling', page: 19 }) }, 'Manual pages 19–20'),
    h('m3e-expansion-panel', {},
      h('span', { slot: 'header' }, 'LED and settings reference'),
      h('p', { class: 'maint-hint' }, 'Manual pp. 13, 18, 21'),
      table(['Machine LEDs', 'Meaning'], LED_REFERENCE),
      table(['Settings dial (hold Brew 6s)', 'Function / interval'], SETTINGS_REFERENCE)));
}

const emptyingCard = () => card('Emptying the System / Frost Protection',
  h('p', {}, 'Empties the internal water circuit, e.g. before frost or long storage.'),
  h('p', { class: 'maint-warning' },
    h('strong', {}, 'Steam may come out of outlet.'),
    h('strong', {}, 'The machine remains blocked for 10 minutes after emptying!')),
  h('ol', { class: 'maint-list' }, ...EMPTYING_STEPS.map((text) => h('li', {}, text))),
  h('p', { class: 'maint-hint' }, 'Manual p. 16, step 3 says "To factory reset, turn temperature dial up to maximum" under Emptying the System. That is a typo in the manual: this procedure empties the system, it does not factory reset.'));

export function mount(root, ctx) {
  const guide = descaleCard(ctx);
  guide.classList.add('descale-card');
  ctx.on('show-descale', () => guide.scrollIntoView({ block: 'start' })); // the LED banner's jump
  root.append(dialCard(ctx), guide, emptyingCard());
}
