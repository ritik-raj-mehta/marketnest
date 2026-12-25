import { z } from "zod";
import { MAX_LINE_QUANTITY, MAX_MONEY_MINOR } from "./money.js";

export const slugSchema = z
  .string()
  .trim()
  .min(3)
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must use lowercase letters, digits, and single hyphens");

export const skuSchema = z
  .string()
  .trim()
  .min(2)
  .max(48)
  .regex(/^[A-Za-z0-9._-]+$/, "SKU may only contain letters, numbers, '.', '_', and '-'");

export const moneyMinorSchema = z
  .number()
  .int("Price must be integer minor units")
  .min(0)
  .max(MAX_MONEY_MINOR);

export const quantitySchema = z.number().int().min(1).max(MAX_LINE_QUANTITY);

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const passwordSchema = z
  .string()
  .min(10, "Password must be at least 10 characters")
  .max(128, "Password cannot exceed 128 characters");

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(12)
  .max(128)
  .regex(/^[A-Za-z0-9:_-]+$/);

const FORMULA_PREFIX = /^[\s]*[=+\-@\t\r]/;

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) in exported CSV cells
 * and applies standard RFC 4180 CSV quoting.
 */
export function sanitizeCsvCell(raw: string | number | boolean | null | undefined): string {
  if (raw === null || raw === undefined) {
    return '""';
  }
  const str = String(raw);
  const safe = FORMULA_PREFIX.test(str) ? `'${str}` : str;
  const escaped = safe.replace(/"/g, '""');
  return `"${escaped}"`;
}
