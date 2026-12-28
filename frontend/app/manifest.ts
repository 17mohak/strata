import type { MetadataRoute } from "next";

/** Lets a phone keep Strata on its home screen and open it without the browser around it. The pictures: scripts/icons.mjs. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Strata", short_name: "Strata", description: "A stem deck: play a song as drums, bass, vocals and other.",
    start_url: "/", display: "standalone", background_color: "#120c09", theme_color: "#120c09",
    icons: [192, 512].flatMap((n) => [
      { src: `/icon-${n}.png`, sizes: `${n}x${n}`, type: "image/png", purpose: "any" as const },
      { src: `/icon-${n}-full.png`, sizes: `${n}x${n}`, type: "image/png", purpose: "maskable" as const },
    ]),
  };
}
