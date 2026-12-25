import {
  allocateProportionalMinor,
  calculateBpsMinor,
  multiplyMinor,
  sumMinor,
} from "@marketnest/contracts";
import { AppError } from "../../lib/errors.js";

export interface PricedLineInput {
  shopId: string;
  productId: string;
  variantId: string;
  productTitle: string;
  variantTitle: string;
  sku: string;
  unitPriceMinor: number;
  quantity: number;
}

export interface PricedLineOutput extends PricedLineInput {
  lineSubtotalMinor: number;
  discountShareMinor: number;
  shippingShareMinor: number;
  netTotalMinor: number;
}

export interface PricedShopGroup {
  shopId: string;
  subtotalMinor: number;
  discountMinor: number;
  shippingMinor: number;
  totalMinor: number;
  lines: PricedLineOutput[];
}

export interface CheckoutPricingResult {
  subtotalMinor: number;
  discountMinor: number;
  shippingMinor: number;
  totalMinor: number;
  appliedCoupon: string | null;
  shopGroups: PricedShopGroup[];
}

const FREE_SHIPPING_THRESHOLD_MINOR = 99_900; // ₹999.00 per shop
const SHOP_SHIPPING_FEE_MINOR = 7_900; // ₹79.00 per shop

export function calculateCouponDiscountMinor(subtotalMinor: number, couponCode?: string | null): {
  discountMinor: number;
  appliedCoupon: string | null;
} {
  if (!couponCode || !couponCode.trim()) {
    return { discountMinor: 0, appliedCoupon: null };
  }
  const code = couponCode.trim().toUpperCase();
  if (code === "CRAFT10") {
    const raw = calculateBpsMinor(subtotalMinor, 1_000); // 10%
    return { discountMinor: Math.min(raw, 50_000), appliedCoupon: "CRAFT10" };
  }
  if (code === "WELCOME100") {
    if (subtotalMinor < 100_000) {
      throw new AppError("VALIDATION_ERROR", "WELCOME100 requires a subtotal of at least ₹1,000.00");
    }
    return { discountMinor: 10_000, appliedCoupon: "WELCOME100" };
  }
  throw new AppError("VALIDATION_ERROR", `Unknown demo coupon code "${code}"`);
}

/**
 * Computes deterministic minor-unit totals and proportional allocations across
 * multi-shop SellerOrders and OrderLines so child sums equal parent sums strictly.
 */
export function priceCartLines(
  lines: readonly PricedLineInput[],
  couponCode?: string | null,
): CheckoutPricingResult {
  if (lines.length === 0) {
    throw new AppError("VALIDATION_ERROR", "Cart has no items to check out");
  }

  const byShop = new Map<string, Array<PricedLineInput & { lineSubtotalMinor: number }>>();
  for (const line of lines) {
    const lineSubtotalMinor = multiplyMinor(line.unitPriceMinor, line.quantity);
    const list = byShop.get(line.shopId) ?? [];
    list.push({ ...line, lineSubtotalMinor });
    byShop.set(line.shopId, list);
  }

  const shopEntries = [...byShop.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const shopSubtotals = shopEntries.map(([, shopLines]) =>
    sumMinor(shopLines.map((l) => l.lineSubtotalMinor)),
  );
  const subtotalMinor = sumMinor(shopSubtotals);

  const { discountMinor, appliedCoupon } = calculateCouponDiscountMinor(subtotalMinor, couponCode);
  const shopDiscounts = allocateProportionalMinor(discountMinor, shopSubtotals);

  const shopGroups: PricedShopGroup[] = [];
  let totalShippingMinor = 0;

  for (let i = 0; i < shopEntries.length; i++) {
    const [shopId, shopLines] = shopEntries[i]!;
    const shopSub = shopSubtotals[i]!;
    const shopDiscount = shopDiscounts[i]!;
    const shopShipping =
      shopSub >= FREE_SHIPPING_THRESHOLD_MINOR ? 0 : SHOP_SHIPPING_FEE_MINOR;
    totalShippingMinor += shopShipping;

    const lineWeights = shopLines.map((l) => l.lineSubtotalMinor);
    const lineDiscounts = allocateProportionalMinor(shopDiscount, lineWeights);
    const lineShippings = allocateProportionalMinor(shopShipping, lineWeights);

    const pricedLines: PricedLineOutput[] = shopLines.map((line, lineIdx) => {
      const dShare = lineDiscounts[lineIdx]!;
      const sShare = lineShippings[lineIdx]!;
      return {
        ...line,
        discountShareMinor: dShare,
        shippingShareMinor: sShare,
        netTotalMinor: line.lineSubtotalMinor - dShare + sShare,
      };
    });

    shopGroups.push({
      shopId,
      subtotalMinor: shopSub,
      discountMinor: shopDiscount,
      shippingMinor: shopShipping,
      totalMinor: shopSub - shopDiscount + shopShipping,
      lines: pricedLines,
    });
  }

  return {
    subtotalMinor,
    discountMinor,
    shippingMinor: totalShippingMinor,
    totalMinor: subtotalMinor - discountMinor + totalShippingMinor,
    appliedCoupon,
    shopGroups,
  };
}
