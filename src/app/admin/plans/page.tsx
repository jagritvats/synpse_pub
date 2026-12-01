"use client";

import { useState, useEffect } from "react";
import { PlanEditor } from "@/components/admin/plan-editor";
import { adminApi, type PlanConfig } from "@/lib/admin-api";
import { Loader2 } from "lucide-react";

export default function AdminPlansPage() {
  const [plans, setPlans] = useState<PlanConfig[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchPlans = async () => {
    setLoading(true);
    try {
      const data = await adminApi.getPlans();
      setPlans(data);
    } catch (error) {
      console.error("Failed to fetch plans:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPlans();
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Plan Configuration</h1>
        <p className="text-muted-foreground">
          Configure limits, features, web availability, and Razorpay billing for each subscription tier
        </p>
      </div>

      {loading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <PlanEditor plans={plans} onRefresh={fetchPlans} />
      )}
    </div>
  );
}
