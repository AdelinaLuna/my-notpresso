// Fake Nespresso Expert EN 350.G, injected as navigator.bluetooth before app.js runs.
// Records accepted GATT writes. Reads return the state the writes left behind.
// Notifications are pushed by the test through window.__en350g.notify.
import { encodeCommandResponse, encodeStatus } from './protocol.js';

export const DEFAULT_MACHINE = {
  name: 'Expert EN 350.G (fake)',
  authKey: '82c15f832a864437', // app default key with the 0x8X nibble forced
  dial: { 0: 25, 1: 40, 2: 110, 3: 25, 4: 125, 5: 200 },
  stock: null,       // null = tracking disabled (0xFFFF)
  threshold: 10,
  standby: 540,
  hardness: 3,
  status: encodeStatus(), // 06aa3a12 value a read returns before any push
  slider: '02', // 06aa3a22: 0x02 = closed
};

// Runs in the page. Must stay self-contained: it is serialized by addInitScript.
function fakeBrowserMachine(cfg) {
  const BASE = '-f22a-11e3-9daa-0002a5d5c51b';
  const SERVICE_OF = {
    '3a21': '1910', '3a31': '1910', '3a41': '1910', '3a51': '1910', '3a61': '1910',
    '3a12': '1920', '3a22': '1920', '3a32': '1920', '3a42': '1920', '3a52': '1920',
    '3a13': '1930', '3a23': '1930',
    '3a14': '1940', '3a24': '1940', '3a44': '1940',
    '3a15': '1950', '3a25': '1950',
  };
  const NOTIFY = new Set(['3a12', '3a22', '3a52', '3a24']);
  const FACTORY_DIAL = { 0: 25, 1: 40, 2: 110, 3: 25, 4: 125, 5: 200 };

  const hexOf = (u8) => Array.from(u8, (x) => x.toString(16).padStart(2, '0')).join('');
  const bytesOf = (hex) => Uint8Array.from(hex.match(/../g) || [], (x) => parseInt(x, 16));
  const u16 = (u8, i) => (u8[i] << 8) | u8[i + 1];
  const shortOf = (uuid) => uuid.slice(4, 8);
  const fullUuid = (short) => `06aa${short}${BASE}`;
  const toBytes = (data) => (ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice()
    : new Uint8Array(data).slice());

  const writes = [];
  const subscribed = new Set();
  const chars = new Map();
  const values = {
    '3a21': Uint8Array.of(0x01, 0x00, 0x00, 0x00, 0x01, 0x2c, 0x00, 0x09, 0x00, 0x00),
    '3a31': new TextEncoder().encode('FAKE-EN350G-0001'),
    '3a12': bytesOf(cfg.status),
    '3a22': bytesOf(cfg.slider),
    '3a52': new Uint8Array(20),
    '3a23': new Uint8Array(19),
  };
  const machine = {
    authed: false,
    pairingPresent: true,
    selectedDial: 0,
    dial: { ...cfg.dial },
    stock: cfg.stock,
    threshold: cfg.threshold,
    standby: cfg.standby,
    hardness: cfg.hardness,
    schedule: { sec: 0, temp: 0, type: 0 },
  };
  const authKeyBytes = bytesOf(cfg.authKey);

  function current(short) {
    switch (short) {
      case '3a24': { const v = machine.dial[machine.selectedDial]; return Uint8Array.of(v >> 8, v & 0xff, 0xff, 0xff); }
      case '3a44': return Uint8Array.of(machine.standby >> 8, machine.standby & 0xff, machine.hardness);
      case '3a15': return machine.stock === null ? Uint8Array.of(0xff, 0xff) : Uint8Array.of(machine.stock >> 8, machine.stock & 0xff);
      case '3a25': return machine.threshold === null ? Uint8Array.of(0xff, 0xff) : Uint8Array.of(machine.threshold >> 8, machine.threshold & 0xff);
      case '3a32': { const s = machine.schedule.sec; return Uint8Array.of(s >>> 24, (s >> 16) & 0xff, (s >> 8) & 0xff, s & 0xff, machine.schedule.temp, machine.schedule.type); }
      case '3a51': return Uint8Array.of(machine.pairingPresent ? 2 : 0);
      default: return values[short] || new Uint8Array(0);
    }
  }

  function command(u8) {
    if (u8[0] === 0x03 && u8[1] === 0x05 && u8[2] === 0x07 && u8[3] === 0x04) {
      // Programmed brew: delay (uint32 BE) at [4..7], temp [8], drink [9]. Delay 0 = immediate.
      const delay = ((u8[4] << 24) | (u8[5] << 16) | (u8[6] << 8) | u8[7]) >>> 0;
      if (delay > 0) machine.schedule = { sec: delay, temp: u8[8], type: u8[9] };
    } else if (u8[0] === 0x03 && u8[1] === 0x06 && u8[2] === 0x01 && u8[3] === 0x02) {
      machine.schedule = { sec: 0, temp: 0, type: 0 }; // abort / cancel timer
    } else if (u8[0] === 0x03 && u8[1] === 0x07 && u8[2] === 0x00) {
      machine.dial = { ...FACTORY_DIAL };
      machine.pairingPresent = false;
    }
  }

  function applyWrite(short, u8) {
    switch (short) {
      case '3a41': machine.authed = u8.length === 8 && u8.every((x, i) => x === authKeyBytes[i]); break;
      case '3a14': machine.selectedDial = u16(u8, 0); break;
      case '3a24': machine.dial[machine.selectedDial] = u16(u8, 0); break;
      case '3a44':
        if (!(u8[0] === 0xff && u8[1] === 0xff)) machine.standby = u16(u8, 0);
        if (u8[2] !== 0xff) machine.hardness = u8[2];
        break;
      case '3a15': machine.stock = u16(u8, 0) === 0xffff ? null : u16(u8, 0); break;
      case '3a25': machine.threshold = u16(u8, 0) === 0xffff ? null : u16(u8, 0); break;
      case '3a42': command(u8); break;
      default: break;
    }
  }

  function writeChar(short, data) {
    const u8 = toBytes(data);
    const isAuthWrite = short === '3a41' || short === '3a61';
    if (!isAuthWrite && !machine.authed) {
      throw new DOMException('GATT write not permitted before authentication', 'NotPermittedError');
    }
    applyWrite(short, u8);
    writes.push({ c: short, hex: hexOf(u8) });
  }

  class FakeCharacteristic extends EventTarget {
    constructor(short) {
      super();
      this.short = short;
      this.uuid = fullUuid(short);
      this.properties = { read: true, write: true, writeWithoutResponse: false, notify: NOTIFY.has(short) };
      this.value = null;
    }
    async readValue() {
      this.value = new DataView(current(this.short).slice().buffer);
      return this.value;
    }
    async writeValue(data) { writeChar(this.short, data); }
    async writeValueWithResponse(data) { writeChar(this.short, data); }
    async startNotifications() { subscribed.add(this.short); return this; }
    async stopNotifications() { subscribed.delete(this.short); return this; }
  }

  const device = new EventTarget();
  device.id = 'fake-en350g';
  device.name = cfg.name;
  const server = {
    get connected() { return device.gatt.connected; },
    async getPrimaryService(serviceUuid) {
      const svc = shortOf(serviceUuid);
      if (!Object.values(SERVICE_OF).includes(svc)) {
        throw new DOMException('Service not found', 'NotFoundError');
      }
      return {
        async getCharacteristic(charUuid) {
          const short = shortOf(charUuid);
          if (SERVICE_OF[short] !== svc) throw new DOMException('Characteristic not found', 'NotFoundError');
          if (!chars.has(short)) chars.set(short, new FakeCharacteristic(short));
          return chars.get(short);
        },
      };
    },
  };
  device.gatt = {
    connected: false,
    async connect() { device.gatt.connected = true; return server; },
    disconnect() {
      if (!device.gatt.connected) return;
      device.gatt.connected = false;
      machine.authed = false;
      subscribed.clear();
      chars.clear();
      device.dispatchEvent(new Event('gattserverdisconnected'));
    },
  };

  Object.defineProperty(navigator, 'bluetooth', {
    configurable: true,
    value: {
      async getAvailability() { return true; },
      async requestDevice() { return device; },
    },
  });

  window.__en350g = {
    get writes() { return writes.map((w) => ({ ...w })); },
    clearWrites() { writes.length = 0; },
    // Test-side change to the machine's own state. Not a GATT write, so it is not recorded.
    set(patch) { Object.assign(machine, patch); },
    notify(short, hex) {
      values[short] = bytesOf(hex);
      const ch = chars.get(short);
      if (ch && subscribed.has(short)) {
        ch.value = new DataView(values[short].slice().buffer);
        ch.dispatchEvent(new Event('characteristicvaluechanged'));
      }
    },
  };
}

/**
 * Installs the fake machine before any page script runs. Returns the test-side handle.
 * Call before page.goto.
 */
export async function installFakeMachine(page, options = {}) {
  const cfg = { ...DEFAULT_MACHINE, ...options };
  await page.addInitScript(fakeBrowserMachine, cfg);
  const push = (short, hex) => page.evaluate(([s, h]) => window.__en350g.notify(s, h), [short, hex]);
  return {
    writes: () => page.evaluate(() => window.__en350g.writes),
    clearWrites: () => page.evaluate(() => window.__en350g.clearWrites()),
    set: (patch) => page.evaluate((p) => window.__en350g.set(p), patch),
    push,
    pushStatus: (fields) => push('3a12', encodeStatus(fields)),
    pushSlider: (open) => push('3a22', open ? '00' : '02'),
    pushCommandResponse: (code, sub) => push('3a52', encodeCommandResponse(code, sub)),
  };
}
