import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Providers } from "@/components/providers";
import { SiteShellHeader } from "@/components/site-header";
import "@/styles/globals.css";

export const metadata: Metadata = {
  title: "MarketNest — Multi-Vendor Craft & Independent Storefront Marketplace",
  description:
    "Personal non-commercial portfolio demonstration of a multi-vendor marketplace with independent storefronts, shop-scoped RBAC, and sandbox checkout.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col bg-[#FAF7F2] text-[#1B2420] antialiased">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-[#163A32] focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
        >
          Skip to main content
        </a>
        <Providers>
          <SiteShellHeader />
          <main id="main-content" className="flex-1">
            {children}
          </main>
          <footer className="border-t border-[#E3DACB] bg-white">
            <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-6 text-xs text-[#526059] sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <p>MarketNest — Multi-vendor marketplace portfolio demo. Demo — no real payments.</p>
              <p>Hosted on free-tier infrastructure; services may wake from idle sleep.</p>
            </div>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
