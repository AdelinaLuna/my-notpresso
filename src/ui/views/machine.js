// Machine view: status, scheduled brew, capsule stock, auto-off and hardness, system rinse and fault history,
// plus what every tab shows: the LED banner and the emptying lockout. Mount contract: src/ui/context.js.
import {
  createMachineIo, clampCapsules, stepCapsules, stockDisplay, thresholdDisplay, pairingLabel, scheduleBadge, scheduleNotice
} from '../../core/machine.js';
import { createEmptyingLockout } from '../../core/lockout.js';
import { ledTelematics, rejectionBanner } from '../../core/telemetry.js';
import { WATER_HARDNESS_INFO } from '../../core/descale.js';
import { h } from '../dom.js';

const DRINKS = [[1, 'Espresso'], [2, 'Lungo'], [5, 'Americano'], [0, 'Ristretto'], [4, 'Hot Water'], [7, 'Current custom recipe']];
const DELAYS = [[60, 'In 1 min'], [300, 'In 5 min'], [900, 'In 15 min'], [1800, 'In 30 min'], [3600, 'In 1 hour'], [7200, 'In 2 hours']];
const STANDBY = [[540, '9 minutes (default)'], [1800, '30 minutes'], [7200, '2 hours'], [28800, '8 hours']];
const HARDNESS = ['Very soft', 'Soft', 'Medium', 'Hard (default)', 'Very hard'].map((name, level) => [level, `${level}: ${name}`]);
const SLOTS = Array.from({ length: 10 }, (_, slot) => [slot, slot ? `Slot ${slot}` : 'Slot 0 (latest)']);

const button = (label, onclick, variant = 'outlined', attrs = {}) =>
  h('m3e-button', { variant, onclick, ...attrs }, label);
const actions = (...buttons) => h('div', { class: 'machine-actions' }, ...buttons);
const badge = (name, text) => h('span', { class: `machine-badge ${name}` }, text);
const card = (title, aside, ...children) =>
  h('m3e-card', { variant: 'outlined' },
    h('div', { slot: 'content', class: 'machine-card' },
      h('div', { class: 'machine-head' }, h('h2', {}, title), aside), ...children));

function select(id, label, options, initial) {
  const element = h('m3e-select', { id },
    ...options.map(([value, text]) => h('m3e-option', { value: String(value), selected: value === initial }, text)));
  return {
    field: h('m3e-form-field', { variant: 'outlined', 'hide-subscript': 'always' }, h('label', { slot: 'label', for: id }, label), element),
    element,
    get value() { return Number(element.value ?? initial); }, // unset until the component upgrades
    set value(value) { element.value = String(value); }
  };
}

function statusCard(ctx) {
  const { state } = ctx;
  const fields = {};
  const entry = (name, label) => h('div', {}, h('dt', {}, label), (fields[name] = h('dd', { 'data-field': name }, '--')));
  const set = (name, text) => { fields[name].textContent = text; };
  const element = card('Status', null, h('dl', { class: 'machine-fields' },
    entry('machine', 'Machine'), entry('slider', 'Slider'), entry('pairing', 'Auth / stock'),
    entry('descale', 'Descale alert'), entry('serial', 'Serial'), entry('firmware', 'Firmware')));

  ctx.on('value', (value) => {
    if (value.type === 'status') {
      set('machine', value.label);
      if (value.hasSlider) set('slider', state.sliderOpen ? 'Open' : 'Closed');
      set('descale', value.descalingNeeded ? 'Descale Needed!' : 'OK');
      set('pairing', pairingLabel(value.pairingState, state.capsuleStock));
    } else if (value.type === 'slider') {
      set('slider', value.open ? 'Open' : 'Closed');
    } else if (value.type === 'auth-type') {
      set('pairing', pairingLabel(value.code));
    } else if (value.type === 'serial') {
      set('serial', state.serialNumber);
    } else if (value.type === 'machine-info') {
      set('firmware', state.firmwareVersion);
    }
  });
  // Live values only; serial, firmware and the descale alert stay readable after a disconnect.
  ctx.on('connection', () => {
    if (!state.isConnected) for (const name of ['machine', 'slider', 'pairing']) set(name, '--');
  });

  const showStock = () => { if (state.pairingKeyStateByte === 2) set('pairing', pairingLabel(2, state.capsuleStock)); };
  return { element, showStock };
}

function scheduleCard(ctx, io) {
  const timer = badge('schedule-badge', 'Idle');
  const set = (text) => { timer.textContent = text; };
  const drink = select('scheduleDrink', 'Drink', DRINKS, 1);
  const delay = select('scheduleDelay', 'When', DELAYS, 900);
  async function schedule() {
    const text = await io.schedule(drink.value, delay.value);
    if (text) set(text);
  }

  ctx.on('value', (value) => {
    if (value.type !== 'status' && value.type !== 'schedule') return;
    set(scheduleBadge(timer.textContent, value));
    const notice = scheduleNotice(value);
    if (notice) ctx.snackbar(notice);
  });
  ctx.on('stopped', () => set('Idle'));

  return card('Scheduled brew', timer,
    h('p', { class: 'machine-hint' }, 'Runs on the machine\'s own countdown, even if your phone disconnects. Uses the temperature last picked on Brew.'),
    h('div', { class: 'machine-row' }, drink.field, delay.field),
    actions(button('Set timer', schedule, 'filled'), button('Read timer', io.readSchedule), button('Cancel timer', () => ctx.brew.stop(), 'text')));
}

function stockCard(ctx, io, showPairingStock) {
  const { state } = ctx;
  const level = badge('stock-badge', 'Not synced');
  const gauge = h('m3e-linear-progress-indicator', { class: 'stock-gauge', max: '100', value: '0', 'aria-hidden': 'true' });
  const counter = h('strong', { class: 'stock-counter' }, '--');
  const thresholdValue = h('strong', { class: 'threshold-value' }, '--');
  const thresholdBadge = badge('threshold-badge', '--');
  const number = (id, attrs) => h('input', { id, type: 'number', min: '0', max: '1000', step: '1', inputmode: 'numeric', ...attrs });
  const count = number('stockCount', { placeholder: 'Off' });
  const limit = number('stockThreshold', { value: '10' });
  const field = (input, label) => h('m3e-form-field', { variant: 'outlined', 'hide-subscript': 'always' },
    h('label', { slot: 'label', for: input.id }, label), input);
  const sync = (input, value, force) => {
    if (force || document.activeElement !== input) input.value = value === null ? '' : String(value);
  };

  function renderStock(syncInput) {
    const view = stockDisplay(state);
    counter.textContent = view.counter;
    level.textContent = view.badge;
    level.dataset.level = gauge.dataset.level = view.level;
    gauge.setAttribute('value', view.pct);
    sync(count, state.capsuleStock, syncInput);
  }

  function renderThreshold(syncInput) {
    const view = thresholdDisplay(state.capsuleStockThreshold);
    thresholdValue.textContent = view.value;
    thresholdBadge.textContent = view.badge;
    sync(limit, state.capsuleStockThreshold, syncInput);
    if (state.capsuleStock !== null) {
      renderStock(false);
      showPairingStock();
    }
  }

  function stockChanged(syncInput) {
    renderStock(syncInput);
    showPairingStock();
  }

  async function save() {
    if (!io.connected()) return;
    const typed = clampCapsules(count.value, 0);
    count.value = typed;
    if (!await io.writeStock(typed)) return;
    stockChanged(false);
    ctx.emit('stock');
  }
  async function disable() {
    if (!await io.disableStock()) return;
    stockChanged(true);
    ctx.emit('stock');
  }
  async function saveThreshold() {
    if (!await io.writeThreshold(clampCapsules(limit.value, 10))) return;
    renderThreshold(true);
    ctx.emit('stock');
  }
  const step = (delta) => button(delta > 0 ? `+${delta}` : `−${-delta}`,
    () => { count.value = stepCapsules(count.value, state.capsuleStock, delta); }, 'tonal',
    { 'aria-label': `${delta > 0 ? 'Add' : 'Remove'} ${Math.abs(delta)} capsules` });

  ctx.on('value', (value) => {
    if (value.type === 'status' && value.schedActive !== null) renderStock(false); // only long statuses carry the stock
    else if (value.type === 'stock') stockChanged(true);
    else if (value.type === 'threshold') renderThreshold(true);
  });

  return card('Capsule stock', level,
    gauge,
    h('p', {}, 'Remaining capsules: ', counter),
    h('div', { class: 'machine-row' }, field(count, 'Capsules'), actions(step(-10), step(10), step(50))),
    actions(button('Read stock', io.readStock), button('Save stock', save, 'filled'), button('Turn off tracking', disable, 'text')),
    h('div', { class: 'machine-head' }, h('p', {}, 'Low-stock alert at: ', thresholdValue), thresholdBadge),
    field(limit, 'Alert threshold'),
    actions(button('Read alert', io.readThreshold), button('Save alert', saveThreshold, 'filled')),
    h('p', { class: 'machine-hint' }, 'The machine counts down each capsule brew and lights the front Nespresso indicator at the threshold or 0.'));
}

function settingsCard(ctx, io) {
  const standby = select('standbyDelay', 'Auto-off after', STANDBY, 540);
  const hardness = select('waterHardness', 'Water hardness', HARDNESS, 3);
  const scale = h('p', { class: 'machine-hint' });
  const describe = () => {
    const info = WATER_HARDNESS_INFO[hardness.value];
    scale.textContent = `${info.label}: descale every ${info.cups} cups.`;
  };
  hardness.element.addEventListener('change', describe);

  ctx.on('value', (value) => {
    if (value.type !== 'user-settings') return;
    if (STANDBY.some(([seconds]) => seconds === value.standbySec)) standby.value = value.standbySec;
    if (WATER_HARDNESS_INFO[value.hardness]) hardness.value = value.hardness;
    describe();
  });
  describe();

  return card('Auto-off and water hardness', null,
    standby.field,
    actions(button('Set auto-off', () => io.writeStandby(standby.value), 'filled')),
    hardness.field,
    scale,
    actions(button('Set hardness', () => io.writeHardness(hardness.value), 'filled'), button('Read settings', io.readUserSettings)),
    h('p', { class: 'machine-hint' }, 'Heavy Americano or Hot Water use triggers descaling earlier (manual pp. 15, 18).'));
}

function rinseCard(ctx) {
  const status = badge('rinse-badge', '');
  const detail = h('p', { class: 'machine-hint', role: 'status' });
  const start = button('Start rinse', () => ctx.brew.startRinse(), 'filled');
  const stop = button('Stop rinse', () => ctx.brew.stopRinse(), 'filled', { class: 'danger' });
  const render = () => {
    const rinse = ctx.brew.rinse;
    status.textContent = rinse.badge;
    detail.textContent = rinse.detail;
    start.toggleAttribute('disabled', rinse.running);
    stop.toggleAttribute('disabled', !rinse.running);
  };
  ctx.on('rinse', render);
  render();

  return card('5-shot system rinse', status,
    h('p', {}, 'For first use or after a break (manual pp. 7, 10): three Lungo, then two Hot Water.'),
    h('ol', { class: 'machine-list' },
      h('li', {}, 'Fill the tank with fresh potable water.'),
      h('li', {}, 'Close the slider with no capsule inside.'),
      h('li', {}, 'Place a container of at least 650 ml under the outlet.'),
      h('li', {}, 'Empty the drip tray when complete.')),
    actions(start, stop),
    detail);
}

function faultCard(ctx, io) {
  const record = h('strong', { class: 'fault-record' }, '--');
  const slot = select('faultSlot', 'Fault history slot', SLOTS, 0);
  ctx.on('value', (value) => {
    if (value.type === 'error-record' && value.record) record.textContent = value.record.summary;
  });
  return card('Fault history', null,
    slot.field,
    actions(button('Read fault slot', () => io.readErrorSlot(slot.value))),
    h('p', {}, 'Record: ', record));
}

export function mount(root, ctx) {
  const io = createMachineIo({
    state: ctx.state, log: ctx.log, sleep: ctx.sleep, read: ctx.read, write: ctx.write, toast: ctx.snackbar, onValue: ctx.handleValue,
    start: ctx.brew.start
  });
  const status = statusCard(ctx);
  root.append(status.element, scheduleCard(ctx, io), stockCard(ctx, io, status.showStock), settingsCard(ctx, io), rinseCard(ctx), faultCard(ctx, io));
}

/** The LED banner above every tab, and the lockout line in the app bar (markup in index.html). */
export function mountAlerts(appBar, main, ctx) {
  const { state } = ctx;
  const title = h('strong', { class: 'led-title' });
  const desc = h('span', { class: 'led-desc' });
  const guide = button('Descale guide', () => {
    ctx.showTab('machine');
    ctx.emit('show-descale');
  }, 'tonal', { hidden: true });
  const banner = h('div', { id: 'ledBanner', hidden: true },
    h('span', { class: 'led-dot', 'aria-hidden': 'true' }), h('p', {}, title, desc), guide);
  main.prepend(banner);

  function show(info) {
    banner.dataset.level = info.level;
    banner.toggleAttribute('data-blink', info.blink);
    title.textContent = info.title;
    desc.textContent = info.desc;
    banner.hidden = false;
  }
  function refresh() {
    const info = ledTelematics(state, ctx.log);
    guide.hidden = !info.showDescale;
    show(info);
  }

  const box = appBar.querySelector('#lockout');
  const lockout = createEmptyingLockout({
    state,
    storage: ctx.storage,
    log: ctx.log,
    announce: (text) => { appBar.querySelector('#lockoutAnnounce').textContent = text; },
    onChange: (countdown) => {
      box.hidden = countdown === null;
      if (countdown !== null) box.querySelector('.lockout-time').textContent = countdown;
      else if (state.isConnected) refresh();
    }
  });

  ctx.on('value', (value) => {
    if (value.emptyingFinished) lockout.start();
    if (value.type === 'status' || value.type === 'slider') refresh();
  });
  ctx.on('rejected', (reason) => show(rejectionBanner(reason)));
  ctx.on('connection', () => { if (!state.isConnected) banner.hidden = true; });
  lockout.restore();
}
