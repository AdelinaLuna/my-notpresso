// Full-screen manual: in-app reader (searchable) and the embedded PDF, both offline. Opens on 'open-manual'.
// Mount contract: src/ui/context.js; `host` is where the dialog is added while open.
import { isManualSectionShown, manualPdfUrl, MANUAL_PDF } from '../../core/manual.js';
import { h } from '../dom.js';
import { openOverlay } from '../overlay.js';

const JUMPS = [
  ['all', 'All pages', 1],
  ['specs', 'p.4 Specs', 4],
  ['overview', 'p.8 Overview', 8],
  ['brew', 'p.10\u201312 Brew & Rinse', 11],
  ['settings', 'p.13\u201316 Settings', 13],
  ['hardness', 'p.17\u201318 Clean & Hardness', 18],
  ['descaling', 'p.19\u201320 Descaling', 19],
  ['troubleshooting', 'p.21 Troubleshooting', 21],
];

// Text of classic.html's reader. [section, heading, blocks]; **bold**, _italic_.
const SECTIONS = [
  ['specs', 'pp. 2 & 4 — Specifications & Pairing', [
    ['ul', [
      '**Electrical / Pressure:** 220–240 V~, 50–60 Hz, 1150–1260 W • Pump max **19 bar (1.9 MPa)**.',
      '**Radio BLE:** 2.402–2.480 GHz, max transmit power 4 dBm • Weight ~4.4 kg (9.7 lbs).',
      '**Dimensions & Tank:** Tank ~**1.1 L (37.5 oz)** • 38.05 × 28.7 × 22.3 cm (15 × 11.3 × 8.8 in).',
      '**Pairing Complete:** The _Nespresso Light_ blinks **3 times** to confirm pairing.',
    ]],
  ]],
  ['overview', 'p. 8 — Machine Overview & Controls', [
    ['ul', [
      '**Top / Front LEDs:** _Maintenance Light_ (top right), _Brewing Button_, _Nespresso Light_ (capsule stock management, top left).',
      '**Physical Dials:** _Temperature dial_ (0 / Warm, Hot, Extra Hot) and _Beverage dial_ (Ristretto, Espresso, Lungo, Americano, Hot water).',
      '**Hardware Parts:** Capsule insertion slider, coffee & hot water outlet, adjustable cup support & drip grid, drip tray, capsule container, 1.1 L tank & base.',
    ]],
  ]],
  ['brew', 'pp. 9–12 — ON/OFF, First Rinse & Coffee Preparation', [
    ['ul', [
      '**Turn ON / Heat Up:** Press Brew button, turn either dial, or open slider. Lights blink while heating (~**25–30s**); steady lights = ready.',
      '**Turn OFF:** Turn Temperature dial anti-clockwise all the way to **0** (light blinks **5 seconds** before shutoff).',
      '**First-Use Rinse:** Place container, close slider, brew **3× Lungo** then **2× Hot Water**; empty drip tray.',
      '**Factory Cup Defaults:** Ristretto **25 ml** • Espresso **40 ml** • Lungo **110 ml** • Americano **25 ml coffee + 125 ml water** • Hot Water **200 ml**.',
      '**10s Eject & Top-Up:** Capsule auto-ejects after **10 seconds**. Press Brew within 10s after brew ends to manually top up (or select Water icon for water top-up).',
      '**Stop Flow Mid-Brew:** Press Brew button or slide capsule slider slightly right (no top-up after manual stop).',
    ]],
  ]],
  ['settings', 'pp. 13–16 — Settings Mode, Programming & Emptying', [
    ['ul', [
      '**Enter Settings Mode:** Machine OFF + slider closed → press & hold **Brew button for 6 seconds** (both dials flash) → select beverage icon → press Brew:',
      '**Dial Menu Map:** Ristretto = _Descaling_ • Espresso = _Empty System_ • Lungo = _Factory Reset_ • Americano = _Water Hardness_ • Hot Water = _Auto-Off Energy Saving_ • All Lights = _Bluetooth_.',
      '**Exit Settings Mode:** Open slider or wait **30s** (note: Descaling cannot be exited once confirmed).',
      '**Auto-Off Energy Saving (p. 13):** Temp dial sets **9 min** (default), **30 min**, **2 hours**, or **8 hours**; selected icon blinks twice to confirm.',
      '**Hold-to-Program Limits (p. 14):** Ristretto 15–30 ml • Espresso 30–70 ml • Lungo 70–130 ml • Americano 15–110 ml coffee + 25–300 ml water • Hot Water 50–300 ml.',
      '**Factory Reset (p. 15):** Select Lungo + Brew → Temp dial to Max + Brew. Clears pairing, stock counter, and resets hardness to Hard.',
      '**Emptying System (p. 16):** Remove tank first, enter Settings → Espresso + Brew → Temp dial to Max + Brew (steam exits spout; machine stays **blocked 10 minutes** after emptying).',
    ]],
  ]],
  ['hardness', 'pp. 17–18 — Daily Cleaning & Water Hardness', [
    ['ul', [
      '**Cleaning (p. 17):** Empty capsule bin daily. Wash tank/lid with odorless detergent and dry. **Not dishwasher safe; never immerse machine.**',
    ]],
    ['table', [
      ['App Level', 'fH', 'dH', 'CaCO3', 'Descale Every'],
      ['Level 0', '< 5', '< 3', '< 50 mg/l', '4000 cups (40 ml)'],
      ['Level 1', '> 7', '> 4', '> 70 mg/l', '3000 cups'],
      ['Level 2', '> 13', '> 7', '> 130 mg/l', '2000 cups'],
      ['Level 3', '> 25', '> 14', '> 250 mg/l', '1500 cups'],
      ['Level 4 (Default)', '> 38', '> 21', '> 380 mg/l', '1000 cups'],
    ]],
  ]],
  ['descaling', 'pp. 19–20 — Official Descaling Procedure (~20 min)', [
    ['ol', [
      '**Empty** drip tray and used capsule container.',
      'Fill water tank with **2 units Nespresso descaling liquid** + potable water up to **MAX**.',
      'Place a **≥ 1.2 L (41 oz)** container under coffee outlet; turn Temp dial to **0 (OFF)**.',
      'Hold **Brew 6s** (both dials flash) → select **Ristretto** + press Brew → Temp dial **High "I"** + press Brew (Low "O" cancels). Ristretto blinks.',
      'Press Brew to start descaling (coffee & hot water outlets). If paused & Maintenance LED blinks, empty tray/container, replace, and press Brew until tank empties.',
      '**Rinse** water tank, drip tray, and cup support thoroughly.',
      'Refill tank with **1.2 L (41 oz) fresh potable water**; place empty container under outlet.',
      'Press Brew to rinse until tank empties and machine switches **OFF** automatically. Empty tray. _(If Maintenance LED still blinks, < 1.2 L was added — repeat Steps 7–8.)_',
    ]],
  ]],
  ['troubleshooting', 'p. 21 — Troubleshooting & LED Signals', [
    ['table', [
      ['Signal / Symptom', 'Meaning & Action'],
      ['Brew ON + Maint LED Slow Blink', '**Descaling required.**'],
      ['Brew OFF + Maint LED Steady ON', 'Water tank empty and/or capsule tray full.'],
      ['Maint ON + Brew OFF + Temp Fast Blink', 'Overheating or below 0°C — wait a few minutes.'],
      ['Nespresso Front LED ON', 'Capsule stock counter is empty.'],
      ['Hot water stops late after Brew press', 'Normal behavior — short drain delay after stopping.'],
      ['Capsule tray / drip tray stuck', 'Unplug, lift machine, push out via hole underneath & clean.'],
      ['Pairing fails', 'Keep phone within **20 cm**, no microwave active nearby.'],
    ]],
  ]],
];

// Static text above only; everything becomes a text node.
const rich = (text) => text.split(/(\*\*.+?\*\*|_.+?_)/).map((part) => {
  if (part.startsWith('**')) return h('strong', {}, ...rich(part.slice(2, -2)));
  if (part.startsWith('_')) return h('em', {}, part.slice(1, -1));
  return part;
});

function block([kind, items]) {
  if (kind !== 'table') return h(kind, {}, ...items.map((item) => h('li', {}, ...rich(item))));
  const [head, ...rows] = items;
  const row = (cell) => (cells) => h('tr', {}, ...cells.map((text) => h(cell, {}, ...rich(text))));
  return h('div', { class: 'manual-table' }, h('table', {}, h('thead', {}, row('th')(head)), h('tbody', {}, ...rows.map(row('td')))));
}

export function mount(host, ctx) {
  let mode = 'reader'; // kept while the app runs; section, page and search start over on each open

  function open({ section = 'all', page = 1 } = {}) {
    if (host.querySelector('#manual')) return;
    const cards = SECTIONS.map(([id, title, blocks]) =>
      h('section', { 'data-manual-sec': id }, h('h3', {}, title), ...blocks.map(block)));
    const search = h('input', {
      type: 'search', id: 'manualSearch', autocomplete: 'off',
      oninput: () => filter(),
    });
    const modes = [['reader', 'Reader'], ['pdf', 'PDF view']].map(([value, label]) =>
      h('m3e-button', { toggle: true, variant: 'tonal', 'data-mode': value, onclick: () => { mode = value; showMode(); } }, label));
    const chips = JUMPS.map(([id, label, start]) =>
      h('m3e-filter-chip', { 'data-jump': id, onclick: () => jump(id, start) }, label));
    const reader = h('div', { class: 'manual-reader' }, ...cards);
    const pageTag = h('span');
    const pdf = h('div', { class: 'manual-pdf' },
      h('p', {}, 'Embedded PDF (', pageTag, '). Android Chrome may offer to open or download it instead: the Reader works offline without that.'));

    const filter = () => cards.forEach((card) => {
      card.hidden = !isManualSectionShown(card.dataset.manualSec, card.textContent, section, search.value);
    });
    // Toggle buttons and chips flip their own "selected" after the click handler.
    const sync = () => setTimeout(() => {
      modes.forEach((button) => button.toggleAttribute('selected', button.dataset.mode === mode));
      chips.forEach((chip) => chip.toggleAttribute('selected', chip.dataset.jump === section));
    });
    function showPage() {
      pageTag.textContent = `Page ${page}`;
      // A new frame each time: navigating an existing one adds history entries that swallow Android Back.
      pdf.querySelector('iframe')?.remove();
      if (mode === 'pdf') pdf.append(h('iframe', { src: manualPdfUrl(page), title: 'Official manual PDF' }));
    }
    function showMode() {
      reader.hidden = mode === 'pdf';
      pdf.hidden = mode !== 'pdf';
      showPage();
      sync();
    }
    function jump(id, start) {
      section = id;
      page = start;
      search.value = '';
      filter();
      showPage();
      sync();
    }

    const dialog = h('m3e-dialog', { id: 'manual', dismissible: true, 'close-label': 'Close' },
      h('span', { slot: 'header' }, 'EN 350.G manual'),
      h('div', { class: 'manual' },
        h('div', { class: 'manual-modes' },
          h('m3e-button-group', { 'aria-label': 'Manual view' }, ...modes),
          h('a', { href: MANUAL_PDF, target: '_blank', rel: 'noopener' }, 'Raw PDF')),
        h('m3e-form-field', { variant: 'outlined', 'hide-subscript': 'always' },
          h('label', { slot: 'label', for: 'manualSearch' }, 'Search manual'), search),
        h('div', { class: 'manual-jumps' }, h('m3e-filter-chip-set', { 'aria-label': 'Jump to section' }, ...chips)),
        reader, pdf));
    dialog.addEventListener('closed', (event) => {
      if (event.target === dialog && !dialog.open) dialog.remove();
    });
    filter();
    showMode();
    host.append(dialog);
    openOverlay(dialog);
    // The chip row scrolls on phones: bring a preselected section's chip into view.
    if (section !== 'all') chips.find((chip) => chip.dataset.jump === section)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  ctx.on('open-manual', open);
}
