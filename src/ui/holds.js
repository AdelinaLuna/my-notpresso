// Press-and-hold gestures: the logo (force update) and Settings (logs).

/** Calls onTick(secondsLeft) while held (0 = released), onDone() after `seconds`; that press then does not click. */
export function bindHold(element, seconds, onDone, onTick = () => {}) {
  let timer = null;
  const stop = () => {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
    onTick(0);
  };
  element.addEventListener('contextmenu', (event) => event.preventDefault());
  element.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    stop();
    let left = seconds;
    onTick(left);
    timer = setInterval(() => {
      left -= 1;
      if (left > 0) return onTick(left);
      stop();
      swallowRelease();
      onDone();
    }, 1000);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) element.addEventListener(type, stop);
}

// The release after a completed hold still clicks: on the button, or outside a sheet the hold opened
// (which would close it). Eat pointer clicks until the next press.
function swallowRelease() {
  const eat = (event) => { if (event.detail) event.stopPropagation(); };
  addEventListener('click', eat, true);
  addEventListener('pointerdown', () => removeEventListener('click', eat, true), { capture: true, once: true });
}

/** Drops this app's service worker and caches, refetches what was precached, and reloads. */
export async function forceUpdate() {
  try {
    const scope = new URL('./', location.href).href;
    const registrations = await navigator.serviceWorker?.getRegistrations() ?? [];
    await Promise.all(registrations.filter((r) => r.scope === scope).map((r) => r.unregister()));
    const urls = new Set([scope, new URL('index.html', scope).href]);
    for (const name of (await caches.keys()).filter((k) => k.startsWith('notpresso-next-'))) {
      for (const request of await (await caches.open(name)).keys()) urls.add(request.url);
      await caches.delete(name);
    }
    await Promise.all([...urls].map((url) => fetch(url, { cache: 'reload' }).catch(() => {})));
  } catch { /* reload anyway */ }
  location.replace(`${location.pathname}?refresh=${Date.now()}`);
}
