'use client';

import React, { useState, useEffect } from 'react';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { RefreshCw, Loader2 } from 'lucide-react';
import { PersonalitySurvey, PROFILE_LABELS } from '@/components/onboarding/personality-survey';
import { fetchCommunicationProfile, updateCommunicationProfile } from '@/lib/settings-api';
import { ICommunicationProfile } from '@/types/shared';

export default function CommunicationSettingsPage() {
  const [profile, setProfile] = useState<ICommunicationProfile | null>(null);
  const [isFetching, setIsFetching] = useState(true);
  const [isRetaking, setIsRetaking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      setIsFetching(true);
      try {
        const data = await fetchCommunicationProfile();
        setProfile(data);
      } catch (e) {
        setError('Failed to load communication profile');
        toast.error('Failed to load communication profile');
      } finally {
        setIsFetching(false);
      }
    };
    load();
  }, []);

  const handleSurveyComplete = async (newProfile: ICommunicationProfile) => {
    try {
      const saved = await updateCommunicationProfile(newProfile);
      setProfile(saved);
      setIsRetaking(false);
      toast.success('Communication preferences updated!');
    } catch (e) {
      toast.error('Failed to save. Please try again.');
    }
  };

  if (isFetching) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-4 text-center py-20">
        <p className="text-sm text-red-600">{error}</p>
        <Button variant="outline" onClick={() => window.location.reload()}>Retry</Button>
      </div>
    );
  }

  // Retake survey mode
  if (isRetaking) {
    return (
      <div className="space-y-6">
        <div>
          <h3 className="text-lg font-medium">Retake Personality Survey</h3>
          <p className="text-sm text-gray-500">
            Update your communication preferences. Your companion will adjust accordingly.
          </p>
        </div>
        <PersonalitySurvey
          onComplete={handleSurveyComplete}
          onSkip={() => setIsRetaking(false)}
          showSkipAll={false}
        />
      </div>
    );
  }

  // View current profile
  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-medium">Communication Style</h3>
        <p className="text-sm text-gray-500">
          How your companion calibrates its personality based on your preferences.
        </p>
      </div>

      {!profile ? (
        <Card>
          <CardContent className="py-10 text-center space-y-4">
            <p className="text-sm text-gray-500">
              You haven&apos;t taken the personality survey yet. It helps your companion understand how you communicate.
            </p>
            <Button
              onClick={() => setIsRetaking(true)}
              className="bg-amber-600 hover:bg-amber-700 text-white"
            >
              Take the Survey
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Your Communication Profile</CardTitle>
            <CardDescription>
              {profile.completedAt
                ? `Last updated ${new Date(profile.completedAt).toLocaleDateString()}`
                : 'Based on your personality survey'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {Object.entries(PROFILE_LABELS).map(([key, labels]) => {
              const val = key === 'directness' ? String((profile as unknown as Record<string, unknown>)[key]) :
                          key === 'challengeLevel' ? String((profile as unknown as Record<string, unknown>)[key]) :
                          (profile as unknown as Record<string, unknown>)[key] as string;
              const label = labels[val];
              if (!label) return null;
              return (
                <div key={key} className="flex justify-between items-center text-sm py-1 border-b border-gray-100 last:border-0">
                  <span className="text-gray-600 capitalize">
                    {key.replace(/([A-Z])/g, ' $1').trim()}
                  </span>
                  <span className="font-medium text-amber-800">{label}</span>
                </div>
              );
            })}
          </CardContent>
          <CardFooter>
            <Button
              variant="outline"
              onClick={() => setIsRetaking(true)}
              className="w-full"
            >
              <RefreshCw className="h-4 w-4 mr-2" />
              Retake Survey
            </Button>
          </CardFooter>
        </Card>
      )}
    </div>
  );
}
