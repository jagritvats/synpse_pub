"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Bell, BellOff, HeartHandshake } from "lucide-react";
import { toast } from "sonner";
import { usePushNotifications } from "@/hooks/use-push-notifications";
import { useAuth } from "@/context/auth-context";
import { apiClient } from "@/lib/api-client";

export default function NotificationSettingsPage() {
  const { permission, isSubscribed, isSupported, subscribe, unsubscribe } =
    usePushNotifications();
  const { user } = useAuth();
  const [loading, setLoading] = useState(false);
  const [winbackOptOut, setWinbackOptOut] = useState<boolean | null>(null);
  const [winbackSaving, setWinbackSaving] = useState(false);

  useEffect(() => {
    apiClient<{ winbackOptOut?: boolean }>("/user-state/notification-prefs")
      .then((res) => setWinbackOptOut(!!res?.winbackOptOut))
      .catch(() => setWinbackOptOut(false));
  }, []);

  const updateWinback = async (allowOutreach: boolean) => {
    setWinbackSaving(true);
    const optOut = !allowOutreach;
    try {
      await apiClient("/user-state/notification-prefs/winback", {
        method: "PUT",
        body: { optOut },
      });
      setWinbackOptOut(optOut);
      toast.success(
        allowOutreach
          ? "We may check in if you go quiet"
          : "Win-back check-ins disabled"
      );
    } catch (error: any) {
      toast.error(error?.message || "Failed to update preference");
    } finally {
      setWinbackSaving(false);
    }
  };

  const handleToggle = async () => {
    setLoading(true);
    try {
      if (isSubscribed) {
        const success = await unsubscribe();
        if (success) {
          toast.success("Push notifications disabled");
        }
      } else {
        const success = await subscribe();
        if (success) {
          toast.success("Push notifications enabled");
        } else if (permission === "denied") {
          toast.error(
            "Notifications are blocked. Please enable them in your browser settings."
          );
        }
      }
    } catch {
      toast.error("Failed to update notification settings");
    }
    setLoading(false);
  };

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-medium text-amber-800">Notifications</h3>
        <p className="text-sm text-muted-foreground">
          Configure how Synapy can reach you.
        </p>
      </div>

      <div className="space-y-4">
        {/* Push notification toggle */}
        <div className="flex items-center justify-between rounded-lg border p-4">
          <div className="flex items-center gap-3">
            {isSubscribed ? (
              <Bell className="h-5 w-5 text-amber-800" />
            ) : (
              <BellOff className="h-5 w-5 text-gray-400" />
            )}
            <div>
              <Label htmlFor="push-toggle" className="text-sm font-medium">
                Push Notifications
              </Label>
              <p className="text-xs text-muted-foreground">
                {!isSupported
                  ? "Not supported in this browser"
                  : permission === "denied"
                  ? "Blocked by browser — update in browser settings"
                  : isSubscribed
                  ? "Enabled — you will receive notifications"
                  : "Disabled — enable to receive proactive messages"}
              </p>
            </div>
          </div>
          <Switch
            id="push-toggle"
            checked={isSubscribed}
            onCheckedChange={handleToggle}
            disabled={!isSupported || permission === "denied" || loading}
          />
        </div>

        {/* Win-back outreach toggle */}
        <div className="flex items-center justify-between rounded-lg border p-4">
          <div className="flex items-center gap-3">
            <HeartHandshake className="h-5 w-5 text-amber-800" />
            <div>
              <Label htmlFor="winback-toggle" className="text-sm font-medium">
                Check in if I&apos;ve been away
              </Label>
              <p className="text-xs text-muted-foreground">
                Synapy may send a short note if you go quiet for a while.
              </p>
            </div>
          </div>
          <Switch
            id="winback-toggle"
            checked={winbackOptOut === null ? true : !winbackOptOut}
            onCheckedChange={updateWinback}
            disabled={winbackOptOut === null || winbackSaving}
          />
        </div>

        {/* Info about what notifications are sent */}
        <div className="rounded-lg border p-4 bg-amber-50/50">
          <h4 className="text-sm font-medium text-amber-800 mb-2">
            What you will receive
          </h4>
          <ul className="text-xs text-muted-foreground space-y-1">
            <li>Proactive messages when your companion has something to share</li>
            <li>Thinking insights and goal updates</li>
            {user?.plan !== "free" && (
              <li>Activity reminders and social updates</li>
            )}
          </ul>
        </div>
      </div>
    </div>
  );
}
