'use client';

import React, { useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  AgeRange,
  Gender,
  IUserDemographics,
} from '@/types/shared';

const AGE_OPTIONS: { value: AgeRange; label: string }[] = [
  { value: 'under-18', label: 'Under 18' },
  { value: '18-24', label: '18 – 24' },
  { value: '25-34', label: '25 – 34' },
  { value: '35-44', label: '35 – 44' },
  { value: '45-54', label: '45 – 54' },
  { value: '55-64', label: '55 – 64' },
  { value: '65+', label: '65+' },
];

const GENDER_OPTIONS: { value: Gender; label: string }[] = [
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
  { value: 'non-binary', label: 'Non-binary' },
  { value: 'prefer-not-to-say', label: 'Prefer not to say' },
];

interface AboutYouStepProps {
  initial?: IUserDemographics;
  onContinue: (demographics: IUserDemographics) => void;
  onSkip: () => void;
}

export function AboutYouStep({ initial, onContinue, onSkip }: AboutYouStepProps) {
  const [ageRange, setAgeRange] = useState<AgeRange | undefined>(initial?.ageRange);
  const [gender, setGender] = useState<Gender | undefined>(initial?.gender);

  const handleContinue = () => {
    const demographics: IUserDemographics = {};
    if (ageRange) demographics.ageRange = ageRange;
    if (gender) demographics.gender = gender;
    onContinue(demographics);
  };

  return (
    <div className="space-y-6 max-w-lg mx-auto">
      <div className="text-center space-y-2">
        <h3 className="text-xl font-semibold text-gray-900">About you</h3>
        <p className="text-sm text-gray-500">
          Optional — helps your companion calibrate how it shows up. Skip any field you'd rather not share.
        </p>
      </div>

      {/* Age range */}
      <div className="space-y-2">
        <label className="text-sm font-medium text-gray-700">
          Age range <span className="text-gray-400 font-normal">(optional)</span>
        </label>
        <div className="grid grid-cols-2 gap-2">
          {AGE_OPTIONS.map((opt) => {
            const selected = ageRange === opt.value;
            return (
              <Card
                key={opt.value}
                className={`cursor-pointer transition-all duration-150 border-2 ${
                  selected
                    ? 'border-amber-400 bg-amber-50 shadow-sm'
                    : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                }`}
                onClick={() => setAgeRange(selected ? undefined : opt.value)}
              >
                <CardContent className="py-2.5 px-3 text-center">
                  <p className={`text-sm ${selected ? 'text-amber-900 font-medium' : 'text-gray-700'}`}>
                    {opt.label}
                  </p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>

      {/* Gender */}
      <div className="space-y-2">
        <label className="text-sm font-medium text-gray-700">
          Gender <span className="text-gray-400 font-normal">(optional)</span>
        </label>
        <div className="grid grid-cols-2 gap-2">
          {GENDER_OPTIONS.map((opt) => {
            const selected = gender === opt.value;
            return (
              <Card
                key={opt.value}
                className={`cursor-pointer transition-all duration-150 border-2 ${
                  selected
                    ? 'border-amber-400 bg-amber-50 shadow-sm'
                    : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                }`}
                onClick={() => setGender(selected ? undefined : opt.value)}
              >
                <CardContent className="py-2.5 px-3 text-center">
                  <p className={`text-sm ${selected ? 'text-amber-900 font-medium' : 'text-gray-700'}`}>
                    {opt.label}
                  </p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>

      <div className="flex gap-3 pt-2">
        <Button variant="ghost" onClick={onSkip} className="flex-1">
          Skip
        </Button>
        <Button
          onClick={handleContinue}
          className="flex-1 bg-amber-600 hover:bg-amber-700 text-white"
        >
          Continue
        </Button>
      </div>
    </div>
  );
}
