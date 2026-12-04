import "../client/src/app.css";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { THEME_COLOR } from "../client/settings";
import { requestLocale, requestNonce } from "../next/request";
import { settings } from "../next/settings";

export const metadata: Metadata = {
  appleWebApp: { capable: true, statusBarStyle: "default", title: settings.shortName },
  icons: { apple: "/apple-touch-icon.png", icon: { type: "image/svg+xml", url: "/favicon.svg" } },
  manifest: "/manifest.webmanifest",
  other: { "mobile-web-app-capable": "yes" },
  referrer: "no-referrer",
  robots: { follow: false, index: false },
  title: settings.name,
};

export const viewport: Viewport = {
  initialScale: 1,
  themeColor: THEME_COLOR,
  viewportFit: "cover",
  width: "device-width",
};

const DARK = `if(matchMedia("(prefers-color-scheme: dark)").matches)document.documentElement.classList.add("dark")`;

export default async function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang={await requestLocale()} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: DARK }} nonce={await requestNonce()} />
      </head>
      <body className="bg-bg-secondary font-sans text-foreground antialiased">{children}</body>
    </html>
  );
}
