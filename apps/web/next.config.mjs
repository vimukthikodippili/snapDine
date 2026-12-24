/** @type {import('next').NextConfig} */
const nextConfig = {
  // @snapdine/ui ships raw TSX source (no build step); Next transpiles it
  // as if it were app-local code. @snapdine/types ships pre-built JS/d.ts,
  // so it doesn't need transpiling.
  transpilePackages: ["@snapdine/ui"],
};

export default nextConfig;
