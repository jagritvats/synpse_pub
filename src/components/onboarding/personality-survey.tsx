'use client';

import React, { useState, useCallback } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { ChevronLeft, ChevronRight, SkipForward, Check } from 'lucide-react';
import { ICommunicationProfile } from '@/types/shared';

// ─── Question definitions ──────────────────────────────────────────────────────

interface SurveyOption {
  label: string;
  value: string;
  subtitle?: string;
}

interface SurveyQuestion {
  id: string;
  block: string;
  question: string;
  options: SurveyOption[];
}

const QUESTIONS: SurveyQuestion[] = [
  // Block 1: Communication Style
  {
    id: 'directness',
    block: 'Communication',
    question: "When you ask for an opinion, you'd rather hear...",
    options: [
      { label: 'The honest truth, even if it stings', value: 'blunt' },
      { label: 'Honesty wrapped in kindness', value: 'balanced' },
      { label: 'Encouragement first, critique only if I ask', value: 'gentle' },
    ],
  },
  {
    id: 'responseDepth',
    block: 'Communication',
    question: 'Your ideal conversation partner...',
    options: [
      { label: 'Gets to the point quickly', value: 'concise' },
      { label: 'Balances depth with efficiency', value: 'balanced' },
      { label: 'Goes deep — tangents are welcome', value: 'expansive' },
    ],
  },
  {
    id: 'emotionalStyle',
    block: 'Communication',
    question: "When something's bothering you, you'd rather someone...",
    options: [
      { label: 'Help you analyze and solve it', value: 'analytical' },
      { label: 'Listen first, then help brainstorm', value: 'balanced' },
      { label: 'Just be there and validate how you feel', value: 'validating' },
    ],
  },
  // Block 2: Personality & Vibe
  {
    id: 'humorStyle',
    block: 'Vibe',
    question: 'Pick the humor style that feels most like home:',
    options: [
      { label: 'Dry wit and sarcasm', value: 'dry' },
      { label: 'Warm and playful', value: 'warm' },
      { label: 'Absurd and unexpected', value: 'absurd' },
      { label: 'I prefer things earnest, not funny', value: 'earnest' },
    ],
  },
  {
    id: 'challengeLevel',
    block: 'Vibe',
    question: "You'd rather a companion who...",
    options: [
      { label: 'Challenges your thinking and plays devil\'s advocate', value: 'high' },
      { label: 'Explores ideas together as equals', value: 'mid' },
      { label: 'Supports and affirms your perspective', value: 'low' },
    ],
  },
  {
    id: 'energyResponse',
    block: 'Vibe',
    question: "When you're having a rough day, you'd prefer someone who...",
    options: [
      { label: 'Brings energy and distraction', value: 'uplift' },
      { label: 'Matches my mood and sits with me', value: 'mirror' },
      { label: 'Gives me space unless I reach out', value: 'space' },
    ],
  },
  {
    id: 'curiosityStyle',
    block: 'Vibe',
    question: 'What sounds more fun to explore?',
    options: [
      { label: 'A philosophical "what if" question', value: 'philosophical' },
      { label: 'A practical life hack or skill', value: 'practical' },
      { label: "A deep dive into something I'm already into", value: 'deep-dive' },
      { label: "Something weird I've never heard of", value: 'novel' },
    ],
  },
  // Block 3: Relationship & Deeper Nature
  {
    id: 'proactiveOutreach',
    block: 'You',
    question: 'How do you feel about a companion who messages you first?',
    options: [
      { label: 'Love it — check in on me anytime', value: 'frequent' },
      { label: 'Sometimes is nice, but not too often', value: 'moderate' },
      { label: 'I prefer to start conversations when I\'m ready', value: 'minimal' },
    ],
  },
  {
    id: 'attachmentOrientation',
    block: 'You',
    question: "A close friend texts you out of the blue: 'Hey, just been thinking about you. How are you really doing?' What's your gut reaction?",
    options: [
      { label: 'I love that. I wish people did this more.', value: 'seeking' },
      { label: "Nice — I'd text back when I get a chance.", value: 'secure' },
      { label: "A little caught off guard — I'd wonder what prompted it.", value: 'independent' },
      { label: 'Depends entirely on which friend and what mood I\'m in.', value: 'contextual' },
    ],
  },
  {
    id: 'emotionalGranularity',
    block: 'You',
    question: "You're having a rough day. A friend asks how you're feeling. What's closest to your natural response?",
    options: [
      { label: '"Bad. Just... bad."', value: 'low' },
      { label: '"Stressed, I think? Maybe tired."', value: 'medium' },
      { label: '"It\'s this specific mix of being overstimulated from work and quietly dreading a conversation I need to have tonight."', value: 'high' },
      { label: '"I don\'t know, I just feel it in my body — tight chest, can\'t focus."', value: 'somatic' },
    ],
  },
  {
    id: 'coreNeed',
    block: 'You',
    question: "Imagine the perfect version of this companion a year from now. What's it doing for you?",
    options: [
      { label: "Helping me think through decisions and see angles I'd miss on my own.", value: 'autonomy' },
      { label: 'Keeping me on track with goals and helping me actually grow.', value: 'competence' },
      { label: 'Being someone who genuinely knows me and is just... there.', value: 'relatedness' },
      { label: 'All of these, honestly — depends on the day.', value: 'balanced' },
    ],
  },
];

// ─── Answer → Profile mapping ──────────────────────────────────────────────────

// Formality is derived from the Companion Style picked on the prior screen,
// so we don't ask the same vibe question twice in onboarding.
const ARCHETYPE_TO_FORMALITY: Record<string, ICommunicationProfile['formality']> = {
  casual: 'casual',
  warm: 'warm',
  guide: 'formal',
};

function answersToProfile(
  answers: Record<string, string>,
  archetype: string = 'casual',
): ICommunicationProfile {
  return {
    directness: answers.directness === 'blunt' ? 1 : answers.directness === 'balanced' ? 0.5 : 0,
    responseDepth: (answers.responseDepth || 'balanced') as ICommunicationProfile['responseDepth'],
    emotionalStyle: (answers.emotionalStyle || 'balanced') as ICommunicationProfile['emotionalStyle'],
    humorStyle: (answers.humorStyle || 'warm') as ICommunicationProfile['humorStyle'],
    challengeLevel: answers.challengeLevel === 'high' ? 1 : answers.challengeLevel === 'mid' ? 0.5 : 0,
    energyResponse: (answers.energyResponse || 'mirror') as ICommunicationProfile['energyResponse'],
    curiosityStyle: (answers.curiosityStyle || 'deep-dive') as ICommunicationProfile['curiosityStyle'],
    proactiveOutreach: (answers.proactiveOutreach || 'moderate') as ICommunicationProfile['proactiveOutreach'],
    formality: ARCHETYPE_TO_FORMALITY[archetype] ?? 'casual',
    attachmentOrientation: (answers.attachmentOrientation || 'secure') as ICommunicationProfile['attachmentOrientation'],
    emotionalGranularity: (answers.emotionalGranularity || 'medium') as ICommunicationProfile['emotionalGranularity'],
    coreNeed: (answers.coreNeed || 'balanced') as ICommunicationProfile['coreNeed'],
  };
}

// ─── Profile → friendly summary ────────────────────────────────────────────────

const PROFILE_LABELS: Record<string, Record<string, string>> = {
  directness: { '1': 'Direct & unfiltered', '0.5': 'Honest but kind', '0': 'Gentle & encouraging' },
  responseDepth: { concise: 'Quick & to the point', balanced: 'Balanced depth', expansive: 'Deep & exploratory' },
  emotionalStyle: { analytical: 'Solve it', balanced: 'Listen then solve', validating: 'Just be there' },
  humorStyle: { dry: 'Dry wit', warm: 'Warm & playful', absurd: 'Absurd', earnest: 'Earnest' },
  challengeLevel: { '1': 'Challenge me', '0.5': 'Explore together', '0': 'Support me' },
  energyResponse: { uplift: 'Bring energy', mirror: 'Match my mood', space: 'Give me space' },
  curiosityStyle: { philosophical: 'Philosophical', practical: 'Practical', 'deep-dive': 'Deep dives', novel: 'Something new' },
  proactiveOutreach: { frequent: 'Message me anytime', moderate: 'Sometimes', minimal: 'I\'ll come to you' },
  formality: { casual: 'Casual friend', warm: 'Warm mentor', formal: 'Precise colleague' },
  attachmentOrientation: { seeking: 'Love closeness', secure: 'Comfortable balance', independent: 'Value independence', contextual: 'Depends on the day' },
  emotionalGranularity: { low: 'Simple & direct', medium: 'Moderate detail', high: 'Precise & nuanced', somatic: 'Body-aware' },
  coreNeed: { autonomy: 'Expand my thinking', competence: 'Help me grow', relatedness: 'Just be there', balanced: 'All of the above' },
};

// ─── Component ─────────────────────────────────────────────────────────────────

interface PersonalitySurveyProps {
  onComplete: (profile: ICommunicationProfile) => void;
  onSkip: () => void;
  initialAnswers?: Record<string, string>;
  showSkipAll?: boolean;
  archetype?: string;
}

export function PersonalitySurvey({
  onComplete,
  onSkip,
  initialAnswers,
  showSkipAll = true,
  archetype = 'casual',
}: PersonalitySurveyProps) {
  const [currentStep, setCurrentStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>(initialAnswers || {});
  const [showSummary, setShowSummary] = useState(false);

  const totalSteps = QUESTIONS.length;
  const currentQuestion = QUESTIONS[currentStep];
  const progress = ((currentStep + 1) / totalSteps) * 100;

  const handleSelect = useCallback((value: string) => {
    setAnswers(prev => ({ ...prev, [currentQuestion.id]: value }));
    // Auto-advance after a short delay
    setTimeout(() => {
      if (currentStep < totalSteps - 1) {
        setCurrentStep(s => s + 1);
      } else {
        setShowSummary(true);
      }
    }, 300);
  }, [currentQuestion, currentStep, totalSteps]);

  const handleBack = () => {
    if (showSummary) {
      setShowSummary(false);
    } else if (currentStep > 0) {
      setCurrentStep(s => s - 1);
    }
  };

  const handleSkipQuestion = () => {
    if (currentStep < totalSteps - 1) {
      setCurrentStep(s => s + 1);
    } else {
      setShowSummary(true);
    }
  };

  const handleConfirm = () => {
    const profile = answersToProfile(answers, archetype);
    onComplete(profile);
  };

  // Summary view
  if (showSummary) {
    const profile = answersToProfile(answers, archetype);
    return (
      <div className="space-y-6 max-w-lg mx-auto">
        <div className="text-center space-y-2">
          <h3 className="text-xl font-semibold text-gray-900">Here&apos;s what we learned</h3>
          <p className="text-sm text-gray-500">This helps your companion calibrate from day one.</p>
        </div>

        <Card className="border-amber-200 bg-amber-50/50">
          <CardContent className="pt-6 space-y-3">
            {Object.entries(PROFILE_LABELS).map(([key, labels]) => {
              const val = key === 'directness' ? String(profile.directness) :
                          key === 'challengeLevel' ? String(profile.challengeLevel) :
                          (profile as unknown as Record<string, unknown>)[key] as string;
              const label = labels[val];
              if (!label) return null;
              return (
                <div key={key} className="flex justify-between items-center text-sm">
                  <span className="text-gray-600 capitalize">{key.replace(/([A-Z])/g, ' $1').trim()}</span>
                  <span className="font-medium text-amber-800">{label}</span>
                </div>
              );
            })}
          </CardContent>
        </Card>

        <div className="flex gap-3">
          <Button variant="outline" onClick={handleBack} className="flex-1">
            <ChevronLeft className="h-4 w-4 mr-1" />
            Back
          </Button>
          <Button onClick={handleConfirm} className="flex-1 bg-amber-600 hover:bg-amber-700 text-white">
            <Check className="h-4 w-4 mr-1" />
            Looks good!
          </Button>
        </div>
      </div>
    );
  }

  // Question view
  return (
    <div className="space-y-6 max-w-lg mx-auto">
      {/* Header */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-amber-600">
            {currentQuestion.block}
          </span>
          <span className="text-xs text-gray-400">
            {currentStep + 1} / {totalSteps}
          </span>
        </div>
        <Progress value={progress} className="h-1.5" />
      </div>

      {/* Question */}
      <h3 className="text-lg font-semibold text-gray-900 leading-snug">
        {currentQuestion.question}
      </h3>

      {/* Options */}
      <div className="space-y-2.5">
        {currentQuestion.options.map((option) => {
          const isSelected = answers[currentQuestion.id] === option.value;
          return (
            <Card
              key={option.value}
              className={`cursor-pointer transition-all duration-150 border-2
                ${isSelected
                  ? 'border-amber-400 bg-amber-50 shadow-sm'
                  : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                }`}
              onClick={() => handleSelect(option.value)}
            >
              <CardContent className="py-3.5 px-4">
                <p className={`text-sm ${isSelected ? 'text-amber-900 font-medium' : 'text-gray-700'}`}>
                  {option.label}
                </p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Navigation */}
      <div className="flex items-center justify-between pt-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={handleBack}
          disabled={currentStep === 0}
          className="text-gray-500"
        >
          <ChevronLeft className="h-4 w-4 mr-1" />
          Back
        </Button>

        <div className="flex gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={handleSkipQuestion}
            className="text-gray-400 hover:text-gray-600"
          >
            Skip
            <ChevronRight className="h-4 w-4 ml-1" />
          </Button>
          {showSkipAll && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onSkip}
              className="text-gray-400 hover:text-gray-600"
            >
              Skip all
              <SkipForward className="h-4 w-4 ml-1" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

// Export for reuse
export { QUESTIONS, answersToProfile, PROFILE_LABELS };
export type { SurveyQuestion, SurveyOption };
