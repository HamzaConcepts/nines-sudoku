import type { Metadata, Viewport } from "next";
import { Libre_Franklin, Newsreader } from "next/font/google";
import "@/styles/globals.css";
import { AppChrome } from "@/components/AppChrome";

const newsreader = Newsreader({ subsets: ["latin"], weight: ["600"], variable: "--font-newsreader", display: "swap" });
const franklin = Libre_Franklin({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-franklin", display: "swap" });

export const metadata: Metadata = {
  title: "Nines",
  description: "Sudoku with friends: solo, co-op and versus.",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [{ url: "/favicon.ico", sizes: "any" }, { url: "/favicon-32.png", type: "image/png", sizes: "32x32" }, { url: "/icon-192.png", type: "image/png", sizes: "192x192" }],
    apple: "/apple-touch-icon.png",
  },
  appleWebApp: { capable: true, title: "Nines", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FBF8F2" },
    { media: "(prefers-color-scheme: dark)", color: "#13121C" },
  ],
};

// Applies the saved theme before paint, so dark mode does not flash.
const themeScript = `try{var s=JSON.parse(localStorage.getItem('nines-settings')||'{}').state||{};if(s.theme&&s.theme!=='system')document.documentElement.dataset.theme=s.theme;if(s.palette==='classic')document.documentElement.dataset.palette='classic'}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${newsreader.variable} ${franklin.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <AppChrome>{children}</AppChrome>
      </body>
    </html>
  );
}
