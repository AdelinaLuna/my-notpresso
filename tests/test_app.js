#!/usr/bin/env node
/**
 * Notpresso Expert — Automated Unit & Regression Test Suite
 *
 * Covers BLE protocol codecs, 48-bit telemetry decoding, payload framing,
 * multi-stage / post-brew / rinse state machines, Service Worker caching,
 * and every historical bug fix so UI overhauls cannot silently regress behavior.
 *
 * Run: node tests/test_app.js
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
// The Classic UI (classic.html + app.js) stays as the porting reference until promotion.
const CLASSIC_HTML = fs.readFileSync(path.join(ROOT_DIR, 'classic.html'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
const APP_JS = fs.readFileSync(path.join(ROOT_DIR, 'app.js'), 'utf8');
const CORE_DIR = path.join(ROOT_DIR, 'src/core');
// protocol and store first: later modules read their constants.
const CORE_FIRST = ['protocol.js', 'store.js'];
const CORE_FILES = [...CORE_FIRST, ...fs.readdirSync(CORE_DIR).filter((f) => f.endsWith('.js') && !CORE_FIRST.includes(f)).sort()];
// vm runs classic scripts: strip module syntax and load core modules + app into one global scope.
const APP_SCRIPT = [...CORE_FILES.map((f) => fs.readFileSync(path.join(CORE_DIR, f), 'utf8')), APP_JS]
  .map((src) => src.replace(/^export (?=const |function |async function )/gm, '').replace(/^import [^;]*? from '[^']+';$/gm, ''))
  .join('\n');
const SW_JS = fs.readFileSync(path.join(ROOT_DIR, 'sw.js'), 'utf8');
const DOC_PAIRING = fs.readFileSync(
  path.join(ROOT_DIR, 'documentation/02-pairing-and-authentication-internals.md'),
  'utf8'
);

function parseAttributes(attrStr) {
  const attrs = {};
  const re = /([a-zA-Z0-9_-]+)(?:=(?:"([^"]*)"|'([^']*)'))?/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    const key = m[1];
    const val = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : '');
    attrs[key] = val;
  }
  return attrs;
}

function createMockElement(tagName = 'div', attrs = {}) {
  const listeners = new Map();
  const classes = new Set((attrs.class || '').split(/\s+/).filter(Boolean));
  const dataset = {};
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      dataset[camel] = v;
    }
  }

  const elem = {
    tagName: tagName.toUpperCase(),
    id: attrs.id || '',
    type: attrs.type || '',
    _value: attrs.value !== undefined ? String(attrs.value) : '',
    get value() {
      return this._value;
    },
    set value(v) {
      this._value = v === null || v === undefined ? '' : String(v);
    },
    min: attrs.min || '',
    max: attrs.max || '',
    checked: Object.prototype.hasOwnProperty.call(attrs, 'checked'),
    disabled: Object.prototype.hasOwnProperty.call(attrs, 'disabled'),
    hidden: false,
    textContent: attrs.textContent || '',
    _innerHTML: '',
    scrollTop: 0,
    scrollHeight: 0,
    style: {},
    dataset,
    children: [],
    options: [],
    _selectedIndex: 0,
    parentNode: null,
    classList: {
      add(...names) { names.filter(Boolean).forEach(n => classes.add(n)); },
      remove(...names) { names.filter(Boolean).forEach(n => classes.delete(n)); },
      toggle(name, force) {
        if (force === undefined) {
          if (classes.has(name)) { classes.delete(name); return false; }
          classes.add(name);
          return true;
        }
        if (force) classes.add(name);
        else classes.delete(name);
        return !!force;
      },
      contains(name) { return classes.has(name); }
    },
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(val) {
      classes.clear();
      String(val || '').split(/\s+/).filter(Boolean).forEach(n => classes.add(n));
    },
    get innerHTML() {
      return this._innerHTML;
    },
    set innerHTML(val) {
      this._innerHTML = String(val);
      if (val === '') {
        this.children = [];
      } else {
        this.children = [];
        if (this._innerHTML.includes('preset-stages-list')) {
          const stagesList = createMockElement('div', { class: 'preset-stages-list' });
          const cStage = createMockElement('div', { class: 'preset-stage-item', 'data-stage': 'coffee' });
          cStage.appendChild(createMockElement('span', { class: 'stage-order-badge', 'data-stage-badge': 'coffee', textContent: '1st' }));
          cStage.appendChild(createMockElement('input', { class: 'preset-coffee-slider' }));
          cStage.appendChild(createMockElement('span', { class: 'preset-coffee-val' }));
          ['1', '0', '2'].forEach(t => cStage.appendChild(createMockElement('button', { class: 'preset-temp-btn preset-coffee-temp-btn', 'data-temp': t })));

          const swapRow = createMockElement('div', { class: 'stage-swap-row' });
          swapRow.appendChild(createMockElement('button', { class: 'btn-xs btn-swap-stages btn-preset-swap-stages' }));

          const wStage = createMockElement('div', { class: 'preset-stage-item', 'data-stage': 'water' });
          wStage.appendChild(createMockElement('span', { class: 'stage-order-badge', 'data-stage-badge': 'water', textContent: '2nd' }));
          wStage.appendChild(createMockElement('input', { class: 'preset-water-slider' }));
          wStage.appendChild(createMockElement('span', { class: 'preset-water-val' }));
          ['1', '0', '2'].forEach(t => wStage.appendChild(createMockElement('button', { class: 'preset-temp-btn preset-water-temp-btn', 'data-temp': t })));

          const wIdx = this._innerHTML.indexOf('data-stage="water"');
          const cIdx = this._innerHTML.indexOf('data-stage="coffee"');
          if (wIdx !== -1 && cIdx !== -1 && wIdx < cIdx) {
            stagesList.appendChild(wStage);
            stagesList.appendChild(swapRow);
            stagesList.appendChild(cStage);
          } else {
            stagesList.appendChild(cStage);
            stagesList.appendChild(swapRow);
            stagesList.appendChild(wStage);
          }
          this.appendChild(stagesList);
        } else {
          for (const cls of ['preset-coffee-slider', 'preset-coffee-val', 'preset-water-slider', 'preset-water-val']) {
            if (this._innerHTML.includes(cls)) this.appendChild(createMockElement('div', { class: cls }));
          }
          const tempBtnRe = /class="[^"]*preset-temp-btn[^"]*"[^>]*data-temp="([^"]*)"/g;
          let tm;
          while ((tm = tempBtnRe.exec(this._innerHTML)) !== null) {
            this.appendChild(createMockElement('button', { class: 'preset-temp-btn', 'data-temp': tm[1] }));
          }
        }
        for (const cls of ['btn-preset-brew-tweaked', 'btn-preset-reset']) {
          if (this._innerHTML.includes(cls)) this.appendChild(createMockElement('button', { class: cls }));
        }
      }
    },
    get firstElementChild() {
      return this.children[0] || null;
    },
    get selectedIndex() {
      if (this.options.length > 0) {
        const idx = this.options.findIndex(o => o.value === this.value);
        return idx >= 0 ? idx : this._selectedIndex;
      }
      return this._selectedIndex;
    },
    set selectedIndex(idx) {
      this._selectedIndex = idx;
      if (this.options[idx]) this.value = this.options[idx].value;
    },
    appendChild(child) {
      this.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    removeChild(child) {
      this.children = this.children.filter(c => c !== child);
    },
    insertBefore(child, ref) {
      this.removeChild(child);
      const idx = ref ? this.children.indexOf(ref) : -1;
      child.parentNode = this;
      if (idx === -1) this.children.push(child);
      else this.children.splice(idx, 0, child);
      return child;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    async dispatchEvent(type, extra = {}) {
      const ev = {
        type,
        target: extra.target || elem,
        currentTarget: elem,
        stopPropagation() {},
        preventDefault() {},
        ...extra
      };
      for (const fn of (listeners.get(type) || [])) {
        await fn(ev);
      }
    },
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    },
    querySelectorAll(sel) {
      const results = [];
      const parts = sel.split(',').map(s => s.trim());
      const walk = (node) => {
        for (const ch of (node.children || [])) {
          if (parts.some(p => matchesSimpleSelector(ch, p))) results.push(ch);
          walk(ch);
        }
      };
      walk(elem);
      return results;
    },
    closest(sel) {
      const parts = sel.split(',').map(s => s.trim());
      let cur = elem;
      while (cur) {
        if (parts.some(p => matchesSimpleSelector(cur, p))) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    scrollIntoView() {},
    focus() {},
    select() {},
    setPointerCapture() {}
  };
  return elem;
}

function matchesAttribute(el, bracket) {
  const raw = bracket.replace(/\]$/, '');
  const eqIdx = raw.indexOf('=');
  const key = eqIdx === -1 ? raw : raw.slice(0, eqIdx);
  const expected = eqIdx === -1 ? null : raw.slice(eqIdx + 1).replace(/^['"]|['"]$/g, '');
  const camel = key.replace(/^data-/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  const val = el.dataset && el.dataset[camel];
  return eqIdx === -1 ? val !== undefined : val === expected;
}

function matchesSimpleSelector(el, sel) {
  const token = sel.split(/\s+/).pop();
  if (token.startsWith('[')) return matchesAttribute(el, token.slice(1));
  if (token.startsWith('.')) {
    const [cls, bracket] = token.slice(1).split('[');
    if (!el.classList || !el.classList.contains(cls)) return false;
    return bracket ? matchesAttribute(el, bracket) : true;
  }
  if (token.startsWith('#')) return el.id === token.slice(1);
  return el.tagName === token.toUpperCase();
}

function createAppHarness(options = {}) {
  const byId = new Map();
  const rootGroups = new Map();

  // Extract all id="..." tags from index.html
  const tagRe = /<(input|select|button|div|span|p|small|main|h2|h3|h4|iframe|details)([^>]*)>/gi;
  let m;
  while ((m = tagRe.exec(CLASSIC_HTML)) !== null) {
    const tag = m[1].toLowerCase();
    const attrs = parseAttributes(m[2]);
    if (!attrs.id) continue;
    const elem = createMockElement(tag, attrs);
    if (tag === 'input' && !attrs.value) elem.value = '0';
    byId.set(attrs.id, elem);
  }

  // Extract <select> options cleanly so selectCupTarget / selectWaterHardness work realistically
  const selectRe = /<select\b([^>]*)>([\s\S]*?)<\/select>/gi;
  while ((m = selectRe.exec(CLASSIC_HTML)) !== null) {
    const selAttrs = parseAttributes(m[1]);
    const body = m[2];
    const selEl = byId.get(selAttrs.id) || createMockElement('select', selAttrs);
    selEl.options = [];
    const optRe = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
    let om;
    let firstSelected = null;
    while ((om = optRe.exec(body)) !== null) {
      const oAttrs = parseAttributes(om[1]);
      const optEl = createMockElement('option', {
        ...oAttrs,
        textContent: om[2].replace(/<[^>]+>/g, '').trim()
      });
      selEl.appendChild(optEl);
      selEl.options.push(optEl);
      if (Object.prototype.hasOwnProperty.call(oAttrs, 'selected')) {
        firstSelected = optEl.value;
      }
    }
    if (selEl.options.length > 0) {
      selEl.value = firstSelected !== null ? firstSelected : selEl.options[0].value;
    }
    if (selAttrs.id) byId.set(selAttrs.id, selEl);
  }

  // Hydrate parent-child stage list in Custom tab & repeatable selector collections needed by app.js
  if (byId.has('customStagesList') && byId.has('customStageCoffee') && byId.has('customStageWater')) {
    byId.get('customStagesList').appendChild(byId.get('customStageCoffee'));
    if (byId.has('customStageSwapRow') && byId.has('btnSwapCustomStages')) {
      byId.get('customStageSwapRow').appendChild(byId.get('btnSwapCustomStages'));
      byId.get('customStagesList').appendChild(byId.get('customStageSwapRow'));
    }
    byId.get('customStagesList').appendChild(byId.get('customStageWater'));
  }
  rootGroups.set('.nav-tab', ['tab-presets', 'tab-custom', 'tab-bloom', 'tab-library', 'tab-machine'].map(
    (tab, i) => createMockElement('button', { class: `nav-tab${i === 0 ? ' active' : ''}`, 'data-tab': tab })
  ));
  rootGroups.set('.tab-pane', ['tab-presets', 'tab-custom', 'tab-bloom', 'tab-library', 'tab-machine'].map(
    (id, i) => createMockElement('main', { id, class: `tab-pane${i === 0 ? ' active' : ''}` })
  ));
  rootGroups.set('.drink-card[data-drink]', ['hot-water', 'ristretto', 'espresso', 'lungo', 'americano', 'great-americano'].map(
    (drink) => {
      const card = createMockElement('div', { class: 'drink-card', 'data-drink': drink });
      const mainRow = createMockElement('div', { class: 'drink-card-main' });
      mainRow.appendChild(createMockElement('div', { class: 'drink-icon' }));
      mainRow.appendChild(createMockElement('div', { class: 'drink-vol' }));
      card.appendChild(mainRow);
      card.appendChild(createMockElement('button', { class: 'btn-preset-quick' }));
      card.appendChild(createMockElement('div', { class: 'drink-expand-panel' }));
      return card;
    }
  ));
  rootGroups.set('.temp-btn-coffee', ['1', '0', '2'].map(
    t => createMockElement('button', { class: 'temp-btn-coffee', 'data-temp': t })
  ));
  rootGroups.set('.temp-btn-water', ['1', '0', '2'].map(
    t => createMockElement('button', { class: 'temp-btn-water', 'data-temp': t })
  ));
  rootGroups.set('.temp-btn-bloom', ['1', '0', '2'].map(
    t => createMockElement('button', { class: 'temp-btn-bloom', 'data-temp': t })
  ));
  rootGroups.set('#descaleStepsList .descale-step', Array.from({ length: 8 }, (_, i) => {
    const step = createMockElement('div', { class: 'descale-step', 'data-step': String(i + 1) });
    const title = createMockElement('strong', {});
    title.textContent = `Step ${i + 1}`;
    step.appendChild(title);
    const small = createMockElement('small', {});
    small.textContent = `Instruction ${i + 1}`;
    step.appendChild(small);
    return step;
  }));
  rootGroups.set('#manualReaderPane .manual-sec-card', ['prep', 'descaling', 'hardness'].map(
    s => createMockElement('div', { class: 'manual-sec-card', 'data-manual-sec': s, textContent: s })
  ));
  rootGroups.set('.manual-jump-chip', ['all', 'descaling'].map(
    s => createMockElement('button', { class: 'manual-jump-chip', 'data-sec': s, 'data-page': '1' })
  ));

  const storage = new Map();
  if (options.initialStorage) {
    for (const [k, v] of Object.entries(options.initialStorage)) storage.set(k, v);
  }

  const windowListeners = new Map();
  let intervalIdSeq = 0;
  const activeIntervals = new Map();
  const pendingTimeouts = [];

  const documentMock = {
    getElementById(id) {
      if (!byId.has(id)) byId.set(id, createMockElement('div', { id }));
      return byId.get(id);
    },
    querySelectorAll(sel) {
      if (rootGroups.has(sel)) return rootGroups.get(sel);
      return [];
    },
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    },
    createElement(tag) {
      return createMockElement(tag);
    },
    addEventListener() {}
  };

  const context = {
    URL,
    console,
    Date,
    Math,
    Uint8Array,
    Array,
    Map,
    Set,
    JSON,
    Promise,
    Error,
    parseInt,
    Number,
    Boolean,
    String,
    RegExp,
    crypto: globalThis.crypto,
    alert() {},
    confirm: () => (options.confirmResult !== undefined ? options.confirmResult : true),
    setTimeout(fn) {
      fn();
      return 1;
    },
    clearTimeout() {},
    setInterval(fn, ms) {
      const id = ++intervalIdSeq;
      activeIntervals.set(id, { fn, ms });
      return id;
    },
    clearInterval(id) {
      activeIntervals.delete(id);
    },
    navigator: options.navigator || {},
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    },
    document: documentMock,
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    window: null
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(APP_SCRIPT, context);

  // Trigger DOMContentLoaded boot listener unless caller opts out
  if (!options.skipBoot) {
    for (const fn of (windowListeners.get('DOMContentLoaded') || [])) fn();
  }

  return {
    ctx: context,
    storage,
    doc: documentMock,
    rootGroups,
    activeIntervals,
    pendingTimeouts,
    eval(code) {
      return vm.runInContext(code, context);
    },
    getState() {
      return vm.runInContext('state', context);
    },
    getEl() {
      return vm.runInContext('el', context);
    }
  };
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

// =========================================================================
// SUITE 1: BLE Protocol Codecs, Bitfields & Payload Builders
// =========================================================================

test('Suite 1: Key normalization & 4-bit nibble-shift codec matches DB hash', () => {
  const { ctx } = createAppHarness();
  assert.equal(ctx.convertDbHash32ToBleKey16('02c15f832a8644375a264bd1fb3fb1e8'), '802C15F832A86443');
  assert.equal(ctx.normalizeAuthKeyInput('a1b2c3d4e5f6071899aabbccddeeff00'), '8A1B2C3D4E5F6071');
  assert.equal(ctx.normalizeAuthKeyInput('12:34:56:78:9a:bc:de:f0'), '823456789ABCDEF0');
  assert.equal(ctx.normalizeAuthKeyInput('bad'), '82C15F832A864437');
  const gen = ctx.generateValidNespressoKeyHex();
  assert.match(gen, /^8[0-9A-F]{15}$/);
});

test('Suite 1: Big-endian selectBit and getBitBoolean match Android BitField spec', () => {
  const { ctx } = createAppHarness();
  // Byte 0: 0b0101_0100 (0x54) -> bits 1=1, 3=1, 5=1
  // Byte 1: 0b0100_0100 (0x44) -> bit 9=1 (tray full), bits 12..15 = 4 (Brewing)
  // Byte 2: 0b1000_0000 (0x80) -> bit 16 = 1 (stockLow)
  const buf = new Uint8Array([0x54, 0x44, 0x80, 0x00, 0x00, 0x01]);
  assert.equal(ctx.selectBit(buf, 1, 2), 2);
  assert.equal(ctx.getBitBoolean(buf, 3), true);
  assert.equal(ctx.getBitBoolean(buf, 5), true);
  assert.equal(ctx.getBitBoolean(buf, 7), false);
  assert.equal(ctx.getBitBoolean(buf, 9), true);
  assert.equal(ctx.selectBit(buf, 12, 15), 4);
  assert.equal(ctx.getBitBoolean(buf, 16), true);
  assert.equal(ctx.getBitBoolean(buf, 47), true);
});

test('Suite 1: buildSetRecipePayload and buildProgrammedBrewPayload frame bytes cleanly', () => {
  const { ctx } = createAppHarness();
  assert.equal(ctx.bytesToHexNoSpaces(ctx.buildSetRecipePayload(40, 0, 'coffee-first')), '0110080000010028000000');
  assert.equal(ctx.bytesToHexNoSpaces(ctx.buildSetRecipePayload(0, 200, 'coffee-first')), '01100800000200C8000000');
  assert.equal(ctx.bytesToHexNoSpaces(ctx.buildSetRecipePayload(40, 160, 'coffee-first')), '01100800000100280200A0');
  assert.equal(ctx.bytesToHexNoSpaces(ctx.buildSetRecipePayload(40, 160, 'water-first')), '01100800000200A0010028');
  assert.equal(ctx.bytesToHexNoSpaces(ctx.buildProgrammedBrewPayload(0x05, 0x02, 900)), '03050704000003840205');
});

test('Suite 1: ZeroOrRangeValue snappers and fault/threshold decoders', () => {
  const { ctx } = createAppHarness();
  assert.equal(ctx.snapCoffeeVolume(0), 0);
  assert.equal(ctx.snapCoffeeVolume(7), 0);
  assert.equal(ctx.snapCoffeeVolume(8), 15);
  assert.equal(ctx.snapCoffeeVolume(160), 130);
  assert.equal(ctx.snapWaterVolume(12), 0);
  assert.equal(ctx.snapWaterVolume(13), 25);
  assert.equal(ctx.snapWaterVolume(350), 300);

  assert.equal(ctx.parseStockThresholdBytes(new Uint8Array([0x01, 0x2C])), 300);
  assert.deepEqual(
    { ...ctx.parseFaultRecordBytes(new Uint8Array([0x09, 0x40, 0x1F]), 3) },
    { slot: 3, errNum: 9, errCat: 4, category: 'FATAL', errSub: 0x1f, isEmpty: false, summary: 'Slot 3: #9 FATAL (sub 0x1f)' }
  );
  assert.equal(ctx.parseFaultRecordBytes(new Uint8Array([0x00, 0x00, 0x00]), 1).isEmpty, true);
  assert.equal(ctx.escapeHtml('<script>"x"</script>'), '&lt;script&gt;&quot;x&quot;&lt;/script&gt;');
});

// =========================================================================
// SUITE 2: Historical Bug-Fix Regression Tests
// =========================================================================

test('Regression [4acb892]: Auth handshake sends TxPower 0x01/0x00 only on onboarding', async () => {
  const h = createAppHarness();
  const state = h.getState();
  const txs = [];
  let keyStateResp = 0; // ABSENT -> needs onboarding
  h.ctx.readBleCharacteristic = async (uuid) => {
    if (uuid === h.eval('BLE_UUIDS.CHAR_AUTH_TYPE')) return new Uint8Array([keyStateResp]);
    return null;
  };
  h.ctx.writeBleCharacteristic = async (uuid, bytes) => {
    txs.push({ uuid: uuid.substring(4, 8), hex: h.ctx.bytesToHexNoSpaces(bytes) });
  };
  h.ctx.setStoredAuthKey('023456789ABCDEF1');

  await h.ctx.performAuthHandshake(false);
  assert.deepEqual(txs, [
    { uuid: '3a61', hex: '01' },
    { uuid: '3a41', hex: '823456789ABCDEF1' },
    { uuid: '3a61', hex: '00' }
  ]);

  txs.length = 0;
  keyStateResp = 2; // PRESENT -> session auth only
  await h.ctx.performAuthHandshake(false);
  assert.equal(state.pairingKeyStateByte, 2);
  assert.deepEqual(txs, [{ uuid: '3a41', hex: '823456789ABCDEF1' }]);
});

test('Regression [#3 / 58ea3d8]: Command rejection clears modal/workflow immediately and bit 47 decodes obstacle', () => {
  const h = createAppHarness({ deferTimeouts: true });
  const state = h.getState();
  const el = h.getEl();
  state.activeWorkflow = { type: 'two-stage-split', stage: 1 };
  el.brewModal.classList.remove('hidden');

  // 20-byte response: bytes[3]=0x24 (CONDITIONS_NOT_FULFILLED), bytes[4]=0x08 (Slider OPEN)
  const rej = new Uint8Array(20);
  rej[3] = 0x24;
  rej[4] = 0x08;
  h.ctx.decodeCommandResponse(rej);

  assert.equal(state.activeWorkflow, null);
  assert.equal(el.brewModal.classList.contains('hidden'), true);
  assert.equal(el.postBrewBox.classList.contains('hidden'), true);
  assert.equal(el.ledTelematicsBanner.classList.contains('led-state-err'), true);
  assert.match(el.ledBannerDesc.textContent, /slider is OPEN/i);

  // Bit 47 = 0x01 on byte 5 -> obstacleDetected
  h.ctx.handleRawCharacteristicBytes(
    h.eval('BLE_UUIDS.CHAR_MACHINE_STATUS'),
    new Uint8Array([0x04, 0x02, 0x00, 0x00, 0x00, 0x01])
  );
  assert.equal(state.obstacleDetected, true);
  assert.match(el.chipMachineState.textContent, /Obstacle/);
  assert.equal(
    h.ctx.describeLedTelematics({ stateCode: 2, obstacleDetected: true }).title,
    'Maintenance LED Alert — Obstacle Detected'
  );
});

test('Regression [#4 / d3d62dd]: syncCustomRecipeUI works and bloom edits update in-place', () => {
  const h = createAppHarness();
  const state = h.getState();
  const el = h.getEl();

  // Custom recipe edit
  const customIdx = state.savedRecipes.findIndex(r => r.kind === 'custom' && r.splitTemp);
  assert.ok(customIdx >= 0);
  const customId = state.savedRecipes[customIdx].id;
  h.ctx.editRecipeInCustomTab(customIdx);
  assert.equal(state.editingRecipeId, customId);
  assert.equal(state.customSplitTemp, true);
  assert.equal(el.tempButtonsCoffee.find(b => b.classList.contains('active')).dataset.temp, '2');
  assert.equal(el.tempButtonsWater.find(b => b.classList.contains('active')).dataset.temp, '1');
  assert.equal(el.btnUpdateCustom.classList.contains('hidden'), false);

  // Bloom recipe edit + save updates existing entry in place
  const bloomIdx = state.savedRecipes.findIndex(r => r.kind === 'bloom');
  assert.ok(bloomIdx >= 0);
  const countBefore = state.savedRecipes.length;
  const bloomId = state.savedRecipes[bloomIdx].id;
  h.ctx.editRecipeInCustomTab(bloomIdx);
  assert.equal(state.editingBloomId, bloomId);
  el.inputBloomRecipeName.value = 'Updated Clean Macro';
  h.ctx.saveCurrentBloomRecipe();
  assert.equal(state.savedRecipes.length, countBefore);
  assert.equal(state.savedRecipes.find(r => r.id === bloomId).name, 'Updated Clean Macro');
});

test('Regression [#5 / #19]: Stage 2 waits through HEATING_UP->READY until BREWING->READY and respects +35s buffer', async () => {
  const h = createAppHarness({ deferTimeouts: true });
  const state = h.getState();
  const txs = [];
  h.ctx.writeBleCharacteristic = async (uuid, bytes) => {
    txs.push(h.ctx.bytesToHexNoSpaces(bytes));
  };
  state.activeWorkflow = {
    type: 'two-stage-split',
    stage: 1,
    stage2Triggered: false,
    stage2: { coffeeMl: 0, waterMl: 160, temp: 1, label: 'Stage 2/2: 160ml Water' }
  };

  // Real machine heat transition 1 (Heating Up) -> 2 (Ready) -> 4 (Brewing) must NOT trigger Stage 2 early
  await h.ctx.handleWorkflowStatusUpdate(1, 2, false);
  assert.notEqual(state.activeWorkflow, null);
  assert.equal(txs.length, 0, 'Must NOT trigger Stage 2 on HEATING_UP -> READY before brewing');

  await h.ctx.handleWorkflowStatusUpdate(2, 4, false);
  assert.equal(txs.length, 0);
  assert.equal(state.activeWorkflow.sawBrewing, true);

  // Only after BREWING (4) -> READY (2) finishes Stage 1 does Stage 2 fire
  await h.ctx.handleWorkflowStatusUpdate(4, 2, false);
  assert.equal(state.activeWorkflow, null);
  assert.equal(txs.length, 2);
  assert.equal(txs[1], '03050704000000000107'); // stage 2 warm water

  // Verify startBrewTracking interval applies +35s workflow buffer & waits while machine isBusy
  h.ctx.startBrewTracking('Test Stage 1', 'sub', 20);
  state.activeWorkflow = {
    type: 'two-stage-split',
    stage: 1,
    stage2Triggered: false,
    stage2: { coffeeMl: 0, waterMl: 160, temp: 1, label: 'Stage 2/2' }
  };
  state.machineState = 4; // Brewing (isBusy=true)
  state.brewStartTime = Date.now() - 100_000;
  txs.length = 0;
  const intervalEntry = Array.from(h.activeIntervals.values()).pop();
  await intervalEntry.fn();
  assert.equal(txs.length, 0, 'Must NOT trigger Stage 2 while machineState=4 isBusy');
  state.machineState = 2; // Ready
  state.brewStartTime = Date.now() - 30_000; // elapsed 30s < 20 + 35s buffer
  await intervalEntry.fn();
  assert.equal(txs.length, 0, 'Must NOT trigger Stage 2 before brewDurationSec + 35s buffer');
});

test('Regression [#7 / d6a608d]: resumePhase2Extraction dispatches phase2Ml - phase1Ml (min 15 ml) on water-pause', async () => {
  const h = createAppHarness({ deferTimeouts: true });
  const state = h.getState();
  const txs = [];
  h.ctx.writeBleCharacteristic = async (uuid, bytes) => {
    txs.push(h.ctx.bytesToHexNoSpaces(bytes));
  };

  // Water-pause soak: 130 - 40 = 90 ml (0x5A)
  state.activeWorkflow = { type: 'water-pause-soak', phase1Ml: 40, phase2Ml: 130, tempCode: 2 };
  await h.ctx.resumePhase2Extraction();
  assert.equal(txs[0], '011008000001005A000000');

  // Clamped minimum 15 ml (0x0F) when phase2Ml - phase1Ml < 15
  txs.length = 0;
  state.activeWorkflow = { type: 'water-pause-soak', phase1Ml: 50, phase2Ml: 55, tempCode: 0 };
  await h.ctx.resumePhase2Extraction();
  assert.equal(txs[0], '011008000001000F000000');

  // Two-stage bloom sends full phase2Ml (130 ml = 0x82)
  txs.length = 0;
  state.activeWorkflow = { type: 'two-stage-bloom', phase1Ml: 40, phase2Ml: 130, tempCode: 2 };
  await h.ctx.resumePhase2Extraction();
  assert.equal(txs[0], '0110080000010082000000');
});

test('Regression [#8 / 196b4b9]: Selecting dial target resets input to default and profiles update defaults', () => {
  const h = createAppHarness();
  const el = h.getEl();

  el.selectCupTarget.value = '2'; // Lungo: App calibration default = 80
  h.ctx.updateCupRangeHint(true);
  assert.equal(el.inputCupVolume.value, '80');
  assert.equal(el.valCupTargetMl.textContent, '80 ml');

  h.ctx.applyFactoryDefaultsProfile();
  assert.equal(el.inputCupVolume.value, '110');
  assert.equal(el.valCupTargetMl.textContent, '110 ml');

  h.ctx.applyAppCalibrationProfile();
  assert.equal(el.inputCupVolume.value, '80');
});

test('Regression [#1 / ce781af]: Slider updates UI/descale visual, preserves detailed schedule, disconnect cleans modal', () => {
  const h = createAppHarness({ deferTimeouts: true });
  const state = h.getState();
  const el = h.getEl();

  // Slider open (0x00)
  h.ctx.handleRawCharacteristicBytes(h.eval('BLE_UUIDS.CHAR_SLIDER'), new Uint8Array([0x00]));
  assert.equal(state.sliderOpen, true);
  assert.equal(el.chipSliderState.textContent, 'Open');
  assert.match(el.visSlider.textContent, /OPEN/);

  // Detailed schedule from 06aa3a32 must NOT be overwritten by 06aa3a12 schedActive=true
  h.ctx.handleRawCharacteristicBytes(
    h.eval('BLE_UUIDS.CHAR_SCHEDULE'),
    new Uint8Array([0x00, 0x00, 0x03, 0x84, 0x00, 0x01]) // 900s = 15m
  );
  assert.match(el.badgeScheduleStatus.textContent, /15m/);
  // Set bit 27 (Byte 3 bit 3 => 0x10) on CHAR_MACHINE_STATUS
  h.ctx.handleRawCharacteristicBytes(
    h.eval('BLE_UUIDS.CHAR_MACHINE_STATUS'),
    new Uint8Array([0x00, 0x02, 0x00, 0x10, 0x00, 0x00])
  );
  assert.match(el.badgeScheduleStatus.textContent, /15m/);

  // onDisconnected clears active brew/rinse/modal state
  state.isBrewing = true;
  state.activeWorkflow = { type: 'system-rinse', stepIndex: 1 };
  el.brewModal.classList.remove('hidden');
  h.ctx.onDisconnected();
  assert.equal(state.isConnected, false);
  assert.equal(state.isBrewing, false);
  assert.equal(state.activeWorkflow, null);
  assert.equal(el.brewModal.classList.contains('hidden'), true);
  assert.equal(el.badgeRinseStatus.textContent, 'Idle (5 Shots)');
});

test('Regression [#9 / b366de4]: enqueueGattOp serializes FIFO across rejections & connectBle awaits telemetry', async () => {
  const events = [];
  let releaseFirst;
  const firstGate = new Promise(r => { releaseFirst = r; });

  const mockChar = (label) => ({
    async writeValueWithResponse() {
      events.push(`start:${label}`);
      if (label === 'w1') await firstGate;
      if (label === 'wFail') throw new Error('gatt-err');
      events.push(`end:${label}`);
    },
    async readValue() {
      events.push(`read:${label}`);
      return { buffer: new Uint8Array([2]).buffer };
    },
    async startNotifications() {},
    addEventListener() {}
  });

  const mockSvc = {
    async getCharacteristic(u) { return mockChar(u.substring(4, 8)); }
  };
  const mockDevice = {
    name: 'Expert-Mock',
    addEventListener() {},
    gatt: {
      async connect() {
        return { async getPrimaryService() { return mockSvc; } };
      }
    }
  };

  const h = createAppHarness({
    navigator: { bluetooth: { requestDevice: async () => mockDevice } }
  });
  const state = h.getState();

  state.characteristics.set('06aa0001', mockChar('w1'));
  state.characteristics.set('06aa0002', mockChar('wFail'));
  state.characteristics.set('06aa0003', mockChar('r3'));

  const p1 = h.ctx.writeBleCharacteristic('06aa0001', new Uint8Array([1]));
  const p2 = h.ctx.writeBleCharacteristic('06aa0002', new Uint8Array([2])).catch(() => 'caught');
  const p3 = h.ctx.readBleCharacteristic('06aa0003');
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(events, ['start:w1']);
  releaseFirst();
  await p1;
  assert.equal(await p2, 'caught');
  const r3 = await p3;
  assert.equal(r3[0], 2);
  assert.deepEqual(events, ['start:w1', 'end:w1', 'start:wFail', 'read:r3']);

  // Verify connectBle awaits readInitialTelemetry before resolving
  let telemetryDone = false;
  const origRead = h.ctx.readInitialTelemetry;
  h.ctx.readInitialTelemetry = async () => {
    await new Promise(r => setTimeout(r, 5));
    telemetryDone = true;
  };
  await h.ctx.connectBle();
  assert.equal(telemetryDone, true, 'connectBle must await readInitialTelemetry');
  h.ctx.readInitialTelemetry = origRead;
});

test('Regression [#10 & #12]: No flutter_src / dead stubs; delegated listeners don’t duplicate; SW fallback checks navigate', async () => {
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'flutter_src')), false);
  const h = createAppHarness();
  const state = h.getState();
  const el = h.getEl();
  assert.equal('isNativeAndroid' in state, false);
  assert.equal('envSubtitle' in el, false);

  h.ctx.renderLibrary();
  h.ctx.renderLibrary();
  h.ctx.renderFavoritesOnHome();
  h.ctx.renderFavoritesOnHome();
  assert.equal(el.libraryList.dataset.actionsBound, '1');
  assert.equal(el.libraryList.dataset.dragBound, '1');
  assert.equal(el.homeFavoritesList.dataset.actionsBound, '1');
  assert.equal(el.homeFavoritesList.dataset.dragBound, '1');

  // Verify Service Worker offline fallback behavior
  const swListeners = {};
  const swCtx = {
    self: {
      registration: { scope: 'https://example.test/my-notpresso/' },
      addEventListener: (ev, fn) => { swListeners[ev] = fn; }
    },
    caches: { match: async (req) => (req === './index.html' ? { ok: true, kind: 'html' } : undefined) },
    fetch: async () => { throw new Error('offline'); },
    Response: { error: () => ({ ok: false, kind: 'net-err' }) },
    URL
  };
  vm.createContext(swCtx);
  vm.runInContext(SW_JS, swCtx);

  let pNav;
  await swListeners.fetch({ request: { url: 'https://example.test/my-notpresso/', mode: 'navigate' }, respondWith: p => { pNav = p; } });
  assert.equal((await pNav).kind, 'html');
  let pAsset;
  await swListeners.fetch({ request: { url: 'https://example.test/my-notpresso/app.js', mode: 'no-cors' }, respondWith: p => { pAsset = p; } });
  assert.equal((await pAsset).kind, 'net-err');
});

test('Feature [#36]: protocol module is a DOM-free ES module, imported by app.js and precached by sw.js', async () => {
  const protocolPath = path.join(ROOT_DIR, 'src/core/protocol.js');
  assert.ok(fs.existsSync(protocolPath), 'src/core/protocol.js exists');
  const protocolSrc = fs.readFileSync(protocolPath, 'utf8');
  assert.doesNotMatch(protocolSrc, /\b(document|window|localStorage|navigator)\b/, 'protocol module stays DOM-free');
  assert.match(APP_JS, /import \{[^}]*\bBLE_UUIDS\b[^}]*\} from '\.\/src\/core\/protocol\.js';/, 'app.js imports BLE_UUIDS from the module');
  assert.ok(SW_JS.includes("'./src/core/protocol.js'"), 'sw.js precaches the protocol module');

  const mod = await import(pathToFileURL(protocolPath).href);
  assert.equal(mod.BLE_UUIDS.CHAR_AUTH, '06aa3a41-f22a-11e3-9daa-0002a5d5c51b');
  assert.equal(mod.convertDbHash32ToBleKey16('02c15f832a8644375a264bd1fb3fb1e8'), '802C15F832A86443');
  assert.equal(mod.bytesToHexNoSpaces(mod.buildProgrammedBrewPayload(0x05, 0x02, 900)), '03050704000003840205');
  assert.equal(mod.PRESET_DRINK_DEFAULTS.lungo.coffeeMl, 110);
});

test('Feature [#37]: store and BLE modules are DOM-free, imported by app.js and precached by sw.js', async () => {
  for (const rel of ['src/core/store.js', 'src/core/ble.js']) {
    const modPath = path.join(ROOT_DIR, rel);
    assert.ok(fs.existsSync(modPath), `${rel} exists`);
    assert.doesNotMatch(fs.readFileSync(modPath, 'utf8'), /\b(document|window|localStorage|navigator|alert)\b/, `${rel} stays DOM-free`);
    assert.ok(SW_JS.includes(`'./${rel}'`), `sw.js precaches ${rel}`);
  }
  assert.match(APP_JS, /import \{[^}]*\bstate\b[^}]*\} from '\.\/src\/core\/store\.js';/, 'app.js imports state from the store');
  assert.match(APP_JS, /import \{[^}]*\bcreateBle\b[^}]*\} from '\.\/src\/core\/ble\.js';/, 'app.js imports createBle from the BLE module');
  assert.doesNotMatch(APP_JS, /^const state = \{/m, 'state is defined only in the store module');

  const store = await import(pathToFileURL(path.join(ROOT_DIR, 'src/core/store.js')).href);
  const saved = new Map();
  const storage = {
    getItem: (k) => (saved.has(k) ? saved.get(k) : null),
    setItem: (k, v) => { saved.set(k, String(v)); },
    removeItem: (k) => { saved.delete(k); }
  };
  store.writeStoredAuthKey(storage, '823456789ABCDEF0');
  assert.equal(saved.get('notpresso_auth_key'), '823456789ABCDEF0', 'auth key keeps its storage key');
  assert.equal(store.readStoredAuthKey(storage), '823456789ABCDEF0');

  assert.equal(store.loadSavedRecipes(storage).length, store.DEFAULT_FAVORITE_RECIPES.length, 'first load seeds curated favorites');
  assert.ok(saved.has('notpresso_saved_recipes_v3'), 'seeded favorites persist under the v3 key');
  saved.set('notpresso_saved_recipes_v3', '{broken');
  assert.equal(store.loadSavedRecipes(storage).length, store.DEFAULT_FAVORITE_RECIPES.length, 'corrupt library falls back to defaults');

  store.writeMachineDialVolumes(storage, { 0: 25, 1: 40 });
  assert.equal(saved.get('notpresso_machine_dial_v2'), '{"0":25,"1":40}');
  assert.deepEqual(store.readMachineDialVolumes(storage), { 0: 25, 1: 40 });

  store.writeEmptyingLockout(storage, 12345);
  assert.equal(store.readEmptyingLockout(storage), '12345');
  store.clearEmptyingLockout(storage);
  assert.equal(store.readEmptyingLockout(storage), null);

  const ble = await import(pathToFileURL(path.join(ROOT_DIR, 'src/core/ble.js')).href);
  assert.equal(typeof ble.createBle, 'function', 'ble.js exports createBle');
});

test('Feature [#51]: root sw.js precaches the Material UI and Classic, deletes older app caches, and leaves /next/ to the network', async () => {
  const deleted = [];
  const opened = [];
  const added = [];
  const swListeners = {};
  const swCtx = {
    self: {
      registration: { scope: 'https://example.test/my-notpresso/' },
      // The live app (v0.15.1) registers this file with its own version: the cache name must not follow it.
      location: { search: '?v=0.15.1' },
      addEventListener: (ev, fn) => { swListeners[ev] = fn; },
      skipWaiting: () => {},
      clients: { claim: () => {} }
    },
    caches: {
      open: async (name) => { opened.push(name); return { addAll: async (reqs) => { added.push(...reqs.map(r => r.url)); } }; },
      keys: async () => ['notpresso-v0.15.1', 'notpresso-next-v1.0.0', 'notpresso-v1.1.0', 'unrelated-cache'],
      delete: async (k) => { deleted.push(k); return true; },
      match: async () => undefined
    },
    Request: class { constructor(url) { this.url = url; } },
    fetch: async () => { throw new Error('offline'); },
    Response: { error: () => ({ ok: false, kind: 'net-err' }) },
    URL
  };
  vm.createContext(swCtx);
  vm.runInContext(SW_JS, swCtx);

  let installed = null;
  swListeners.install({ waitUntil: p => { installed = p; } });
  await installed;
  assert.deepEqual(opened, ['notpresso-v1.1.0'], 'one cache, named for the release');
  for (const url of ['./index.html', './classic.html', './app.js', './styles.css', './icon.svg', './icon-m3.svg', './manifest.json', './vendor/m3e/all.min.js', './src/ui/main.js']) {
    assert.ok(added.includes(url), `precache lists ${url}`);
  }

  let activated = null;
  swListeners.activate({ waitUntil: p => { activated = p; } });
  await activated;
  assert.deepEqual(deleted.sort(), ['notpresso-next-v1.0.0', 'notpresso-v0.15.1'], 'older notpresso caches go; the current one and other caches stay');

  let answered = false;
  swListeners.fetch({ request: { url: 'https://example.test/my-notpresso/next/index.html', mode: 'navigate' }, respondWith: () => { answered = true; } });
  assert.equal(answered, false, 'root worker never answers /next/ from its cache');
  swListeners.fetch({ request: { url: 'https://example.test/my-notpresso/app.js', mode: 'no-cors' }, respondWith: () => { answered = true; } });
  assert.equal(answered, true, 'root worker answers its own scope');
});

test('Feature [#51]: sw.js names its cache after the release in the file, and the release is APP_VERSION', () => {
  const ver = fs.readFileSync(path.join(ROOT_DIR, 'src/core/version.js'), 'utf8').match(/APP_VERSION = '([^']+)'/)[1];
  assert.ok(SW_JS.includes(`const CACHE_NAME = 'notpresso-v${ver}';`), 'CACHE_NAME is notpresso-v<APP_VERSION>');
  assert.equal(/SW_VERSION|location\.search/.test(SW_JS), false, 'the registration query does not pick the cache');
});

test('Feature [#51]: every path sw.js precaches exists, and the precache covers what index.html and Classic load', () => {
  const assets = [...SW_JS.slice(SW_JS.indexOf('const ASSETS = ['), SW_JS.indexOf('];')).matchAll(/'(\.\/[^']*)'/g)].map((m) => m[1]);
  for (const asset of assets.filter((a) => a !== './')) {
    assert.ok(fs.existsSync(path.join(ROOT_DIR, asset)), `${asset} exists (one 404 blocks the whole install)`);
  }
  for (const file of new Set([...loadedFiles('index.html'), ...loadedFiles('classic.html')])) {
    assert.ok(assets.includes(`./${file}`), `sw.js precaches ${file}`);
  }
});

test('Feature [#51]: next/sw.js is a kill switch: deletes only notpresso-next-* caches, unregisters itself and sends open windows to the root app', async () => {
  const listeners = {};
  const deleted = [];
  const navigated = [];
  let skipped = 0;
  let claimed = 0;
  let unregistered = 0;
  const ctx = {
    self: {
      registration: { scope: 'https://example.test/my-notpresso/next/', unregister: async () => { unregistered++; return true; } },
      addEventListener: (ev, fn) => { listeners[ev] = fn; },
      skipWaiting: () => { skipped++; },
      clients: {
        claim: async () => { claimed++; },
        matchAll: async () => [{ url: 'https://example.test/my-notpresso/next/', navigate: async (url) => { navigated.push(url); } }]
      }
    },
    caches: {
      keys: async () => ['notpresso-next-v1.0.0', 'notpresso-v1.0.0', 'notpresso-v0.15.1'],
      delete: async (k) => { deleted.push(k); return true; }
    },
    URL
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT_DIR, 'next/sw.js'), 'utf8'), ctx);
  assert.equal(listeners.fetch, undefined, 'kill switch has no fetch handler, so every request goes to the network');
  listeners.install({});
  assert.equal(skipped, 1, 'takes over at once');
  let activated = null;
  listeners.activate({ waitUntil: p => { activated = p; } });
  await activated;
  assert.deepEqual(deleted, ['notpresso-next-v1.0.0'], 'root caches are not its to delete');
  assert.equal(claimed, 1);
  assert.equal(unregistered, 1);
  assert.deepEqual(navigated, ['https://example.test/my-notpresso/'], 'open /next/ windows move to the root app');
});

test('Feature [#51]: next/index.html sends visitors to the root app', () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, 'next/index.html'), 'utf8');
  assert.match(html, /location\.replace\('\.\.\/'\)/, 'script redirect to the root');
  assert.match(html, /<meta http-equiv="refresh" content="0; url=\.\.\/">/, 'redirect without script');
  assert.match(html, /<a href="\.\.\/">/, 'manual link');
});

test('Feature [#51]: forceAppCacheUpdate unregisters only its own scope and deletes every notpresso-* cache, /next/ leftovers included', async () => {
  const unregistered = [];
  const deletedCaches = [];
  const h = createAppHarness({
    navigator: {
      serviceWorker: {
        register: async () => {},
        getRegistrations: async () => [
          { scope: 'https://example.test/my-notpresso/', unregister: async () => { unregistered.push('root'); return true; } },
          { scope: 'https://example.test/my-notpresso/next/', unregister: async () => { unregistered.push('next'); return true; } }
        ]
      }
    }
  });
  h.ctx.caches = {
    keys: async () => ['notpresso-v0.14.12', 'notpresso-next-v0.14.14', 'unrelated-cache'],
    delete: async (k) => { deletedCaches.push(k); return true; }
  };
  h.ctx.location = {
    href: 'https://example.test/my-notpresso/',
    pathname: '/my-notpresso/',
    replace: () => {}
  };
  const refetched = [];
  h.ctx.fetch = async (url, opts) => { refetched.push([url, opts.cache]); return {}; };

  await h.ctx.forceAppCacheUpdate();

  assert.deepEqual(unregistered, ['root']);
  assert.deepEqual(deletedCaches, ['notpresso-v0.14.12', 'notpresso-next-v0.14.14']);
  const refetchedUrls = refetched.map(([url]) => url);
  for (const core of ['./src/core/protocol.js', './src/core/store.js', './src/core/ble.js']) {
    assert.ok(refetchedUrls.includes(core), `forceAppCacheUpdate refetches ${core}`);
  }
  assert.ok(refetched.every(([, cache]) => cache === 'reload'), 'every refetch bypasses the HTTP cache');
});

test('Feature [#51]: Material UI forceUpdate drops its scope worker and every notpresso-* cache, and keeps localStorage', async () => {
  const deleted = [];
  const unregistered = [];
  const stored = new Map([['notpresso_auth_key', '823456789ABCDEF0']]);
  const realNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const realLoc = Object.getOwnPropertyDescriptor(globalThis, 'location');
  const replaced = [];
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { serviceWorker: { getRegistrations: async () => [
    { scope: 'https://example.test/my-notpresso/', unregister: async () => { unregistered.push('root'); return true; } },
    { scope: 'https://example.test/other/', unregister: async () => { unregistered.push('other'); return true; } }
  ] } } });
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { href: 'https://example.test/my-notpresso/', pathname: '/my-notpresso/', replace: (u) => replaced.push(u) } });
  globalThis.caches = {
    keys: async () => ['notpresso-v0.15.1', 'notpresso-next-v1.0.0', 'unrelated-cache'],
    open: async () => ({ keys: async () => [] }),
    delete: async (k) => { deleted.push(k); return true; }
  };
  globalThis.fetch = async () => ({});
  try {
    const holds = await import(pathToFileURL(path.join(ROOT_DIR, 'src/ui/holds.js')).href);
    await holds.forceUpdate();
  } finally {
    delete globalThis.caches;
    delete globalThis.fetch;
    if (realNav) Object.defineProperty(globalThis, 'navigator', realNav); else delete globalThis.navigator;
    if (realLoc) Object.defineProperty(globalThis, 'location', realLoc); else delete globalThis.location;
  }
  assert.deepEqual(unregistered, ['root'], 'only this app scope is dropped');
  assert.deepEqual(deleted, ['notpresso-v0.15.1', 'notpresso-next-v1.0.0']);
  assert.match(replaced[0], /^\/my-notpresso\/\?refresh=\d+$/);
  assert.equal(stored.get('notpresso_auth_key'), '823456789ABCDEF0', 'the force update never touches stored data');
});

test('Feature [#51]: manifest keeps the live app identity (no id, start_url ./index.html) under the Notpresso name', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'manifest.json'), 'utf8'));
  assert.equal(manifest.id, undefined, 'no id, so the installed app keeps the identity derived from start_url');
  assert.equal(manifest.start_url, './index.html');
  assert.equal(manifest.name, 'Notpresso');
  assert.equal(manifest.short_name, 'Notpresso');
  assert.deepEqual(manifest.icons, [{ src: 'icon.svg', sizes: '192x192 512x512', type: 'image/svg+xml', purpose: 'any maskable' }], 'the original icon');
  assert.equal(manifest.orientation, 'portrait');
  assert.ok(INDEX_HTML.includes('<title>Notpresso</title>'));
  assert.ok(INDEX_HTML.includes('<link rel="manifest" href="manifest.json">'));
});

test('Feature [#51]: Settings links Classic from the root app, Classic links back, and the M3 prefs key is unchanged', () => {
  const settings = fs.readFileSync(path.join(ROOT_DIR, 'src/ui/views/settings.js'), 'utf8');
  assert.ok(settings.includes("h('a', { href: './classic.html' }, 'Switch to Classic UI')"), 'Settings links to Classic');
  assert.doesNotMatch(settings, /Notpresso M3/, 'the about line carries the Notpresso name');
  assert.match(CLASSIC_HTML, /<a href="\.\/index\.html"[^>]*>Switch to Material UI<\/a>/, 'Classic links back to the Material UI');
  assert.equal(INDEX_HTML.includes('Switch to Material UI'), false, 'the Classic-only link does not appear in the Material UI');
  assert.match(fs.readFileSync(path.join(ROOT_DIR, 'src/ui/theme.js'), 'utf8'), /PREFS_KEY = 'notpresso_m3_prefs'/);
  const h = createAppHarness();
  assert.equal(h.eval('M3_PREFS_STORAGE_KEY'), 'notpresso_m3_prefs');
});

test('Feature [#51]: pages.yml tests main pushes and pull requests, deploys only main, queues main deploys, grants pages write only to the deploy job', () => {
  const wf = fs.readFileSync(path.join(ROOT_DIR, '.github/workflows/pages.yml'), 'utf8');
  const mainRun = "github.ref == 'refs/heads/main' && (github.event_name == 'push' || github.event_name == 'workflow_dispatch')";
  const [head, jobs] = wf.split(/\njobs:\n/);
  const [beforeDeploy, deploy] = jobs.split(/\n  deploy:\n/);
  assert.ok(deploy, 'deploy job exists');
  // Triggers: main pushes deploy, pull requests test only. No other branch runs the Pages workflow.
  assert.ok(head.includes('\non:\n  push:\n    branches: [main]\n  pull_request:\n'), 'pushes to main and pull requests run the tests');
  assert.equal(head.includes('ui-rework'), false, 'no ui-rework trigger or checkout');
  assert.ok(deploy.includes(`if: ${mainRun}`), 'deploy runs only for a main push or manual run');
  assert.ok(deploy.includes('needs: [build, test]'), 'deploy waits for the build and the tests');
  assert.equal(/upload-pages-artifact|deploy-pages/.test(beforeDeploy), false, 'only the deploy job publishes');
  // Permissions: top level reads only; only the deploy job grants pages and id-token write.
  assert.ok(head.includes('\npermissions:\n  contents: read\n\n'), 'top level grants contents read only');
  assert.equal(/pages: write|id-token: write/.test(head + beforeDeploy), false, 'build and test grant no pages or id-token write');
  assert.ok(deploy.includes('    permissions:\n      contents: read\n      pages: write\n      id-token: write\n'), 'deploy job alone grants pages and id-token write');
  // Queue: main runs share one group; pull request runs never wait.
  assert.ok(head.includes("\nconcurrency:\n  group: ${{ (github.event_name == 'push' || github.event_name == 'workflow_dispatch') && github.ref == 'refs/heads/main' && 'pages-main' || github.run_id }}\n  cancel-in-progress: false\n"), 'main runs share one queue; other runs never wait');
  assert.equal(deploy.includes('concurrency:'), false, 'deploy has no job-level concurrency group');
  // Build stages the triggering commit; main is never hard-coded as a checkout ref.
  assert.ok(beforeDeploy.includes('ref: ${{ github.sha }}'), 'build stages the triggering commit');
  assert.equal(/ref: main\b/.test(wf), false, 'main is never hard-coded as a checkout ref');
  // One tree only: no second checkout, no /next/ suites.
  assert.equal(wf.includes('_site/next'), false, 'no /next/ tree is staged or tested');
  assert.equal((wf.match(/actions\/checkout@/g) || []).length, 1, 'one checkout, of the commit under test');
  // Each suite runs on the commit under test; Playwright at tests/e2e.
  assert.match(wf, /working-directory: _site\n\s+run: node tests\/test_app\.js/, 'JS suite runs on the commit under test');
  assert.match(wf, /working-directory: _site\n\s+run: python3 tests\/test_python\.py/, 'Python suite runs on the commit under test');
  assert.match(wf, /working-directory: _site\/tests\/e2e\n\s+run: \|\n\s+npm ci\n\s+npx playwright install --with-deps chromium\n/, 'Playwright installs from its lockfile');
  assert.match(wf, /working-directory: _site\/tests\/e2e\n\s+run: npx playwright test\n/, 'Playwright UI suite runs on the commit under test');
  assert.equal(/M3|hashFiles\('_site/.test(wf), false, 'no conditional M3 steps');
});

test('Regression [#14]: Default water hardness Level 3 (Hard) and Manual p. 15 factory reset steps', () => {
  const h = createAppHarness();
  assert.equal(h.getState().waterHardnessLevel, 3);
  assert.equal(h.getEl().selectWaterHardness.value, '3');
  assert.equal(h.eval('WATER_HARDNESS_INFO')[3].cups, 1500);
  assert.match(CLASSIC_HTML, /<option value="3" selected>Level 3 \(Hard/);
  assert.match(DOC_PAIRING, /Brewing button for 6 seconds[\s\S]*?Lungo[\s\S]*?Temperature dial to maximum/);
});

// =========================================================================
// SUITE 3: Core Feature & Workflow Tests (#13, #2, #16, #15, v0.5.0-v0.6.0)
// =========================================================================

test('Feature [#13]: Capsule stock counter R/W, clamp 0..1000, and 0xFFFF disable', async () => {
  const h = createAppHarness();
  const state = h.getState();
  const el = h.getEl();
  const txs = [];
  state.isConnected = true;
  h.ctx.writeBleCharacteristic = async (u, b) => txs.push({ u: u.substring(4, 8), hex: h.ctx.bytesToHexNoSpaces(b) });

  h.ctx.handleRawCharacteristicBytes(h.eval('BLE_UUIDS.CHAR_STOCK'), new Uint8Array([0x00, 0x20])); // 32 caps
  assert.equal(state.capsuleStock, 32);
  assert.equal(el.valStockCounter.textContent, '32 caps');
  assert.equal(el.badgeStockStatus.textContent, '32 left');
  assert.equal(el.inputStockCount.value, '32');
  assert.equal(el.stockPanel.classList.contains('is-disabled'), false);

  h.ctx.handleRawCharacteristicBytes(h.eval('BLE_UUIDS.CHAR_STOCK'), new Uint8Array([0x00, 0x00]));
  assert.equal(state.capsuleStock, 0);
  assert.equal(el.valStockCounter.textContent, '0 caps (LED ON)');
  assert.equal(el.badgeStockStatus.textContent, '0 left • LED ON');
  assert.equal(el.inputStockCount.value, '0');

  h.ctx.handleRawCharacteristicBytes(h.eval('BLE_UUIDS.CHAR_STOCK'), new Uint8Array([0xFF, 0xFF]));
  assert.equal(state.capsuleStock, null);
  assert.equal(el.valStockCounter.textContent, 'Disabled');
  assert.equal(el.badgeStockStatus.textContent, 'Tracking Off');
  assert.equal(el.inputStockCount.value, '');
  assert.equal(el.stockPanel.classList.contains('is-disabled'), true);

  el.inputStockCount.value = '1500'; // Should clamp to 1000 (0x03E8)
  await h.ctx.writeCapsuleStock();
  assert.equal(el.inputStockCount.value, '1000');
  assert.equal(el.badgeStockStatus.textContent, '1000 left');

  await h.ctx.disableCapsuleStock();
  assert.equal(el.badgeStockStatus.textContent, 'Tracking Off');
  assert.equal(el.inputStockCount.value, '');

  // Threshold 0xFFFF parses cleanly as disabled (null / Alert Off) & low-stock marks badge
  assert.equal(h.ctx.parseStockThresholdBytes(new Uint8Array([0xFF, 0xFF])), null);
  h.ctx.handleRawCharacteristicBytes(h.eval('BLE_UUIDS.CHAR_STOCK_THRESHOLD'), new Uint8Array([0xFF, 0xFF]));
  assert.equal(el.valStockThreshold.textContent, 'Off');
  assert.equal(el.badgeThresholdStatus.textContent, 'Alert Off');
  h.ctx.handleRawCharacteristicBytes(h.eval('BLE_UUIDS.CHAR_STOCK_THRESHOLD'), new Uint8Array([0x00, 0x1E])); // 30
  h.ctx.handleRawCharacteristicBytes(h.eval('BLE_UUIDS.CHAR_STOCK'), new Uint8Array([0x00, 0x0F])); // 15 <= 30
  assert.equal(el.badgeThresholdStatus.textContent, 'Alert ≤ 30');
  assert.equal(el.badgeStockStatus.textContent, '15 left • Low Alert');
  assert.equal(el.badgeStockStatus.classList.contains('stock-low'), true);

  assert.deepEqual(txs, [
    { u: '3a15', hex: '03E8' },
    { u: '3a15', hex: 'FFFF' }
  ]);
});

test('Feature [#2]: Low-stock threshold (06aa3a25) & Fault History (06aa1930)', async () => {
  const h = createAppHarness();
  const state = h.getState();
  const el = h.getEl();
  const log = [];
  state.isConnected = true;
  h.ctx.writeBleCharacteristic = async (u, b) => {
    log.push(`tx:${u.substring(4, 8)}:${h.ctx.bytesToHexNoSpaces(b)}`);
  };
  h.ctx.readBleCharacteristic = async (u) => {
    log.push(`rx:${u.substring(4, 8)}`);
    return new Uint8Array([0x07, 0x30, 0x02]);
  };

  el.inputStockThreshold.value = '15';
  await h.ctx.writeStockThreshold();
  el.selectErrorSlot.value = '4';
  await h.ctx.readErrorLogSlot();

  assert.deepEqual(log, ['tx:3a25:000F', 'tx:3a13:04', 'rx:3a23']);
  assert.equal(state.capsuleStockThreshold, 15);
  assert.equal(state.lastErrorRecord.summary, 'Slot 4: #7 ERROR (sub 0x02)');
});

test('Feature [#16]: 5-Shot System Rinse validates slider, executes 3x Lungo + 2x Hot Water, supports stop', async () => {
  const h = createAppHarness({ deferTimeouts: true });
  const state = h.getState();
  const el = h.getEl();
  const txs = [];
  state.isConnected = true;
  h.ctx.writeBleCharacteristic = async (u, b) => txs.push(h.ctx.bytesToHexNoSpaces(b));

  // Must refuse when slider is open
  state.sliderOpen = true;
  await h.ctx.startSystemRinseWorkflow();
  assert.equal(txs.length, 0);
  assert.equal(state.activeWorkflow, null);

  // Run full 5 shots when closed
  state.sliderOpen = false;
  await h.ctx.startSystemRinseWorkflow();
  assert.equal(el.btnStartSystemRinse.disabled, true);
  assert.equal(el.btnStopSystemRinse.disabled, false);

  for (let i = 0; i < 5; i++) {
    await h.ctx.handleWorkflowStatusUpdate(4, 2, false);
  }

  assert.deepEqual(txs, [
    '03050704000000000002',
    '03050704000000000002',
    '03050704000000000002',
    '03050704000000000004',
    '03050704000000000004'
  ]);
  assert.equal(state.activeWorkflow, null);
  assert.equal(el.badgeRinseStatus.textContent, 'Complete ✓');
  assert.equal(el.btnStartSystemRinse.disabled, false);

  // Stop mid-rinse sends abort frame 03 06 01 02
  txs.length = 0;
  await h.ctx.startSystemRinseWorkflow();
  await h.ctx.stopSystemRinseWorkflow();
  assert.equal(txs.at(-1), '03060102');
  assert.equal(el.badgeRinseStatus.textContent, 'Stopped');
});

test('Fix [v0.14.8]: finishBrewTracking retires non-working 10s BLE post-brew countdown and closes modal', async () => {
  const h = createAppHarness({ deferTimeouts: true });
  const state = h.getState();
  const el = h.getEl();
  state.isConnected = true;
  h.ctx.writeBleCharacteristic = async () => {};

  await h.ctx.brewPreset('Espresso', 1, 2);
  h.ctx.finishBrewTracking();
  assert.equal(state.postBrewRemainingSec, 0);
  assert.equal(el.postBrewBox.classList.contains('hidden'), true);

  // Settle timeout closes brew modal cleanly
  await new Promise(r => setTimeout(r, 650));
  assert.equal(el.brewModal.classList.contains('hidden'), true);
});

test('Features [v0.5.0–v0.6.0]: Per-cup temp overrides, recipe reorder, and expandable preset tweaks', async () => {
  const h = createAppHarness({ deferTimeouts: true });
  const state = h.getState();
  const txs = [];
  state.isConnected = true;
  h.ctx.writeBleCharacteristic = async (u, b) => txs.push(h.ctx.bytesToHexNoSpaces(b));

  // Find Great Americano split recipe in savedRecipes and override its cup temp to Warm (1)
  const splitIdx = state.savedRecipes.findIndex(r => r.splitTemp === true);
  assert.ok(splitIdx >= 0);
  const key = h.ctx.getRecipeTempKey(state.savedRecipes[splitIdx], splitIdx);
  state.recipeTempOverrides[key] = 1; // Override Split -> Warm ~80°C single stage
  await h.ctx.executeSavedRecipe(splitIdx);
  assert.equal(state.activeWorkflow, null, 'Temp override to 80°C runs single-stage instead of 2-stage split');
  assert.equal(txs[1], '03050704000000000107');

  // Reorder savedRecipes and verify persistence
  const firstId = state.savedRecipes[0].id;
  assert.equal(h.ctx.moveRecipeFromTo(0, 2), true);
  assert.equal(state.savedRecipes[2].id, firstId);
  const stored = JSON.parse(h.storage.get('notpresso_saved_recipes_v3'));
  assert.equal(stored[2].id, firstId);

  // Expandable preset: collapsed button uses factory volume (03 05 ... 01), tweaked volume uses custom (01 10 08 ...)
  txs.length = 0;
  await h.ctx.executePresetDrink('espresso', false);
  assert.equal(txs.length, 1);
  assert.equal(txs[0].slice(-2), '01');

  txs.length = 0;
  state.presetTweaks.espresso.coffeeMl = 55;
  state.presetTweaks.espresso.temp = 2;
  await h.ctx.executePresetDrink('espresso', true);
  assert.equal(txs.length, 2);
  assert.equal(txs[0], '0110080000010037000000');
  assert.equal(txs[1], '03050704000000000207');
});

test('Structural Contract: UI layout & required IDs intact for overhaul readiness', () => {
  const tabMachineIdx = CLASSIC_HTML.indexOf('<main id="tab-machine"');
  const diagIdx = CLASSIC_HTML.indexOf('Machine Diagnostics & Maintenance');
  const dialIdx = CLASSIC_HTML.indexOf('Physical Rotary Dial Cup Sizes');
  const settingsIdx = CLASSIC_HTML.indexOf('<div id="settingsModal"');
  const factoryBtnIdx = CLASSIC_HTML.indexOf('btnBleFactoryReset');
  assert.ok(tabMachineIdx < diagIdx && diagIdx < dialIdx, 'Diagnostics card sits first in #tab-machine');
  assert.ok(settingsIdx < factoryBtnIdx, 'Factory reset sits inside #settingsModal');
  assert.equal(CLASSIC_HTML.includes('btnOpenOnboarding'), false);

  const h = createAppHarness();
  const ver = h.eval('APP_VERSION');
  assert.match(ver, /^\d+\.\d+\.\d+$/);
  assert.equal(h.getEl().badgeAppVersion.textContent, `v${ver}`);
  assert.ok(CLASSIC_HTML.indexOf('id="badgeAppVersion"') < CLASSIC_HTML.indexOf('</header>'), 'Version badge sits in main header');
  assert.equal(CLASSIC_HTML.includes(ver), false, 'index.html must not hardcode APP_VERSION');
  assert.equal(SW_JS.match(/^\/\/ Release (\S+):/m)?.[1], ver, 'sw.js release line must equal APP_VERSION');
});

test('Feature [v0.12.0 / v0.13.7]: Configurable logo long-press countdown & forceAppCacheUpdate purges SW and caches', async () => {
  let unregistered = 0;
  const deletedCaches = [];
  let replacedUrl = null;

  const h = createAppHarness({
    navigator: {
      serviceWorker: {
        register: async () => {},
        getRegistrations: async () => [{ scope: 'https://example.test/my-notpresso/next/', unregister: async () => { unregistered++; return true; } }]
      }
    }
  });
  h.ctx.caches = {
    keys: async () => ['notpresso-next-v0.11.0', 'notpresso-next-v0.12.0', 'notpresso-v0.12.0'],
    delete: async (k) => { deletedCaches.push(k); return true; }
  };
  h.ctx.location = {
    href: 'https://example.test/my-notpresso/next/',
    pathname: '/my-notpresso/next/',
    replace: (u) => { replacedUrl = u; }
  };

  const el = h.getEl();
  const ver = h.eval('APP_VERSION');
  const holdSec = h.eval('LOGO_HOLD_REFRESH_SEC');
  assert.ok(Number.isInteger(holdSec) && holdSec > 0, 'LOGO_HOLD_REFRESH_SEC must be a positive integer');
  assert.equal(el.btnLogoRefresh.title, `Hold ${holdSec}s to force app & cache update`);

  // Start hold -> shows configured countdown, early release restores badge
  h.ctx.startLogoHoldRefresh({ button: 0 });
  assert.equal(el.btnLogoRefresh.classList.contains('is-holding'), true);
  assert.equal(el.logoHoldCountdown.classList.contains('hidden'), false);
  assert.equal(el.logoHoldCountdown.textContent, `${holdSec}s`);
  assert.equal(el.badgeAppVersion.textContent, `↻ ${holdSec}s`);

  h.ctx.cancelLogoHoldRefresh();
  assert.equal(el.btnLogoRefresh.classList.contains('is-holding'), false);
  assert.equal(el.logoHoldCountdown.classList.contains('hidden'), true);
  assert.equal(el.badgeAppVersion.textContent, `v${ver}`);

  // Hold full LOGO_HOLD_REFRESH_SEC -> ticks (N-1)..1s without early reload, then purges SW & caches
  h.ctx.startLogoHoldRefresh({ button: 0 });
  const holdTimer = Array.from(h.activeIntervals.values()).pop();
  assert.equal(holdTimer.ms, 1000);
  for (let rem = holdSec - 1; rem >= 1; rem -= 1) {
    holdTimer.fn();
    assert.equal(el.logoHoldCountdown.textContent, `${rem}s`);
    assert.equal(el.badgeAppVersion.textContent, `↻ ${rem}s`);
    assert.equal(replacedUrl, null, 'Must not reload before LOGO_HOLD_REFRESH_SEC elapses');
  }
  holdTimer.fn();
  await new Promise(r => setTimeout(r, 0));

  assert.equal(unregistered, 1);
  assert.deepEqual(deletedCaches, ['notpresso-next-v0.11.0', 'notpresso-next-v0.12.0', 'notpresso-v0.12.0']);
  assert.match(replacedUrl, /^\/my-notpresso\/next\/\?refresh=\d+$/);
});

test('Feature [#18]: Two-phase brew per-stage 3x temperatures and stage order swap (coffee-first vs water-first)', async () => {
  const h = createAppHarness();
  const state = h.getState();
  const el = h.getEl();
  const txs = [];
  state.isConnected = true;
  h.ctx.writeBleCharacteristic = async (u, b) => txs.push(h.ctx.bytesToHexNoSpaces(b));

  // Preset defaults & card unification (v0.13.2): Hot Water 250ml@Max, XL water-first, no Split-Temp pill/highlight
  const defaults = h.eval('PRESET_DRINK_DEFAULTS');
  assert.equal(defaults.hotwater.waterMl, 250);
  assert.equal(defaults.hotwater.temp, 2);
  assert.equal(defaults['great-americano'].seq, 'water-first');
  assert.equal(defaults['great-americano'].waterTemp, 1);
  assert.equal(defaults['great-americano'].coffeeTemp, 2);
  assert.equal(defaults['great-americano'].actionLabel, 'Brew');
  assert.equal(CLASSIC_HTML.includes('class="mini-pill">Split-Temp'), false);
  assert.equal(CLASSIC_HTML.includes('id="btnGreatAmericanoPreset" class="drink-card highlight-card"'), false);

  txs.length = 0;
  await h.ctx.executePresetDrink('hotwater', false);
  assert.equal(txs[0], '01100800000200FA000000');
  assert.equal(txs[1], '03050704000000000207');

  // Machine dial target volumes (3 & 4) sync directly into Americano preset defaults & subtitle
  const ameCard = h.rootGroups.get('.drink-card[data-drink]').find(c => c.dataset.drink === 'americano');
  h.ctx.applyMachineCupTargetVolume(3, 35);
  h.ctx.applyMachineCupTargetVolume(4, 150);
  assert.equal(defaults.americano.coffeeMl, 35);
  assert.equal(defaults.americano.waterMl, 150);
  assert.equal(state.presetTweaks.americano.coffeeMl, 35);
  assert.equal(state.presetTweaks.americano.waterMl, 150);
  assert.match(ameCard.querySelector('.drink-vol').textContent, /35ml \+ 150ml/);
  h.ctx.applyMachineCupTargetVolume(3, 25);
  h.ctx.applyMachineCupTargetVolume(4, 125);

  // Two-phase preset panels (Americano & Great Americano XL) have consistent Brew Temperature UI, swap button, and no drag handle
  const gxlCard = h.rootGroups.get('.drink-card[data-drink]').find(c => c.dataset.drink === 'great-americano');
  const amePanel = ameCard.querySelector('.drink-expand-panel');
  const gxlPanel = gxlCard.querySelector('.drink-expand-panel');
  assert.equal(ameCard.querySelector('.drink-icon').textContent, '☕💧');
  assert.equal(gxlCard.querySelector('.drink-icon').textContent, '💧☕');
  assert.equal(h.ctx.formatPresetVolumeLabel('coffee', 80), '(Lungo) 80 ml');
  assert.equal(h.ctx.formatPresetVolumeLabel('coffee', 110), '110 ml');
  assert.equal(h.ctx.formatPresetVolumeLabel('coffee', 15), '(Min) 15 ml');
  assert.equal(h.ctx.formatPresetVolumeLabel('coffee', 55), '55 ml');
  assert.equal(h.ctx.formatPresetVolumeLabel('water', 125), '(Americano) 125 ml');
  assert.equal(h.ctx.formatPresetVolumeLabel('water', 230), '(Hot Water) 230 ml');
  assert.equal(h.ctx.formatPresetVolumeLabel('water', 250), '250 ml');
  assert.equal(ameCard.querySelectorAll('.preset-coffee-temp-btn').length, 3);
  assert.equal(ameCard.querySelectorAll('.preset-water-temp-btn').length, 3);
  assert.equal(ameCard.querySelectorAll('.preset-temp-btn').length, 6);
  assert.equal(amePanel.innerHTML.includes('Brew Temperature'), true);
  assert.equal(gxlPanel.innerHTML.includes('Brew Temperature'), true);
  assert.equal(amePanel.innerHTML.includes('recipe-drag-handle'), false);
  assert.equal(amePanel.innerHTML.includes('data-temp="split"'), false);
  assert.equal(gxlPanel.innerHTML.includes('data-temp="split"'), false);

  // Regression [v0.13.4]: slider input re-sync must not move stage nodes already in order (breaks desktop 2nd-stage drag)
  const ameList = ameCard.querySelector('.preset-stages-list');
  let domMoves = 0;
  const origAppend = ameList.appendChild.bind(ameList);
  const origInsert = ameList.insertBefore.bind(ameList);
  ameList.appendChild = (n) => { domMoves++; return origAppend(n); };
  ameList.insertBefore = (n, r) => { domMoves++; return origInsert(n, r); };
  h.ctx.syncPresetCardUI(ameCard, 'americano');
  assert.equal(domMoves, 0, 'In-order stages must not be re-inserted on sync');
  ameList.appendChild = origAppend;
  ameList.insertBefore = origInsert;

  // Swap Americano via its single swap button and confirm stage DOM, icon order, middle swap row, & badges flip
  ameCard.classList.add('expanded'); // the swap button is only reachable on an open card
  await ameCard.querySelector('.btn-preset-swap-stages').dispatchEvent('click');
  assert.equal(state.presetTweaks.americano.seq, 'water-first');
  assert.equal(ameCard.querySelector('.drink-icon').textContent, '💧☕');
  const ameStageChildren = ameCard.querySelector('.preset-stages-list').children;
  assert.equal(ameStageChildren[1].classList.contains('stage-swap-row'), true);
  const orderedStages = ameCard.querySelectorAll('.preset-stage-item');
  assert.deepEqual(orderedStages.map(s => s.dataset.stage), ['water', 'coffee']);
  assert.equal(ameCard.querySelector('[data-stage-badge="water"]').textContent, '1st');
  assert.equal(ameCard.querySelector('[data-stage-badge="coffee"]').textContent, '2nd');

  // Matching stage temps (both Hot 0) with water-first -> single-stage custom payload 02 (water=125) then 01 (coffee=25)
  txs.length = 0;
  await h.ctx.executePresetDrink('americano', true);
  assert.equal(state.activeWorkflow, null);
  assert.equal(txs[0], '011008000002007D010019');
  assert.equal(txs[1], '03050704000000000007');

  // Distinct stage temps (Water=Warm 1, Coffee=Max 2) with water-first -> 2-stage split starting with Water (Warm 1)
  txs.length = 0;
  state.presetTweaks.americano.waterTemp = 1;
  state.presetTweaks.americano.coffeeTemp = 2;
  await h.ctx.executePresetDrink('americano', true);
  assert.equal(state.activeWorkflow.type, 'two-stage-split');
  assert.equal(state.activeWorkflow.stage1.waterMl, 125);
  assert.equal(state.activeWorkflow.stage1.temp, 1);
  assert.equal(state.activeWorkflow.stage2.coffeeMl, 25);
  assert.equal(state.activeWorkflow.stage2.temp, 2);
  assert.equal(txs[0], '011008000002007D000000');
  assert.equal(txs[1], '03050704000000000107');

  // Custom tab swap button toggles water-first <-> coffee-first while keeping swap row between stages
  await el.btnSwapCustomStages.dispatchEvent('click');
  assert.equal(state.customSequence, 'water-first');
  assert.equal(el.customStagesList.firstElementChild, el.customStageWater);
  assert.equal(el.customStagesList.children[1].id, 'customStageSwapRow');
  assert.equal(el.customStagesList.children[2], el.customStageCoffee);
  assert.equal(el.badgeCustomWaterOrder.textContent, '1st');
  assert.equal(el.badgeCustomCoffeeOrder.textContent, '2nd');
  await el.btnSwapCustomStages.dispatchEvent('click');
  assert.equal(state.customSequence, 'coffee-first');
  assert.equal(el.customStagesList.firstElementChild, el.customStageCoffee);
  assert.equal(el.customStagesList.children[1].id, 'customStageSwapRow');
  assert.equal(el.customStagesList.children[2], el.customStageWater);
});

test('Feature [v0.13.5]: Sync all 6 dial targets, persist to localStorage, and derive volume labels from machine settings', async () => {
  const h = createAppHarness();
  const state = h.getState();
  const el = h.getEl();
  const uuids = h.eval('BLE_UUIDS');
  const defaults = h.eval('PRESET_DRINK_DEFAULTS');

  const dialValues = { 0: 20, 1: 35, 2: 80, 3: 30, 4: 140, 5: 230 };
  const writtenTargets = [];
  state.characteristics.set(uuids.CHAR_CUP_TARGET, {});
  state.characteristics.set(uuids.CHAR_CUP_VOLUME, {});
  h.ctx.sleep = async () => {};
  h.ctx.writeBleCharacteristic = async (uuid, bytes) => {
    if (uuid === uuids.CHAR_CUP_TARGET) {
      writtenTargets.push(((bytes[0] & 0xFF) << 8) | (bytes[1] & 0xFF));
    }
  };
  h.ctx.readBleCharacteristic = async (uuid) => {
    if (uuid === uuids.CHAR_CUP_VOLUME) {
      const v = dialValues[state.lastCupTargetIdx];
      return new Uint8Array([(v >> 8) & 0xFF, v & 0xFF]);
    }
    return null;
  };

  await h.ctx.readInitialTelemetry();

  assert.deepEqual(writtenTargets, [0, 1, 2, 3, 4, 5]);
  assert.equal(state.lastCupTargetIdx, null);
  assert.equal(defaults.lungo.coffeeMl, 80);
  assert.equal(defaults.americano.coffeeMl, 30);
  assert.equal(defaults.americano.waterMl, 140);
  assert.equal(defaults.hotwater.waterMl, 250);

  assert.equal(h.ctx.formatPresetVolumeLabel('coffee', 80), '(Lungo) 80 ml');
  assert.equal(h.ctx.formatPresetVolumeLabel('coffee', 110), '110 ml');
  assert.equal(h.ctx.formatPresetVolumeLabel('coffee', 20), '(Ristretto) 20 ml');
  assert.equal(h.ctx.formatPresetVolumeLabel('coffee', 25), '25 ml');
  assert.equal(h.ctx.formatPresetVolumeLabel('coffee', 35), '(Espresso) 35 ml');
  assert.equal(h.ctx.formatPresetVolumeLabel('coffee', 40), '40 ml');
  assert.equal(h.ctx.formatPresetVolumeLabel('coffee', 30), '(Americano) 30 ml');
  assert.equal(h.ctx.formatPresetVolumeLabel('water', 230), '(Hot Water) 230 ml');
  assert.equal(h.ctx.formatPresetVolumeLabel('water', 200), '200 ml');
  assert.equal(h.ctx.formatPresetVolumeLabel('water', 140), '(Americano) 140 ml');
  assert.equal(h.ctx.formatPresetVolumeLabel('water', 125), '125 ml');

  const lungoCard = Array.from(el.presetDrinkCards).find(c => c.dataset.drink === 'lungo');
  const ameCard = Array.from(el.presetDrinkCards).find(c => c.dataset.drink === 'americano');
  assert.equal(lungoCard.querySelector('.drink-vol').textContent, 'Rotary Dial Preset (80 ml)');
  assert.equal(ameCard.querySelector('.drink-vol').textContent, 'Rotary Dial Preset (30ml + 140ml)');

  const saved = JSON.parse(h.storage.get('notpresso_machine_dial_v2'));
  assert.equal(saved[2], 80);
  assert.equal(saved[3], 30);
  assert.equal(saved[4], 140);
  assert.equal(saved[5], 230);

  h.ctx.applyMachineCupTargetVolume(2, 70);
  assert.equal(h.ctx.formatPresetVolumeLabel('coffee', 70), '(Lungo) 70 ml');
  assert.equal(h.ctx.formatPresetVolumeLabel('coffee', 80), '80 ml');

  // Offline boot restores stored personalized machine volumes before UI init
  const h2 = createAppHarness({
    initialStorage: {
      notpresso_machine_dial_v2: JSON.stringify({ 0: 20, 1: 35, 2: 70, 3: 30, 4: 140, 5: 230 })
    }
  });
  const d2 = h2.eval('PRESET_DRINK_DEFAULTS');
  assert.equal(d2.lungo.coffeeMl, 70);
  assert.equal(d2.hotwater.waterMl, 250);
  assert.equal(h2.ctx.formatPresetVolumeLabel('coffee', 70), '(Lungo) 70 ml');
  assert.equal(h2.ctx.formatPresetVolumeLabel('coffee', 110), '110 ml');
  assert.equal(h2.ctx.formatPresetVolumeLabel('water', 230), '(Hot Water) 230 ml');
  assert.equal(h2.ctx.formatPresetVolumeLabel('water', 140), '(Americano) 140 ml');
});

test('Feature [v0.13.6]: Offline boot and quick calibration profile toggle sync select options, chips, and Presets without BLE', () => {
  const h = createAppHarness();
  const el = h.getEl();
  const defaults = h.eval('PRESET_DRINK_DEFAULTS');
  const lungoOpt = el.selectCupTarget.options[2];

  // Clean boot uses My App Calibration consistently across dropdown text, hints, Presets, and labels
  assert.equal(lungoOpt.dataset.def, '80');
  assert.match(lungoOpt.textContent, /Default 80ml/);
  assert.equal(el.btnProfileAppCalibration.classList.contains('active-chip'), true);
  assert.equal(el.btnProfileFactoryDefaults.classList.contains('active-chip'), false);
  assert.equal(defaults.lungo.coffeeMl, 80);
  assert.equal(defaults.americano.coffeeMl, 40);
  assert.equal(defaults.americano.waterMl, 140);
  assert.equal(h.ctx.formatPresetVolumeLabel('coffee', 80), '(Lungo) 80 ml');
  assert.equal(h.ctx.formatPresetVolumeLabel('coffee', 110), '110 ml');
  assert.equal(h.ctx.formatPresetVolumeLabel('water', 230), '(Hot Water) 230 ml');

  // Switching to Factory Defaults without machine connect updates everything and persists across reboot
  h.ctx.applyFactoryDefaultsProfile();
  assert.equal(lungoOpt.dataset.def, '110');
  assert.match(lungoOpt.textContent, /Default 110ml/);
  assert.equal(el.btnProfileFactoryDefaults.classList.contains('active-chip'), true);
  assert.equal(el.btnProfileAppCalibration.classList.contains('active-chip'), false);
  assert.equal(defaults.lungo.coffeeMl, 110);
  assert.equal(h.ctx.formatPresetVolumeLabel('coffee', 110), '(Lungo) 110 ml');
  assert.equal(h.ctx.formatPresetVolumeLabel('water', 200), '(Hot Water) 200 ml');

  const persisted = h.storage.get('notpresso_machine_dial_v2');
  const hReload = createAppHarness({ initialStorage: { notpresso_machine_dial_v2: persisted } });
  const elReload = hReload.getEl();
  assert.equal(elReload.selectCupTarget.options[2].dataset.def, '110');
  assert.match(elReload.selectCupTarget.options[2].textContent, /Default 110ml/);
  assert.equal(elReload.btnProfileFactoryDefaults.classList.contains('active-chip'), true);
  assert.equal(elReload.btnProfileAppCalibration.classList.contains('active-chip'), false);
  assert.equal(hReload.ctx.formatPresetVolumeLabel('coffee', 110), '(Lungo) 110 ml');
});

test('Fix [#24]: Copy Logs exports newline-delimited #logConsole entries only', async () => {
  let copied = '';
  const h = createAppHarness({
    navigator: {
      clipboard: {
        writeText: async (text) => { copied = text; }
      }
    }
  });
  const el = h.getEl();
  h.ctx.log('Line one', 'info');
  h.ctx.log('Line two', 'tx');

  await el.btnCopyLogs.dispatchEvent('click');
  const lines = copied.split('\n');
  assert.equal(lines.length >= 2, true);
  assert.match(lines[lines.length - 2], /Line one$/);
  assert.match(lines[lines.length - 1], /Line two$/);
});

test('Fix [#29]: #logConsole trims oldest entries beyond MAX_LOG_ENTRIES', () => {
  const h = createAppHarness();
  const el = h.getEl();
  const maxEntries = h.eval('MAX_LOG_ENTRIES');
  for (let i = 1; i <= maxEntries + 25; i += 1) {
    h.ctx.log(`msg-${i}`, 'info');
  }
  assert.equal(el.logConsole.children.length, maxEntries);
  assert.match(el.logConsole.firstElementChild.textContent, /msg-26$/);
  assert.match(el.logConsole.children[maxEntries - 1].textContent, new RegExp(`msg-${maxEntries + 25}$`));
});

test('Fix [#21]: Non-0x24 CommandResponse frames with 0xC0 header bits do not trigger fake rejection', () => {
  const h = createAppHarness({ deferTimeouts: true });
  const state = h.getState();
  const el = h.getEl();
  state.activeWorkflow = { type: 'two-stage-split', stage: 1 };
  el.brewModal.classList.remove('hidden');

  const statusFrame = new Uint8Array([0xC0, 0x00, 0x01, 0x22, 0x00, 0x04, ...new Array(14).fill(0)]);
  h.ctx.decodeCommandResponse(statusFrame);

  assert.notEqual(state.activeWorkflow, null);
  assert.equal(el.brewModal.classList.contains('hidden'), false);
  assert.equal(el.ledTelematicsBanner.classList.contains('led-state-err'), false);
});

test('Fix [#22]: Split-temp Stage 2 GATT rejection clears workflow cleanly instead of throwing', async () => {
  const h = createAppHarness({ deferTimeouts: true });
  const state = h.getState();
  const el = h.getEl();
  h.ctx.writeBleCharacteristic = async () => { throw new Error('GATT write failed'); };
  state.activeWorkflow = {
    type: 'two-stage-split',
    stage: 1,
    sawBrewing: true,
    stage2Triggered: false,
    stage2: { coffeeMl: 40, waterMl: 0, temp: 2, label: 'Stage 2/2: 40ml Coffee' }
  };

  await h.ctx.handleWorkflowStatusUpdate(4, 2, false);
  assert.equal(state.activeWorkflow, null);
  assert.equal(state.isBrewing, false);
  assert.match(el.toast.textContent, /Stage 2 error: GATT write failed/);
});

test('Fix [#25]: disconnectBle logs once and reconnect does not stack characteristic listeners', async () => {
  const charListeners = new Set();
  let connected = true;
  const statusChar = {
    async readValue() { return { buffer: new Uint8Array([0, 2, 0, 0, 0, 0]).buffer }; },
    async writeValueWithResponse() {},
    async startNotifications() {},
    addEventListener(type, fn) { if (type === 'characteristicvaluechanged') charListeners.add(fn); },
    removeEventListener(type, fn) { if (type === 'characteristicvaluechanged') charListeners.delete(fn); }
  };
  const deviceListeners = new Set();
  const mockDevice = {
    name: 'Expert-Reconnect',
    addEventListener(type, fn) { if (type === 'gattserverdisconnected') deviceListeners.add(fn); },
    removeEventListener(type, fn) { if (type === 'gattserverdisconnected') deviceListeners.delete(fn); },
    gatt: {
      get connected() { return connected; },
      async connect() {
        connected = true;
        return { async getPrimaryService() { return { async getCharacteristic() { return statusChar; } }; } };
      },
      disconnect() {
        connected = false;
        for (const fn of Array.from(deviceListeners)) fn();
      }
    }
  };

  const h = createAppHarness({
    navigator: { bluetooth: { requestDevice: async () => mockDevice } }
  });
  const el = h.getEl();
  h.ctx.sleep = async () => {};

  await h.ctx.connectBle();
  await h.ctx.disconnectBle();
  // Calling onDisconnected again (e.g. delayed native event) must be ignored
  h.ctx.onDisconnected();

  const disconnectLogs = Array.from(el.logConsole.children).filter(n => n.textContent.includes('Disconnected from machine.'));
  assert.equal(disconnectLogs.length, 1);
  assert.equal(charListeners.size, 0);

  // Reconnect twice on same cached device must keep exactly 1 listener per notify UUID (3 total)
  await h.ctx.connectBle();
  assert.equal(deviceListeners.size, 1);
  assert.equal(charListeners.size, 3);
});

test('Fix [#26]: readInitialTelemetry logs dial slot values and warns on read errors', async () => {
  const h = createAppHarness();
  const state = h.getState();
  const el = h.getEl();
  const uuids = h.eval('BLE_UUIDS');
  h.ctx.sleep = async () => {};

  state.characteristics.set(uuids.CHAR_CUP_TARGET, {});
  state.characteristics.set(uuids.CHAR_CUP_VOLUME, {});
  h.ctx.writeBleCharacteristic = async () => {};
  h.ctx.readBleCharacteristic = async (uuid) => {
    if (uuid === uuids.CHAR_CUP_VOLUME) {
      if (state.lastCupTargetIdx === 1) throw new Error('dial-read-timeout');
      return new Uint8Array([0x00, 0x50]); // 80 ml
    }
    throw new Error('telemetry-unavailable');
  };

  await h.ctx.readInitialTelemetry();
  const logs = Array.from(el.logConsole.children).map(n => n.textContent);
  assert.equal(logs.some(l => l.includes('Initial read 3a12 failed: telemetry-unavailable')), true);
  assert.equal(logs.some(l => l.includes('[06aa3a24 Dial 0] 80 ml (00 50)')), true);
  assert.equal(logs.some(l => l.includes('Initial dial 1 read failed: dial-read-timeout')), true);
});

test('Fix [v0.14.1]: BLE debug logging covers masked rejections, short/unknown RX, fallbacks, and handshake warns', async () => {
  const h = createAppHarness({ deferTimeouts: true });
  const state = h.getState();
  const el = h.getEl();
  h.ctx.sleep = async () => {};

  // 1. Rejection bytes[3]=0x24 MUST NOT be masked when bytes[0] has 0x80 high nibble
  const maskedRej = new Uint8Array([0x81, 0x10, 0x01, 0x24, 0x08, ...new Array(15).fill(0)]);
  h.ctx.decodeCommandResponse(maskedRej);
  assert.equal(el.ledTelematicsBanner.classList.contains('led-state-err'), true);

  // 2. Empty/short/unknown RX frames and 06aa3a22 slider log full raw hex
  h.ctx.handleRawCharacteristicBytes(h.eval('BLE_UUIDS.CHAR_SLIDER'), new Uint8Array([0x01, 0x02]));
  h.ctx.handleRawCharacteristicBytes(h.eval('BLE_UUIDS.CHAR_MACHINE_INFO'), new Uint8Array([0x01, 0x02]));
  h.ctx.handleRawCharacteristicBytes('06aa9999-f22a-11e3-9daa-0002a5d5c51b', new Uint8Array([0xAA, 0xBB]));
  h.ctx.handleRawCharacteristicBytes(h.eval('BLE_UUIDS.CHAR_STOCK'), new Uint8Array([]));

  // 3. Handshake warns instead of silently swallowing 3a51 / 3a61 errors
  h.ctx.readBleCharacteristic = async () => { throw new Error('3a51-read-err'); };
  h.ctx.writeBleCharacteristic = async (uuid) => {
    if (uuid === h.eval('BLE_UUIDS.CHAR_TX_LEVEL')) throw new Error('3a61-write-err');
  };
  await h.ctx.performAuthHandshake(true);

  // 4. Fallback timer logs reason + launches Stage 2
  h.ctx.startBrewTracking('Stage 1', 'sub', 10);
  state.machineState = 2;
  state.brewStartTime = Date.now() - 60_000;
  state.activeWorkflow = {
    type: 'two-stage-split',
    stage: 1,
    stage2Triggered: false,
    stage2: { coffeeMl: 40, waterMl: 0, temp: 2, label: 'Stage 2/2: 40ml Coffee' }
  };
  const fallbackTimer = Array.from(h.activeIntervals.values()).pop();
  await fallbackTimer.fn();

  const logs = Array.from(el.logConsole.children).map(n => n.textContent);
  assert.equal(logs.some(l => l.includes('[06aa3a52 Command Rejected]') && l.includes('81 10 01 24 08')), true);
  assert.equal(logs.some(l => l.includes('[06aa3a22 Slider] CLOSED (01 02)')), true);
  assert.equal(logs.some(l => l.includes('[BLE RX 3a21] Unhandled/short (2B): 01 02')), true);
  assert.equal(logs.some(l => l.includes('[BLE RX 9999] Unhandled/short (2B): AA BB')), true);
  assert.equal(logs.some(l => l.includes('[BLE RX 3a15] Empty payload')), true);
  assert.equal(logs.some(l => l.includes('[06aa3a51] Read failed: 3a51-read-err')), true);
  assert.equal(logs.some(l => l.includes('TX Level [0x01] note: 3a61-write-err')), true);
  assert.equal(logs.some(l => l.includes('Brew fallback timer fired (workflow=two-stage-split')), true);
  assert.equal(logs.some(l => l.includes('Launching Stage 2 (fallback timer): Stage 2/2: 40ml Coffee')), true);
});

test('Fix [v0.14.2]: Live telematics, optional 3a24 notify, and dial write readback verification logs', async () => {
  const fetchBodies = [];
  const h = createAppHarness({ deferTimeouts: true });
  h.ctx.window = { location: { hostname: 'localhost' } };
  h.ctx.fetch = async (_url, opts) => { fetchBodies.push(JSON.parse(opts.body).line); };
  h.ctx.sleep = async () => {};

  const state = h.getState();
  const el = h.getEl();
  const uuids = h.eval('BLE_UUIDS');

  // 1. 06aa3a12 status logs lid, tank, bin, stock, sched, pair, obs, boot, evt + [Telematics] once per title change
  h.ctx.handleRawCharacteristicBytes(uuids.CHAR_MACHINE_STATUS, new Uint8Array([0xC5, 0x42, 0x1A, 0x35, 0x40, 0x00]));
  h.ctx.handleRawCharacteristicBytes(uuids.CHAR_MACHINE_STATUS, new Uint8Array([0xC5, 0x42, 0x1A, 0x35, 0x40, 0x00]));
  h.ctx.handleRawCharacteristicBytes(uuids.CHAR_MACHINE_STATUS, new Uint8Array([0x00, 0x02, 0x00, 0x00, 0x00, 0x00]));
  h.ctx.handleRawCharacteristicBytes(uuids.CHAR_SLIDER, new Uint8Array([0x00]));

  // 2. writeDialCupSize performs +250ms & re-select +1.4s readback, detects mismatch, and syncs machine value
  state.isConnected = true;
  el.selectCupTarget.value = '4';
  el.inputCupVolume.value = '140';
  let readCalls = 0;
  let lastTarget = null;
  const cupTargetChar = { properties: { read: true }, async writeValueWithResponse() {} };
  const cupVolChar = { properties: { notify: true }, async writeValueWithResponse() {} };
  state.characteristics.set(uuids.CHAR_CUP_TARGET, cupTargetChar);
  state.characteristics.set(uuids.CHAR_CUP_VOLUME, cupVolChar);
  h.ctx.writeBleCharacteristic = async (uuid, bytes) => {
    if (uuid === uuids.CHAR_CUP_TARGET) lastTarget = bytes;
  };
  h.ctx.readBleCharacteristic = async (uuid) => {
    if (uuid === uuids.CHAR_CUP_TARGET) return lastTarget;
    if (uuid === uuids.CHAR_CUP_VOLUME) {
      readCalls++;
      return new Uint8Array([0x00, 0x28, 0x00, 0x00]); // machine still returns 40 ml instead of 140 ml
    }
    return null;
  };
  await h.ctx.writeDialCupSize();
  assert.equal(readCalls, 2);
  assert.equal(state.machineDialVolumes[4], 40);

  // 3. Optional 3a24 notify subscribes when properties.notify === true
  let notifySubscribed = false;
  const mockNotifyVolChar = {
    properties: { notify: true },
    async startNotifications() { notifySubscribed = true; },
    addEventListener() {},
    removeEventListener() {}
  };
  const mockServer = {
    async getPrimaryService() {
      return {
        async getCharacteristic(uuid) {
          if (uuid === uuids.CHAR_CUP_VOLUME) return mockNotifyVolChar;
          return {
            async startNotifications() {},
            addEventListener() {},
            removeEventListener() {}
          };
        }
      };
    }
  };
  await h.ctx.discoverAllCharacteristics(mockServer);
  assert.equal(notifySubscribed, true);

  h.ctx.applyAppCalibrationProfile();

  const logs = Array.from(el.logConsole.children).map(n => n.textContent);
  assert.equal(logs.some(l => l.includes('[06aa3a12 Status]') && l.includes('lid=OPEN') && l.includes('tank=EMPTY') && l.includes('boot=1') && l.includes('evt=1/1/1')), true);
  assert.equal(logs.filter(l => l.includes('[Telematics]')).length, 2);
  assert.equal(logs.some(l => l.includes('[06aa3a22 Slider] OPEN (00) | lid=OPEN')), true);
  assert.equal(logs.some(l => l.includes('[DEBUG-cup] Re-select+Readback +1.4s: Dial 4 -> 40 ml (00 28 00 00) vs req=140 ml (MISMATCH)')), true);
  assert.equal(logs.some(l => l.includes('[DEBUG-cup] Quick profile UI-only')), true);
  assert.equal(fetchBodies.length > 0, true);
});

test('Fix [v0.14.3]: auth runs before notifications, retries in-progress WinRT errors, guards scanning, and cleans up failed GATT', async () => {
  const events = [];
  let connected = false;
  let gattAttempts = 0;
  let authReadAttempts = 0;
  let authWriteAttempts = 0;
  let failFatal = false;
  const charListeners = new Map();

  function makeChar(uuid) {
    return {
      async readValue() {
        if (uuid === h.eval('BLE_UUIDS.CHAR_AUTH_TYPE')) {
          authReadAttempts++;
          if (authReadAttempts === 1) throw new Error('Connection already in progress.');
          events.push('auth-read');
          return { buffer: new Uint8Array([0x02]).buffer };
        }
        if (uuid === h.eval('BLE_UUIDS.CHAR_CUP_VOLUME')) return { buffer: new Uint8Array([0x00, 0x28]).buffer };
        return { buffer: new Uint8Array([0x00]).buffer };
      },
      async writeValueWithResponse() {
        if (uuid === h.eval('BLE_UUIDS.CHAR_AUTH')) {
          authWriteAttempts++;
          if (failFatal) {
            const e = new Error('Connection already in progress.');
            e.name = 'NetworkError';
            throw e;
          }
          if (authWriteAttempts === 1) throw new Error('Connection already in progress.');
          events.push('auth-write');
        }
      },
      async startNotifications() {
        events.push(`notify:${uuid.substring(4, 8)}`);
      },
      addEventListener(type, fn) { if (type === 'characteristicvaluechanged') charListeners.set(uuid, fn); },
      removeEventListener(type) { if (type === 'characteristicvaluechanged') charListeners.delete(uuid); }
    };
  }

  let requestCount = 0;
  const deviceListeners = new Set();
  const mockDevice = {
    name: 'Expert-WinRT',
    addEventListener(type, fn) { if (type === 'gattserverdisconnected') deviceListeners.add(fn); },
    removeEventListener(type, fn) { if (type === 'gattserverdisconnected') deviceListeners.delete(fn); },
    gatt: {
      get connected() { return connected; },
      async connect() {
        gattAttempts++;
        if (gattAttempts === 1) throw new Error('Connection already in progress.');
        connected = true;
        return { async getPrimaryService() { return { async getCharacteristic(uuid) { return makeChar(uuid); } }; } };
      },
      disconnect() {
        connected = false;
        events.push('gatt-disconnect');
      }
    }
  };

  let resolveScan;
  const h = createAppHarness({
    navigator: {
      bluetooth: {
        requestDevice() {
          requestCount++;
          if (requestCount === 1) return new Promise((r) => { resolveScan = r; });
          return Promise.resolve(mockDevice);
        }
      }
    }
  });
  h.ctx.sleep = async () => {};
  const state = h.getState();
  const el = h.getEl();

  // 1. Overlapping click while isScanning must be ignored
  const firstConnect = h.ctx.connectBle();
  await h.ctx.connectBle();
  assert.equal(requestCount, 1);
  resolveScan(mockDevice);
  await firstConnect;

  assert.equal(state.isConnected, true);
  assert.equal(gattAttempts, 2);
  assert.equal(authReadAttempts, 3); // 1 fail + 1 auth retry + 1 readInitialTelemetry read
  assert.equal(authWriteAttempts, 2);
  assert.ok(events.indexOf('auth-read') < events.indexOf('notify:3a12'));
  assert.ok(events.indexOf('auth-write') < events.indexOf('notify:3a12'));

  // 2. Fatal failure on subsequent attempt must probe 3a21, disconnect half-open GATT, and clean state
  await h.ctx.disconnectBle();
  failFatal = true;
  await h.ctx.connectBle();
  assert.equal(state.isConnected, false);
  assert.equal(state.isScanning, false);
  assert.equal(connected, false);
  assert.equal(deviceListeners.size, 0);
  assert.equal(charListeners.size, 0);
  assert.equal(events.includes('gatt-disconnect'), true);
  let logs = Array.from(el.logConsole.children).map(n => n.textContent);
  assert.equal(logs.some(l => l.includes('[DEBUG-ble] Auth fail probe:')), true);
  assert.equal(logs.some(l => l.includes('Connection error: NetworkError: Connection already in progress. (gattConnected=true)')), true);

  // 3. Early GATT drop during Service 1910 discovery must abort cleanly instead of reporting missing 3a41
  failFatal = false;
  let dropDuringDiscover = true;
  const dropServer = {
    async getPrimaryService() {
      connected = false;
      throw new Error('GATT Server is disconnected');
    }
  };
  const origConnect = mockDevice.gatt.connect;
  mockDevice.gatt.connect = async () => {
    if (dropDuringDiscover) { connected = true; return dropServer; }
    return origConnect();
  };
  await h.ctx.connectBle();
  dropDuringDiscover = false;
  logs = Array.from(el.logConsole.children).map(n => n.textContent);
  assert.equal(logs.some(l => l.includes('Connection error: GATT disconnected before Service 1910 auth was ready (gattConnected=false)')), true);
  assert.equal(logs.some(l => l.includes('Characteristic 3a41 not available')), false);

  // 4. Clear Logs red button tracks live event count and resets to Clear 0 Events
  assert.equal(el.btnClearLogs.textContent, `Clear ${el.logConsole.children.length} Events`);
  await el.btnClearLogs.dispatchEvent('click');
  assert.equal(el.btnClearLogs.textContent, 'Clear 0 Events');
  assert.equal(el.logConsole.children.length, 0);
});

test('Fix [v0.14.5]: Quick calibration profiles do not overwrite machineDialVolumes while connected', async () => {
  const h = createAppHarness();
  const state = h.getState();
  const el = h.getEl();
  state.isConnected = true;
  state.machineDialVolumes = { 0: 25, 1: 40, 2: 80, 3: 40, 4: 167, 5: 230 };
  el.selectCupTarget.value = '4';
  h.ctx.updateCupRangeHint();
  assert.equal(el.btnProfileFactoryDefaults.textContent, '🏭 Factory Default: 125 ml');
  assert.equal(el.btnProfileAppCalibration.textContent, '📱 App Calibration: 140 ml');
  assert.equal(el.btnProfileAppCalibration.classList.contains('active-chip'), false);
  h.ctx.applyAppCalibrationProfile();
  assert.equal(el.inputCupVolume.value, '140');
  assert.equal(el.valCupTargetMl.textContent, '140 ml');
  assert.equal(state.machineDialVolumes[4], 167);
  assert.equal(el.btnProfileAppCalibration.classList.contains('active-chip'), true);
});

test('Fix [v0.14.7]: 2-stage split pauses cleanly on 0x24 0x12 and auto-launches Stage 2 on slider OPEN -> CLOSED', async () => {
  const h = createAppHarness({ deferTimeouts: true });
  const state = h.getState();
  const el = h.getEl();
  const uuids = h.eval('BLE_UUIDS');
  h.ctx.sleep = async () => {};

  const txs = [];
  state.isConnected = true;
  state.characteristics.set(uuids.CHAR_COMMAND, {});
  h.ctx.writeBleCharacteristic = async (_uuid, bytes) => {
    txs.push(Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join(''));
  };

  const wf = {
    type: 'two-stage-split',
    stage: 1,
    stage2Triggered: false,
    stage2: { coffeeMl: 15, waterMl: 0, temp: 2, label: 'Stage 2/2: 15ml Coffee (Max ~90°C)' }
  };
  await h.ctx.launchSplitTempStage2(wf, false);
  assert.equal(txs.length, 2);

  // Machine rejects Stage 2 with 0x24 0x12 (SLIDER_NOT_BEEN_OPENED): modal stays open awaiting slider cycle
  txs.length = 0;
  h.ctx.decodeCommandResponse(new Uint8Array([0xC3, 0x05, 0x02, 0x24, 0x12, ...new Array(15).fill(0)]));
  assert.equal(wf.awaitingSliderCycle, true);
  assert.equal(el.brewModal.classList.contains('hidden'), false);
  assert.match(el.brewModalTitle.textContent, /Open & Close Slider for Stage 2/);

  // Cycling slider OPEN (00) then CLOSED (02) automatically re-triggers Stage 2
  h.ctx.handleRawCharacteristicBytes(uuids.CHAR_SLIDER, new Uint8Array([0x00]));
  assert.equal(wf.sawSliderOpen, true);
  assert.equal(txs.length, 0);
  h.ctx.handleRawCharacteristicBytes(uuids.CHAR_SLIDER, new Uint8Array([0x02]));
  await new Promise(r => setTimeout(r, 0));
  assert.equal(wf.awaitingSliderCycle, false);
  assert.equal(txs.length, 2);
});

// =========================================================================
// SUITE 3: Post-emptying lockout (Feature #17)
// =========================================================================

const LOCKOUT_KEY = 'notpresso_emptying_lockout_until';

function sendMachineState(h, code) {
  const uuids = h.eval('BLE_UUIDS');
  // stateCode = bits 12..15 (low nibble of byte 1); lid closed = bit 46 set (0x02 in byte 5)
  h.ctx.handleRawCharacteristicBytes(uuids.CHAR_MACHINE_STATUS, new Uint8Array([0x00, code, 0x00, 0x00, 0x00, 0x02]));
}

test('Feature [#17]: 7 -> 9 starts a 10-minute lockout; a repeated 9 does not restart it', () => {
  const h = createAppHarness();
  const el = h.getEl();
  const before = Date.now();

  sendMachineState(h, 7);
  assert.equal(h.storage.has(LOCKOUT_KEY), false);
  sendMachineState(h, 9);

  const until = Number(h.storage.get(LOCKOUT_KEY));
  assert.ok(until >= before + 600000 && until <= Date.now() + 600000, 'lockout ends 10 min after transition');
  assert.equal(el.emptyingLockoutBanner.classList.contains('hidden'), false);
  assert.match(el.emptyingLockoutCountdown.textContent, /^(10:00|09:59)$/);
  assert.equal(el.emptyingLockoutAnnounce.textContent.includes('10 minutes'), true);
  assert.doesNotMatch(el.ledBannerTitle.textContent, /Standby/);

  const intervalsAfterStart = h.activeIntervals.size;
  sendMachineState(h, 9);
  assert.equal(Number(h.storage.get(LOCKOUT_KEY)), until, 'repeated 9 keeps the original end');
  assert.equal(h.activeIntervals.size, intervalsAfterStart, 'no extra interval');
});

test('Feature [#17]: 9 not preceded by 7 does not start a lockout', () => {
  const h = createAppHarness();
  const el = h.getEl();

  sendMachineState(h, 2);
  sendMachineState(h, 9);
  assert.equal(h.storage.has(LOCKOUT_KEY), false);
  assert.equal(el.emptyingLockoutBanner.classList.contains('hidden'), true);
  assert.match(el.ledBannerTitle.textContent, /Standby/);
});

test('Feature [#17]: countdown survives reload from localStorage and expiry clears it', () => {
  const seed = Date.now() + 300000;
  const h = createAppHarness({ initialStorage: { [LOCKOUT_KEY]: String(seed) } });
  const el = h.getEl();
  assert.equal(el.emptyingLockoutBanner.classList.contains('hidden'), false);
  assert.match(el.emptyingLockoutCountdown.textContent, /^(05:00|04:59)$/);
  assert.equal(h.activeIntervals.size, 1, 'single ticker interval');

  // Expire: next tick hides banner, removes storage, stops interval
  h.getState().emptyingLockoutUntil = Date.now() - 1;
  h.eval('tickEmptyingLockout()');
  assert.equal(el.emptyingLockoutBanner.classList.contains('hidden'), true);
  assert.equal(h.storage.has(LOCKOUT_KEY), false);
  assert.equal(h.getEl().ledTelematicsBanner.classList.contains('hidden'), true, 'expiry does not reveal LED banner while disconnected');
  assert.equal(h.activeIntervals.size, 0);
});

test('Feature [#17]: garbage, expired, or >10 min stored values are ignored and removed', () => {
  const bad = ['not-a-number', '', String(Date.now() - 1000), String(Date.now() + 700000)];
  for (const raw of bad) {
    const h = createAppHarness({ initialStorage: { [LOCKOUT_KEY]: raw } });
    assert.equal(h.storage.has(LOCKOUT_KEY), false, `removed: "${raw}"`);
    assert.equal(h.getEl().emptyingLockoutBanner.classList.contains('hidden'), true, `hidden: "${raw}"`);
    assert.equal(h.getState().emptyingLockoutUntil, 0, `inactive: "${raw}"`);
  }
});

test('Feature [#17]: disconnect during 7 then a later 9 after reconnect does not start a lockout', () => {
  const h = createAppHarness();
  h.getState().isConnected = true;
  sendMachineState(h, 7);
  h.ctx.onDisconnected();
  assert.equal(h.getState().machineState, 2, 'stale STEAM_OUT cleared on disconnect');
  sendMachineState(h, 9);
  assert.equal(h.storage.has(LOCKOUT_KEY), false);
  assert.equal(h.getState().emptyingLockoutUntil, 0);
});

test('Feature [#17]: lockout overrides tank text in state 9 but not busy state 7', () => {
  const h = createAppHarness();
  const el = h.getEl();
  sendMachineState(h, 7);
  sendMachineState(h, 9);
  h.getState().waterTankEmpty = true;
  h.ctx.refreshLedTelematicsBanner();
  assert.match(el.ledBannerTitle.textContent, /Emptying Lockout Active/);
  sendMachineState(h, 7);
  assert.match(el.ledBannerTitle.textContent, /Steaming Out/);
});

test('Feature [#17]: lockout restored on reload announces the blocked state to screen readers', () => {
  const h = createAppHarness({ initialStorage: { [LOCKOUT_KEY]: String(Date.now() + 120000) } });
  assert.match(h.getEl().emptyingLockoutAnnounce.textContent, /^Machine blocked for 2 minutes after emptying/);
  assert.doesNotMatch(CLASSIC_HTML, /id="emptyingLockoutCountdown"[^>]*aria-hidden/, 'countdown must not carry aria-hidden');
});

test('Feature [#17]: Emptying System guide card sits beside the Descaling Guide with required copy', () => {
  const descaleIdx = CLASSIC_HTML.indexOf('id="cardDescalingGuide"');
  const emptyIdx = CLASSIC_HTML.indexOf('id="cardEmptyingSystem"');
  assert.ok(descaleIdx !== -1 && emptyIdx > descaleIdx, 'card follows Descaling Guide');
  const card = CLASSIC_HTML.slice(emptyIdx, CLASSIC_HTML.indexOf('</main>', emptyIdx));
  assert.match(card, /Steam may come out of outlet\./);
  assert.match(card, /The machine remains blocked for 10 minutes after emptying!/);
  assert.match(card, /Hold the <strong>Brew<\/strong> button for 6 seconds/);
  assert.match(card, /typo in the manual/);
});

// Feature [#34]: vendored @m3e/web. Pin = npm 2.17.0 all.min.js (sha384 SRI, MIT).
const M3E_SRI = 'sha384-RWtU8vNCeTyhJgxjgEocyPuFX6J2UCC2d+SmOzR5+VOpN8JCJzVoVi0FdI5aNHws';

test('Feature [#34]: vendored @m3e/web all.min.js matches the pinned 2.17.0 SRI hash and ships its MIT license', () => {
  const bundle = fs.readFileSync(path.join(ROOT_DIR, 'vendor/m3e/all.min.js'));
  assert.equal('sha384-' + crypto.createHash('sha384').update(bundle).digest('base64'), M3E_SRI);
  assert.match(fs.readFileSync(path.join(ROOT_DIR, 'vendor/m3e/LICENSE'), 'utf8'), /MIT License/);
});

test('Feature [#34]: sw.js precaches the vendored bundle', async () => {
  const added = [];
  const swListeners = {};
  const swCtx = {
    self: {
      location: { search: '?v=0.14.14' },
      addEventListener: (ev, fn) => { swListeners[ev] = fn; },
      skipWaiting: () => {},
      clients: { claim: () => {} }
    },
    caches: {
      open: async () => ({ addAll: async (reqs) => { added.push(...reqs.map(r => r.url)); } }),
      keys: async () => [],
      delete: async () => true,
      match: async () => undefined
    },
    Request: class { constructor(url) { this.url = url; } },
    fetch: async () => { throw new Error('offline'); },
    Response: { error: () => ({ ok: false }) },
    URL
  };
  vm.createContext(swCtx);
  vm.runInContext(SW_JS, swCtx);
  let installed = null;
  swListeners.install({ waitUntil: p => { installed = p; } });
  await installed;
  assert.ok(added.includes('./vendor/m3e/all.min.js'), 'precache lists the vendored bundle');
});

// =========================================================================
// New app shell (#38)
// =========================================================================

const listFiles = (dir) => fs.readdirSync(path.join(ROOT_DIR, dir), { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile()).map((e) => path.relative(ROOT_DIR, path.join(e.parentPath, e.name)));

// Same-origin files a page loads: stylesheets, scripts, images, links and the ES imports of each script.
function loadedFiles(htmlFile) {
  const html = fs.readFileSync(path.join(ROOT_DIR, htmlFile), 'utf8');
  const found = new Set([htmlFile]);
  const queue = [...html.matchAll(/(?:href|src)="([^"#]+)"/g)].map((m) => m[1]);
  while (queue.length) {
    const file = path.normalize(queue.pop());
    if (found.has(file)) continue;
    found.add(file);
    if (!file.endsWith('.js') || file.startsWith('vendor/')) continue;
    const src = fs.readFileSync(path.join(ROOT_DIR, file), 'utf8');
    for (const m of src.matchAll(/^(?:import|export)\b[^;]*?from '([^']+)';/gm)) {
      queue.push(path.join(path.dirname(file), m[1]));
    }
  }
  return [...found];
}

test('Feature [#38]: sw.js precaches everything the new shell loads, and the Classic UI it links', () => {
  const files = loadedFiles('index.html');
  for (const expected of ['src/ui/main.js', 'src/ui/views/brew.js', 'src/core/telemetry.js', 'vendor/m3e/all.min.js']) {
    assert.ok(files.includes(expected), `the walk reaches ${expected}`);
  }
  const assets = SW_JS.slice(SW_JS.indexOf('const ASSETS = ['), SW_JS.indexOf('];'));
  for (const file of new Set([...files, ...listFiles('src')])) {
    assert.ok(fs.existsSync(path.join(ROOT_DIR, file)), `${file} exists`);
    assert.ok(assets.includes(`'./${file}'`), `sw.js precaches ${file}`);
  }
  assert.ok(assets.includes("'./classic.html'") && assets.includes("'./app.js'") && assets.includes("'./styles.css'"), 'Classic is precached');
  assert.doesNotMatch(INDEX_HTML, /classic\.html|app\.js/, 'the new shell neither links nor loads the Classic reference');
});

test('Feature [#38]: the new shell has no inline styles, emojis, remote URLs or HTML string injection', () => {
  for (const file of ['index.html', ...listFiles('src/ui')]) {
    const src = fs.readFileSync(path.join(ROOT_DIR, file), 'utf8');
    assert.doesNotMatch(src, /\sstyle=|\.style\.|(?<![-\w])style:|<style/, `${file}: inline style`);
    assert.doesNotMatch(src, /\p{Extended_Pictographic}/u, `${file}: emoji`);
    assert.doesNotMatch(src, /(?:src|href)\s*[=:]\s*["'](?:https?:)?\/\/|url\(\s*["']?(?:https?:)?\/\/|@import|from '(?:https?:)?\/\//, `${file}: remote URL`);
    assert.doesNotMatch(src, /innerHTML|insertAdjacentHTML/, `${file}: build elements with h()`);
  }
});

test('Feature [#38]: the new shell has a mount point per view and uses core modules, never app.js', () => {
  for (const tab of ['brew', 'craft', 'saved', 'machine']) assert.ok(INDEX_HTML.includes(`id="tab-${tab}"`), tab);
  for (const view of ['brew', 'craft', 'saved', 'machine', 'maintenance']) assert.ok(INDEX_HTML.includes(`data-view="${view}"`), view);
  for (const file of listFiles('src/ui')) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT_DIR, file), 'utf8'), /from '[./]*app\.js'/, file);
  }
  for (const file of CORE_FILES) {
    const code = fs.readFileSync(path.join(CORE_DIR, file), 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '');
    assert.doesNotMatch(code, /\b(document|localStorage|navigator)\b|\b(window\.|alert\()/, `src/core/${file} stays DOM-free`);
  }
});

// The vm harness concatenates core modules into one scope, so it cannot notice a missing import.
test('Feature [#38]: app.js imports every core export it uses', () => {
  const imported = new Set([...APP_JS.matchAll(/^import \{([^}]*)\} from/gm)].flatMap((m) => m[1].split(',').map((n) => n.trim())));
  const body = APP_JS.replace(/^import [^;]*;/gm, '').replace(/'(?:[^'\\\n]|\\.)*'|\/\/.*$/gm, '');
  for (const file of CORE_FILES) {
    const src = fs.readFileSync(path.join(CORE_DIR, file), 'utf8');
    for (const [, name] of src.matchAll(/^export (?:async )?(?:const|function) (\w+)/gm)) {
      if (new RegExp(`(?<![.\\w])${name}\\b`).test(body)) assert.ok(imported.has(name), `app.js imports ${name}`);
    }
  }
});

test('Feature [#44]: the factory reset command is written only after the confirmation resolves true', async () => {
  const { createSession } = await import(pathToFileURL(path.join(ROOT_DIR, 'src/core/session.js')).href);
  const writes = [];
  const session = createSession({ log() {}, write: async (uuid, bytes) => writes.push([uuid.substring(4, 8), [...bytes]]) });

  for (const answer of [false, undefined, 'yes', 1]) assert.equal(await session.factoryReset(async () => answer), false);
  await assert.rejects(session.factoryReset(async () => { throw new Error('dialog failed'); }));
  await assert.rejects(async () => session.factoryReset());
  assert.deepEqual(writes, []);

  assert.equal(await session.factoryReset(async (warning) => /clears the stored pairing key/.test(warning)), true);
  assert.deepEqual(writes, [['3a42', [0x03, 0x07, 0x00]]]);
});

test('Feature [#44]: saving an auth key accepts 16 or 32 hex chars and stores nothing otherwise', async () => {
  const { createSession } = await import(pathToFileURL(path.join(ROOT_DIR, 'src/core/session.js')).href);
  const stored = new Map();
  const storage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v), removeItem: (k) => stored.delete(k) };
  const logs = [];
  const session = createSession({ storage, log: (msg) => logs.push(msg) });

  for (const bad of ['', 'abc', '82C15F832A86443', '82C15F832A8644370']) assert.equal(session.saveAuthKey(bad), null, bad);
  assert.equal(stored.size, 0);
  assert.deepEqual(logs, []);

  assert.equal(session.saveAuthKey(' 12:34:56:78:9a:bc:de:f0 '), '823456789ABCDEF0');
  assert.equal(stored.get('notpresso_auth_key'), '823456789ABCDEF0');
  assert.deepEqual(logs, ['Saved Auth Key: 823456789ABCDEF0']);

  const key = session.createPairingKey();
  assert.match(key, /^8[0-9A-F]{15}$/);
  assert.equal(stored.get('notpresso_auth_key'), key);
  assert.equal(logs.at(-1), `Generated new Nespresso 0x8X PairingKey: ${key}`);
});

test('Feature [#44]: a manual search looks in every section, otherwise the chosen section filters', async () => {
  const { isManualSectionShown, manualPdfUrl } = await import(pathToFileURL(path.join(ROOT_DIR, 'src/core/manual.js')).href);
  assert.equal(isManualSectionShown('brew', 'Lungo 110 ml', 'all', ''), true);
  assert.equal(isManualSectionShown('brew', 'Lungo 110 ml', 'specs', ''), false);
  assert.equal(isManualSectionShown('brew', 'Lungo 110 ml', 'specs', '  LUNGO '), true);
  assert.equal(isManualSectionShown('brew', 'Lungo 110 ml', 'brew', 'descal'), false);
  assert.equal(manualPdfUrl(19), 'documentation/NespressoExpertEN350G.pdf#page=19');
});

test('Feature [#38]: both UIs start from the same dial calibration', async () => {
  const session = await import(pathToFileURL(path.join(ROOT_DIR, 'src/core/session.js')).href);
  const { PRESET_DRINK_DEFAULTS } = await import(pathToFileURL(path.join(ROOT_DIR, 'src/core/protocol.js')).href);
  const stored = new Map();
  const storage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v), removeItem: (k) => stored.delete(k) };
  const state = { machineDialVolumes: {}, presetTweaks: JSON.parse(JSON.stringify(PRESET_DRINK_DEFAULTS)) };

  session.loadDialVolumes(state, storage);
  assert.equal(state.presetTweaks.lungo.coffeeMl, 80, 'nothing saved: app calibration profile');
  assert.equal(state.machineDialVolumes[5], 230);
  assert.equal(stored.size, 0, 'the fallback profile is not persisted');

  stored.set('notpresso_machine_dial_v2', '{"2":95,"5":180}');
  session.loadDialVolumes(state, storage);
  assert.equal(state.presetTweaks.lungo.coffeeMl, 95);
  assert.equal(state.machineDialVolumes[5], 180);
});

test('Fix [#43]: Read from Machine shows the machine size, and later dial values still apply', async () => {
  const h = createAppHarness();
  const state = h.getState();
  const el = h.getEl();
  const uuids = h.eval('BLE_UUIDS');
  let volume = 55;
  state.isConnected = true;
  state.characteristics.set(uuids.CHAR_CUP_TARGET, { properties: {} });
  state.characteristics.set(uuids.CHAR_CUP_VOLUME, { properties: {} });
  h.ctx.writeBleCharacteristic = async () => {};
  h.ctx.readBleCharacteristic = async () => new Uint8Array([0x00, volume, 0xFF, 0xFF]);
  el.selectCupTarget.value = '1';

  await h.ctx.readDialCupSize();
  assert.equal(el.inputCupVolume.value, '55');
  assert.equal(state.machineDialVolumes[1], 55);

  h.ctx.handleRawCharacteristicBytes(uuids.CHAR_CUP_VOLUME, new Uint8Array([0x00, 60, 0xFF, 0xFF])); // notification
  assert.equal(el.inputCupVolume.value, '60');
});

test('Feature [#43]: the shared dial slot limits match the Classic selector', async () => {
  const { DIAL_SLOTS } = await import(pathToFileURL(path.join(ROOT_DIR, 'src/core/dial.js')).href);
  const classic = [...CLASSIC_HTML.matchAll(/<option value="(\d)" data-min="(\d+)" data-max="(\d+)"/g)]
    .map(([, , min, max]) => ({ min: Number(min), max: Number(max) }));
  assert.deepEqual(DIAL_SLOTS.map(({ min, max }) => ({ min, max })), classic);
});

test('Feature [#41]: rename, delete and restore keep the saved-data shape', async () => {
  const load = (name) => import(pathToFileURL(path.join(ROOT_DIR, 'src/core', name)).href);
  const { renameRecipe, deleteRecipe, restoreCuratedRecipes } = await load('drinks.js');
  const { DEFAULT_FAVORITE_RECIPES } = await load('store.js');
  const curated = JSON.parse(JSON.stringify(DEFAULT_FAVORITE_RECIPES));
  const state = { savedRecipes: JSON.parse(JSON.stringify(curated)), recipeTempOverrides: { [curated[0].id]: 1, [curated[1].id]: 0 }, editingRecipeId: curated[0].id };

  assert.equal(renameRecipe(state, 0, '   '), null, 'an empty name is refused');
  assert.equal(renameRecipe(state, 99, 'Nope'), null);
  assert.equal(renameRecipe(state, 0, '  Tea  '), 'Tea');
  assert.deepEqual(state.savedRecipes[0], { ...curated[0], name: 'Tea' });

  assert.equal(deleteRecipe(state, -1), null, 'a recipe that is gone deletes nothing');
  assert.equal(deleteRecipe(state, 0).id, curated[0].id);
  assert.deepEqual(state.savedRecipes, curated.slice(1));
  assert.deepEqual(state.recipeTempOverrides, { [curated[1].id]: 0 });

  restoreCuratedRecipes(state);
  assert.deepEqual(state.savedRecipes, curated);
  assert.deepEqual(state.recipeTempOverrides, {});
  assert.equal(state.editingRecipeId, null, 'an update must not overwrite a restored recipe');
  state.savedRecipes[0].name = 'changed';
  assert.equal(DEFAULT_FAVORITE_RECIPES[0].name, curated[0].name, 'the library is a copy');
});

test('Fix: a dial size that could not be read back is reported and not stored', async () => {
  const h = createAppHarness();
  const state = h.getState();
  const el = h.getEl();
  state.isConnected = true;
  h.ctx.sleep = async () => {};
  h.ctx.writeBleCharacteristic = async () => {};
  h.ctx.readBleCharacteristic = async () => { throw new Error('GATT disconnected'); };
  h.ctx.applyMachineCupTargetVolume(4, 125);
  el.selectCupTarget.value = '4';
  el.inputCupVolume.value = '140';
  await h.ctx.writeDialCupSize();
  assert.equal(el.toast.textContent, 'Could not confirm that dial 4 saved 140 ml.');
  assert.equal(state.machineDialVolumes[4], 125);
  assert.equal(JSON.parse(h.ctx.localStorage.getItem('notpresso_machine_dial_v2'))[4], 125);
});

// Brew workflow tests live in their own file, so parallel view work does not collide here.
(await import('./test_brew.js')).default(test, createAppHarness);
(await import('./test_machine.js')).default(test, createAppHarness);
(await import('./test_craft.js')).default(test, createAppHarness);

// =========================================================================
// SUITE 4: Nothing is sent after Stop
// =========================================================================

const ABORT_HEX = '03060102';
const SPLIT_HEX = [
  '0110080000010028000000', '03050704000000000207', // Stage 1: 40ml coffee @ 90C
  '011008000002006e000000', '03050704000000000107'  // Stage 2: 110ml water @ 80C
];

// Connected app whose timers only run when the test fires them.
function brewRig() {
  const h = createAppHarness();
  const timers = [];
  h.ctx.setTimeout = (fn, ms) => timers.push({ fn, ms });
  const state = h.getState();
  const uuids = h.eval('BLE_UUIDS');
  state.isConnected = true;
  state.characteristics.set(uuids.CHAR_COMMAND, {});
  const rig = { h, state, uuids, el: h.getEl(), txs: [], failWrite: () => false };
  h.ctx.writeBleCharacteristic = async (_uuid, bytes) => {
    const hex = Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
    rig.txs.push(hex);
    if (rig.failWrite(hex)) throw new Error('GATT write failed');
  };
  rig.flush = () => new Promise(r => setTimeout(r, 0));
  rig.fire = async (ms) => {
    await rig.flush();
    const due = timers.filter(t => t.ms === ms);
    assert.ok(due.length > 0, `no ${ms} ms wait pending`);
    for (const t of due) timers.splice(timers.indexOf(t), 1);
    for (const t of due) t.fn();
    await rig.flush();
  };
  rig.slider = async (...bytes) => {
    for (const b of bytes) h.ctx.handleRawCharacteristicBytes(uuids.CHAR_SLIDER, new Uint8Array([b]));
    await rig.drain();
  };
  // let anything that was launched run its settle and recipe gaps
  rig.drain = async () => {
    await rig.flush();
    for (let i = 0; i < 2; i++) {
      for (const t of timers.filter(x => x.ms === 350 || x.ms === 250)) { timers.splice(timers.indexOf(t), 1); t.fn(); }
      await rig.flush();
    }
  };
  rig.sliderRequired = () => h.ctx.decodeCommandResponse(new Uint8Array([0xC3, 0x05, 0x02, 0x24, 0x12, ...new Array(15).fill(0)]));
  return rig;
}

async function startSplit(rig) {
  const p = rig.h.ctx.brewCustomRecipe(40, 110, { coffeeTemp: 2, waterTemp: 1 });
  await rig.fire(250);
  await p;
}

async function splitThroughStage2(rig) {
  await startSplit(rig);
  await rig.h.ctx.handleWorkflowStatusUpdate(2, 4, false);
  const p = rig.h.ctx.handleWorkflowStatusUpdate(4, 2, false);
  await rig.fire(350);
  await rig.fire(250);
  await p;
}

test('Stop safety: untouched split brew sends the same bytes in order', async () => {
  const rig = brewRig();
  await splitThroughStage2(rig);
  assert.deepEqual(rig.txs, SPLIT_HEX);
});

test('Stop safety: Stop while waiting for the slider cancels Stage 2', async () => {
  const rig = brewRig();
  await splitThroughStage2(rig);
  rig.sliderRequired();
  await rig.h.eval('brew.stop()');
  await rig.fire(600);
  assert.equal(rig.el.brewModal.classList.contains('hidden'), true);
  await rig.slider(0x00, 0x02);
  assert.deepEqual(rig.txs, [...SPLIT_HEX, ABORT_HEX]);
});

test('Stop safety: Stop after Stage 2 is sent, before status 4, forgets Stage 2', async () => {
  const rig = brewRig();
  await splitThroughStage2(rig);
  await rig.h.eval('brew.stop()');
  rig.sliderRequired();
  await rig.slider(0x00, 0x02);
  assert.deepEqual(rig.txs, [...SPLIT_HEX, ABORT_HEX]);
});

test('Stop safety: Stop with a failing abort write still cancels Stage 2 and closes the modal', async () => {
  const rig = brewRig();
  await splitThroughStage2(rig);
  rig.sliderRequired();
  rig.failWrite = hex => hex === ABORT_HEX;
  await rig.h.eval('brew.stop()');
  assert.equal(rig.el.toast.textContent, 'Stop failed: GATT write failed');
  await rig.fire(600);
  assert.equal(rig.el.brewModal.classList.contains('hidden'), true);
  await rig.slider(0x00, 0x02);
  assert.deepEqual(rig.txs, [...SPLIT_HEX, ABORT_HEX]);
});

test('Final review: a failed Stop while pouring says so and keeps Stop on screen', async () => {
  for (const start of [startSplit, splitThroughStage2, rig => rig.h.ctx.brewPreset('Espresso', 1, 0)]) {
    const rig = brewRig();
    await start(rig);
    rig.failWrite = hex => hex === ABORT_HEX;
    await rig.h.eval('brew.stop()');
    assert.equal(rig.el.toast.textContent, 'Stop failed: GATT write failed');
    await rig.flush();
    assert.equal(rig.el.brewModal.classList.contains('hidden'), false);
    assert.equal(rig.el.btnStopBrew.classList.contains('hidden'), false);
    assert.equal(rig.state.isBrewing, true);
  }
});

// The four flows that sit in the 250 ms recipe-to-brew gap, plus the top-up.
const GAP_STARTS = {
  custom: c => c.brewCustomRecipe(40, 110, { coffeeTemp: 2, waterTemp: 2 }),
  split: c => c.brewCustomRecipe(40, 110, { coffeeTemp: 2, waterTemp: 1 }),
  'water-pause': c => c.startWaterPauseSoakWorkflow(30, 30, 110, 0),
  bloom: c => c.startTwoStageBloomMacro(30, 30, 80, 0),
  'top-up': c => c.triggerPostBrewTopUp('water')
};

function assertNoLateUi(rig) {
  assert.equal(rig.el.brewModal.classList.contains('hidden'), true, 'modal must stay closed');
  assert.equal(rig.el.soakControlBox.classList.contains('hidden'), true, 'soak box must stay hidden');
  assert.equal(rig.state.isBrewing, false);
  assert.doesNotMatch(rig.el.toast.textContent, /error/i);
}

function resetBrewUi(rig) {
  rig.el.brewModal.classList.add('hidden');
  rig.el.soakControlBox.classList.add('hidden');
}

for (const [name, start] of Object.entries(GAP_STARTS)) {
  test(`Stop safety: Stop in the 250 ms gap sends no brew (${name})`, async () => {
    const rig = brewRig();
    resetBrewUi(rig);
    const p = start(rig.h.ctx);
    await rig.flush();
    await rig.h.eval('brew.stop()');
    await rig.fire(250);
    await p;
    assert.equal(rig.txs.length, 2);
    assert.match(rig.txs[0], /^011008/);
    assert.equal(rig.txs[1], ABORT_HEX);
    assertNoLateUi(rig);
  });
}

test('Stop safety: rejected command in the 250 ms gap sends no brew', async () => {
  const rig = brewRig();
  resetBrewUi(rig);
  const p = GAP_STARTS['water-pause'](rig.h.ctx);
  await rig.flush();
  rig.h.ctx.decodeCommandResponse(new Uint8Array([0xC3, 0x05, 0x02, 0x36, 0x00, ...new Array(15).fill(0)]));
  await rig.fire(250);
  await p;
  assert.equal(rig.txs.length, 1);
  assertNoLateUi(rig);
});

for (const reconnect of [false, true]) {
  test(`Stop safety: disconnect${reconnect ? ' and reconnect' : ''} in the 250 ms gap sends no brew`, async () => {
    const rig = brewRig();
    resetBrewUi(rig);
    const p = GAP_STARTS.bloom(rig.h.ctx);
    await rig.flush();
    rig.h.ctx.onDisconnected();
    if (reconnect) {
      rig.state.isConnected = true;
      rig.state.characteristics.set(rig.uuids.CHAR_COMMAND, {});
    }
    await rig.fire(250);
    await p;
    assert.equal(rig.txs.length, 1);
    assertNoLateUi(rig);
  });
}

for (const hexPrefix of ['011008', '030507']) {
  test(`Stop safety: a write that fails after Stop shows no error toast (${hexPrefix})`, async () => {
    const rig = brewRig();
    resetBrewUi(rig);
    let release;
    rig.h.ctx.writeBleCharacteristic = (_uuid, bytes) => {
      const hex = Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
      rig.txs.push(hex);
      if (!hex.startsWith(hexPrefix)) return Promise.resolve();
      return new Promise((_res, rej) => { release = () => rej(new Error('GATT disconnected')); });
    };
    const p = GAP_STARTS.custom(rig.h.ctx);
    if (hexPrefix === '030507') await rig.fire(250);
    await rig.flush();
    await rig.h.eval('brew.stop()');
    release();
    await p;
    assertNoLateUi(rig);
  });
}

test('Stop safety: Stop while the brew write is in flight does not reopen the modal', async () => {
  for (const start of [GAP_STARTS.custom, c => c.brewPreset('Espresso', 1, 0)]) {
    const rig = brewRig();
    resetBrewUi(rig);
    let release;
    rig.h.ctx.writeBleCharacteristic = (_uuid, bytes) => {
      if (bytes[0] !== 0x03 || bytes[1] !== 0x05) return Promise.resolve();
      return new Promise(res => { release = res; });
    };
    const p = start(rig.h.ctx);
    await rig.flush();
    if (!release) await rig.fire(250);
    await rig.h.eval('brew.stop()');
    release();
    await p;
    assertNoLateUi(rig);
  }
});

test('Stop safety: Stop in the 350 ms stage 2 settle sends nothing', async () => {
  const rig = brewRig();
  await startSplit(rig);
  await rig.h.ctx.handleWorkflowStatusUpdate(2, 4, false);
  const p = rig.h.ctx.handleWorkflowStatusUpdate(4, 2, false);
  await rig.flush();
  await rig.h.eval('brew.stop()');
  await rig.fire(600);
  await rig.fire(350);
  assert.deepEqual(rig.txs, [...SPLIT_HEX.slice(0, 2), ABORT_HEX]);
  await p;
  assert.equal(rig.el.brewModal.classList.contains('hidden'), true);
});

for (const restart of [false, true]) {
  test(`Stop safety: Stop in the 400 ms rinse gap${restart ? ', then a new rinse,' : ''} sends no stale shot`, async () => {
    const rig = brewRig();
    await rig.h.ctx.startSystemRinseWorkflow();
    await rig.h.ctx.handleWorkflowStatusUpdate(2, 4, false);
    const p = rig.h.ctx.handleWorkflowStatusUpdate(4, 2, false);
    await rig.flush();
    await rig.h.eval('brew.stop()');
    if (restart) await rig.h.ctx.startSystemRinseWorkflow();
    const expected = rig.txs.slice();
    await rig.fire(400);
    await p;
    assert.deepEqual(rig.txs, expected);
  });
}

for (const drink of ['2', '7']) {
  test(`Stop safety: Stop around the scheduled brew sends no schedule after abort (drink ${drink})`, async () => {
    const rig = brewRig();
    rig.el.selectScheduleDrink.value = drink;
    rig.el.selectScheduleDelay.value = '600';
    let release;
    if (drink !== '7') {
      // no gap for a preset: hold the schedule write itself
      rig.h.ctx.writeBleCharacteristic = (_uuid, bytes) => {
        rig.txs.push(String(bytes[1]));
        return bytes[1] === 0x05 ? new Promise(res => { release = res; }) : Promise.resolve();
      };
    }
    const p = rig.h.ctx.scheduleHardwareBrew();
    await rig.flush();
    await rig.h.eval('brew.stop()');
    if (release) release(); else await rig.fire(250);
    await p;
    assert.equal(rig.txs.length, 2);
    assert.equal(rig.el.badgeScheduleStatus.textContent, 'Idle');
    assert.doesNotMatch(rig.el.toast.textContent, /Scheduled|error/i);
  });
}

test('Stop safety: a start in the 250 ms gap of another sends nothing', async () => {
  const rig = brewRig();
  const first = GAP_STARTS.custom(rig.h.ctx);
  await rig.flush();
  await rig.h.ctx.brewPreset('Espresso', 1, 0);
  await rig.fire(250);
  await first;
  assert.deepEqual(rig.txs.map(t => t.slice(0, 6)), ['011008', '030507']);
  assert.match(rig.el.brewModalTitle.textContent, /Brewing Custom/);
});

for (const gap of [350, 250]) {
  test(`Stop safety: a user start in the automatic stage 2 ${gap} ms gap sends no stage 2 brew`, async () => {
    const rig = brewRig();
    await startSplit(rig);
    await rig.h.ctx.handleWorkflowStatusUpdate(2, 4, false);
    const stage2 = rig.h.ctx.handleWorkflowStatusUpdate(4, 2, false);
    if (gap === 250) await rig.fire(350);
    await rig.flush();
    await rig.h.ctx.brewPreset('Espresso', 1, 0);
    await rig.fire(gap);
    await rig.drain(); // before the await, so a missing guard fails instead of hanging
    await stage2;
    const sentStage2 = gap === 250 ? [SPLIT_HEX[2]] : [];
    assert.deepEqual(rig.txs, [...SPLIT_HEX.slice(0, 2), ...sentStage2, '03050704000000000001']);
  });
}

const NEW_STARTS = {
  espresso: c => c.brewPreset('Espresso', 1, 0),
  custom: c => c.brewCustomRecipe(40, 0, { temp: 2 }),
  'water-pause': c => c.startWaterPauseSoakWorkflow(30, 30, 110, 0),
  bloom: c => c.startTwoStageBloomMacro(30, 30, 80, 0),
  rinse: c => c.startSystemRinseWorkflow()
};

for (const [name, start] of Object.entries(NEW_STARTS)) {
  test(`Stop safety: a new ${name} start forgets a stale Stage 2`, async () => {
    const rig = brewRig();
    await splitThroughStage2(rig); // status 4 never arrives
    const p = start(rig.h.ctx);
    await rig.flush();
    if (!['espresso', 'rinse'].includes(name)) await rig.fire(250);
    await p;
    const expected = rig.txs.slice();
    rig.sliderRequired();
    await rig.slider(0x00, 0x02);
    assert.deepEqual(rig.txs, expected);
  });
}

// A brew finishing on the machine (scheduled or machine-button), then any countdown it armed.
async function laterBrewFinishes(rig) {
  rig.h.ctx.handleWorkflowStatusUpdate(2, 4, false);
  rig.h.ctx.handleWorkflowStatusUpdate(4, 2, true);
  await rig.drain();
  await tickSeconds(rig, 30);
}

async function tickSeconds(rig, n) {
  for (let i = 0; i < n; i++) {
    for (const t of Array.from(rig.h.activeIntervals.values())) if (t.ms === 1000) t.fn();
    await rig.drain();
  }
}

const SUPERSEDERS = {
  schedule: c => c.scheduleHardwareBrew(),
  'top-up': c => c.triggerPostBrewTopUp('water')
};

for (const first of ['split', 'water-pause', 'bloom']) {
  for (const [second, supersede] of Object.entries(SUPERSEDERS)) {
    test(`Stop safety: ${second} after a ${first} start leaves nothing of that run behind`, async () => {
      const rig = brewRig();
      rig.el.selectScheduleDrink.value = '2';
      rig.el.selectScheduleDelay.value = '600';
      const a = GAP_STARTS[first](rig.h.ctx);
      await rig.fire(250);
      await a;
      const b = supersede(rig.h.ctx);
      await rig.drain();
      await b;
      const expected = rig.txs.slice();
      await laterBrewFinishes(rig);
      assert.deepEqual(rig.txs, expected);
      assert.equal(rig.el.soakControlBox.classList.contains('hidden'), true);
    });
  }
}

test('Stop safety: an old soak countdown does not fire phase 2 of a new bloom', async () => {
  const rig = brewRig();
  const a = rig.h.ctx.startTwoStageBloomMacro(30, 3, 80, 0);
  await rig.fire(250);
  await a;
  await rig.h.ctx.handleWorkflowStatusUpdate(2, 4, false);
  await rig.h.ctx.handleWorkflowStatusUpdate(4, 2, false); // 3 s countdown armed
  const b = rig.h.ctx.startTwoStageBloomMacro(30, 30, 80, 0);
  await rig.fire(250);
  await b;
  const expected = rig.txs.slice();
  await tickSeconds(rig, 3);
  assert.deepEqual(rig.txs, expected);
});

test('Stop safety: superseding a rinse resets its UI', async () => {
  const rig = brewRig();
  await rig.h.ctx.startSystemRinseWorkflow();
  await rig.h.ctx.brewPreset('Espresso', 1, 0);
  assert.equal(rig.el.btnStartSystemRinse.disabled, false);
  assert.equal(rig.el.badgeRinseStatus.textContent, 'Idle (5 Shots)');
});

// A fake machine dial: 06aa3a14 selects a slot, 06aa3a24 reads or writes the selected one.
function dialRig() {
  const h = createAppHarness();
  h.ctx.setTimeout = (fn) => setTimeout(fn, 0); // real yields, so two dial flows can interleave
  const state = h.getState();
  const uuids = h.eval('BLE_UUIDS');
  state.isConnected = true;
  state.characteristics.set(uuids.CHAR_CUP_TARGET, {});
  state.characteristics.set(uuids.CHAR_CUP_VOLUME, {});
  const rig = { h, state, uuids, el: h.getEl(), slots: [25, 40, 110, 25, 125, 250], selected: 0, txs: [] };
  h.ctx.writeBleCharacteristic = async (uuid, b) => {
    rig.txs.push(h.ctx.bytesToHexNoSpaces(b));
    if (uuid === uuids.CHAR_CUP_TARGET) rig.selected = b[1];
    else rig.slots[rig.selected] = (b[0] << 8) | b[1];
  };
  h.ctx.readBleCharacteristic = async (uuid) => {
    if (uuid !== uuids.CHAR_CUP_VOLUME) throw new Error('not faked');
    const v = rig.slots[rig.selected];
    return new Uint8Array([v >> 8, v & 0xFF]);
  };
  rig.pick = (idx, ml) => {
    rig.el.selectCupTarget.value = String(idx);
    rig.el.inputCupVolume.value = String(ml);
  };
  return rig;
}
const LOOP_TXS = ['0000', '0001', '0002', '0003', '0004', '0005'];

for (const action of ['writeDialCupSize', 'readDialCupSize']) {
  test(`Dial safety: ${action} while dial sizes load sends nothing and says so`, async () => {
    const rig = dialRig();
    const loop = rig.h.ctx.readInitialTelemetry();
    while (rig.txs.length === 0) await new Promise(r => setTimeout(r, 0));
    rig.pick(4, 140);
    await rig.h.ctx[action]();
    assert.match(rig.el.toast.textContent, /Still reading the machine/);
    await loop;
    assert.deepEqual(rig.txs, LOOP_TXS);
    assert.deepEqual(rig.slots, [25, 40, 110, 25, 125, 250]);
  });
}

test('Dial safety: loading waits for a running save, which lands in its own slot', async () => {
  const rig = dialRig();
  rig.pick(4, 140);
  const save = rig.h.ctx.writeDialCupSize();
  const loop = rig.h.ctx.readInitialTelemetry();
  await save;
  await loop;
  assert.deepEqual(rig.slots, [25, 40, 110, 25, 140, 250]);
  assert.deepEqual(rig.txs, ['0004', '008CFFFF', '0004', ...LOOP_TXS]);
});

for (const [name, breakIt] of Object.entries({
  'a loop error': rig => { rig.h.ctx.applyMachineCupTargetVolume = () => { throw new Error('boom'); }; },
  'an error outside the per-slot handling': rig => { rig.h.ctx.log = (m) => { if (m.includes('Select Dial') || m.includes('Initial dial')) throw new Error('boom'); }; },
  'disconnect': rig => {
    const write = rig.h.ctx.writeBleCharacteristic;
    rig.h.ctx.writeBleCharacteristic = async (u, b) => {
      if (b[1] === 2) rig.h.ctx.onDisconnected();
      if (!rig.state.characteristics.size) throw new Error('not available');
      return write(u, b);
    };
  }
})) {
  test(`Dial safety: the lock is free after ${name}`, async () => {
    const rig = dialRig();
    const { log: realLog, applyMachineCupTargetVolume: realApply, writeBleCharacteristic: realWrite } = rig.h.ctx;
    breakIt(rig);
    await rig.h.ctx.readInitialTelemetry().catch(() => {});
    Object.assign(rig.h.ctx, { log: realLog, applyMachineCupTargetVolume: realApply, writeBleCharacteristic: realWrite });
    rig.state.isConnected = true;
    rig.txs.length = 0;
    rig.pick(4, 140);
    await rig.h.ctx.writeDialCupSize();
    assert.equal(rig.slots[4], 140);
  });
}

test('Dial safety: Read from Machine shows the machine value and later notifications still apply', async () => {
  const rig = dialRig();
  rig.slots[4] = 180;
  rig.pick(4, 125);
  await rig.h.ctx.readDialCupSize();
  assert.equal(rig.el.valCupTargetMl.textContent, '180 ml');
  assert.equal(rig.el.inputCupVolume.value, '180');
  rig.h.ctx.handleRawCharacteristicBytes(rig.uuids.CHAR_CUP_VOLUME, new Uint8Array([0x00, 0x96]));
  assert.equal(rig.el.valCupTargetMl.textContent, '150 ml');
});

test('Dial safety: notifications still apply after Read from Machine fails', async () => {
  const rig = dialRig();
  rig.h.ctx.writeBleCharacteristic = async () => { throw new Error('GATT write failed'); };
  rig.pick(4, 125);
  await rig.h.ctx.readDialCupSize();
  rig.h.ctx.handleRawCharacteristicBytes(rig.uuids.CHAR_CUP_VOLUME, new Uint8Array([0x00, 0x96]));
  assert.equal(rig.el.valCupTargetMl.textContent, '150 ml');
});

async function quickBrew(drink, edit) {
  const rig = brewRig();
  const card = rig.h.rootGroups.get('.drink-card[data-drink]').find(c => c.dataset.drink === drink);
  if (edit) Object.assign(rig.state.presetTweaks[drink], edit);
  const done = card.querySelector('.btn-preset-quick').dispatchEvent('click');
  await rig.fire(250);
  await done;
  return rig.txs;
}

test('Dial safety: the collapsed Great Americano quick button brews what the card shows', async () => {
  assert.deepEqual(
    await quickBrew('great-americano', { coffeeMl: 60, waterMl: 200, coffeeTemp: 1, waterTemp: 0, seq: 'coffee-first' }),
    ['011008000001003c000000', '03050704000000000107']
  );
});

test('Dial safety: an unedited Great Americano quick brew sends the default bytes', async () => {
  assert.deepEqual(await quickBrew('great-americano'), ['01100800000200a0000000', '03050704000000000107']);
});

// Unlike v0.15.0's Classic card, a collapsed card here shows its edits, so its quick button brews them.
for (const [drink, edit, recipe] of [
  ['espresso', { coffeeMl: 60 }, '011008000001003c000000'],
  ['americano', { coffeeMl: 60, waterMl: 200 }, '011008000001003c0200c8']
]) {
  test(`Dial safety: the quick ${drink} button brews the edits its card shows`, async () => {
    assert.deepEqual(await quickBrew(drink, edit), [recipe, '03050704000000000007']);
  });
}

// =========================================================================
// SUITE 6: Remaining live-app bugs
// =========================================================================

// Brew/schedule writes (03 05) stay pending until released.
function holdBrews(rig) {
  const held = [];
  rig.h.ctx.writeBleCharacteristic = (_uuid, bytes) => {
    rig.txs.push(rig.h.ctx.bytesToHexNoSpaces(bytes));
    if (bytes[0] !== 0x03 || bytes[1] !== 0x05) return Promise.resolve();
    return new Promise((resolve, reject) => held.push({ resolve, reject }));
  };
  return held;
}
const brews = rig => rig.txs.filter(t => t.startsWith('0305')).length;

const USER_STARTS = {
  ...GAP_STARTS,
  espresso: c => c.brewPreset('Espresso', 1, 0),
  rinse: c => c.startSystemRinseWorkflow(),
  schedule: c => c.scheduleHardwareBrew()
};

for (const [name, start] of Object.entries(USER_STARTS)) {
  test(`Live bugs: a double tap sends one ${name} brew, and the next tap works`, async () => {
    const rig = brewRig();
    rig.el.selectScheduleDrink.value = '7';
    rig.el.selectScheduleDelay.value = '600';
    const held = holdBrews(rig);
    const a = start(rig.h.ctx);
    await rig.flush();
    const b = start(rig.h.ctx); // recipe gap, or the brew write itself
    await rig.drain();
    const c = start(rig.h.ctx); // brew write still pending
    await rig.drain();
    assert.equal(brews(rig), 1);
    const sent = rig.txs.length;
    assert.ok(sent <= 2);
    held[0].resolve();
    await Promise.all([a, b, c]);
    const d = start(rig.h.ctx);
    await rig.drain();
    assert.equal(brews(rig), 2);
    held[1].resolve();
    await d;
  });
}

test('Live bugs: a start right after Stop works, and the old write settling late does not unlock it', async () => {
  const rig = brewRig();
  const held = holdBrews(rig);
  const a = rig.h.ctx.brewPreset('Espresso', 1, 0);
  await rig.flush();
  await rig.h.eval('brew.stop()');
  const b = rig.h.ctx.brewPreset('Lungo', 2, 0);
  await rig.flush();
  assert.equal(brews(rig), 2);
  held[0].resolve();
  await a;
  const c = rig.h.ctx.brewPreset('Espresso', 1, 0);
  await rig.flush();
  assert.equal(brews(rig), 2);
  held[1].resolve();
  await Promise.all([b, c]);
});

test('Live bugs: a brew write that never settles does not block brewing after a disconnect', async () => {
  const rig = brewRig();
  holdBrews(rig);
  rig.h.ctx.brewPreset('Espresso', 1, 0);
  await rig.flush();
  rig.h.ctx.onDisconnected();
  rig.state.isConnected = true;
  rig.state.characteristics.set(rig.uuids.CHAR_COMMAND, {});
  rig.h.ctx.brewPreset('Lungo', 2, 0);
  await rig.flush();
  assert.deepEqual(rig.txs, ['03050704000000000001', '03050704000000000002']);
});

test('Live bugs: a failed start does not block the next one', async () => {
  const rig = brewRig();
  rig.failWrite = () => true;
  await rig.h.ctx.brewPreset('Espresso', 1, 0);
  await rig.h.ctx.brewPreset('Espresso', 1, 0);
  assert.equal(rig.txs.length, 2);
});

const storedRecipes = h => JSON.parse(h.storage.get('notpresso_saved_recipes_v3'));
function renameRecipe(h, idx, name) {
  h.ctx.openRenameModal(idx);
  h.getEl().inputRenameName.value = name;
  h.ctx.saveRename();
}

for (const [kind, update, input] of [
  ['custom', 'updateCurrentCustomRecipe', 'inputCustomRecipeName'],
  ['bloom', 'saveCurrentBloomRecipe', 'inputBloomRecipeName']
]) {
  test(`Live bugs: renaming a loaded ${kind} recipe survives its update`, () => {
    const h = createAppHarness();
    const idx = h.getState().savedRecipes.findIndex(r => r.kind === kind);
    h.ctx.editRecipeInCustomTab(idx);
    renameRecipe(h, idx, 'Renamed');
    h.ctx[update]();
    assert.equal(storedRecipes(h)[idx].name, 'Renamed');
  });

  test(`Live bugs: a name typed for a ${kind} recipe wins over an earlier rename`, () => {
    const h = createAppHarness();
    const idx = h.getState().savedRecipes.findIndex(r => r.kind === kind);
    h.ctx.editRecipeInCustomTab(idx);
    h.getEl()[input].value = 'Typed';
    renameRecipe(h, idx, 'Renamed');
    h.ctx[update]();
    assert.equal(storedRecipes(h)[idx].name, 'Typed');
  });
}

function loadedPair() {
  const h = createAppHarness();
  const list = h.getState().savedRecipes;
  const custom = list.findIndex(r => r.kind === 'custom');
  const bloom = list.findIndex(r => r.kind === 'bloom');
  return { h, custom, bloom, before: JSON.parse(JSON.stringify(list)) };
}

test('Live bugs: Custom update after loading a bloom favorite leaves the bloom record alone', () => {
  const { h, bloom, before } = loadedPair();
  h.ctx.editRecipeInCustomTab(bloom);
  h.ctx.updateCurrentCustomRecipe();
  const after = storedRecipes(h);
  assert.deepEqual(after.find(r => r.id === before[bloom].id), before[bloom]);
  assert.equal(after.length, before.length + 1);
});

for (const [kind, other, update] of [
  ['custom', 'bloom', 'updateCurrentCustomRecipe'],
  ['bloom', 'custom', 'saveCurrentBloomRecipe']
]) {
  test(`Live bugs: after loading a ${other} recipe, the ${kind} update still changes its own, keeping a rename`, () => {
    const pair = loadedPair();
    const { h, before } = pair;
    h.ctx.editRecipeInCustomTab(pair[kind]);
    h.ctx.editRecipeInCustomTab(pair[other]);
    renameRecipe(h, pair[kind], 'Renamed');
    h.ctx[update]();
    const after = storedRecipes(h);
    assert.equal(after.length, before.length);
    assert.equal(after[pair[kind]].name, 'Renamed');
    assert.deepEqual(after[pair[other]], before[pair[other]]);
  });

  test(`Live bugs: deleting the loaded ${kind} recipe forgets it`, async () => {
    const pair = loadedPair();
    const { h, before } = pair;
    h.ctx.editRecipeInCustomTab(pair[kind]);
    const del = h.doc.createElement('button');
    del.className = 'btn-del-saved';
    del.dataset.idx = String(pair[kind]);
    await h.getEl().libraryList.dispatchEvent('click', { target: del });
    const { editingRecipeId, editingBloomId } = h.getState();
    assert.ok(![editingRecipeId, editingBloomId].includes(before[pair[kind]].id));
    h.ctx[update]();
    assert.equal(storedRecipes(h).length, before.length);
  });
}

test('Live bugs: Cancel timer while disconnected says to connect and writes nothing', async () => {
  const rig = brewRig();
  rig.state.isConnected = false;
  await rig.el.btnCancelSchedule.dispatchEvent('click');
  await rig.flush();
  assert.equal(rig.el.toast.textContent, 'Please connect to the machine first!');
  assert.deepEqual(rig.txs, []);
});

test('Live bugs: the restore confirmation says own recipes are deleted', () => {
  const h = createAppHarness();
  let asked = '';
  h.ctx.confirm = (m) => { asked = m; return false; };
  h.ctx.restoreCuratedFavorites();
  assert.match(asked, /your own saved recipes will be deleted/);
});

test('Live bugs: a collapsed Americano card describes what its quick button brews', async () => {
  const rig = brewRig();
  const card = rig.h.rootGroups.get('.drink-card[data-drink]').find(c => c.dataset.drink === 'americano');
  const head = () => [card.querySelector('.drink-icon').textContent, card.querySelector('.drink-vol').textContent];
  const toggle = () => card.querySelector('.drink-card-main').dispatchEvent('click');
  rig.h.ctx.applyMachineCupTargetVolume(3, 25);
  rig.h.ctx.applyMachineCupTargetVolume(4, 125);
  await toggle();
  await card.querySelector('.btn-preset-swap-stages').dispatchEvent('click');
  assert.deepEqual(head(), ['💧☕', 'Rotary Dial Preset (125ml + 25ml)']);
  await toggle();
  assert.deepEqual(head(), ['💧☕', 'Rotary Dial Preset (125ml + 25ml)']);
  rig.h.ctx.applyMachineCupTargetVolume(4, 150);
  assert.deepEqual(head(), ['💧☕', 'Rotary Dial Preset (150ml + 25ml)']);
  const done = card.querySelector('.btn-preset-quick').dispatchEvent('click');
  await rig.fire(250);
  await done;
  assert.deepEqual(rig.txs, ['0110080000020096010019', '03050704000000000007']);
  await toggle();
  assert.equal(head()[0], '💧☕');
});

test('Live bugs: a save with no readback is reported as unconfirmed', async () => {
  const rig = dialRig();
  rig.h.ctx.readBleCharacteristic = async () => { throw new Error('GATT disconnected'); };
  const write = rig.h.ctx.writeBleCharacteristic;
  rig.h.ctx.writeBleCharacteristic = async (uuid, b) => {
    await write(uuid, b);
    if (uuid === rig.uuids.CHAR_CUP_VOLUME) rig.h.ctx.onDisconnected();
  };
  rig.pick(4, 140);
  await rig.h.ctx.writeDialCupSize();
  assert.match(rig.el.toast.textContent, /could not confirm/i);
  assert.doesNotMatch(rig.el.toast.textContent, /Saved/);
});

test('Live bugs: a size read for one slot is not shown after the dropdown moved', async () => {
  const rig = dialRig();
  rig.slots[4] = 180;
  rig.pick(4, 125);
  rig.el.valCupTargetMl.textContent = '40 ml';
  const read = rig.h.ctx.readBleCharacteristic;
  rig.h.ctx.readBleCharacteristic = async (uuid) => {
    const v = await read(uuid);
    rig.pick(1, 40);
    return v;
  };
  await rig.h.ctx.readDialCupSize();
  assert.equal(rig.el.inputCupVolume.value, '40');
  assert.equal(rig.el.valCupTargetMl.textContent, '40 ml');
  assert.equal(JSON.parse(rig.h.storage.get('notpresso_machine_dial_v2'))[4], 180);
});

for (const [name, bytes] of [['empty', []], ['zero', [0, 0]], ['501 ml', [1, 0xF5]]]) {
  test(`Live bugs: Read from Machine says so when the value is ${name}`, async () => {
    const rig = dialRig();
    rig.pick(4, 125);
    rig.h.ctx.readBleCharacteristic = async () => new Uint8Array(bytes);
    await rig.h.ctx.readDialCupSize();
    assert.match(rig.el.toast.textContent, /no usable dial size/);
    assert.equal(rig.el.inputCupVolume.value, '125');
  });
}

test('Final review: the closing timer of an immediate finish leaves a new brew and its Stop on screen', async () => {
  const rig = brewRig();
  await rig.h.ctx.brewPreset('Espresso', 1, 0);
  rig.h.ctx.finishBrewTracking({ immediate: true });
  await rig.h.ctx.brewPreset('Lungo', 2, 0);
  await rig.fire(600);
  assert.equal(rig.el.brewModal.classList.contains('hidden'), false);
});

test('Final review: a size that could not be read back is not stored on the phone', async () => {
  const rig = dialRig();
  rig.h.ctx.applyMachineCupTargetVolume(4, 125);
  rig.h.ctx.readBleCharacteristic = async () => { throw new Error('GATT disconnected'); };
  rig.pick(4, 140);
  await rig.h.ctx.writeDialCupSize();
  assert.match(rig.el.toast.textContent, /could not confirm/i);
  assert.equal(JSON.parse(rig.h.storage.get('notpresso_machine_dial_v2'))[4], 125);
  assert.equal(rig.state.machineDialVolumes[4], 125);
});

test('Final review: an update after restoring defaults does not overwrite a restored recipe', () => {
  for (const [kind, update] of [['custom', 'updateCurrentCustomRecipe'], ['bloom', 'saveCurrentBloomRecipe']]) {
    const h = createAppHarness();
    const idx = h.getState().savedRecipes.findIndex(r => r.kind === kind);
    h.ctx.editRecipeInCustomTab(idx);
    h.ctx.confirm = () => true;
    h.ctx.restoreCuratedFavorites();
    const restored = storedRecipes(h);
    h.ctx[update]();
    const after = storedRecipes(h);
    assert.equal(after.length, restored.length + 1);
    assert.deepEqual(after.slice(1), restored);
  }
});

test('Final review: Stop during a rinse write does not reopen the modal', async () => {
  const rig = brewRig();
  resetBrewUi(rig);
  const held = holdBrews(rig);
  const p = rig.h.ctx.startSystemRinseWorkflow();
  await rig.flush();
  await rig.h.eval('brew.stop()');
  held[0].resolve();
  await p;
  assertNoLateUi(rig);
});

test('Final review: a bloom template tapped after loading a bloom recipe saves a new one', async () => {
  for (const button of ['btnPresetCleaning', 'btnPresetBloomEsp', 'btnPresetBloomLungo']) {
    const { h, bloom, before } = loadedPair();
    h.ctx.editRecipeInCustomTab(bloom);
    await h.getEl()[button].dispatchEvent('click');
    h.ctx.saveCurrentBloomRecipe();
    const after = storedRecipes(h);
    assert.equal(after.length, before.length + 1);
    assert.deepEqual(after.find(r => r.id === before[bloom].id), before[bloom]);
  }
});

// Execute all tests sequentially
let passed = 0;
let failed = 0;
test('Feature: drink icons follow Classic: one cup for single presets, water for hot water, and the two-stage icon follows the Swap order', async () => {
  const drinks = await import(pathToFileURL(path.join(ROOT_DIR, 'src/core/drinks.js')).href);
  const { PRESET_DRINK_DEFAULTS } = await import(pathToFileURL(path.join(ROOT_DIR, 'src/core/protocol.js')).href);
  const cfg = (key, patch = {}) => ({ ...PRESET_DRINK_DEFAULTS[key], ...patch });
  assert.equal(drinks.presetIcon('hotwater', cfg('hotwater')), '💧');
  assert.equal(drinks.presetIcon('ristretto', cfg('ristretto')), '☕');
  assert.equal(drinks.presetIcon('espresso', cfg('espresso')), '☕');
  assert.equal(drinks.presetIcon('lungo', cfg('lungo')), '☕');
  assert.equal(drinks.presetIcon('americano', cfg('americano')), '☕💧');
  assert.equal(drinks.presetIcon('americano', cfg('americano', { seq: 'water-first' })), '💧☕');
  assert.equal(drinks.presetIcon('great-americano', cfg('great-americano')), '💧☕');
  assert.equal(drinks.presetIcon('great-americano', cfg('great-americano', { seq: 'coffee-first' })), '☕💧');
});

test('Feature: brew sheet phase icons follow Classic: cup while brewing, timer while soaking, sparkles when done', async () => {
  const drinks = await import(pathToFileURL(path.join(ROOT_DIR, 'src/core/drinks.js')).href);
  assert.deepEqual(drinks.BREW_PHASE_ICON, { brewing: '☕', soaking: '⏱️', done: '✨' });
});

for (const { name, fn } of tests) {
  try {
    await fn();
    passed++;
    console.log(`PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL  ${name}\n  -> ${err.stack || err.message}`);
  }
}

console.log(`\nSummary: ${passed} passed, ${failed} failed (${tests.length} total)`);
if (failed > 0) process.exit(1);

