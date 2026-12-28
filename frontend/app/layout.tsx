import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

const archivo = localFont({ src: "./fonts/archivo.woff2", variable: "--label", weight: "400 900", declarations: [{ prop: "font-stretch", value: "100% 125%" }] });
const mono = localFont({ src: "./fonts/jetbrains-mono.woff2", variable: "--mono", weight: "100 800" });

export const metadata: Metadata = {
  metadataBase: new URL("https://strata.mohak.codes"),
  title: "Strata",
  // the picture for shared links is app/opengraph-image.jpg
  openGraph: { type: "website", url: "/", siteName: "Strata", title: "Strata", description: "Any song, split into drums, bass, vocals and other, and played like a piece of hardware." },
  twitter: { card: "summary_large_image" },
  description: "A stem deck in the browser. Drop in a song, crack it into drums, bass, vocals and other, and play it like a piece of hardware.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#120c09" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${archivo.variable} ${mono.variable}`}>
      <body>
        {children}
        {/* Anonymous visit and action counts, no cookies, nothing about songs. Shown in the owner's dashboard. */}
        <script async src="https://mohak.codes/t.js" data-project="strata" />
      </body>
    </html>
  );
}
