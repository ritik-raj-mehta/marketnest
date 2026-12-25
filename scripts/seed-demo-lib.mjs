import { ensureDefaultCategories } from "../apps/api/dist/modules/catalog/service.js";
import { provisionDefaultRolesForShop } from "../apps/api/dist/modules/permissions/service.js";
import { ensureDefaultPlans } from "../apps/api/dist/modules/subscriptions/service.js";

export const DEMO_PASSWORD = "MarketNestDemo!2026";

export const DEMO_ACCOUNTS = [
  { email: "buyer@marketnest.demo", name: "Aarav Sharma", role: "USER", note: "Customer account with saved address & demo order" },
  { email: "seller.brass@marketnest.demo", name: "Kavya Joshi", role: "USER", note: "Shop Owner — Jaipur Brass & Teak Atelier (artisan-growth)" },
  { email: "staff.brass@marketnest.demo", name: "Rohan Verma", role: "USER", note: "Shop Staff (CATALOG_EDITOR) — Jaipur Brass & Teak Atelier" },
  { email: "seller.loom@marketnest.demo", name: "Meera Nair", role: "USER", note: "Shop Owner — Kochi Loom & Paper Studio (starter-free)" },
  { email: "applicant@marketnest.demo", name: "Devika Menon", role: "USER", note: "Pending seller applicant (SUBMITTED)" },
  { email: "mod@marketnest.demo", name: "Nisha Kulkarni", role: "MODERATOR", note: "Platform Moderator (enable TOTP on /account)" },
  { email: "support@marketnest.demo", name: "Vikram Rao", role: "SUPPORT", note: "Platform Support (enable TOTP on /account)" },
  { email: "admin@marketnest.demo", name: "Ananya Iyer", role: "SUPER_ADMIN", note: "Platform Super Admin (enable TOTP on /account)" },
];

async function ensureUser(prisma, auth, account) {
  const existing = await prisma.user.findUnique({ where: { email: account.email } });
  if (existing) {
    if (existing.platformRole !== account.role) {
      return prisma.user.update({
        where: { id: existing.id },
        data: { platformRole: account.role },
      });
    }
    return existing;
  }

  await auth.api.signUpEmail({
    body: {
      email: account.email,
      name: account.name,
      password: DEMO_PASSWORD,
    },
  });

  return prisma.user.update({
    where: { email: account.email },
    data: {
      platformRole: account.role,
      emailVerified: true,
    },
  });
}

async function ensureProduct(prisma, params) {
  const existing = await prisma.product.findUnique({
    where: { shopId_slug: { shopId: params.shopId, slug: params.slug } },
    include: { variants: true },
  });
  if (existing) return existing;

  return prisma.$transaction(async (tx) => {
    const product = await tx.product.create({
      data: {
        shopId: params.shopId,
        categoryId: params.categoryId,
        slug: params.slug,
        title: params.title,
        description: params.description,
        status: "PUBLISHED",
        moderationStatus: "APPROVED",
      },
    });

    await tx.productMedia.create({
      data: {
        productId: product.id,
        shopId: params.shopId,
        url: params.imageUrl,
        altText: params.imageAlt,
        sortOrder: 0,
        storageMode: "seed_only",
      },
    });

    const variants = [];
    for (const v of params.variants) {
      const createdVariant = await tx.variant.create({
        data: {
          productId: product.id,
          shopId: params.shopId,
          sku: v.sku,
          title: v.title,
          attributesJson: v.attributes,
          priceMinor: v.priceMinor,
          compareAtPriceMinor: v.compareAtPriceMinor ?? null,
          stockOnHand: v.stock,
          stockReserved: 0,
        },
      });
      await tx.inventoryMovement.create({
        data: {
          shopId: params.shopId,
          variantId: createdVariant.id,
          kind: "INITIAL_STOCK",
          quantityDelta: v.stock,
          reservedDelta: 0,
          referenceType: "DemoSeed",
          referenceId: product.id,
          actorUserId: params.ownerId,
          note: "Seeded local demo stock",
        },
      });
      variants.push(createdVariant);
    }

    return { ...product, variants };
  });
}

export async function seedDemoData(prisma, auth) {
  await ensureDefaultPlans(prisma);
  await ensureDefaultCategories(prisma);

  const usersByEmail = new Map();
  for (const acc of DEMO_ACCOUNTS) {
    const user = await ensureUser(prisma, auth, acc);
    usersByEmail.set(acc.email, user);
  }

  const buyer = usersByEmail.get("buyer@marketnest.demo");
  const sellerBrass = usersByEmail.get("seller.brass@marketnest.demo");
  const staffBrass = usersByEmail.get("staff.brass@marketnest.demo");
  const sellerLoom = usersByEmail.get("seller.loom@marketnest.demo");
  const applicant = usersByEmail.get("applicant@marketnest.demo");

  // Buyer default address
  const existingAddress = await prisma.address.findFirst({ where: { userId: buyer.id } });
  if (!existingAddress) {
    await prisma.address.create({
      data: {
        userId: buyer.id,
        label: "Home (Demo)",
        fullName: "Aarav Sharma",
        phone: "+91 9829011223",
        line1: "14 Bapu Nagar Artisan Avenue",
        city: "Jaipur",
        state: "Rajasthan",
        postalCode: "302015",
        countryCode: "IN",
        isDefault: true,
      },
    });
  }

  const growthPlan = await prisma.plan.findUniqueOrThrow({ where: { code: "artisan-growth" } });
  const starterPlan = await prisma.plan.findUniqueOrThrow({ where: { code: "starter-free" } });

  const brassCat = await prisma.category.findUniqueOrThrow({ where: { slug: "brass-metalwork" } });
  const woodworkCat = await prisma.category.findUniqueOrThrow({ where: { slug: "woodcraft" } });
  const ceramicsCat = await prisma.category.findUniqueOrThrow({ where: { slug: "ceramics" } });
  const handloomCat = await prisma.category.findUniqueOrThrow({ where: { slug: "handloom-textiles" } });
  const stationeryCat = await prisma.category.findUniqueOrThrow({ where: { slug: "stationery-paper" } });

  // Storefront 1: Jaipur Brass & Teak Atelier
  let brassShop = await prisma.shop.findUnique({ where: { slug: "jaipur-brass-atelier" } });
  if (!brassShop) {
    brassShop = await prisma.$transaction(async (tx) => {
      const shop = await tx.shop.create({
        data: {
          slug: "jaipur-brass-atelier",
          name: "Jaipur Brass & Teak Atelier",
          description:
            "Small-batch sand-cast brass lamps, turned teakwood serving ware, and Jaipur blue-glazed vessels (synthetic demo storefront).",
          bannerUrl: "/seed-media/store-banner-craft.png",
          supportEmail: "seller.brass@marketnest.demo",
          status: "ACTIVE",
          ownerId: sellerBrass.id,
        },
      });
      const roles = await provisionDefaultRolesForShop(tx, shop.id);
      await tx.membership.create({
        data: { shopId: shop.id, userId: sellerBrass.id, roleId: roles.OWNER, status: "ACTIVE" },
      });
      await tx.membership.create({
        data: {
          shopId: shop.id,
          userId: staffBrass.id,
          roleId: roles.CATALOG_EDITOR,
          status: "ACTIVE",
          invitedByUserId: sellerBrass.id,
        },
      });
      await tx.subscription.create({
        data: {
          shopId: shop.id,
          planId: growthPlan.id,
          status: "ACTIVE",
          providerMode: "simulator",
          currentPeriodStart: new Date(),
          currentPeriodEnd: new Date(Date.now() + 86_400_000 * 30),
        },
      });
      return shop;
    });
  }

  // Storefront 2: Kochi Loom & Paper Studio
  let loomShop = await prisma.shop.findUnique({ where: { slug: "kochi-handloom-house" } });
  if (!loomShop) {
    loomShop = await prisma.$transaction(async (tx) => {
      const shop = await tx.shop.create({
        data: {
          slug: "kochi-handloom-house",
          name: "Kochi Loom & Paper Studio",
          description:
            "Pit-loom unbleached cotton throws and handmade cotton-rag sketch journals (synthetic demo storefront).",
          bannerUrl: "/seed-media/store-banner-craft.png",
          supportEmail: "seller.loom@marketnest.demo",
          status: "ACTIVE",
          ownerId: sellerLoom.id,
        },
      });
      const roles = await provisionDefaultRolesForShop(tx, shop.id);
      await tx.membership.create({
        data: { shopId: shop.id, userId: sellerLoom.id, roleId: roles.OWNER, status: "ACTIVE" },
      });
      await tx.subscription.create({
        data: {
          shopId: shop.id,
          planId: starterPlan.id,
          status: "ACTIVE",
          providerMode: "simulator",
          currentPeriodStart: new Date(),
          currentPeriodEnd: new Date(Date.now() + 86_400_000 * 30),
        },
      });
      return shop;
    });
  }

  // 5 Catalog Listings using all 5 product seed images
  const brassLamp = await ensureProduct(prisma, {
    shopId: brassShop.id,
    ownerId: sellerBrass.id,
    categoryId: brassCat.id,
    slug: "hammered-brass-diya-lamp",
    title: "Hammered Brass Temple Diya Lamp",
    description: "Hand-hammered solid brass oil diya lamp crafted for warm indoor ambiance (demo item).",
    imageUrl: "/seed-media/brass-lamp.png",
    imageAlt: "Hammered solid brass traditional diya lamp",
    variants: [
      {
        sku: "JBA-LAMP-SM",
        title: "Compact (14 cm)",
        attributes: { height: "14 cm", finish: "Antique Hammered" },
        priceMinor: 129_900,
        compareAtPriceMinor: 159_900,
        stock: 18,
      },
      {
        sku: "JBA-LAMP-LG",
        title: "Ceremonial (22 cm)",
        attributes: { height: "22 cm", finish: "Antique Hammered" },
        priceMinor: 219_900,
        stock: 12,
      },
    ],
  });

  await ensureProduct(prisma, {
    shopId: brassShop.id,
    ownerId: sellerBrass.id,
    categoryId: woodworkCat.id,
    slug: "turned-teak-serving-bowl",
    title: "Turned Seasoned Teak Salad Bowl",
    description: "Lathe-turned seasoned teakwood serving bowl finished with food-safe beeswax oil.",
    imageUrl: "/seed-media/teak-bowl.png",
    imageAlt: "Hand-turned natural teakwood bowl",
    variants: [
      {
        sku: "JBA-TEAK-24",
        title: "24 cm Natural Finish",
        attributes: { diameter: "24 cm", wood: "Seasoned Teak" },
        priceMinor: 185_000,
        stock: 15,
      },
    ],
  });

  await ensureProduct(prisma, {
    shopId: brassShop.id,
    ownerId: sellerBrass.id,
    categoryId: ceramicsCat.id,
    slug: "blue-pottery-water-vessel",
    title: "Jaipur Glazed Ceramic Vessel",
    description: "Kiln-fired earthenware decorative water vessel with hand-brushed cobalt glaze accents.",
    imageUrl: "/seed-media/ceramic-vessel.png",
    imageAlt: "Terracotta and cobalt-glazed ceramic vessel",
    variants: [
      {
        sku: "JBA-CER-01",
        title: "Terracotta & Cobalt",
        attributes: { capacity: "1.4 L", glaze: "Cobalt Rim" },
        priceMinor: 145_000,
        stock: 10,
      },
    ],
  });

  await ensureProduct(prisma, {
    shopId: loomShop.id,
    ownerId: sellerLoom.id,
    categoryId: handloomCat.id,
    slug: "unbleached-khadi-throw",
    title: "Unbleached Pit-Loom Cotton Throw",
    description: "Breathable handspun cotton throw woven on traditional wooden pit looms in Kochi.",
    imageUrl: "/seed-media/handloom-throw.png",
    imageAlt: "Folded unbleached cotton handloom throw with ochre stripes",
    variants: [
      {
        sku: "KLP-THROW-OCH",
        title: "Ochre Border (150 × 220 cm)",
        attributes: { color: "Natural & Ochre", material: "100% Cotton" },
        priceMinor: 165_000,
        stock: 14,
      },
      {
        sku: "KLP-THROW-IND",
        title: "Indigo Border (150 × 220 cm)",
        attributes: { color: "Natural & Indigo", material: "100% Cotton" },
        priceMinor: 179_000,
        stock: 9,
      },
    ],
  });

  await ensureProduct(prisma, {
    shopId: loomShop.id,
    ownerId: sellerLoom.id,
    categoryId: stationeryCat.id,
    slug: "deckle-edge-rag-journal",
    title: "Cotton Rag Deckle-Edge Sketch Journal",
    description: "120-page tree-free recycled cotton rag journal bound with exposed linen spine.",
    imageUrl: "/seed-media/paper-journal.png",
    imageAlt: "Handmade deckle-edge cotton rag stitched notebook",
    variants: [
      {
        sku: "KLP-JRN-A5",
        title: "A5 Unruled 250 GSM",
        attributes: { size: "A5", pages: "120" },
        priceMinor: 68_000,
        stock: 25,
      },
    ],
  });

  // Pending Seller Application for Moderator / Admin queue demo
  const existingApp = await prisma.sellerApplication.findFirst({
    where: { proposedSlug: "terracotta-craft-guild" },
  });
  if (!existingApp) {
    await prisma.sellerApplication.create({
      data: {
        applicantUserId: applicant.id,
        proposedName: "Terracotta Craft Guild",
        proposedSlug: "terracotta-craft-guild",
        businessSummary: "Demo artisan pottery cooperative applying for marketplace onboarding.",
        status: "SUBMITTED",
      },
    });
  }

  // Delivered demo order + dispute + customer notification so Buyer & Support views are populated
  const existingOrder = await prisma.parentOrder.findUnique({
    where: { orderNumber: "MN-DEMO-1001" },
  });
  if (!existingOrder && brassLamp.variants.length > 0) {
    const firstVar = brassLamp.variants[0];
    await prisma.$transaction(async (tx) => {
      const chk = await tx.checkoutAttempt.create({
        data: {
          userId: buyer.id,
          idempotencyKey: "demo-seed-order-1001",
          status: "COMPLETED",
          currency: "INR",
          subtotalMinor: firstVar.priceMinor,
          discountMinor: 0,
          shippingMinor: 0,
          totalMinor: firstVar.priceMinor,
          addressSnapshotJson: {
            fullName: "Aarav Sharma",
            city: "Jaipur",
            state: "Rajasthan",
            postalCode: "302015",
          },
          expiresAt: new Date(Date.now() + 600_000),
        },
      });
      const parent = await tx.parentOrder.create({
        data: {
          orderNumber: "MN-DEMO-1001",
          userId: buyer.id,
          checkoutAttemptId: chk.id,
          currency: "INR",
          subtotalMinor: firstVar.priceMinor,
          discountMinor: 0,
          shippingMinor: 0,
          totalMinor: firstVar.priceMinor,
          paymentStatus: "PAID",
          overallStatus: "DELIVERED",
          addressSnapshotJson: {
            fullName: "Aarav Sharma",
            line1: "14 Bapu Nagar Artisan Avenue",
            city: "Jaipur",
            state: "Rajasthan",
            postalCode: "302015",
          },
        },
      });
      const so = await tx.sellerOrder.create({
        data: {
          parentOrderId: parent.id,
          shopId: brassShop.id,
          sellerOrderNumber: "MN-DEMO-1001-S1",
          currency: "INR",
          subtotalMinor: firstVar.priceMinor,
          discountMinor: 0,
          shippingMinor: 0,
          totalMinor: firstVar.priceMinor,
          fulfilmentStatus: "DELIVERED",
        },
      });
      await tx.orderLine.create({
        data: {
          sellerOrderId: so.id,
          productId: brassLamp.id,
          variantId: firstVar.id,
          productTitleSnapshot: brassLamp.title,
          variantTitleSnapshot: firstVar.title,
          skuSnapshot: firstVar.sku,
          quantity: 1,
          unitPriceMinor: firstVar.priceMinor,
          lineSubtotalMinor: firstVar.priceMinor,
          discountShareMinor: 0,
          shippingShareMinor: 0,
          netTotalMinor: firstVar.priceMinor,
        },
      });
      await tx.shipment.create({
        data: {
          sellerOrderId: so.id,
          carrier: "IndiaPost Simulated Parcel",
          trackingCode: "SIM-IN-901234",
          status: "DELIVERED",
          dispatchedAt: new Date(Date.now() - 86_400_000 * 3),
          deliveredAt: new Date(Date.now() - 86_400_000),
          eventsJson: [
            { status: "PACKED", note: "Packed at Jaipur studio (simulated)", at: new Date(Date.now() - 86_400_000 * 4).toISOString() },
            { status: "IN_TRANSIT", note: "Dispatched via IndiaPost Simulated Parcel", at: new Date(Date.now() - 86_400_000 * 3).toISOString() },
            { status: "DELIVERED", note: "Delivered to demo buyer address", at: new Date(Date.now() - 86_400_000).toISOString() },
          ],
        },
      });
      await tx.commissionEntry.create({
        data: {
          sellerOrderId: so.id,
          shopId: brassShop.id,
          grossMinor: firstVar.priceMinor,
          commissionBps: 700,
          commissionMinor: Math.round((firstVar.priceMinor * 700) / 10_000),
          type: "CHARGE",
          note: "Seeded demo commission ledger entry",
        },
      });
      await tx.settlementEntry.create({
        data: {
          sellerOrderId: so.id,
          shopId: brassShop.id,
          netMinor: firstVar.priceMinor - Math.round((firstVar.priceMinor * 700) / 10_000),
          currency: "INR",
          status: "ACCRUED",
          note: "Simulated accrued seller payout after commission",
        },
      });
      await tx.supportDispute.create({
        data: {
          parentOrderId: parent.id,
          sellerOrderId: so.id,
          userId: buyer.id,
          subject: "Sample Demo Dispute: Corner dent on gift box",
          description:
            "Synthetic portfolio demo dispute showing the Support queue & resolution workflow.",
          status: "OPEN",
        },
      });
      await tx.notification.create({
        data: {
          userId: buyer.id,
          type: "ORDER_DELIVERED",
          title: "Order MN-DEMO-1001 delivered (Sandbox Demo)",
          body: "Your demo brass lamp shipment SIM-IN-901234 arrived. You can leave a verified buyer review or test return/dispute flows.",
          linkPath: `/orders/${parent.id}`,
        },
      });
    });
  }

  return {
    accounts: DEMO_ACCOUNTS,
    shops: [brassShop.slug, loomShop.slug],
    productCount: 5,
  };
}
