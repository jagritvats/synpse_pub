import type { MetadataRoute } from "next";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://web.synpse.app";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/"],
        disallow: [
          "/chat",
          "/chat/",
          "/settings",
          "/settings/",
          "/admin",
          "/admin/",
          "/social",
          "/social/",
          "/journal",
          "/journal/",
          "/api/",
          "/uploads/",
          "/onboarding",
          "/pending-approval",
          "/forgot-password",
          "/reset-password",
          "/verify",
          "/verify-email",
          "/about-you",
          "/personality-survey",
          "/delete-account/verify",
          "/candidates/",
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
