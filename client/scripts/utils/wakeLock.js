// Keeps the screen from dimming or locking while a recipe is open, using the
// Screen Wake Lock API. Browsers drop the lock whenever the tab is hidden
// (switching tabs, minimising), so it is requested again when the tab comes
// back, as long as it is still wanted.
//
// `nav` and `doc` can be swapped out in tests.
export function createScreenWakeLock(
  nav = globalThis.navigator,
  doc = globalThis.document,
) {
  const supported = typeof nav?.wakeLock?.request === "function";
  let wanted = false;
  let sentinel = null;
  let pending = null;

  async function release() {
    const current = sentinel;
    sentinel = null;
    if (current) {
      try {
        await current.release();
      } catch {
        // Already released by the browser; nothing to do.
      }
    }
  }

  function acquire() {
    if (!supported || !wanted) return Promise.resolve(false);
    if (sentinel) return Promise.resolve(true);
    if (pending) return pending;
    pending = (async () => {
      try {
        const lock = await nav.wakeLock.request("screen");
        lock.addEventListener?.("release", () => {
          if (sentinel === lock) sentinel = null;
        });
        sentinel = lock;
        // Turned off while the request was still in flight.
        if (!wanted) await release();
        return Boolean(sentinel);
      } catch {
        // Refused, e.g. battery saver is on or the tab is hidden.
        return false;
      } finally {
        pending = null;
      }
    })();
    return pending;
  }

  doc?.addEventListener?.("visibilitychange", () => {
    if (doc.visibilityState === "visible") acquire();
  });

  return {
    supported,
    get active() {
      return Boolean(sentinel);
    },
    enable() {
      wanted = true;
      return acquire();
    },
    async disable() {
      wanted = false;
      await release();
    },
  };
}
