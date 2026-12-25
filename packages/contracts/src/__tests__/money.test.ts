import { describe, expect, it } from "vitest";
import {
  allocateProportionalMinor,
  assertMinorUnits,
  calculateBpsMinor,
  formatInrMinor,
  MAX_MONEY_MINOR,
  multiplyMinor,
} from "../money.js";

describe("money utilities", () => {
  it("rejects floating-point, negative, and out-of-bounds values", () => {
    expect(() => assertMinorUnits(12.5)).toThrow(RangeError);
    expect(() => assertMinorUnits(-1)).toThrow(RangeError);
    expect(() => assertMinorUnits(MAX_MONEY_MINOR + 1)).toThrow(RangeError);
    expect(assertMinorUnits(0)).toBe(0);
    expect(assertMinorUnits(199900)).toBe(199900);
  });

  it("multiplies unit minor price by quantity cleanly", () => {
    expect(multiplyMinor(49900, 3)).toBe(149700);
  });

  it("calculates deterministic basis points fee with half-up rounding", () => {
    expect(calculateBpsMinor(10_000, 500)).toBe(500);
    expect(calculateBpsMinor(101, 500)).toBe(5); // 5.05 -> 5
    expect(calculateBpsMinor(110, 500)).toBe(6); // 5.50 -> 6
  });

  it("allocates discounts/shipping deterministically so child sums equal parent exactly", () => {
    const shares = allocateProportionalMinor(100, [100, 100, 100]);
    expect(shares).toEqual([34, 33, 33]);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(100);

    const weighted = allocateProportionalMinor(1001, [7000, 3000, 2000]);
    expect(weighted.reduce((a, b) => a + b, 0)).toBe(1001);
    expect(weighted).toEqual([584, 250, 167]);

    const zeros = allocateProportionalMinor(10, [0, 0, 0]);
    expect(zeros).toEqual([4, 3, 3]);
    expect(zeros.reduce((a, b) => a + b, 0)).toBe(10);
  });

  it("formats INR paise into readable Indian currency strings", () => {
    expect(formatInrMinor(149900)).toContain("1,499.00");
  });
});
