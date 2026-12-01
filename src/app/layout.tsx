import type { Metadata, Viewport } from "next";
import { Inter as FontSans } from "next/font/google";
import "@/app/globals.css";
import { cn } from "@/lib/utils";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { AuthProvider } from "@/context/auth-context";
import { InstallPrompt } from "@/components/pwa/install-prompt";
import { SwReloadHandler } from "@/app/sw-reload-handler";
import { JsonLd } from "@/components/seo/json-ld";

const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.synapy.app";

const fontSans = FontSans({
  subsets: ["latin"],
  variable: "--font-sans",
});

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://web.synpse.app";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "Synpse — Meet Synapy, an AI companion with persistent memory",
    template: "%s · Synpse",
  },
  description:
    "Synpse is the home of Synapy — an AI companion that actually remembers you. Persistent memory, emotional awareness, and a background thinking loop. Available on web and Android.",
  applicationName: "Synapy",
  keywords: [
    "Synpse",
    "Synapy",
    "synpse ai",
    "synapy app",
    "synapy android",
    "AI companion",
    "persistent memory AI",
    "AI with memory",
    "thinking AI companion",
    "AI friend app",
    "emotional AI",
    "Synpse android app",
    "Synapy companion",
  ],
  authors: [{ name: "Synpse" }],
  creator: "Synpse",
  publisher: "Synpse",
  manifest: "/manifest.json",
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    siteName: "Synpse",
    title: "Synpse — Meet Synapy, an AI companion that remembers you",
    description:
      "Synapy thinks about you between conversations. Persistent memory, emotional awareness, web + Android.",
    url: SITE_URL,
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: "Synpse — Meet Synapy, an AI companion that remembers you",
    description:
      "Synapy thinks about you between conversations. Persistent memory, web + Android.",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  icons: {
    icon: [
      { url: "/icons/icon-192x192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512x512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: "/icons/icon-192x192.png",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Synapy",
  },
  formatDetection: {
    telephone: false,
  },
  verification: {
    google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION,
  },
};

export const viewport: Viewport = {
  themeColor: "#92400E",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="apple-touch-icon" href="/icons/icon-192x192.png" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <JsonLd
          id="ld-organization"
          data={{
            "@context": "https://schema.org",
            "@type": "Organization",
            name: "Synpse",
            alternateName: ["Synapy", "Synpse AI"],
            url: SITE_URL,
            logo: `${SITE_URL}/icons/icon-512x512.png`,
            sameAs: [PLAY_STORE_URL],
          }}
        />
        <JsonLd
          id="ld-website"
          data={{
            "@context": "https://schema.org",
            "@type": "WebSite",
            name: "Synpse",
            alternateName: "Synapy",
            url: SITE_URL,
          }}
        />
        <JsonLd
          id="ld-mobile-app"
          data={{
            "@context": "https://schema.org",
            "@type": "MobileApplication",
            name: "Synapy",
            alternateName: ["Synpse for Android", "Synpse"],
            applicationCategory: "LifestyleApplication",
            operatingSystem: "ANDROID",
            installUrl: PLAY_STORE_URL,
            downloadUrl: PLAY_STORE_URL,
            url: SITE_URL,
            offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
          }}
        />
      </head>
      <body
        className={cn(
          "min-h-screen bg-background font-sans antialiased",
          fontSans.variable
        )}
      >
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <AuthProvider>
            <div className="relative flex min-h-screen flex-col">
              <main className="flex-1">
                {children}
              </main>
            </div>
            <InstallPrompt />
            <SwReloadHandler />
            <Toaster />
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
