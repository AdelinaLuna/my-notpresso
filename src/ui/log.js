// BLE log buffer: everything since startup, capped. The Logs sheet renders it.
export const MAX_LOG_ENTRIES = 500;
const entries = [];
const listeners = new Set();

export function log(message, type = 'info') {
  const time = new Date().toLocaleTimeString('en-GB', { hour12: false });
  const entry = { type, text: `[${time}] ${message}` };
  entries.push(entry);
  if (entries.length > MAX_LOG_ENTRIES) entries.shift();
  console.log(`[Notpresso:${type.toUpperCase()}] ${message}`);
  // server.py prints these, so a phone session can be followed from the dev machine.
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
    fetch('/__debug_log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ line: `${type.toUpperCase()} ${entry.text}` }) }).catch(() => {});
  }
  listeners.forEach((fn) => fn(entry));
}

export const logEntries = () => entries;
export const clearLog = () => { entries.length = 0; };
export const onLog = (fn) => listeners.add(fn);
