import withSerwistInit from "@serwist/next";

const withSerwist = withSerwistInit({
  swSrc: "src/sw.ts",
  swDest: "public/sw.js",
  disable: process.env.NODE_ENV === "development",
});

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  eslint: {
    ignoreDuringBuilds: true,
  },
  async redirects() {
    return [
      {
        source: '/settings/user-goals',
        destination: '/settings/prompt',
        permanent: true,
      },
      {
        source: '/settings/interests',
        destination: '/settings/prompt',
        permanent: true,
      },
      {
        source: '/settings/ai-goals',
        destination: '/settings/companion-state',
        permanent: true,
      },
      {
        source: '/subscription',
        destination: '/settings/usage',
        permanent: true,
      },
    ]
  },
};

export default withSerwist(nextConfig);
