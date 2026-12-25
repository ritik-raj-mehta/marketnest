import { describe, expect, it } from "vitest";
import { paginationQuerySchema, sanitizeCsvCell, slugSchema } from "../validation.js";

describe("validation & sanitization", () => {
  it("caps pagination limit at 50", () => {
    expect(paginationQuerySchema.safeParse({ page: 1, limit: 25 }).success).toBe(true);
    expect(paginationQuerySchema.safeParse({ page: 1, limit: 51 }).success).toBe(false);
  });

  it("validates clean storefront slugs", () => {
    expect(slugSchema.safeParse("terrastudio-ceramics").success).toBe(true);
    expect(slugSchema.safeParse("Invalid Slug!").success).toBe(false);
  });

  it("neutralizes CSV formula injection payloads", () => {
    expect(sanitizeCsvCell("=CMD('calc')")).toBe(`"'=CMD('calc')"`);
    expect(sanitizeCsvCell("+1+1")).toBe(`"'+1+1"`);
    expect(sanitizeCsvCell(" @SUM(A1)")).toBe(`"' @SUM(A1)"`);
    expect(sanitizeCsvCell('Normal "Item"')).toBe(`"Normal ""Item"""`);
  });
});
