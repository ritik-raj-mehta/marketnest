import type { Prisma, PrismaClient } from "@prisma/client";

type DbClient = PrismaClient | Prisma.TransactionClient;

export const DEFAULT_CATEGORIES = [
  {
    slug: "ceramics",
    name: "Studio Ceramics",
    description: "Wheel-thrown stoneware, terracotta vessels, and tableware.",
  },
  {
    slug: "handloom-textiles",
    name: "Handloom Textiles",
    description: "Small-batch woven throws, table runners, and natural-dyed cotton.",
  },
  {
    slug: "brass-metalwork",
    name: "Brass & Metalwork",
    description: "Hand-cast lamps, serving trays, and heritage craft accents.",
  },
  {
    slug: "woodcraft",
    name: "Woodcraft & Turning",
    description: "Seasoned teak, acacia, and neem kitchen and desk pieces.",
  },
  {
    slug: "stationery-paper",
    name: "Handmade Paper & Stationery",
    description: "Cotton rag journals, deckle-edge notebooks, and block-printed cards.",
  },
] as const;

export const COMMITTED_SEED_MEDIA = [
  { url: "/seed-media/ceramic-vessel.png", label: "Terracotta & Glazed Ceramic Vessel" },
  { url: "/seed-media/handloom-throw.png", label: "Handloom Woven Textile Throw" },
  { url: "/seed-media/brass-lamp.png", label: "Hand-Cast Brass Accent Lamp" },
  { url: "/seed-media/teak-bowl.png", label: "Turned Teakwood Serving Bowl" },
  { url: "/seed-media/paper-journal.png", label: "Cotton Rag Handmade Journal" },
  { url: "/seed-media/store-banner-craft.png", label: "Botanical Craft Storefront Banner" },
] as const;

export async function ensureDefaultCategories(db: DbClient): Promise<void> {
  for (const cat of DEFAULT_CATEGORIES) {
    await db.category.upsert({
      where: { slug: cat.slug },
      create: cat,
      update: {},
    });
  }
}
