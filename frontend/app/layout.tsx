import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

const archivo = localFont({ src: "./fonts/archivo.woff2", variable: "--label", weight: "400 900", declarations: [{ prop: "font-stretch", value: "100% 125%" }] });
const mono = localFont({ src: "./fonts/jetbrains-mono.woff2", variable: "--mono", weight: "100 800" });

export const metadata: Metadata = {
  metadataBase: new URL("https://strata.mohak.codes"),
  title: "Strata",
  description: "A stem deck in the browser. Drop in a song, crack it into drums, bass, vocals and other, and play it like a piece of hardware.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#120c09" };

/** One anonymous "someone was here" per visit on the public address: no cookies, nothing about songs. Shown in the owner's dashboard. */
const VISIT = `if(location.hostname==="strata.mohak.codes"&&!navigator.webdriver&&navigator.sendBeacon)navigator.sendBeacon("https://mohak.goatcounter.com/count?"+new URLSearchParams({p:"visit strata",t:"visit strata",e:"true",r:document.referrer,s:[screen.width,screen.height,devicePixelRatio||1].join(",")}))`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${archivo.variable} ${mono.variable}`}>
      <body>
        {children}
        <script dangerouslySetInnerHTML={{ __html: VISIT }} />
      </body>
    </html>
  );
}
