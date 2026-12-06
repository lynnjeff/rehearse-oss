import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Fraunces, Nunito_Sans } from "next/font/google";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { ServiceWorkerRegister } from "@/components/service-worker";
import { SyncQueue } from "@/components/sync-queue";
import { ThemeSync } from "@/components/theme-sync";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";
import "./globals.css";

const sans = Nunito_Sans({
  subsets: ["latin"],
  variable: "--font-nunito",
  display: "swap",
});

const serif = Fraunces({
  subsets: ["latin"],
  variable: "--font-fraunces",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Rehearse",
  description: "Practice spoken interview answers, one person at a time.",
  applicationName: "Rehearse",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "Rehearse",
    statusBarStyle: "default",
  },
  icons: {
    icon: "/icons/icon-192.png",
    apple: "/icons/icon-180.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#1a6b58",
  width: "device-width",
  initialScale: 1,
  // Lets env(safe-area-inset-*) report the iPhone home indicator, so the tab bar can sit above it.
  viewportFit: "cover",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // The CSP in proxy.ts allows scripts only by per-request nonce ('strict-dynamic' makes
  // browsers ignore 'self'). Next stamps that nonce on its scripts only while rendering a
  // request, so every page must render dynamically, never from a build-time prerender.
  await connection();
  // The theme comes from a cookie so <html> is right on first paint: no flash, no inline script.
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html lang="en" data-theme={theme} className={`${sans.variable} ${serif.variable} h-full antialiased`} suppressHydrationWarning>
      <body className="min-h-dvh bg-sand text-ink">
        {children}
        <ServiceWorkerRegister />
        <SyncQueue />
        <ThemeSync />
      </body>
    </html>
  );
}
