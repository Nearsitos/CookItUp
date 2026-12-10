import { describe, it, expect } from "vitest";
import {
  expiringItemsUsed,
  compareExpiringUse,
  expiringUseLabel,
  promotedExpiring,
} from "./expiringFirst.js";

const today = new Date(2026, 11, 10); // Dec 10, 2026
const inventory = [
  { name: "Baby spinach", quantity: 1, expiryDate: "2026-12-11" }, // tomorrow
  { name: "Eggs", quantity: 6, expiryDate: "2026-12-13" }, // 3 days
  { name: "Feta cheese", quantity: 1, expiryDate: "2026-12-20" }, // 10 days, not soon
  { name: "Lemon", quantity: 2, expiryDate: "2026-12-08" }, // already expired
  { name: "Tomatoes", quantity: 0, expiryDate: "2026-12-10" }, // none left
  { name: "Pasta", quantity: 1, expiryDate: null },
];

describe("expiringItemsUsed", () => {
  it("lists the recipe's pantry items expiring within 3 days, soonest first", () => {
    expect(
      expiringItemsUsed(["Eggs", "Baby spinach", "Feta cheese", "Pasta"], inventory, today),
    ).toEqual([
      { name: "Baby spinach", days: 1 },
      { name: "Eggs", days: 3 },
    ]);
  });

  it("skips expired food, food you're out of, and items without a date", () => {
    expect(expiringItemsUsed(["Lemon", "Tomatoes", "Pasta"], inventory, today)).toEqual([]);
  });

  it("matches names regardless of case and uses the soonest of duplicates", () => {
    const twoBatches = [
      { name: "eggs", quantity: 6, expiryDate: "2026-12-13" },
      { name: "Eggs", quantity: 6, expiryDate: "2026-12-10" },
    ];
    expect(expiringItemsUsed(["EGGS"], twoBatches, today)).toEqual([{ name: "Eggs", days: 0 }]);
  });
});

describe("compareExpiringUse", () => {
  const sort = (lists) => [...lists].sort(compareExpiringUse);
  it("puts the soonest expiry first, then more expiring items, then the rest", () => {
    const none = [];
    const inThree = [{ name: "Eggs", days: 3 }];
    const tomorrow = [{ name: "Spinach", days: 1 }];
    const tomorrowAndMore = [
      { name: "Spinach", days: 1 },
      { name: "Eggs", days: 3 },
    ];
    expect(sort([none, inThree, tomorrow, tomorrowAndMore])).toEqual([
      tomorrowAndMore,
      tomorrow,
      inThree,
      none,
    ]);
    expect(compareExpiringUse(none, [])).toBe(0);
  });
});

describe("expiringUseLabel", () => {
  it("describes what the recipe uses up", () => {
    expect(expiringUseLabel([])).toBe("");
    expect(expiringUseLabel([{ name: "Baby spinach", days: 1 }])).toBe(
      "Uses baby spinach (expires tomorrow)",
    );
    expect(expiringUseLabel([{ name: "Eggs", days: 0 }])).toBe("Uses eggs (expires today)");
    expect(expiringUseLabel([{ name: "Eggs", days: 2 }])).toBe("Uses eggs (expires in 2 days)");
    expect(
      expiringUseLabel([
        { name: "Spinach", days: 1 },
        { name: "Eggs", days: 3 },
      ]),
    ).toBe("Uses spinach and eggs (first one expires tomorrow)");
    expect(
      expiringUseLabel([
        { name: "Spinach", days: 2 },
        { name: "Eggs", days: 3 },
        { name: "Milk", days: 3 },
      ]),
    ).toBe("Uses spinach, eggs and 1 more (expire within 3 days)");
  });
});

describe("promotedExpiring", () => {
  const eggsTomorrow = [{ name: "Eggs", days: 1 }];
  it("only moves up recipes you have at least half the ingredients for", () => {
    expect(promotedExpiring({ expiring: eggsTomorrow, percent: 100 })).toBe(eggsTomorrow);
    expect(promotedExpiring({ expiring: eggsTomorrow, percent: 50 })).toBe(eggsTomorrow);
    expect(promotedExpiring({ expiring: eggsTomorrow, percent: 8 })).toEqual([]); // 1 of 13
  });
});
