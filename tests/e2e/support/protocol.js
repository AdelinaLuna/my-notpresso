// Byte builders for the test side. Layouts come from documentation/01-ble-gatt-protocol-reference.md.
// Expected command bytes are written as literals in the specs, not derived from app code.

/** Spaced hex literal to lowercase hex string, e.g. b('03 05 07 04') -> '03050704'. */
export function b(spaced) {
  return spaced.replace(/\s+/g, '').toLowerCase();
}

/** Programmed-command write (06aa3a42) from a spaced hex literal, e.g. cmd('03 06 01 02'). */
export const cmd = (spaced) => ({ c: '3a42', hex: b(spaced) });

function hexOf(u8) {
  return Array.from(u8, (x) => x.toString(16).padStart(2, '0')).join('');
}

/**
 * MachineStatus 06aa3a12, 6 bytes. Bit 0 is the MSB of byte 0 (doc section 3.1).
 * Defaults describe a healthy, Ready machine with the slider closed.
 */
export function encodeStatus({
  state = 2,
  pairing = 2,
  error = false,
  descale = false,
  tankEmpty = false,
  binFull = false,
  stockLow = false,
  stock = 1023,
  schedActive = false,
  sliderOpen = false,
  obstacle = false,
} = {}) {
  const bytes = new Uint8Array(6);
  const setBit = (bit, on) => { if (on) bytes[bit >> 3] |= 0x80 >> (bit & 7); };
  // Multi-bit field: start is the field MSB, end is its LSB.
  const setField = (start, end, value) => {
    for (let bit = start; bit <= end; bit++) setBit(bit, (value >> (end - bit)) & 1);
  };
  setField(1, 2, pairing);
  setBit(3, error);
  setBit(5, descale);
  setBit(7, tankEmpty);
  setBit(9, binFull);
  setField(12, 15, state);
  setBit(16, stockLow);
  setField(17, 26, stock);
  setBit(27, schedActive);
  setBit(46, !sliderOpen); // inverted: bit 0 = slider OPEN
  setBit(47, obstacle);
  return hexOf(bytes);
}

/** CommandResponse 06aa3a52, 20 bytes; payload code at bytes[3], subcode at bytes[4]. */
export function encodeCommandResponse(code, sub = 0) {
  const bytes = new Uint8Array(20);
  bytes[3] = code;
  bytes[4] = sub;
  return hexOf(bytes);
}
