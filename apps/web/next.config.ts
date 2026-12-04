import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",
  transpilePackages: ["@tarjem/shared"],
  images: { unoptimized: true },
};

export default nextConfig;
