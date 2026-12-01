"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

export default function SubscriptionPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/settings/usage");
  }, [router]);

  return null;
}
