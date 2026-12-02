// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AUTH_CHANNEL,
  HEARTBEAT_MS,
  announceSignOut,
  announceSwitch,
  onSignOutElsewhere,
  startHeartbeat,
} from "./authSync";

function setVisibility(v: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", {
    value: v,
    configurable: true,
  });
}

describe("authSync (MISS-0199)", () => {
  afterEach(() => {
    vi.useRealTimers();
    setVisibility("visible");
  });

  it("a sign-out in one tab reaches the other tabs", async () => {
    const seen = vi.fn();
    const stop = onSignOutElsewhere(seen);
    announceSignOut();
    await vi.waitFor(() => expect(seen).toHaveBeenCalledTimes(1));
    stop();
    announceSignOut();
    await new Promise((r) => setTimeout(r, 20));
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("an account switch reloads the other tabs, not the tab that switched (MISS-0206)", async () => {
    const signedOut = vi.fn();
    const switched = vi.fn();
    const stop = onSignOutElsewhere(signedOut, switched);

    // another tab of this browser switched account
    const otherTab = new BroadcastChannel(AUTH_CHANNEL);
    otherTab.postMessage("switched");
    await vi.waitFor(() => expect(switched).toHaveBeenCalledTimes(1));
    expect(signedOut).not.toHaveBeenCalled();

    // this tab switches: it navigates by itself and must not react to its own message
    announceSwitch();
    await new Promise((r) => setTimeout(r, 20));
    expect(switched).toHaveBeenCalledTimes(1);
    otherTab.close();
    stop();
  });

  it("heartbeats only while visible, and re-checks on return and on back/forward restore", () => {
    vi.useFakeTimers();
    const check = vi.fn();
    setVisibility("visible");
    const stop = startHeartbeat(check);
    vi.advanceTimersByTime(HEARTBEAT_MS);
    expect(check).toHaveBeenCalledTimes(1);

    setVisibility("hidden");
    vi.advanceTimersByTime(HEARTBEAT_MS * 3);
    expect(check).toHaveBeenCalledTimes(1);

    setVisibility("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(check).toHaveBeenCalledTimes(2);

    const restored = new Event("pageshow") as PageTransitionEvent;
    Object.defineProperty(restored, "persisted", { value: true });
    window.dispatchEvent(restored);
    expect(check).toHaveBeenCalledTimes(3);

    stop();
    vi.advanceTimersByTime(HEARTBEAT_MS * 2);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(check).toHaveBeenCalledTimes(3);
  });
});
