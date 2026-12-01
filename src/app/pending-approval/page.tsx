"use client";

import { useAuth } from "@/context/auth-context";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Clock, LogOut, RefreshCw, XCircle, Ban } from "lucide-react";

export default function PendingApprovalPage() {
  const { user, isLoading, isApproved, logout, checkForExistingSession } = useAuth();
  const router = useRouter();
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (!isLoading && isApproved && user) {
      router.push(!user.onboardingComplete ? '/onboarding' : '/chat');
    }
  }, [isLoading, isApproved, user, router]);

  useEffect(() => {
    if (!isLoading && !user) {
      router.push("/login");
    }
  }, [isLoading, user, router]);

  const handleCheckStatus = async () => {
    setChecking(true);
    await checkForExistingSession();
    setChecking(false);
  };

  const statusConfig = {
    pending: {
      icon: Clock,
      title: "Account Pending Approval",
      description: "Your account has been created and is waiting for an admin to approve it. You'll be able to access the app once approved.",
      color: "text-amber-500",
    },
    rejected: {
      icon: XCircle,
      title: "Account Rejected",
      description: "Your account registration was not approved. Please contact the administrator for more information.",
      color: "text-red-500",
    },
    suspended: {
      icon: Ban,
      title: "Account Suspended",
      description: "Your account has been suspended. Please contact the administrator for assistance.",
      color: "text-red-500",
    },
  };

  const status = (user?.status as keyof typeof statusConfig) || "pending";
  const config = statusConfig[status] || statusConfig.pending;
  const StatusIcon = config.icon;

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <RefreshCw className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <div className="mx-auto mb-4">
            <StatusIcon className={`h-16 w-16 ${config.color}`} />
          </div>
          <CardTitle className="text-2xl">{config.title}</CardTitle>
          <CardDescription className="mt-2">
            {config.description}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {user?.email && (
            <p className="text-center text-sm text-muted-foreground">
              Signed in as <span className="font-medium">{user.email}</span>
            </p>
          )}
          <div className="flex flex-col gap-2">
            {status === "pending" && (
              <Button
                onClick={handleCheckStatus}
                disabled={checking}
                className="w-full"
              >
                {checking ? (
                  <>
                    <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
                    Checking...
                  </>
                ) : (
                  <>
                    <RefreshCw className="mr-2 h-4 w-4" />
                    Check Status
                  </>
                )}
              </Button>
            )}
            <Button variant="outline" onClick={logout} className="w-full">
              <LogOut className="mr-2 h-4 w-4" />
              Logout
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
