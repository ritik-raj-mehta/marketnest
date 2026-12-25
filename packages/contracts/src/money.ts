export const SUPPORTED_CURRENCY = "INR" as const;
export type SupportedCurrency = typeof SUPPORTED_CURRENCY;

/**
 * Maximum single monetary quantity in INR paise (₹1,00,00,000.00).
 * Keeps values well inside PostgreSQL INT4 and JS safe integers.
 */
export const MAX_MONEY_MINOR = 1_000_000_000;
export const MAX_LINE_QUANTITY = 999;

export function assertMinorUnits(value: number, label = "amountMinor"): number {
  if (!Number.isInteger(value)) {
    throw new RangeError(`${label} must be an integer minor unit value`);
  }
  if (value < 0 || value > MAX_MONEY_MINOR) {
    throw new RangeError(`${label} (${value}) is outside bounds [0, ${MAX_MONEY_MINOR}]`);
  }
  return value;
}

export function assertQuantity(value: number, label = "quantity"): number {
  if (!Number.isInteger(value) || value < 1 || value > MAX_LINE_QUANTITY) {
    throw new RangeError(`${label} (${value}) must be an integer between 1 and ${MAX_LINE_QUANTITY}`);
  }
  return value;
}

export function multiplyMinor(unitPriceMinor: number, quantity: number): number {
  const safePrice = assertMinorUnits(unitPriceMinor, "unitPriceMinor");
  const safeQty = assertQuantity(quantity, "quantity");
  const product = safePrice * safeQty;
  return assertMinorUnits(product, "lineTotalMinor");
}

export function sumMinor(values: readonly number[], label = "sumMinor"): number {
  let total = 0;
  for (const val of values) {
    assertMinorUnits(val, label);
    total += val;
  }
  return assertMinorUnits(total, label);
}

/**
 * Deterministic basis-points fee calculation using BigInt intermediate arithmetic
 * and half-up rounding: round(amountMinor * bps / 10_000).
 */
export function calculateBpsMinor(amountMinor: number, bps: number): number {
  const safeAmount = assertMinorUnits(amountMinor, "amountMinor");
  if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) {
    throw new RangeError(`bps (${bps}) must be an integer in [0, 10000]`);
  }
  const numerator = BigInt(safeAmount) * BigInt(bps) + 5_000n;
  const result = Number(numerator / 10_000n);
  return assertMinorUnits(result, "bpsFeeMinor");
}

/**
 * Deterministic Hamilton (largest-remainder) integer allocator.
 * Guarantees that the sum of returned minor-unit shares equals `totalMinor` exactly.
 */
export function allocateProportionalMinor(totalMinor: number, weights: readonly number[]): number[] {
  const safeTotal = assertMinorUnits(totalMinor, "totalMinor");
  if (weights.length === 0) {
    if (safeTotal === 0) {
      return [];
    }
    throw new RangeError("Cannot allocate a positive amount across zero weights");
  }

  for (const w of weights) {
    if (!Number.isInteger(w) || w < 0 || w > MAX_MONEY_MINOR) {
      throw new RangeError(`Weight (${w}) must be a non-negative bounded integer`);
    }
  }

  if (safeTotal === 0) {
    return weights.map(() => 0);
  }

  const totalWeight = weights.reduce((acc, w) => acc + BigInt(w), 0n);
  const effectiveWeights =
    totalWeight === 0n ? weights.map(() => 1n) : weights.map((w) => BigInt(w));
  const effectiveTotalWeight = totalWeight === 0n ? BigInt(weights.length) : totalWeight;

  const baseShares: number[] = [];
  const remainders: Array<{ index: number; remainder: bigint }> = [];
  let allocated = 0;

  for (let i = 0; i < effectiveWeights.length; i++) {
    const w = effectiveWeights[i]!;
    const numerator = BigInt(safeTotal) * w;
    const floorShare = Number(numerator / effectiveTotalWeight);
    const remainder = numerator % effectiveTotalWeight;
    baseShares.push(floorShare);
    remainders.push({ index: i, remainder });
    allocated += floorShare;
  }

  let leftover = safeTotal - allocated;
  remainders.sort((a, b) => {
    if (b.remainder > a.remainder) return 1;
    if (b.remainder < a.remainder) return -1;
    return a.index - b.index;
  });

  for (let i = 0; i < leftover; i++) {
    const target = remainders[i];
    if (target) {
      baseShares[target.index] = (baseShares[target.index] ?? 0) + 1;
    }
  }

  return baseShares;
}

const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: SUPPORTED_CURRENCY,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatInrMinor(amountMinor: number): string {
  const safeAmount = assertMinorUnits(amountMinor, "displayAmountMinor");
  return inrFormatter.format(safeAmount / 100);
}
