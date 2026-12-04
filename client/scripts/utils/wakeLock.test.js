import { describe, it, expect, vi } from "vitest";
import { createScreenWakeLock } from "./wakeLock.js";

function fakeSentinel() {
  const listeners = {};
  return {
    released: false,
    release: vi.fn(async function () {
      this.released = true;
      listeners.release?.();
    }),
    addEventListener: (type, fn) => {
      listeners[type] = fn;
    },
    fire: (type) => listeners[type]?.(),
  };
}

function fakeEnv({ refuse = false } = {}) {
  const sentinels = [];
  const nav = {
    wakeLock: {
      request: vi.fn(async () => {
        if (refuse) throw new Error("NotAllowedError");
        const s = fakeSentinel();
        sentinels.push(s);
        return s;
      }),
    },
  };
  const docListeners = {};
  const doc = {
    visibilityState: "visible",
    addEventListener: (type, fn) => {
      docListeners[type] = fn;
    },
    fireVisibility(state) {
      this.visibilityState = state;
      docListeners.visibilitychange?.();
    },
  };
  return { nav, doc, sentinels };
}

describe("createScreenWakeLock", () => {
  it("reports unsupported browsers and does nothing", async () => {
    const lock = createScreenWakeLock({}, undefined);
    expect(lock.supported).toBe(false);
    expect(await lock.enable()).toBe(false);
    expect(lock.active).toBe(false);
  });

  it("acquires on enable and releases on disable", async () => {
    const { nav, doc, sentinels } = fakeEnv();
    const lock = createScreenWakeLock(nav, doc);
    expect(await lock.enable()).toBe(true);
    expect(lock.active).toBe(true);
    await lock.disable();
    expect(lock.active).toBe(false);
    expect(sentinels[0].released).toBe(true);
  });

  it("only requests once when enabled twice", async () => {
    const { nav, doc } = fakeEnv();
    const lock = createScreenWakeLock(nav, doc);
    await Promise.all([lock.enable(), lock.enable()]);
    expect(nav.wakeLock.request).toHaveBeenCalledTimes(1);
  });

  it("re-acquires when the tab becomes visible again", async () => {
    const { nav, doc, sentinels } = fakeEnv();
    const lock = createScreenWakeLock(nav, doc);
    await lock.enable();
    sentinels[0].fire("release"); // browser drops it when the tab is hidden
    expect(lock.active).toBe(false);
    doc.fireVisibility("visible");
    await vi.waitFor(() => expect(lock.active).toBe(true));
    expect(nav.wakeLock.request).toHaveBeenCalledTimes(2);
  });

  it("does not re-acquire after being disabled", async () => {
    const { nav, doc } = fakeEnv();
    const lock = createScreenWakeLock(nav, doc);
    await lock.enable();
    await lock.disable();
    doc.fireVisibility("visible");
    await Promise.resolve();
    expect(nav.wakeLock.request).toHaveBeenCalledTimes(1);
  });

  it("returns false when the browser refuses", async () => {
    const { nav, doc } = fakeEnv({ refuse: true });
    const lock = createScreenWakeLock(nav, doc);
    expect(await lock.enable()).toBe(false);
    expect(lock.active).toBe(false);
  });
});
