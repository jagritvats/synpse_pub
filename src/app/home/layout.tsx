import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Meet Synapy — A companion that actually remembers you",
  description:
    "Synpse is the home of Synapy, an AI companion with persistent memory, emotional awareness, and a background thinking loop. Available on web and Android.",
  alternates: { canonical: "/home" },
  openGraph: {
    title: "Meet Synapy — A companion that actually remembers you",
    description:
      "Synpse is the home of Synapy. Persistent memory, emotional awareness, and a background thinking loop. Web + Android.",
    url: "/home",
  },
};

export default function HomeLayout({ children }: { children: React.ReactNode }) {
  return children;
}
