"use client";

import { type FormEvent, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, Plus, Send, Trash2 } from "lucide-react";
import {
  adminApi,
  type AnnouncementAnalytics,
  type AppSettings,
  type InactivityPauseSettings,
  type IntrospectionSettings,
  type WinbackChannel,
  type WinbackLongTermSettings,
  type WinbackSettings,
} from "@/lib/admin-api";
import { toast } from "sonner";
import type {
  AdminMobileNotificationTestRequest,
  AdminMobileNotificationTestResponse,
} from "@/types/types";

const defaultMaintenance = {
  enabled: false,
  title: "Maintenance in progress",
  message: "Synpse is under maintenance. Messaging is temporarily paused.",
};

const defaultInactivityPause: InactivityPauseSettings = {
  enabled: true,
  consolidationDays: 7,
  reflectionDays: 7,
  consolidationJournalDays: 7,
  autoJournalDigestDays: 14,
};

const defaultWinback: WinbackSettings = {
  enabled: false,
  minInactiveDays: 7,
  maxInactiveDays: 60,
  intervalDays: 7,
  maxAttempts: 4,
  sendHourLocal: 10,
  channels: ["mobilePush", "telegram", "webPush"],
  saveAsArtifact: true,
};

const defaultWinbackLongTerm: WinbackLongTermSettings = {
  enabled: false,
  startInactiveDays: 30,
  intervalDays: 7,
  durationDays: 90,
  sendHourLocal: 10,
  channels: ["mobilePush", "telegram", "webPush"],
  saveAsArtifact: true,
};

const defaultIntrospection: IntrospectionSettings = {
  enabled: true,
  thinkingTriggerEnabled: false,
  thinkingTriggerEveryNCycles: 5,
  maxSubQueries: 6,
  perDimensionLimit: 8,
};

const winbackChannelLabels: Record<WinbackChannel, string> = {
  mobilePush: "Mobile push",
  webPush: "Web push",
  telegram: "Telegram",
};

export default function AdminSettingsPage() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [analytics, setAnalytics] = useState<AnnouncementAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testNotification, setTestNotification] =
    useState<AdminMobileNotificationTestRequest>({
      email: "",
      title: "Synpse mobile notification test",
      body: "This is a static push notification from the admin panel.",
    });
  const [testNotificationResult, setTestNotificationResult] =
    useState<AdminMobileNotificationTestResponse | null>(null);
  const [sendingTestNotification, setSendingTestNotification] = useState(false);

  const maintenance = settings?.maintenance ?? defaultMaintenance;
  const announcements = settings?.announcements ?? [];
  const inactivityPause = settings?.inactivityPause ?? defaultInactivityPause;
  const winback = settings?.winback ?? defaultWinback;
  const winbackLongTerm = settings?.winbackLongTerm ?? defaultWinbackLongTerm;
  const introspection = settings?.introspection ?? defaultIntrospection;
  const analyticsById = useMemo(
    () => new Map((analytics?.announcements ?? []).map((row) => [row.id, row])),
    [analytics]
  );

  const fetchSettings = async () => {
    setLoading(true);
    try {
      const [settingsData, analyticsData] = await Promise.all([
        adminApi.getSettings(),
        adminApi.getAnnouncementAnalytics(),
      ]);
      setSettings({
        ...settingsData,
        maintenance: settingsData.maintenance ?? defaultMaintenance,
        announcements: settingsData.announcements ?? [],
        inactivityPause: settingsData.inactivityPause ?? defaultInactivityPause,
        winback: settingsData.winback ?? defaultWinback,
        winbackLongTerm: settingsData.winbackLongTerm ?? defaultWinbackLongTerm,
        introspection: settingsData.introspection ?? defaultIntrospection,
      });
      setAnalytics(analyticsData);
    } catch (error) {
      console.error("Failed to fetch settings:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSettings();
  }, []);

  const saveSettings = async (nextSettings: AppSettings, message = "Settings updated") => {
    setSaving(true);
    setSettings(nextSettings);
    try {
      const result = await adminApi.updateSettings(nextSettings);
      setSettings(result.settings);
      setAnalytics(await adminApi.getAnnouncementAnalytics());
      toast.success(message);
    } catch (error: any) {
      toast.error(`Failed to update settings: ${error.message}`);
      fetchSettings();
    } finally {
      setSaving(false);
    }
  };

  const sendTestNotification = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSendingTestNotification(true);
    try {
      const result = await adminApi.sendTestMobileNotification(testNotification);
      setTestNotificationResult(result);
      if (result.sent > 0) {
        toast.success(
          `Sent to ${result.sent} mobile device${result.sent === 1 ? "" : "s"}`
        );
      } else {
        toast.warning("No Expo mobile notification was sent");
      }
    } catch (error: any) {
      toast.error(`Failed to send test notification: ${error.message}`);
    } finally {
      setSendingTestNotification(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!settings) return null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">App Settings</h1>
        <p className="text-muted-foreground">
          Configure global application behavior
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Registration</CardTitle>
          <CardDescription>
            Control how new user registrations are handled
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="require-approval" className="text-base">
                Require admin approval for new users
              </Label>
              <p className="text-sm text-muted-foreground mt-1">
                When enabled, new users must be approved by an admin before they
                can access the app.
              </p>
            </div>
            <Switch
              id="require-approval"
              checked={settings.requireApproval}
              onCheckedChange={(requireApproval) =>
                saveSettings({ ...settings, requireApproval })
              }
              disabled={saving}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Features (beta)</CardTitle>
          <CardDescription>
            Hidden features being dogfooded before a wider rollout
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="journal-image-upload" className="text-base">
                Journal image upload
              </Label>
              <p className="text-sm text-muted-foreground mt-1">
                When enabled, users can attach a cover photo to journal entries.
                Hidden by default; admins can always use it to test.
              </p>
            </div>
            <Switch
              id="journal-image-upload"
              checked={settings.journalImageUploadEnabled ?? false}
              onCheckedChange={(journalImageUploadEnabled) =>
                saveSettings({ ...settings, journalImageUploadEnabled })
              }
              disabled={saving}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Memory introspection</CardTitle>
          <CardDescription>
            On-demand sub-agentic recall: the companion can deliberately search
            its own memory (journals, people, places, concepts, time) to answer a
            focused question. Controls both the AI-demanded action and the
            background thinking-loop auto-trigger.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="introspection-enabled" className="text-base">
                Enable introspection
              </Label>
              <p className="text-sm text-muted-foreground mt-1">
                Master switch. When off, neither the AI action nor the thinking
                loop will run introspection. (Admin dry-runs still work.)
              </p>
            </div>
            <Switch
              id="introspection-enabled"
              checked={introspection.enabled}
              onCheckedChange={(enabled) =>
                saveSettings({
                  ...settings,
                  introspection: { ...introspection, enabled },
                })
              }
              disabled={saving}
            />
          </div>

          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="introspection-thinking" className="text-base">
                Thinking-loop auto-trigger
              </Label>
              <p className="text-sm text-muted-foreground mt-1">
                Let the background thinking loop launch introspection when it
                detects an unresolved question about the user.
              </p>
            </div>
            <Switch
              id="introspection-thinking"
              checked={introspection.thinkingTriggerEnabled}
              onCheckedChange={(thinkingTriggerEnabled) =>
                saveSettings({
                  ...settings,
                  introspection: { ...introspection, thinkingTriggerEnabled },
                })
              }
              disabled={saving || !introspection.enabled}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <Label htmlFor="introspection-cadence">Trigger every N cycles</Label>
              <Input
                id="introspection-cadence"
                type="number"
                min={1}
                max={100}
                defaultValue={introspection.thinkingTriggerEveryNCycles}
                disabled={saving}
                onBlur={(e) => {
                  const v = Number(e.target.value);
                  if (
                    Number.isFinite(v) &&
                    v !== introspection.thinkingTriggerEveryNCycles
                  ) {
                    saveSettings({
                      ...settings,
                      introspection: {
                        ...introspection,
                        thinkingTriggerEveryNCycles: v,
                      },
                    });
                  }
                }}
              />
            </div>
            <div>
              <Label htmlFor="introspection-subqueries">Max sub-queries</Label>
              <Input
                id="introspection-subqueries"
                type="number"
                min={1}
                max={12}
                defaultValue={introspection.maxSubQueries}
                disabled={saving}
                onBlur={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v !== introspection.maxSubQueries) {
                    saveSettings({
                      ...settings,
                      introspection: { ...introspection, maxSubQueries: v },
                    });
                  }
                }}
              />
            </div>
            <div>
              <Label htmlFor="introspection-perdim">Results per dimension</Label>
              <Input
                id="introspection-perdim"
                type="number"
                min={1}
                max={50}
                defaultValue={introspection.perDimensionLimit}
                disabled={saving}
                onBlur={(e) => {
                  const v = Number(e.target.value);
                  if (
                    Number.isFinite(v) &&
                    v !== introspection.perDimensionLimit
                  ) {
                    saveSettings({
                      ...settings,
                      introspection: { ...introspection, perDimensionLimit: v },
                    });
                  }
                }}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Maintenance</CardTitle>
          <CardDescription>
            Pause user messaging and show a maintenance notice in the mobile app
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="maintenance-enabled" className="text-base">
                Pause user messaging
              </Label>
              <p className="text-sm text-muted-foreground mt-1">
                Admins can still send messages while this is enabled.
              </p>
            </div>
            <Switch
              id="maintenance-enabled"
              checked={maintenance.enabled}
              onCheckedChange={(enabled) =>
                saveSettings({
                  ...settings,
                  maintenance: { ...maintenance, enabled },
                })
              }
              disabled={saving}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="maintenance-title">Title</Label>
            <Input
              id="maintenance-title"
              value={maintenance.title}
              onChange={(event) =>
                setSettings({
                  ...settings,
                  maintenance: { ...maintenance, title: event.target.value },
                })
              }
              onBlur={() => saveSettings(settings)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="maintenance-message">Message</Label>
            <Textarea
              id="maintenance-message"
              value={maintenance.message}
              onChange={(event) =>
                setSettings({
                  ...settings,
                  maintenance: { ...maintenance, message: event.target.value },
                })
              }
              onBlur={() => saveSettings(settings)}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Inactivity Pause</CardTitle>
          <CardDescription>
            Skip token-heavy background jobs (memory consolidation, reflection,
            auto-journals) for users who haven&apos;t messaged in N days.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="inactivity-enabled" className="text-base">
                Enable inactivity pausing
              </Label>
              <p className="text-sm text-muted-foreground mt-1">
                Off = process every user every cycle (legacy behavior).
              </p>
            </div>
            <Switch
              id="inactivity-enabled"
              checked={inactivityPause.enabled}
              onCheckedChange={(enabled) =>
                saveSettings({
                  ...settings,
                  inactivityPause: { ...inactivityPause, enabled },
                })
              }
              disabled={saving}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {(
              [
                ["consolidationDays", "Consolidation (days)"],
                ["reflectionDays", "Reflection (days)"],
                ["consolidationJournalDays", "Consolidation journal (days)"],
                ["autoJournalDigestDays", "Daily/weekly digest (days)"],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="space-y-2">
                <Label htmlFor={`inactivity-${key}`}>{label}</Label>
                <Input
                  id={`inactivity-${key}`}
                  type="number"
                  min={1}
                  max={365}
                  value={inactivityPause[key]}
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      inactivityPause: {
                        ...inactivityPause,
                        [key]: Number(event.target.value),
                      },
                    })
                  }
                  onBlur={() => saveSettings(settings)}
                  disabled={saving || !inactivityPause.enabled}
                />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Win-back Notifications</CardTitle>
          <CardDescription>
            Companion checks in on users who&apos;ve been quiet for a while. Off by
            default; respects per-user opt-out.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="winback-enabled" className="text-base">
                Enable win-back outreach
              </Label>
              <p className="text-sm text-muted-foreground mt-1">
                Hourly scheduler. Generates a personalized note via the
                proactive-message pipeline.
              </p>
            </div>
            <Switch
              id="winback-enabled"
              checked={winback.enabled}
              onCheckedChange={(enabled) =>
                saveSettings({
                  ...settings,
                  winback: { ...winback, enabled },
                })
              }
              disabled={saving}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {(
              [
                ["minInactiveDays", "Start trying after (days)", 1, 365],
                ["maxInactiveDays", "Give up after (days)", 1, 730],
                ["intervalDays", "Min gap between attempts (days)", 1, 365],
                ["maxAttempts", "Max attempts", 1, 20],
                ["sendHourLocal", "Send hour (user local, 0-23)", 0, 23],
              ] as const
            ).map(([key, label, min, max]) => (
              <div key={key} className="space-y-2">
                <Label htmlFor={`winback-${key}`}>{label}</Label>
                <Input
                  id={`winback-${key}`}
                  type="number"
                  min={min}
                  max={max}
                  value={winback[key]}
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      winback: {
                        ...winback,
                        [key]: Number(event.target.value),
                      },
                    })
                  }
                  onBlur={() => saveSettings(settings)}
                  disabled={saving || !winback.enabled}
                />
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <Label className="text-sm">Delivery channels</Label>
            <div className="flex flex-wrap gap-4">
              {(["mobilePush", "webPush", "telegram"] as const).map(
                (channel) => {
                  const checked = winback.channels.includes(channel);
                  return (
                    <label
                      key={channel}
                      className="flex items-center gap-2 text-sm"
                    >
                      <Switch
                        checked={checked}
                        onCheckedChange={(next) => {
                          const channels = next
                            ? Array.from(new Set([...winback.channels, channel]))
                            : winback.channels.filter((c) => c !== channel);
                          saveSettings({
                            ...settings,
                            winback: { ...winback, channels },
                          });
                        }}
                        disabled={saving || !winback.enabled}
                      />
                      {winbackChannelLabels[channel]}
                    </label>
                  );
                }
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="winback-save-artifact" className="text-base">
                Save as journal artifact
              </Label>
              <p className="text-sm text-muted-foreground mt-1">
                Stores the generated reflection in the user&apos;s journal so they
                see it when they return.
              </p>
            </div>
            <Switch
              id="winback-save-artifact"
              checked={winback.saveAsArtifact}
              onCheckedChange={(saveAsArtifact) =>
                saveSettings({
                  ...settings,
                  winback: { ...winback, saveAsArtifact },
                })
              }
              disabled={saving || !winback.enabled}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Long-term Win-back (3-month tier)</CardTitle>
          <CardDescription>
            For users who go quiet past 30 days. One personalized check-in per
            week for ~3 months, then drop off. Independent cap from the
            short-term tier; same opt-out respected.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="winback-lt-enabled" className="text-base">
                Enable long-term win-back
              </Label>
              <p className="text-sm text-muted-foreground mt-1">
                Picks up where the short-term tier hands off. Hourly scheduler.
              </p>
            </div>
            <Switch
              id="winback-lt-enabled"
              checked={winbackLongTerm.enabled}
              onCheckedChange={(enabled) =>
                saveSettings({
                  ...settings,
                  winbackLongTerm: { ...winbackLongTerm, enabled },
                })
              }
              disabled={saving}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {(
              [
                ["startInactiveDays", "Start trying after (days)", 1, 365],
                ["intervalDays", "Min gap between attempts (days)", 1, 365],
                ["durationDays", "Total duration (days)", 1, 730],
                ["sendHourLocal", "Send hour (user local, 0-23)", 0, 23],
              ] as const
            ).map(([key, label, min, max]) => (
              <div key={key} className="space-y-2">
                <Label htmlFor={`winback-lt-${key}`}>{label}</Label>
                <Input
                  id={`winback-lt-${key}`}
                  type="number"
                  min={min}
                  max={max}
                  value={winbackLongTerm[key]}
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      winbackLongTerm: {
                        ...winbackLongTerm,
                        [key]: Number(event.target.value),
                      },
                    })
                  }
                  onBlur={() => saveSettings(settings)}
                  disabled={saving || !winbackLongTerm.enabled}
                />
              </div>
            ))}
          </div>

          <p className="text-xs text-muted-foreground">
            Max attempts is derived: ⌊duration / interval⌋ ={" "}
            {Math.max(
              1,
              Math.floor(winbackLongTerm.durationDays / winbackLongTerm.intervalDays)
            )}{" "}
            attempts. Users past start + duration days are dropped entirely.
          </p>

          <div className="space-y-2">
            <Label className="text-sm">Delivery channels</Label>
            <div className="flex flex-wrap gap-4">
              {(["mobilePush", "webPush", "telegram"] as const).map(
                (channel) => {
                  const checked = winbackLongTerm.channels.includes(channel);
                  return (
                    <label
                      key={channel}
                      className="flex items-center gap-2 text-sm"
                    >
                      <Switch
                        checked={checked}
                        onCheckedChange={(next) => {
                          const channels = next
                            ? Array.from(new Set([...winbackLongTerm.channels, channel]))
                            : winbackLongTerm.channels.filter((c) => c !== channel);
                          saveSettings({
                            ...settings,
                            winbackLongTerm: { ...winbackLongTerm, channels },
                          });
                        }}
                        disabled={saving || !winbackLongTerm.enabled}
                      />
                      {winbackChannelLabels[channel]}
                    </label>
                  );
                }
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="winback-lt-save-artifact" className="text-base">
                Save as journal artifact
              </Label>
              <p className="text-sm text-muted-foreground mt-1">
                Stores the generated reflection in the user&apos;s journal so
                they see it when they return.
              </p>
            </div>
            <Switch
              id="winback-lt-save-artifact"
              checked={winbackLongTerm.saveAsArtifact}
              onCheckedChange={(saveAsArtifact) =>
                saveSettings({
                  ...settings,
                  winbackLongTerm: { ...winbackLongTerm, saveAsArtifact },
                })
              }
              disabled={saving || !winbackLongTerm.enabled}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Mobile Push Test</CardTitle>
          <CardDescription>
            Send a static notification to a mobile account
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form className="space-y-4" onSubmit={sendTestNotification}>
            <div className="space-y-2">
              <Label htmlFor="test-notification-email">Recipient email</Label>
              <Input
                id="test-notification-email"
                type="email"
                value={testNotification.email}
                onChange={(event) =>
                  setTestNotification((current) => ({
                    ...current,
                    email: event.target.value,
                  }))
                }
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="test-notification-title">Title</Label>
              <Input
                id="test-notification-title"
                value={testNotification.title}
                onChange={(event) =>
                  setTestNotification((current) => ({
                    ...current,
                    title: event.target.value,
                  }))
                }
                maxLength={120}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="test-notification-body">Message</Label>
              <Textarea
                id="test-notification-body"
                value={testNotification.body}
                onChange={(event) =>
                  setTestNotification((current) => ({
                    ...current,
                    body: event.target.value,
                  }))
                }
                maxLength={500}
                required
              />
            </div>
            <Button type="submit" disabled={sendingTestNotification}>
              {sendingTestNotification ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Send className="mr-2 h-4 w-4" />
              )}
              Send
            </Button>
          </form>

          {testNotificationResult && (
            <div className="rounded-lg border bg-muted/30 p-3 text-sm">
              <p className="font-medium">
                {testNotificationResult.recipient.email}
              </p>
              <p className="text-muted-foreground">
                Sent {testNotificationResult.sent} /{" "}
                {testNotificationResult.expoDeviceTokens} Expo device tokens.{" "}
                {testNotificationResult.registeredDeviceTokens} registered
                device tokens total.
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <div>
            <CardTitle>Popups</CardTitle>
            <CardDescription>
              {analytics?.active ?? 0} active / {analytics?.total ?? 0} total
            </CardDescription>
          </div>
          <Button
            size="icon"
            onClick={() =>
              saveSettings({
                ...settings,
                announcements: [
                  {
                    id: `draft-${Date.now()}`,
                    title: "New update",
                    message: "A new update is available.",
                    enabled: true,
                  },
                  ...announcements,
                ],
              })
            }
            disabled={saving}
          >
            <Plus className="h-4 w-4" />
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {announcements.map((announcement) => {
            const row = analyticsById.get(announcement.id);
            return (
              <div key={announcement.id} className="rounded-lg border p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium">
                      {announcement.enabled ? "Active" : "Paused"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Viewed by {row?.viewedUsers ?? 0} users - Dismissed by{" "}
                      {row?.dismissedUsers ?? 0}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch
                      checked={announcement.enabled}
                      onCheckedChange={(enabled) =>
                        saveSettings({
                          ...settings,
                          announcements: announcements.map((item) =>
                            item.id === announcement.id
                              ? { ...item, enabled }
                              : item
                          ),
                        })
                      }
                      disabled={saving}
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() =>
                        saveSettings({
                          ...settings,
                          announcements: announcements.filter(
                            (item) => item.id !== announcement.id
                          ),
                        })
                      }
                      disabled={saving}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                <Input
                  value={announcement.title}
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      announcements: announcements.map((item) =>
                        item.id === announcement.id
                          ? { ...item, title: event.target.value }
                          : item
                      ),
                    })
                  }
                  onBlur={() => saveSettings(settings)}
                />
                <Textarea
                  value={announcement.message}
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      announcements: announcements.map((item) =>
                        item.id === announcement.id
                          ? { ...item, message: event.target.value }
                          : item
                      ),
                    })
                  }
                  onBlur={() => saveSettings(settings)}
                />
              </div>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}
