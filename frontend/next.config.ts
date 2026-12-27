import type { NextConfig } from "next";

/**
 * Cross-origin isolation gives the page SharedArrayBuffer: multi-threaded WASM for devices without
 * WebGPU, and lock-free meters between the audio thread and the screen.
 */
const nextConfig: NextConfig = {
  devIndicators: false,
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
