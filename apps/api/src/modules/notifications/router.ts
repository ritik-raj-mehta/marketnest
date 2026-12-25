import type { PrismaClient } from "@prisma/client";
import { Router } from "express";
import type { AppConfig } from "../../config/env.js";
import { AppError } from "../../lib/errors.js";
import { requireAuth } from "../../middleware/auth.js";

export function createNotificationsRouter(prisma: PrismaClient, config: AppConfig): Router {
  const router = Router();

  router.get("/", requireAuth, async (req, res, next) => {
    try {
      const userId = req.auth!.user.id;
      const [notifications, unreadCount] = await Promise.all([
        prisma.notification.findMany({
          where: { userId },
          orderBy: { createdAt: "desc" },
          take: 40,
        }),
        prisma.notification.count({
          where: { userId, readAt: null },
        }),
      ]);

      res.json({
        notifications,
        unreadCount,
        emailDeliveryMode: config.EMAIL_MODE,
        note: "On free-tier hosting, sleeping web services cannot guarantee exact-time scheduled notifications.",
      });
    } catch (err) {
      next(err);
    }
  });

  router.post("/:notificationId/read", requireAuth, async (req, res, next) => {
    try {
      const notificationId = String(req.params.notificationId || "");
      const updated = await prisma.notification.updateMany({
        where: { id: notificationId, userId: req.auth!.user.id, readAt: null },
        data: { readAt: new Date() },
      });
      if (updated.count === 0) {
        const exists = await prisma.notification.findFirst({
          where: { id: notificationId, userId: req.auth!.user.id },
        });
        if (!exists) {
          return next(new AppError("NOT_FOUND", "Notification not found"));
        }
      }
      res.json({ read: true });
    } catch (err) {
      next(err);
    }
  });

  router.post("/read-all", requireAuth, async (req, res, next) => {
    try {
      const result = await prisma.notification.updateMany({
        where: { userId: req.auth!.user.id, readAt: null },
        data: { readAt: new Date() },
      });
      res.json({ markedRead: result.count });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
