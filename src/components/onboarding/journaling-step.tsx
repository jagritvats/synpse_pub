'use client';

import { useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { BookOpen } from 'lucide-react';
import {
  IJournalingPrefs,
  ICommunicationProfile,
  JournalFrequency,
  JournalLength,
  JournalPov,
  JournalTone,
} from '@/types/shared';

function detectTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

// Mirror of server-side defaultToneFromProfile so the step pre-picks a fitting tone.
function deriveTone(p?: ICommunicationProfile): JournalTone {
  if (!p) return 'warm';
  if (p.emotionalStyle === 'analytical') return 'analytical';
  if (p.humorStyle === 'absurd' || p.formality === 'casual') return 'playful';
  if (p.formality === 'formal') return 'reflective';
  return 'warm';
}

const FREQS: { value: JournalFrequency; label: string; desc: string }[] = [
  { value: 'daily', label: 'Daily', desc: 'A short entry each day.' },
  { value: 'weekly', label: 'Weekly', desc: 'A longer digest once a week.' },
  { value: 'manual', label: 'Only when I ask', desc: 'No automatic entries.' },
];

const POVS: { value: JournalPov; label: string; example: string }[] = [
  {
    value: 'first_person_companion',
    label: 'In my voice',
    example: '“I keep thinking about how they lit up today.”',
  },
  {
    value: 'second_person',
    label: 'To you',
    example: '“You moved through the day with quiet focus.”',
  },
  {
    value: 'third_person',
    label: 'Narrated',
    example: '“They moved through the day with quiet focus.”',
  },
];

const LENGTHS: { value: JournalLength; label: string }[] = [
  { value: 'brief', label: 'Brief' },
  { value: 'medium', label: 'Medium' },
  { value: 'expansive', label: 'Expansive' },
];

interface JournalingStepProps {
  profile?: ICommunicationProfile;
  onComplete: (prefs: Partial<IJournalingPrefs>) => void;
  onSkip: () => void;
  submitting?: boolean;
}

export function JournalingStep({
  profile,
  onComplete,
  onSkip,
  submitting,
}: JournalingStepProps) {
  const [frequency, setFrequency] = useState<JournalFrequency>('daily');
  const [pov, setPov] = useState<JournalPov>('first_person_companion');
  const [length, setLength] = useState<JournalLength>('medium');

  const handleContinue = () => {
    onComplete({
      enabled: frequency !== 'manual',
      frequency,
      pov,
      length,
      tone: deriveTone(profile),
      hourLocal: 8,
      dayOfWeek: 0,
      timezone: detectTimezone(),
      deliverPush: true,
      guidedPrompts: true,
    });
  };

  return (
    <div className="space-y-6 max-w-lg mx-auto">
      <div className="text-center space-y-2">
        <BookOpen className="h-8 w-8 text-amber-500 mx-auto" />
        <h3 className="text-xl font-semibold text-gray-900">Your companion can journal for you</h3>
        <p className="text-sm text-gray-500">
          It quietly writes reflections drawn from your conversations. You can change all of this later in Settings.
        </p>
      </div>

      {/* Frequency */}
      <div className="space-y-2">
        <label className="text-sm font-medium text-gray-700">How often</label>
        <div className="grid grid-cols-1 gap-2">
          {FREQS.map((f) => {
            const selected = frequency === f.value;
            return (
              <Card
                key={f.value}
                className={`cursor-pointer transition-all duration-150 border-2 ${
                  selected
                    ? 'border-amber-400 bg-amber-50 shadow-sm'
                    : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                }`}
                onClick={() => setFrequency(f.value)}
              >
                <CardContent className="py-2.5 px-3">
                  <p className={`text-sm font-medium ${selected ? 'text-amber-900' : 'text-gray-800'}`}>
                    {f.label}
                  </p>
                  <p className="text-xs text-gray-500">{f.desc}</p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>

      {/* Voice (POV) — only relevant if auto-journaling is on */}
      {frequency !== 'manual' && (
        <>
          <div className="space-y-2">
            <label className="text-sm font-medium text-gray-700">Voice</label>
            <div className="grid grid-cols-1 gap-2">
              {POVS.map((p) => {
                const selected = pov === p.value;
                return (
                  <Card
                    key={p.value}
                    className={`cursor-pointer transition-all duration-150 border-2 ${
                      selected
                        ? 'border-amber-400 bg-amber-50 shadow-sm'
                        : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                    }`}
                    onClick={() => setPov(p.value)}
                  >
                    <CardContent className="py-2.5 px-3">
                      <p className={`text-sm font-medium ${selected ? 'text-amber-900' : 'text-gray-800'}`}>
                        {p.label}
                      </p>
                      <p className="text-xs text-gray-500 italic">{p.example}</p>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </div>

          {/* Length */}
          <div className="space-y-2">
            <label className="text-sm font-medium text-gray-700">Length</label>
            <div className="flex gap-2">
              {LENGTHS.map((l) => {
                const selected = length === l.value;
                return (
                  <button
                    key={l.value}
                    onClick={() => setLength(l.value)}
                    className={`flex-1 px-3 py-2 rounded-lg text-sm border-2 transition-colors ${
                      selected
                        ? 'border-amber-400 bg-amber-50 text-amber-900 font-medium'
                        : 'border-gray-200 text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    {l.label}
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}

      <div className="flex gap-3 pt-2">
        <Button variant="ghost" onClick={onSkip} disabled={submitting} className="flex-1">
          Skip
        </Button>
        <Button
          onClick={handleContinue}
          disabled={submitting}
          className="flex-1 bg-amber-600 hover:bg-amber-700 text-white"
        >
          {submitting ? 'Saving…' : 'Continue'}
        </Button>
      </div>
    </div>
  );
}
