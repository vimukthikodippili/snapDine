import type { MetadataRoute } from "next";

// Installable guest app (Module 6): opens straight back into the table's
// session — or the "scan your table" page — instead of the marketing site.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "SnapDine — Scan. Order. Dine.",
    short_name: "SnapDine",
    description: "Order and pay from your table, no app store needed.",
    id: "/order/resume",
    start_url: "/order/resume",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#fdfcfb",
    theme_color: "#d03d11",
    categories: ["food", "lifestyle"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
