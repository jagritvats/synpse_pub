'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Heart, Compass, Sparkles, Smile } from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { apiClient } from '@/lib/api-client';
import { PersonalitySurvey } from '@/components/onboarding/personality-survey';
import { AboutYouStep } from '@/components/onboarding/about-you-step';
import { JournalingStep } from '@/components/onboarding/journaling-step';
import { ICommunicationProfile, IUserDemographics, IJournalingPrefs } from '@/types/shared';

type OnboardingStep = 'about-you' | 'archetype' | 'survey' | 'journaling';

export default function OnboardingPage() {
  const { user, setUser } = useAuth();
  const router = useRouter();
  const [step, setStep] = useState<OnboardingStep>('about-you');
  const [archetype, setArchetype] = useState<'warm' | 'guide' | 'casual'>('casual');
  const [demographics, setDemographics] = useState<IUserDemographics>({});
  const [profile, setProfile] = useState<ICommunicationProfile | undefined>(undefined);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const completeOnboarding = async (
    communicationProfile?: ICommunicationProfile,
    journalingPrefs?: Partial<IJournalingPrefs>
  ) => {
    setIsSubmitting(true);
    try {
      await apiClient('/auth/onboarding', {
        method: 'POST',
        body: {
          personalityArchetype: archetype,
          communicationProfile: communicationProfile || undefined,
          journalingPrefs: journalingPrefs || undefined,
        },
      });
      if (user) {
        setUser({ ...user, onboardingComplete: true });
      }
      toast.success("You're all set!");
      router.push('/chat');
    } catch (error) {
      console.error('Onboarding error:', error);
      toast.error('Something went wrong. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const saveDemographics = async (demo: IUserDemographics) => {
    if (!demo.ageRange && !demo.gender) return;
    try {
      await apiClient('/users/preferences', {
        method: 'PUT',
        body: { userDemographics: demo },
      });
    } catch (error) {
      console.error('Demographics save error:', error);
      // Non-critical — user can continue regardless
    }
  };

  // Step 0: About You (optional)
  if (step === 'about-you') {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="max-w-lg w-full py-8">
          <AboutYouStep
            initial={demographics}
            onContinue={(demo) => {
              setDemographics(demo);
              void saveDemographics(demo);
              setStep('archetype');
            }}
            onSkip={() => setStep('archetype')}
          />
        </div>
      </div>
    );
  }

  // Step 1: Archetype selection
  if (step === 'archetype') {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="max-w-lg w-full space-y-8">
          <div className="text-center space-y-2">
            <h1 className="text-3xl font-bold tracking-tight text-gray-900">Welcome to Synpse</h1>
            <p className="text-gray-500">Choose your companion&apos;s personality</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Card
              className={`cursor-pointer transition-all duration-150 border-2 ${
                archetype === 'casual'
                  ? 'border-amber-400 bg-amber-50 shadow-md'
                  : 'border-gray-200 hover:border-gray-300'
              }`}
              onClick={() => setArchetype('casual')}
            >
              <CardHeader className="pb-2">
                <Smile className={`h-8 w-8 ${archetype === 'casual' ? 'text-amber-600' : 'text-gray-400'}`} />
                <CardTitle className="text-base">Casual</CardTitle>
              </CardHeader>
              <CardContent>
                <CardDescription>
                  Playful and laid-back, like a buddy texting back. Light banter, low pressure.
                </CardDescription>
              </CardContent>
            </Card>

            <Card
              className={`cursor-pointer transition-all duration-150 border-2 ${
                archetype === 'warm'
                  ? 'border-amber-400 bg-amber-50 shadow-md'
                  : 'border-gray-200 hover:border-gray-300'
              }`}
              onClick={() => setArchetype('warm')}
            >
              <CardHeader className="pb-2">
                <Heart className={`h-8 w-8 ${archetype === 'warm' ? 'text-amber-600' : 'text-gray-400'}`} />
                <CardTitle className="text-base">Warm</CardTitle>
              </CardHeader>
              <CardContent>
                <CardDescription>
                  Empathetic, like a close friend. Genuine connection and emotional presence.
                </CardDescription>
              </CardContent>
            </Card>

            <Card
              className={`cursor-pointer transition-all duration-150 border-2 ${
                archetype === 'guide'
                  ? 'border-amber-400 bg-amber-50 shadow-md'
                  : 'border-gray-200 hover:border-gray-300'
              }`}
              onClick={() => setArchetype('guide')}
            >
              <CardHeader className="pb-2">
                <Compass className={`h-8 w-8 ${archetype === 'guide' ? 'text-amber-600' : 'text-gray-400'}`} />
                <CardTitle className="text-base">Advise</CardTitle>
              </CardHeader>
              <CardContent>
                <CardDescription>
                  Thoughtful, grounded, structured — like a mentor focused on practical help.
                </CardDescription>
              </CardContent>
            </Card>
          </div>

          <Button
            onClick={() => setStep('survey')}
            className="w-full bg-amber-600 hover:bg-amber-700 text-white"
          >
            Continue
          </Button>
        </div>
      </div>
    );
  }

  // Step 3: Journaling preferences (opt-out — defaults on)
  if (step === 'journaling') {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="max-w-lg w-full py-8">
          <JournalingStep
            profile={profile}
            onComplete={(prefs) => completeOnboarding(profile, prefs)}
            onSkip={() => completeOnboarding(profile)}
            submitting={isSubmitting}
          />
        </div>
      </div>
    );
  }

  // Step 2: Personality survey
  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
      <div className="max-w-lg w-full space-y-8">
        <div className="text-center space-y-2">
          <Sparkles className="h-8 w-8 text-amber-500 mx-auto" />
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">Help us get to know you</h1>
          <p className="text-sm text-gray-500">
            12 quick questions so your companion can calibrate from day one. Takes ~2 minutes.
          </p>
        </div>

        <PersonalitySurvey
          archetype={archetype}
          onComplete={(p) => { setProfile(p); setStep('journaling'); }}
          onSkip={() => { setProfile(undefined); setStep('journaling'); }}
          showSkipAll={true}
        />
      </div>
    </div>
  );
}
