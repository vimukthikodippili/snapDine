import type { Config } from "tailwindcss";

// All theme values (colors, radius, fonts, dark mode) come from the shared
// @snapdine/ui preset so every SnapDine surface looks like one product.
// Add app-specific extensions here only if they truly don't belong there.
const config: Config = {
  content: [
    "./src/**/*.{js,ts,jsx,tsx,mdx}",
    "../../packages/ui/src/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  presets: [require("@snapdine/ui/tailwind.preset")],
};
export default config;
