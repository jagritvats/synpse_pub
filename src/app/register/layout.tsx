import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Get started",
  description: "Create your Synpse account and start talking to Synapy — an AI companion with persistent memory.",
  alternates: { canonical: "/register" },
  openGraph: {
    title: "Get started · Synpse",
    description: "Create your Synpse account and meet Synapy.",
    url: "/register",
  },
};

export default function RegisterLayout({ children }: { children: React.ReactNode }) {
  return children;
}
