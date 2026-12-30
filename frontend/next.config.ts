import type { NextConfig } from "next";
import { keys } from "./lib/google/keys";

const google = !!keys(process.env);
if (!google && (process.env.GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_SECRET))
  console.warn("Google sign-in stays off: GOOGLE_CLIENT_ID has to end in .apps.googleusercontent.com and GOOGLE_CLIENT_SECRET holds the secret.");

/**
 * Cross-origin isolation gives the page SharedArrayBuffer: multi-threaded WASM for devices without
 * WebGPU, and lock-free meters between the audio thread and the screen.
 */
const nextConfig: NextConfig = {
  devIndicators: false,
  // Whether the page offers Google at all. Only this yes or no reaches it, never the secret. Set-up: docs/NEEDS_OWNER.md
  env: { STRATA_GOOGLE: google ? "1" : "" },
  async headers() {
    const immutable = [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }];
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
        ],
      },
      { source: "/models/:path*", headers: immutable },
      { source: "/ort/:path*", headers: immutable },
    ];
  },
};

export default nextConfig;
