// Theme: Auto (default), light or dark, saved under notpresso_m3_prefs.
// m3e-theme keeps the old colours when set back to "auto", so Auto is resolved here.
const PREFS_KEY = 'notpresso_m3_prefs';
const systemLight = matchMedia('(prefers-color-scheme: light)'); // anything but a clear "light" means dark
let themeEl;
let choice = 'auto';

// null when the saved preferences cannot be read.
export function readPrefs() {
  try {
    const prefs = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
    return prefs && typeof prefs === 'object' ? prefs : null;
  } catch {
    return null;
  }
}

function apply() {
  const scheme = choice === 'auto' ? (systemLight.matches ? 'light' : 'dark') : choice;
  themeEl.setAttribute('scheme', scheme);
  document.documentElement.dataset.scheme = scheme;
}

export function initTheme(element) {
  themeEl = element;
  const prefs = readPrefs();
  if (!prefs) choice = 'dark';
  else if (prefs.scheme === undefined) choice = 'auto';
  else choice = ['auto', 'light', 'dark'].includes(prefs.scheme) ? prefs.scheme : 'dark';
  // Browser and PWA chrome follow the page surface.
  themeEl.addEventListener('change', (event) => {
    if (event.target !== themeEl) return;
    document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.body).backgroundColor;
  });
  systemLight.addEventListener('change', apply);
  apply();
}

export const getScheme = () => choice;

// Drink icons and the brew animation (Settings). Off unless switched on; stored beside the scheme without touching it.
let drinkArt = readPrefs()?.drinkIcons === true;
export const getDrinkArt = () => drinkArt;

export function setDrinkArt(on) {
  drinkArt = on;
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...readPrefs(), drinkIcons: on }));
  } catch { /* storage blocked: the switch lasts for this session */ }
}

// Brew cards remember each one's last used choice unless this is switched off (Settings). Stored as rememberLastUsed.
let rememberLast = readPrefs()?.rememberLastUsed !== false;
export const getRememberLastUsed = () => rememberLast;

export function setRememberLastUsed(on) {
  rememberLast = on;
  savePrefs({ rememberLastUsed: on });
}

// Merges `patch` into the saved preferences, keeping the other keys. An undefined value removes its key.
export function savePrefs(patch) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...readPrefs(), ...patch }));
  } catch { /* storage blocked: the change lasts for this session */ }
}

export function setScheme(scheme) {
  choice = scheme;
  apply();
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...readPrefs(), scheme }));
  } catch { /* storage blocked: the choice lasts for this session */ }
}
