// The one Web Bluetooth connection: wires the core BLE, session and telemetry modules to the event bus.
import { createBle } from '../core/ble.js';
import { createSession, applyDialVolume, resetConnectionState } from '../core/session.js';
import { decodeValue } from '../core/telemetry.js';

export function createConnection({ state, storage, log, sleep, emit, snackbar, alert }) {
  // Decodes one characteristic value into the store and announces it.
  function handleValue(uuid, bytes) {
    const value = decodeValue(state, uuid, bytes, log);
    if (value) emit('value', value);
    return value;
  }

  let session = null;
  const ble = createBle({
    state,
    log,
    sleep,
    getBluetooth: () => navigator.bluetooth,
    warnUser: alert,
    toast: snackbar,
    render: () => emit('connection'),
    onValue: handleValue,
    onDisconnected: () => handleDisconnected(),
    authenticate: (forceOnboarding) => session.authenticate(forceOnboarding),
    afterConnect: () => session.readInitialTelemetry()
  });
  session = createSession({
    state,
    storage,
    log,
    sleep,
    read: ble.read,
    write: ble.write,
    onValue: handleValue,
    onDialVolume: (targetIdx, volMl) => {
      if (applyDialVolume(state, targetIdx, volMl, storage)) emit('dial');
    }
  });

  function handleDisconnected() {
    if (!resetConnectionState(state)) return;
    ble.clearListeners();
    log('Disconnected from machine.', 'warn');
    emit('connection');
  }

  async function toggle() {
    if (state.isConnected) {
      ble.disconnect();
      handleDisconnected();
    } else if (!state.isScanning) {
      await ble.connect();
    }
  }

  return { ble, session, handleValue, toggle };
}
