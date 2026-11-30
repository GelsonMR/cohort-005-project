import { describe, it, expect } from "vitest";
import { markAllNeedsConfirmation } from "./notifications";

describe("whether Mark all as read asks first", () => {
  it("doesn't ask with no chip on", () => {
    expect(
      markAllNeedsConfirmation({
        filtered: false,
        unreadEverywhere: 5,
        unreadInFilter: 5,
      })
    ).toBe(false);
  });

  it("asks when a chip is on and unread Notifications sit outside it", () => {
    expect(
      markAllNeedsConfirmation({
        filtered: true,
        unreadEverywhere: 5,
        unreadInFilter: 2,
      })
    ).toBe(true);
  });

  it("asks when a chip is on with nothing unread in it, but some outside", () => {
    expect(
      markAllNeedsConfirmation({
        filtered: true,
        unreadEverywhere: 3,
        unreadInFilter: 0,
      })
    ).toBe(true);
  });

  it("doesn't ask when every unread Notification is in the chip", () => {
    expect(
      markAllNeedsConfirmation({
        filtered: true,
        unreadEverywhere: 2,
        unreadInFilter: 2,
      })
    ).toBe(false);
  });
});
