import type { NextConfig } from "next";

const commit = process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA || "";
const buildTag = process.env.NEXT_PUBLIC_BUILD_TAG?.trim() || commit.slice(0, 7) || `local-${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}`;

const nextConfig: NextConfig = {
  eslint: { ignoreDuringBuilds: true },
  env: { NEXT_PUBLIC_BUILD_TAG: buildTag },
};

export default nextConfig;