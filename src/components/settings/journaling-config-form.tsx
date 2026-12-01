'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Sparkles, Wand2, Check, Loader2 } from 'lucide-react';
import {
  fetchJournalingPrefs,
  updateJournalingPrefs,
} from '@/lib/settings-api';
import { generateStandaloneArtifact } from '@/lib/artifact-api';
import {
  IJournalingPrefs,
  JournalFrequency,
  JournalLength,
  JournalPov,
  JournalTone,
} from '@/types/shared';

const HOUR_OPTIONS = [6, 7, 8, 9, 10, 12, 18, 20, 21, 22];
const DAY_OPTIONS = [
  { value: 0, label: 'Sun' },
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
];

const POV_OPTIONS: { value: JournalPov; label: string; example: string }[] = [
  {
    value: 'first_person_companion',
    label: 'Companion (first person)',
    example: '“I keep thinking about how they lit up talking about the move.”',
  },
  {
    value: 'second_person',
    label: 'To you (second person)',
    example: '“You seemed to find your footing this afternoon.”',
  },
  {
    value: 'third_person',
    label: 'Narrated (third person)',
    example: '“She navigated a hard conversation with grace.”',
  },
  {
    value: 'letter',
    label: 'Letter',
    example: '“Dear Alex, this week I noticed…”',
  },
  {
    value: 'dialogue',
    label: 'Dialogue (your turn)',
    example: 'A short note from your companion + an invitation for you to reply.',
  },
];

const TONE_OPTIONS: { value: JournalTone; label: string }[] = [
  { value: 'warm', label: 'Warm & contemplative' },
  { value: 'reflective', label: 'Quiet & reflective' },
  { value: 'candid', label: 'Candid & honest' },
  { value: 'poetic', label: 'Poetic & lyrical' },
  { value: 'analytical', label: 'Clear-eyed & analytical' },
  { value: 'playful', label: 'Light & playful' },
];

const LENGTH_OPTIONS: { value: JournalLength; label: string }[] = [
  { value: 'brief', label: 'Brief' },
  { value: 'medium', label: 'Medium' },
  { value: 'expansive', label: 'Expansive' },
];

const FREQUENCY_OPTIONS: { value: JournalFrequency; label: string }[] = [
  { value: 'manual', label: 'Only when I ask' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
];

const formatHour = (h: number): string => {
  const period = h >= 12 ? 'PM' : 'AM';
  const display = h % 12 === 0 ? 12 : h % 12;
  return `${display} ${period}`;
};

const detectTimezone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

export function JournalingConfigForm() {
  const [prefs, setPrefs] = useState<IJournalingPrefs | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    fetchJournalingPrefs()
      .then(setPrefs)
      .catch(() => toast.error('Could not load journaling settings'))
      .finally(() => setLoading(false));
  }, []);

  const save = async (updates: Partial<IJournalingPrefs>) => {
    if (!prefs) return;
    const next = { ...prefs, ...updates, timezone: detectTimezone() };
    setPrefs(next);
    setSaving(true);
    try {
      const saved = await updateJournalingPrefs({ ...updates, timezone: next.timezone });
      setPrefs(saved);
      setJustSaved(true);
      if (savedTimer.current) clearTimeout(savedTimer.current);
      savedTimer.current = setTimeout(() => setJustSaved(false), 2000);
    } catch {
      toast.error("Couldn't save — try again");
    } finally {
      setSaving(false);
    }
  };

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      await generateStandaloneArtifact();
      toast.success('Wrote a sample entry — check your Journal');
    } catch (e: any) {
      toast.error(
        e?.message?.includes('recent activity')
          ? 'Not enough recent activity yet — chat a little first.'
          : 'Could not generate an entry right now.'
      );
    } finally {
      setGenerating(false);
    }
  };

  if (loading || !prefs) {
    return (
      <div className="space-y-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-16 bg-gray-100 rounded-lg animate-pulse" />
        ))}
      </div>
    );
  }

  const scheduled = prefs.frequency !== 'manual';
  const selectedPov = POV_OPTIONS.find((p) => p.value === prefs.pov);

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2">
          <h3 className="text-lg font-medium text-amber-800">Journaling</h3>
          <span className="text-xs h-4 flex items-center gap-1" aria-live="polite">
            {saving ? (
              <span className="text-gray-400 flex items-center gap-1">
                <Loader2 className="h-3 w-3 animate-spin" /> Saving…
              </span>
            ) : justSaved ? (
              <span className="text-green-600 flex items-center gap-1">
                <Check className="h-3 w-3" /> Saved
              </span>
            ) : null}
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          Shape how your companion writes journal entries — the voice, tone, length, and how often.
        </p>
      </div>

      {/* Master enable */}
      <div className="flex items-center justify-between rounded-lg border p-4">
        <div>
          <Label className="text-sm font-medium">Auto-journaling</Label>
          <p className="text-xs text-muted-foreground">
            {prefs.enabled
              ? 'On — your companion writes entries on the schedule below.'
              : 'Off — entries are only created when you ask.'}
          </p>
        </div>
        <Switch
          checked={prefs.enabled}
          onCheckedChange={(v) => save({ enabled: v })}
          disabled={saving}
        />
      </div>

      {/* Frequency */}
      <div className="space-y-2">
        <Label className="text-sm font-medium">How often</Label>
        <Select
          value={prefs.frequency}
          onValueChange={(v) => save({ frequency: v as JournalFrequency })}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FREQUENCY_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Day of week (weekly only) */}
      {prefs.frequency === 'weekly' && (
        <div className="space-y-2">
          <Label className="text-sm font-medium">Day of week</Label>
          <div className="flex flex-wrap gap-2">
            {DAY_OPTIONS.map((d) => {
              const active = (prefs.dayOfWeek ?? 0) === d.value;
              return (
                <button
                  key={d.value}
                  onClick={() => save({ dayOfWeek: d.value })}
                  disabled={saving}
                  className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${
                    active
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  {d.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Time of day (scheduled only) */}
      {scheduled && (
        <div className="space-y-2">
          <Label className="text-sm font-medium">Time of day</Label>
          <div className="flex flex-wrap gap-2">
            {HOUR_OPTIONS.map((h) => {
              const active = prefs.hourLocal === h;
              return (
                <button
                  key={h}
                  onClick={() => save({ hourLocal: h })}
                  disabled={saving}
                  className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${
                    active
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  {formatHour(h)}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* POV */}
      <div className="space-y-2">
        <Label className="text-sm font-medium">Point of view</Label>
        <Select
          value={prefs.pov}
          onValueChange={(v) => save({ pov: v as JournalPov })}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {POV_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {selectedPov && (
          <p className="text-xs text-muted-foreground italic">{selectedPov.example}</p>
        )}
      </div>

      {/* Tone */}
      <div className="space-y-2">
        <Label className="text-sm font-medium">Tone</Label>
        <Select
          value={prefs.tone}
          onValueChange={(v) => save({ tone: v as JournalTone })}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TONE_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Length */}
      <div className="space-y-2">
        <Label className="text-sm font-medium">Length</Label>
        <Select
          value={prefs.length}
          onValueChange={(v) => save({ length: v as JournalLength })}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LENGTH_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Push delivery */}
      {scheduled && (
        <div className="flex items-center justify-between rounded-lg border p-4">
          <div>
            <Label className="text-sm font-medium">Notify me</Label>
            <p className="text-xs text-muted-foreground">
              Send a push notification when a new entry is written.
            </p>
          </div>
          <Switch
            checked={prefs.deliverPush}
            onCheckedChange={(v) => save({ deliverPush: v })}
            disabled={saving}
          />
        </div>
      )}

      {/* Guided prompts */}
      <div className="flex items-center justify-between rounded-lg border p-4">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-amber-600" />
          <div>
            <Label className="text-sm font-medium">Guided prompts</Label>
            <p className="text-xs text-muted-foreground">
              Offer tailored prompts to write on yourself.
            </p>
          </div>
        </div>
        <Switch
          checked={prefs.guidedPrompts}
          onCheckedChange={(v) => save({ guidedPrompts: v })}
          disabled={saving}
        />
      </div>

      {/* Preview */}
      <div className="rounded-lg border p-4 bg-amber-50/50 flex items-center justify-between">
        <div>
          <p className="text-sm font-medium text-amber-800">See it in action</p>
          <p className="text-xs text-muted-foreground">
            Write a sample entry with your current settings.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={handleGenerate}
          disabled={generating}
          className="gap-1.5"
        >
          <Wand2 className="h-4 w-4" />
          {generating ? 'Writing…' : 'Generate one now'}
        </Button>
      </div>
    </div>
  );
}
