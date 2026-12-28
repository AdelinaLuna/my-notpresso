// Notpresso Web Bluetooth I/O: GATT queue, characteristic read/write, notifications and connect.
// No DOM and no browser globals: the app passes in state, logging, UI hooks and the Bluetooth object.

import { BLE_UUIDS } from './protocol.js';

export const BLE_SERVICE_GROUPS = [
  {
    serviceUuid: BLE_UUIDS.SERVICE_AUTH,
    chars: [BLE_UUIDS.CHAR_MACHINE_INFO, BLE_UUIDS.CHAR_SERIAL, BLE_UUIDS.CHAR_AUTH, BLE_UUIDS.CHAR_AUTH_TYPE, BLE_UUIDS.CHAR_TX_LEVEL]
  },
  {
    serviceUuid: BLE_UUIDS.SERVICE_BREW,
    chars: [BLE_UUIDS.CHAR_MACHINE_STATUS, BLE_UUIDS.CHAR_SLIDER, BLE_UUIDS.CHAR_SCHEDULE, BLE_UUIDS.CHAR_COMMAND, BLE_UUIDS.CHAR_CMD_RESPONSE]
  },
  {
    serviceUuid: BLE_UUIDS.SERVICE_ERROR,
    chars: [BLE_UUIDS.CHAR_ERROR_SELECT, BLE_UUIDS.CHAR_ERROR_INFO]
  },
  {
    serviceUuid: BLE_UUIDS.SERVICE_CUP_SIZE,
    chars: [BLE_UUIDS.CHAR_CUP_TARGET, BLE_UUIDS.CHAR_CUP_VOLUME, BLE_UUIDS.CHAR_USER_SETTINGS]
  },
  {
    serviceUuid: BLE_UUIDS.SERVICE_STOCK,
    chars: [BLE_UUIDS.CHAR_STOCK, BLE_UUIDS.CHAR_STOCK_THRESHOLD]
  }
];

// deps: state (shared app state), log(msg, type), sleep(ms), getBluetooth() -> Web Bluetooth object or falsy,
// warnUser(msg), toast(msg), render() (connection UI), onValue(uuid, bytes), onDisconnected(),
// authenticate(forceOnboarding) and afterConnect() (app-level steps run inside connect).
export function createBle(deps) {
  const { state, log, sleep, getBluetooth, warnUser, toast, render, onValue, onDisconnected, authenticate, afterConnect } = deps;

  let gattQueue = Promise.resolve();
  const notifyHandlers = new Map();
  // One stable reference, so removeEventListener matches the listener added on connect.
  const handleDisconnect = () => onDisconnected();

  function enqueueGattOp(fn) {
    const next = gattQueue.then(fn, fn);
    gattQueue = next.catch(() => {});
    return next;
  }

  async function runBleWithRetry(op, label, maxAttempts = 4) {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await op();
      } catch (err) {
        const msg = (err && err.message) || '';
        if (!/already in progress/i.test(msg) || attempt === maxAttempts) throw err;
        const waitMs = 250 * attempt;
        log(`[DEBUG-ble] Retry ${attempt}/${maxAttempts - 1} (${label}) in ${waitMs}ms after: ${msg}`, 'warn');
        await sleep(waitMs);
      }
    }
  }

  async function write(uuid, uint8Bytes) {
    return enqueueGattOp(() => runBleWithRetry(async () => {
      const ch = state.characteristics.get(uuid);
      if (!ch) throw new Error(`Characteristic ${uuid.substring(4, 8)} not available`);
      if (ch.writeValueWithResponse) {
        await ch.writeValueWithResponse(uint8Bytes);
      } else {
        await ch.writeValue(uint8Bytes);
      }
    }, `TX ${uuid.substring(4, 8)}`));
  }

  async function read(uuid) {
    return enqueueGattOp(() => runBleWithRetry(async () => {
      const ch = state.characteristics.get(uuid);
      if (!ch) throw new Error(`Characteristic ${uuid.substring(4, 8)} not available`);
      const val = await ch.readValue();
      return new Uint8Array(val.buffer);
    }, `RX ${uuid.substring(4, 8)}`));
  }

  function clearListeners() {
    state.characteristics.forEach((ch, uuid) => {
      const handler = notifyHandlers.get(uuid);
      if (handler && typeof ch.removeEventListener === 'function') {
        ch.removeEventListener('characteristicvaluechanged', handler);
      }
    });
    state.characteristics.clear();
  }

  async function subscribeCharacteristicNotify(uuid, ch) {
    await enqueueGattOp(() => runBleWithRetry(() => ch.startNotifications(), `Notify ${uuid.substring(4, 8)}`));
    let handler = notifyHandlers.get(uuid);
    if (!handler) {
      handler = (ev) => onValue(uuid, new Uint8Array(ev.target.value.buffer));
      notifyHandlers.set(uuid, handler);
    }
    if (typeof ch.removeEventListener === 'function') {
      ch.removeEventListener('characteristicvaluechanged', handler);
    }
    ch.addEventListener('characteristicvaluechanged', handler);
    log(`Subscribed to notifications on ${uuid.substring(4, 8)}`, 'info');
  }

  async function discoverServiceGroup(server, grp) {
    try {
      const svc = await server.getPrimaryService(grp.serviceUuid);
      for (const cUuid of grp.chars) {
        try {
          const ch = await svc.getCharacteristic(cUuid);
          state.characteristics.set(cUuid, ch);
        } catch (e) {
          log(`Char ${cUuid.substring(4, 8)} note: ${e.message}`, 'warn');
        }
      }
    } catch (e) {
      log(`Service ${grp.serviceUuid.substring(4, 8)} note: ${e.message}`, 'warn');
    }
  }

  async function subscribeAllNotifications() {
    // Subscribe to live notifications on MachineStatus (3a12), Slider (3a22), CommandResponse (3a52)
    for (const notifyUuid of [BLE_UUIDS.CHAR_MACHINE_STATUS, BLE_UUIDS.CHAR_SLIDER, BLE_UUIDS.CHAR_CMD_RESPONSE]) {
      const ch = state.characteristics.get(notifyUuid);
      if (!ch) {
        log(`Notify ${notifyUuid.substring(4, 8)} skipped (characteristic missing)`, 'warn');
        continue;
      }
      try {
        await subscribeCharacteristicNotify(notifyUuid, ch);
      } catch (e) {
        log(`Notify ${notifyUuid.substring(4, 8)} note: ${e.message}`, 'warn');
      }
    }

    // Subscribe to CupVolume (06aa3a24, prop=0x1a) only when characteristic supports notify
    const cupVolChar = state.characteristics.get(BLE_UUIDS.CHAR_CUP_VOLUME);
    if (cupVolChar && cupVolChar.properties && cupVolChar.properties.notify) {
      try {
        await subscribeCharacteristicNotify(BLE_UUIDS.CHAR_CUP_VOLUME, cupVolChar);
      } catch (e) {
        log(`Notify 3a24 note: ${e.message}`, 'warn');
      }
    }
  }

  async function discoverAll(server, { subscribe = true } = {}) {
    clearListeners();
    for (const grp of BLE_SERVICE_GROUPS) {
      await discoverServiceGroup(server, grp);
    }
    if (subscribe) {
      await subscribeAllNotifications();
    }
  }

  async function connect() {
    const bluetooth = getBluetooth();
    if (!bluetooth) {
      warnUser('Web Bluetooth API is not available in this browser. Please use Chrome on Android/Desktop.');
      return;
    }

    try {
      state.isScanning = true;
      render();
      log('Scanning for Nespresso Expert EN 350.G...', 'info');

      const device = await bluetooth.requestDevice({
        filters: [
          { namePrefix: 'Expert' },
          { namePrefix: 'Nespresso' },
          { services: [BLE_UUIDS.SERVICE_AUTH] },
          { services: [BLE_UUIDS.SERVICE_BREW] }
        ],
        optionalServices: [
          BLE_UUIDS.SERVICE_AUTH,
          BLE_UUIDS.SERVICE_BREW,
          BLE_UUIDS.SERVICE_ERROR,
          BLE_UUIDS.SERVICE_CUP_SIZE,
          BLE_UUIDS.SERVICE_STOCK
        ]
      });

      if (state.device && state.device !== device) {
        if (typeof state.device.removeEventListener === 'function') {
          state.device.removeEventListener('gattserverdisconnected', handleDisconnect);
        }
        if (state.device.gatt && state.device.gatt.connected) {
          try { state.device.gatt.disconnect(); } catch (_) {}
        }
      }
      state.device = device;
      if (typeof device.removeEventListener === 'function') {
        device.removeEventListener('gattserverdisconnected', handleDisconnect);
      }
      device.addEventListener('gattserverdisconnected', handleDisconnect);

      log(`Selected "${device.name || 'Nespresso Expert'}". Connecting GATT...`, 'info');
      const server = await runBleWithRetry(() => device.gatt.connect(), 'gatt.connect');
      state.server = server;
      clearListeners();

      // Authenticate Service 1 before discovering other services or writing CCCD notifications (Edge/WinRT + SDK order)
      await discoverServiceGroup(server, BLE_SERVICE_GROUPS[0]);
      if (device.gatt.connected === false || !state.characteristics.has(BLE_UUIDS.CHAR_AUTH)) {
        throw new Error('GATT disconnected before Service 1910 auth was ready');
      }
      await authenticate(false);

      for (const grp of BLE_SERVICE_GROUPS.slice(1)) {
        await discoverServiceGroup(server, grp);
      }
      await subscribeAllNotifications();

      state.isConnected = true;
      state.isScanning = false;
      render();
      toast(`Connected to ${device.name || 'Expert EN 350.G'}`);

      // Read initial diagnostics before releasing connect flow
      await afterConnect();
    } catch (err) {
      const gattConnected = Boolean(state.device && state.device.gatt && state.device.gatt.connected);
      const errMsg = (err && err.message) || String(err);
      const errLabel = err && err.name && err.name !== 'Error' ? `${err.name}: ${errMsg}` : errMsg;

      if (/already in progress/i.test(errMsg) && gattConnected) {
        const chAuth = state.characteristics.get(BLE_UUIDS.CHAR_AUTH);
        const authProps = (chAuth && chAuth.properties) || {};
        const chInfo = state.characteristics.get(BLE_UUIDS.CHAR_MACHINE_INFO);
        let probeNote = '3a21 missing';
        if (chInfo && typeof chInfo.readValue === 'function') {
          try {
            const val = await chInfo.readValue();
            probeNote = `3a21 OK (${val && val.buffer ? val.buffer.byteLength : 0}B)`;
          } catch (probeErr) {
            probeNote = `3a21 failed: ${(probeErr && probeErr.message) || probeErr}`;
          }
        }
        log(`[DEBUG-ble] Auth fail probe: 3a41(write=${Boolean(authProps.write)}, wnr=${Boolean(authProps.writeWithoutResponse)}), ${probeNote}`, 'warn');
      }

      clearListeners();
      if (state.device) {
        if (typeof state.device.removeEventListener === 'function') {
          state.device.removeEventListener('gattserverdisconnected', handleDisconnect);
        }
        if (gattConnected && state.device.gatt && typeof state.device.gatt.disconnect === 'function') {
          try { state.device.gatt.disconnect(); } catch (_) {}
        }
      }
      state.server = null;
      state.isConnected = false;
      state.isScanning = false;
      render();
      log(`Connection error: ${errLabel} (gattConnected=${gattConnected})`, 'err');
      if (/already in progress/i.test(errMsg)) {
        log('WinRT/Edge BLE hint: toggle Windows Bluetooth off/on or test in Chrome (Android Phone URL also logs here).', 'warn');
      }
      toast(`Connection failed: ${errMsg}`);
    }
  }

  function disconnect() {
    if (state.device && state.device.gatt.connected) {
      state.device.gatt.disconnect();
    }
  }

  return { connect, disconnect, read, write, discoverAll, clearListeners };
}
