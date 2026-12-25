import { sanitizeCsvCell } from "@marketnest/contracts";
import type { PrismaClient } from "@prisma/client";
import { Router } from "express";
import { requireShopCapability } from "../permissions/service.js";

export function createShopSettlementsRouter(prisma: PrismaClient): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/settlements",
    requireShopCapability(prisma, "reports.read"),
    async (req, res, next) => {
      try {
        const shopId = req.shopAccess!.shop.id;
        const [commissions, settlements] = await Promise.all([
          prisma.commissionEntry.findMany({
            where: { shopId },
            orderBy: { createdAt: "desc" },
            take: 50,
          }),
          prisma.settlementEntry.findMany({
            where: { shopId },
            include: {
              sellerOrder: { select: { sellerOrderNumber: true, fulfilmentStatus: true } },
            },
            orderBy: { createdAt: "desc" },
            take: 50,
          }),
        ]);

        const accruedMinor = settlements
          .filter((s) => s.status === "ACCRUED")
          .reduce((acc, s) => acc + s.netMinor, 0);
        const settledSimulatedMinor = settlements
          .filter((s) => s.status === "SETTLED_SIMULATED")
          .reduce((acc, s) => acc + s.netMinor, 0);
        const commissionNetMinor = commissions.reduce((acc, c) => acc + c.commissionMinor, 0);

        res.json({
          notice: "Simulated ledger only — no live payouts or custodial wallet",
          summary: {
            accruedMinor,
            settledSimulatedMinor,
            commissionNetMinor,
            currency: "INR",
          },
          settlements,
          commissions,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/settlements.csv",
    requireShopCapability(prisma, "reports.read"),
    async (req, res, next) => {
      try {
        const shopId = req.shopAccess!.shop.id;
        const settlements = await prisma.settlementEntry.findMany({
          where: { shopId },
          include: { sellerOrder: { select: { sellerOrderNumber: true } } },
          orderBy: { createdAt: "desc" },
          take: 500,
        });

        const header = [
          "EntryID",
          "SellerOrderNumber",
          "NetMinorINR",
          "Currency",
          "Status",
          "Note",
          "CreatedAt",
        ]
          .map(sanitizeCsvCell)
          .join(",");

        const rows = settlements.map((s) =>
          [
            s.id,
            s.sellerOrder.sellerOrderNumber,
            s.netMinor,
            s.currency,
            s.status,
            s.note,
            s.createdAt.toISOString(),
          ]
            .map(sanitizeCsvCell)
            .join(","),
        );

        const csv = [header, ...rows].join("\r\n");
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", 'attachment; filename="marketnest-settlements-demo.csv"');
        res.status(200).send(csv);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
