-- Add Better Auth 1.7.32 twoFactor plugin tracking columns
ALTER TABLE "two_factors"
  ADD COLUMN "verified" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "failedVerificationCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "lockedUntil" TIMESTAMP(3);
