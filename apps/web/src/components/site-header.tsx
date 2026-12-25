"use client";

import { Bell, LogOut, Menu, ShieldAlert, ShoppingBag, Store, User, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useIdentity } from "@/features/auth/use-session";
import { Badge } from "./ui";

export function SiteShellHeader() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { identity, signOut } = useIdentity();
  const router = useRouter();

  async function handleSignOut() {
    await signOut();
    setMobileOpen(false);
    router.push("/");
    router.refresh();
  }

  return (
    <header className="border-b border-[#E3DACB] bg-white">
      <div
        role="status"
        className="bg-[#163A32] px-4 py-1.5 text-center text-xs font-medium text-[#FAF7F2]"
      >
        <span className="inline-flex items-center gap-1.5">
          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
          Portfolio Demo — No real payments, live charges, or real KYC data
        </span>
      </div>

      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center gap-2 text-lg font-semibold tracking-tight text-[#163A32]"
          >
            <Store className="h-5 w-5 text-[#C2562D]" aria-hidden="true" />
            <span>MarketNest</span>
          </Link>
          <span className="hidden sm:inline-flex">
            <Badge tone="accent">Sandbox Only</Badge>
          </span>
        </div>

        <nav aria-label="Primary navigation" className="hidden items-center gap-5 md:flex">
          <Link href="/marketplace" className="text-sm font-medium text-[#1B2420] hover:text-[#163A32]">
            Marketplace
          </Link>
          <Link href="/orders" className="text-sm font-medium text-[#1B2420] hover:text-[#163A32]">
            Orders
          </Link>
          <Link href="/seller" className="text-sm font-medium text-[#1B2420] hover:text-[#163A32]">
            Seller Studio
          </Link>
          {identity ? (
            <Link
              href="/notifications"
              aria-label="Notifications"
              className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-[#1B2420] hover:text-[#163A32]"
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
              <span className="hidden lg:inline">Inbox</span>
            </Link>
          ) : null}
          {identity?.user.platformRole && identity.user.platformRole !== "USER" ? (
            <Link href="/admin" className="text-sm font-medium text-[#1B2420] hover:text-[#163A32]">
              Platform Admin
            </Link>
          ) : null}
          <Link
            href="/cart"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[#D4CBB9] px-3 text-sm font-medium text-[#1B2420] hover:bg-[#F2ECE1]"
          >
            <ShoppingBag className="h-4 w-4" aria-hidden="true" />
            <span>Cart</span>
          </Link>
          {identity ? (
            <div className="flex items-center gap-2">
              <Link
                href="/account"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[#D4CBB9] bg-[#FAF7F2] px-3 text-sm font-medium text-[#163A32] hover:bg-[#F2ECE1]"
              >
                <User className="h-4 w-4" aria-hidden="true" />
                <span className="max-w-32 truncate">{identity.user.name}</span>
              </Link>
              <button
                type="button"
                onClick={handleSignOut}
                aria-label="Sign out"
                className="inline-flex min-h-11 items-center gap-1 rounded-lg px-3 text-sm font-medium text-[#526059] hover:bg-[#F2ECE1] hover:text-[#1B2420]"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <Link
              href="/auth/login"
              className="inline-flex min-h-11 items-center rounded-lg bg-[#163A32] px-4 text-sm font-medium text-white hover:bg-[#0F2A24]"
            >
              Sign in
            </Link>
          )}
        </nav>

        <button
          type="button"
          aria-expanded={mobileOpen}
          aria-controls="mobile-nav-panel"
          aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
          onClick={() => setMobileOpen((prev) => !prev)}
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-[#D4CBB9] text-[#1B2420] md:hidden"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {mobileOpen ? (
        <nav
          id="mobile-nav-panel"
          aria-label="Mobile navigation"
          className="border-t border-[#E3DACB] bg-[#FAF7F2] px-4 py-3 md:hidden"
        >
          <div className="flex flex-col gap-2">
            <Link
              href="/marketplace"
              onClick={() => setMobileOpen(false)}
              className="flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-[#1B2420] hover:bg-white"
            >
              Marketplace
            </Link>
            <Link
              href="/orders"
              onClick={() => setMobileOpen(false)}
              className="flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-[#1B2420] hover:bg-white"
            >
              Orders
            </Link>
            <Link
              href="/seller"
              onClick={() => setMobileOpen(false)}
              className="flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-[#1B2420] hover:bg-white"
            >
              Seller Studio
            </Link>
            {identity ? (
              <Link
                href="/notifications"
                onClick={() => setMobileOpen(false)}
                className="flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-[#1B2420] hover:bg-white"
              >
                Notifications
              </Link>
            ) : null}
            {identity?.user.platformRole && identity.user.platformRole !== "USER" ? (
              <Link
                href="/admin"
                onClick={() => setMobileOpen(false)}
                className="flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-[#1B2420] hover:bg-white"
              >
                Platform Admin
              </Link>
            ) : null}
            <Link
              href="/cart"
              onClick={() => setMobileOpen(false)}
              className="flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-[#1B2420] hover:bg-white"
            >
              Cart
            </Link>
            {identity ? (
              <>
                <Link
                  href="/account"
                  onClick={() => setMobileOpen(false)}
                  className="flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-[#163A32] hover:bg-white"
                >
                  Account ({identity.user.name})
                </Link>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="flex min-h-11 items-center justify-center rounded-lg border border-[#D4CBB9] bg-white px-4 text-sm font-medium text-[#1B2420]"
                >
                  Sign out
                </button>
              </>
            ) : (
              <Link
                href="/auth/login"
                onClick={() => setMobileOpen(false)}
                className="flex min-h-11 items-center justify-center rounded-lg bg-[#163A32] px-4 text-sm font-medium text-white"
              >
                Sign in
              </Link>
            )}
          </div>
        </nav>
      ) : null}
    </header>
  );
}
