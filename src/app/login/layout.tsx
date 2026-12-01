import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to Synpse to chat with Synapy, your AI companion.",
  alternates: { canonical: "/login" },
  openGraph: {
    title: "Sign in · Synpse",
    description: "Sign in to Synpse to chat with Synapy, your AI companion.",
    url: "/login",
  },
};

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
