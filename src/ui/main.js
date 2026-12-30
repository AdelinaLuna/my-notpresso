// Notpresso M3 entry point: app bar, navigation, theme, settings/logs sheets and the views.
import { state, loadSavedRecipes } from '../core/store.js';
import { loadDialVolumes } from '../core/session.js';
import { APP_VERSION } from '../core/version.js';
import { createContext } from './context.js';
import { initTheme } from './theme.js';
import { bindHold, forceUpdate } from './holds.js';
import { describeStatus } from './status.js';
import { icon } from './icons.js';
import { h } from './dom.js';
import * as brew from './views/brew.js';
import * as craft from './views/craft.js';
import * as saved from './views/saved.js';
import * as machine from './views/machine.js';
import * as maintenance from './views/maintenance.js';
import * as settings from './views/settings.js';
import * as logs from './views/logs.js';
import * as manual from './views/manual.js';

const TABS = [['brew', 'Brew'], ['craft', 'Craft'], ['saved', 'Saved'], ['machine', 'Machine']];
const HOLD_SEC = 3;
const byId = (id) => document.getElementById(id);

function showTab(name) {
  for (const item of document.querySelectorAll('m3e-nav-item')) item.toggleAttribute('selected', item.dataset.tab === name);
  for (const [tab] of TABS) byId(`tab-${tab}`).hidden = tab !== name;
  window.scrollTo(0, 0);
}

initTheme(byId('theme'));
for (const nav of [byId('navBar'), byId('navRail')]) {
  nav.append(...TABS.map(([tab, label]) =>
    h('m3e-nav-item', { 'data-tab': tab, onclick: () => showTab(tab) }, icon(tab, 'icon'), label)));
}
showTab('brew');

const ctx = createContext({ showTab });
state.savedRecipes = loadSavedRecipes(localStorage);
loadDialVolumes(state, localStorage);

// Views: tab views fill their mount point; settings and logs each get a sheet.
const settingsSheet = ctx.sheet('sheet-settings', 'Settings');
const logsSheet = ctx.sheet('sheet-logs', 'BLE logs');
for (const [name, view] of Object.entries({ brew, craft, saved, machine, maintenance })) {
  view.mount(document.querySelector(`[data-view="${name}"]`), ctx);
}
machine.mountAlerts(byId('appBar'), document.querySelector('main'), ctx);
logs.mount(logsSheet.body, ctx);
manual.mount(document.querySelector('m3e-theme'), ctx);
settings.mount(settingsSheet.body, ctx);
ctx.on('open-logs', () => logsSheet.open());

// App bar: connection and faults, visible on every tab.
function renderStatus() {
  const { connection, health, summary } = describeStatus(state);
  byId('appBar').dataset.connection = connection;
  byId('appBar').dataset.health = health;
  if (byId('appStatus').textContent !== summary) byId('appStatus').textContent = summary;
  const button = byId('btnConnect');
  button.textContent = { connected: 'Disconnect', scanning: 'Scanning', disconnected: 'Connect' }[connection];
  button.toggleAttribute('disabled', connection === 'scanning');
}
ctx.on('connection', renderStatus);
ctx.on('value', renderStatus);
ctx.on('stock', renderStatus); // a write changes the stock without a value arriving
renderStatus();
byId('btnConnect').addEventListener('click', () => ctx.toggleConnection());

byId('btnManual').append(icon('manual'));
byId('btnManual').addEventListener('click', () => ctx.emit('open-manual'));

const settingsButton = byId('btnSettings');
settingsButton.append(icon('settings'));
bindHold(settingsButton, HOLD_SEC, () => logsSheet.open());
settingsButton.addEventListener('click', () => settingsSheet.open());

const version = byId('appVersion');
version.textContent = `v${APP_VERSION}`;
bindHold(byId('btnLogo'), HOLD_SEC, () => {
  if (!navigator.onLine) return ctx.snackbar('Offline: an update needs a connection.'); // it would drop the offline copy
  ctx.snackbar('Clearing app cache and reloading...');
  forceUpdate();
}, (left) => { version.textContent = left ? `updating in ${left}s` : `v${APP_VERSION}`; });

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register(`sw.js?v=${APP_VERSION}`, { updateViaCache: 'none' }).catch(() => {});
}
ctx.log(`Notpresso M3 v${APP_VERSION} initialized (AuthKey: ${ctx.getAuthKey()}).`, 'info');
