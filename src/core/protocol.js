// Notpresso protocol module: BLE UUIDs, pairing key codec, payload builders, parsers and presets.
// Pure: no DOM, no storage, no logging. Loaded by app.js and by the Node tests.

// 1. BLE GATT Service & Characteristic UUIDs (Base template 06aaXXXX-f22a-11e3-9daa-0002a5d5c51b)
export const BLE_UUIDS = {
  // Service 1: Authentication, Device Info & Onboarding (6416 = 0x1910)
  SERVICE_AUTH:        '06aa1910-f22a-11e3-9daa-0002a5d5c51b',
  CHAR_MACHINE_INFO:   '06aa3a21-f22a-11e3-9daa-0002a5d5c51b', // 10B: HW(0..1), FW(4..5), BLE_FW(6..7)
  CHAR_SERIAL:         '06aa3a31-f22a-11e3-9daa-0002a5d5c51b', // 19B ASCII Serial Number
  CHAR_AUTH:           '06aa3a41-f22a-11e3-9daa-0002a5d5c51b', // 8B Write: [0x8X, ...] Credentials
  CHAR_AUTH_TYPE:      '06aa3a51-f22a-11e3-9daa-0002a5d5c51b', // 1B Read: PairingKeyState (0/1=ABSENT, 2=PRESENT)
  CHAR_TX_LEVEL:       '06aa3a61-f22a-11e3-9daa-0002a5d5c51b', // 1B Write: 0x01=LOW_LEVEL (Pair), 0x00=DEFAULT

  // Service 2: Brewing, Commands & Live Monitoring (6432 = 0x1920)
  SERVICE_BREW:        '06aa1920-f22a-11e3-9daa-0002a5d5c51b',
  CHAR_MACHINE_STATUS: '06aa3a12-f22a-11e3-9daa-0002a5d5c51b', // 6-8B Read/Notify: 48-bit MachineStatus
  CHAR_SLIDER:         '06aa3a22-f22a-11e3-9daa-0002a5d5c51b', // 1-14B Read/Notify: Slider (0x00=Open, 0x02=Closed)
  CHAR_SCHEDULE:       '06aa3a32-f22a-11e3-9daa-0002a5d5c51b', // 6B Read: ProgrammedBrew (4B sec BE, 1B temp, 1B type)
  CHAR_COMMAND:        '06aa3a42-f22a-11e3-9daa-0002a5d5c51b', // 3-11B Write: CommandKey
  CHAR_CMD_RESPONSE:   '06aa3a52-f22a-11e3-9daa-0002a5d5c51b', // 20B Read/Notify: CommandResponse

  // Service 3: Hardware Error / Fault History Log (6448 = 0x1930)
  SERVICE_ERROR:       '06aa1930-f22a-11e3-9daa-0002a5d5c51b',
  CHAR_ERROR_SELECT:   '06aa3a13-f22a-11e3-9daa-0002a5d5c51b', // 1B Write: Error slot index (0x00..0x09)
  CHAR_ERROR_INFO:     '06aa3a23-f22a-11e3-9daa-0002a5d5c51b', // 19B Read: [errorNumber, category<<4, subCode, ...]

  // Service 4: Rotary Dial Cup Sizes, Standby & Water Hardness (6464 = 0x1940)
  SERVICE_CUP_SIZE:    '06aa1940-f22a-11e3-9daa-0002a5d5c51b',
  CHAR_CUP_TARGET:     '06aa3a14-f22a-11e3-9daa-0002a5d5c51b', // 2B Write: CupTarget (0x0000..0x0005)
  CHAR_CUP_VOLUME:     '06aa3a24-f22a-11e3-9daa-0002a5d5c51b', // 4B Read/Write: [volHi, volLo, 0xFF, 0xFF]
  CHAR_USER_SETTINGS:  '06aa3a44-f22a-11e3-9daa-0002a5d5c51b', // 3-4B Read/Write: [standbyHi, standbyLo, hardness]

  // Service 5: Capsule Stock Counter & Threshold (6480 = 0x1950)
  SERVICE_STOCK:       '06aa1950-f22a-11e3-9daa-0002a5d5c51b',
  CHAR_STOCK:          '06aa3a15-f22a-11e3-9daa-0002a5d5c51b', // 2B Read/Write: CapsuleStock (uint16 BE)
  CHAR_STOCK_THRESHOLD:'06aa3a25-f22a-11e3-9daa-0002a5d5c51b'  // 2B Read/Write: Low-Stock Threshold (uint16 BE)
};

export const ERROR_CATEGORIES = {
  0: 'NONE',
  1: 'INFO',
  2: 'WARN',
  3: 'ERROR',
  4: 'FATAL'
};

// First-Use / Post-Weekend System Rinse sequence per Manual pp. 7, 10 (3x Lungo + 2x Hot Water @ Hot/Medium temp)
export const SYSTEM_RINSE_STEPS = [
  { step: 1, sizeCode: 2, tempCode: 0, label: 'Shot 1/5: Lungo Rinse (1/3 • Coffee Outlet)' },
  { step: 2, sizeCode: 2, tempCode: 0, label: 'Shot 2/5: Lungo Rinse (2/3 • Coffee Outlet)' },
  { step: 3, sizeCode: 2, tempCode: 0, label: 'Shot 3/5: Lungo Rinse (3/3 • Coffee Outlet)' },
  { step: 4, sizeCode: 4, tempCode: 0, label: 'Shot 4/5: Hot Water Rinse (1/2 • Water Spout)' },
  { step: 5, sizeCode: 4, tempCode: 0, label: 'Shot 5/5: Hot Water Rinse (2/2 • Water Spout)' }
];

// Default fallback BLE Auth Key (Override in Settings -> Auth Key; app.js stores the override)
export const DEFAULT_AUTH_KEY = '82C15F832A864437';

// The amounts a recipe accepts (0 also means "no such stage"). The rotary dial has its own, per slot.
export const VOLUME_ML = { coffee: { min: 15, max: 130 }, water: { min: 25, max: 300 } };

export const PRESET_DRINK_DEFAULTS = {
  hotwater:          { name: 'Hot Water',          sizeCode: 4,    coffeeMl: 0,   waterMl: 250, temp: 2,       splitTemp: false, actionLabel: 'Dispense' },
  ristretto:         { name: 'Ristretto',          sizeCode: 0,    coffeeMl: 25,  waterMl: 0,   temp: 0,       splitTemp: false, actionLabel: 'Brew' },
  espresso:          { name: 'Espresso',           sizeCode: 1,    coffeeMl: 40,  waterMl: 0,   temp: 0,       splitTemp: false, actionLabel: 'Brew' },
  lungo:             { name: 'Lungo',              sizeCode: 2,    coffeeMl: 110, waterMl: 0,   temp: 0,       splitTemp: false, actionLabel: 'Brew' },
  americano:         { name: 'Americano',          sizeCode: 5,    coffeeMl: 25,  waterMl: 125, temp: 0, coffeeTemp: 0, waterTemp: 0, seq: 'coffee-first', splitTemp: false, actionLabel: 'Brew' },
  'great-americano': { name: 'Great Americano XL', sizeCode: null, coffeeMl: 40,  waterMl: 160, temp: 2, coffeeTemp: 2, waterTemp: 1, seq: 'water-first',  splitTemp: true,  actionLabel: 'Brew' }
};

// 5. PairingKey Codec (4-bit right nibble shift + 0x80 leading prefix)
export function convertDbHash32ToBleKey16(hex32) {
  return '8' + hex32.slice(0, 15).toUpperCase();
}

export function generateValidNespressoKeyHex() {
  const rand = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(rand);
  } else {
    for (let i = 0; i < 8; i++) rand[i] = Math.floor(Math.random() * 256);
  }
  return convertDbHash32ToBleKey16(bytesToHexNoSpaces(rand));
}

// Accepts a 32-char DB pairing_key, a 16-char BLE key (0x8 prefix forced), or anything else (default key).
export function parseAuthKeyInput(rawInput) {
  const clean = (rawInput || '').replace(/[^A-Fa-f0-9]/g, '').toUpperCase();
  if (clean.length === 32) return { key: convertDbHash32ToBleKey16(clean), fromDbHash: true };
  if (clean.length === 16) {
    const bytes = hexToBytes(clean);
    bytes[0] = (bytes[0] & 0x0F) | 0x80;
    return { key: bytesToHexNoSpaces(bytes), fromDbHash: false };
  }
  return { key: DEFAULT_AUTH_KEY, fromDbHash: false };
}

// 8. Exact Bit-Level Telemetry & CommandResponse Parser
export function selectBit(bytes, startBit, endBit) {
  // Big-endian bitfield extractor (Bit 0 = MSB 0x80 of Byte 0)
  let acc = 0;
  const maxBit = Math.min(endBit, bytes.length * 8 - 1);
  for (let bit = Math.max(0, startBit); bit <= maxBit; bit++) {
    acc <<= 1;
    const byteVal = bytes[Math.floor(bit / 8)] & 0xFF;
    const shift = 7 - (bit % 8);
    acc |= (byteVal >>> shift) & 0x01;
  }
  return acc;
}

export function getBitBoolean(bytes, bitIndex) {
  return selectBit(bytes, bitIndex, bitIndex) > 0;
}

export function parseStockThresholdBytes(bytes) {
  if (!bytes || bytes.length < 2) return null;
  const raw = ((bytes[0] & 0xFF) << 8) | (bytes[1] & 0xFF);
  return raw > 1000 ? null : raw;
}

export function parseFaultRecordBytes(bytes, slotIdx = 0) {
  if (!bytes || bytes.length < 2) return null;
  const errNum = bytes[0] & 0xFF;
  const errCat = (bytes[1] >> 4) & 0x0F;
  const errSub = bytes.length >= 3 ? (bytes[2] & 0xFF) : 0;
  const category = ERROR_CATEGORIES[errCat] || `CAT_${errCat}`;
  const isEmpty = errNum === 0 && errCat === 0;
  const summary = isEmpty
    ? `Slot ${slotIdx}: None (OK)`
    : `Slot ${slotIdx}: #${errNum} ${category} (sub 0x${errSub.toString(16).padStart(2, '0')})`;
  return { slot: slotIdx, errNum, errCat, category, errSub, isEmpty, summary };
}

/**
 * Builds the 11-byte custom recipe definition payload:
 * [0x01, 0x10, 0x08, 0x00, 0x00, step1Type, step1Hi, step1Lo, step2Type, step2Hi, step2Lo]
 * If one ingredient has 0 ml, Step 1 holds the active ingredient and Step 2 is padded with [0x00, 0x00, 0x00].
 */
export function buildSetRecipePayload(coffeeMl, waterMl, sequence = 'coffee-first') {
  const cHi = (coffeeMl >> 8) & 0xFF;
  const cLo = coffeeMl & 0xFF;
  const wHi = (waterMl >> 8) & 0xFF;
  const wLo = waterMl & 0xFF;

  if (coffeeMl > 0 && waterMl === 0) {
    return new Uint8Array([0x01, 0x10, 0x08, 0x00, 0x00, 0x01, cHi, cLo, 0x00, 0x00, 0x00]);
  }
  if (waterMl > 0 && coffeeMl === 0) {
    return new Uint8Array([0x01, 0x10, 0x08, 0x00, 0x00, 0x02, wHi, wLo, 0x00, 0x00, 0x00]);
  }
  if (sequence === 'water-first') {
    return new Uint8Array([0x01, 0x10, 0x08, 0x00, 0x00, 0x02, wHi, wLo, 0x01, cHi, cLo]);
  }
  return new Uint8Array([0x01, 0x10, 0x08, 0x00, 0x00, 0x01, cHi, cLo, 0x02, wHi, wLo]);
}

/**
 * Builds the 10-byte getProgrammedBrewPayload:
 * [0x03, 0x05, 0x07, 0x04, delayB3, delayB2, delayB1, delayB0, tempByte, coffeeTypeId]
 */
export function buildProgrammedBrewPayload(coffeeTypeId, tempCode, delaySeconds = 0) {
  const d3 = (delaySeconds >>> 24) & 0xFF;
  const d2 = (delaySeconds >>> 16) & 0xFF;
  const d1 = (delaySeconds >>> 8) & 0xFF;
  const d0 = delaySeconds & 0xFF;
  return new Uint8Array([
    0x03, 0x05, 0x07, 0x04,
    d3, d2, d1, d0,
    tempCode & 0xFF,
    coffeeTypeId & 0xFF
  ]);
}

export function parseCupVolumeMl(bytes) {
  return (bytes && bytes.length >= 2) ? (((bytes[0] & 0xFF) << 8) | (bytes[1] & 0xFF)) : null;
}

export function hexToBytes(hex) {
  const clean = (hex || '').replace(/[^A-Fa-f0-9]/g, '');
  const bytes = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < bytes.length * 2; i += 2) {
    bytes[i / 2] = parseInt(clean.substring(i, i + 2), 16);
  }
  return bytes;
}

export function bytesToHex(bytes) {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
}

export function bytesToHexNoSpaces(bytes) {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join('');
}
