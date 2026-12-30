// View mount contract.
//
// Each file in src/ui/views/ exports `mount(root, ctx)`. The shell calls it once at startup, before any
// connection, for every view (hidden tabs included). `root` is an empty element the view owns. A view
// renders from ctx.state and re-renders on events; it never touches another view's DOM. Its styles go in
// the .css file of the same name. Add new files to ASSETS in sw.js (tests/test_app.js checks this).
//
// Events (ctx.on / ctx.emit):
//   'connection'  connect, disconnect or scanning changed (reset timers and workflows on disconnect)
//   'value'       one decoded characteristic; see decodeValue() in src/core/telemetry.js for the shapes
//                 ('status', 'slider', 'command-response', 'schedule', ...)
//   'dial'        a dial cup size was read on connect; preset defaults changed
//   'recipes'     the saved library changed (emitted by ctx.saveRecipes)
//   'stock'       the machine took a capsule stock or low-stock threshold write
//   'brew'        ctx.brew.view changed
//   'rinse'       ctx.brew.rinse changed
//   'rejected'    reason text: the machine refused a command (already shown as a snackbar)
//   'stopped'     the machine accepted an abort, which also cancels a scheduled brew
//   'temps'       a per-cup temperature pick in state.recipeTempOverrides changed
//   'edit-recipe' { id }  from Saved or Brew; Craft loads that entry of state.savedRecipes (#39-#41).
//                 The sender also calls ctx.showTab('craft').
//   'new-recipe'    from Saved ("New recipe" and Restore); Craft drops the entries it is editing.
//   'show-descale' the LED banner's jump: Maintenance scrolls to its descaling guide
//   'drink-art'    the Settings switch for drink icons and the brew animation changed (theme.js)
//   'open-manual' { section, page }  opens the manual there, e.g. { section: 'descaling', page: 19 }
//   'preset-started' { key, cfg }   a Brew preset card's brew went through (Brew remembers it, if the setting is on)
//   'remember'      the Settings switch for last used choices changed (Brew re-renders its cards)
// Views may add their own. Handlers may be async; errors are logged and shown.
//
// Shared services:
//   state, storage, log(msg, type), sleep(ms)
//   brew                               the brew workflows; interface at the top of src/core/brew.js.
//                                      Already fed with telemetry and disconnects: only call the starts and buttons.
//   read(uuid), write(uuid, bytes)     queued GATT I/O; feed a read into handleValue(uuid, bytes)
//   authenticate(force), getAuthKey()
//   saveAuthKey(text), createPairingKey(), factoryReset(confirm)   see src/core/session.js
//   requireConnection()                false (with a snackbar) when not connected
//   snackbar(text)
//   confirm({ title, message, confirmLabel, cancelLabel, danger }) -> Promise<boolean>
//   sheet(id, title, { dismissible }) -> { element, body, heading, open(), close() }
//                                      bottom sheet, Android Back closes it (unless not dismissible)
//   showTab('brew' | 'craft' | 'saved' | 'machine')
//   saveRecipes()                      persists state.savedRecipes and emits 'recipes'
// Icons: import { icon } from '../icons.js'. Elements: import { h } from '../dom.js'; shared ones in '../widgets.js'.
import { state, saveSavedRecipes } from '../core/store.js';
import { createBrew } from '../core/brew.js';
import { log } from './log.js';
import { createSheet, confirmDialog } from './overlay.js';
import { createConnection } from './connection.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const snackbar = (text) => globalThis.M3eSnackbar.open(text, { duration: 3400 });

export function createContext({ showTab }) {
  const handlers = new Map();
  const report = (name, error) => {
    log(`${name} handler error: ${error.message}`, 'err');
    snackbar(`Error: ${error.message}`);
  };
  const emit = (name, detail) => {
    for (const handler of handlers.get(name) ?? []) {
      try {
        Promise.resolve(handler(detail)).catch((error) => report(name, error));
      } catch (error) {
        report(name, error);
      }
    }
  };

  const connection = createConnection({
    state, storage: localStorage, log, sleep, emit, snackbar,
    alert: (message) => confirmDialog({ title: 'Bluetooth unavailable', message, cancelLabel: null })
  });
  const { ble, session } = connection;
  const brew = createBrew({
    state, log, sleep,
    write: ble.write,
    toast: snackbar,
    onChange: () => emit('brew'),
    onRinse: () => emit('rinse'),
    onRejected: (reason) => emit('rejected', reason),
    onStopped: () => emit('stopped'),
    onPresetStarted: (key, cfg) => emit('preset-started', { key, cfg })
  });
  const on = (name, handler) => {
    if (!handlers.has(name)) handlers.set(name, []);
    handlers.get(name).push(handler);
  };
  // Registered before any view mounts, so views always see the workflow state these leave behind.
  on('value', (value) => {
    if (value.type === 'status') return brew.status(value.prevState, value.stateCode, value.waterTankEmpty);
    if (value.type === 'slider') brew.slider(value.open);
    if (value.type === 'command-response') brew.commandResponse(value);
  });
  on('connection', () => { if (!state.isConnected) brew.reset(); });

  return {
    brew,
    state,
    storage: localStorage,
    log,
    sleep,
    read: ble.read,
    write: ble.write,
    handleValue: connection.handleValue,
    toggleConnection: connection.toggle, // the app bar's Connect button
    authenticate: session.authenticate,
    getAuthKey: session.getAuthKey,
    saveAuthKey: session.saveAuthKey,
    createPairingKey: session.createPairingKey,
    factoryReset: session.factoryReset,
    requireConnection() {
      if (!state.isConnected) snackbar('Please connect to the machine first!');
      return state.isConnected;
    },
    snackbar,
    confirm: confirmDialog,
    sheet: createSheet,
    showTab,
    saveRecipes() {
      saveSavedRecipes(localStorage, state.savedRecipes);
      emit('recipes');
    },
    on,
    emit
  };
}
