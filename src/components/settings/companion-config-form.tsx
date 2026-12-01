'use client';

import React, { useState, useEffect } from 'react';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { Trash2, Plus, Info, RefreshCw } from 'lucide-react';
import {
  fetchGlobalPrompt,
  updateGlobalPrompt,
  fetchUserDefinedGoals,
  updateUserDefinedGoals,
  fetchUserInterests,
  updateUserInterests,
  fetchCompanionDesires,
  updateCompanionDesires,
  fetchUserPreferences,
  updateIncludeNameInPrompt
} from '@/lib/settings-api';
import { IGoal, IUserInterest } from "@/types/shared";

// Simplified Goal type for the form state
interface FormGoal {
  goal: string;
  priority: number;
}

// Simplified Interest type for the form state
interface FormInterest {
  topic: string;
  level: number;
  addedAt?: Date;
}

export function CompanionConfigForm() {
  // Global prompt state
  const [prompt, setPrompt] = useState('');
  const [isPromptLoading, setIsPromptLoading] = useState(false);
  const [isPromptFetching, setIsPromptFetching] = useState(true);
  const [promptError, setPromptError] = useState<string | null>(null);

  // User goals state
  const [goals, setGoals] = useState<FormGoal[]>([]);
  const [newGoal, setNewGoal] = useState('');
  const [newPriority, setNewPriority] = useState<number>(5); // Default priority
  const [isGoalsLoading, setIsGoalsLoading] = useState(false);
  const [isGoalsFetching, setIsGoalsFetching] = useState(true);
  const [goalsError, setGoalsError] = useState<string | null>(null);
  
  // User interests state
  const [interests, setInterests] = useState<FormInterest[]>([]);
  const [newInterest, setNewInterest] = useState('');
  const [newLevel, setNewLevel] = useState<number>(3); // Default level
  const [isInterestsLoading, setIsInterestsLoading] = useState(false);
  const [isInterestsFetching, setIsInterestsFetching] = useState(true);
  const [interestsError, setInterestsError] = useState<string | null>(null);

  // Companion desires state
  const [desireStatement, setDesireStatement] = useState('');
  const [savedDesire, setSavedDesire] = useState('');
  const [isDesiresLoading, setIsDesiresLoading] = useState(false);
  const [isDesiresFetching, setIsDesiresFetching] = useState(true);
  const [desiresError, setDesiresError] = useState<string | null>(null);

  // Name in prompt preference
  const [includeNameInPrompt, setIncludeNameInPrompt] = useState(false);
  const [isNamePrefLoading, setIsNamePrefLoading] = useState(false);

  // Load global prompt
  const loadPrompt = async () => {
    setIsPromptFetching(true);
    setPromptError(null);
    try {
      const data = await fetchGlobalPrompt();
      setPrompt(data?.prompt || '');
    } catch (error) {
      console.error("Failed to fetch global prompt:", error);
      setPromptError("Failed to load global prompt. The server may be unavailable.");
      toast.error("Failed to load global prompt.");
      setPrompt('');
    } finally {
      setIsPromptFetching(false);
    }
  };

  // Load user goals
  const fetchGoals = async () => {
    setIsGoalsFetching(true);
    setGoalsError(null);
    try {
      const existingGoals: IGoal[] = await fetchUserDefinedGoals();
      setGoals(existingGoals.map(g => ({ goal: g.goal, priority: g.priority })) || []); 
    } catch (error) {
      console.error("Failed to fetch user defined goals:", error);
      setGoalsError("Failed to load goals. The companion state API may be unavailable.");
      toast.error("Failed to load your defined goals.");
      setGoals([]);
    } finally {
      setIsGoalsFetching(false);
    }
  };
  
  // Load user interests
  const fetchInterests = async () => {
    setIsInterestsFetching(true);
    setInterestsError(null);
    try {
      const existingInterests: IUserInterest[] = await fetchUserInterests();
      setInterests(existingInterests.map(i => ({ 
        topic: i.topic, 
        level: i.level,
        addedAt: i.addedAt 
      })) || []);
    } catch (error) {
      console.error("Failed to fetch user interests:", error);
      setInterestsError("Failed to load interests. The user state API may be unavailable.");
      toast.error("Failed to load your interests.");
      setInterests([]);
    } finally {
      setIsInterestsFetching(false);
    }
  };

  // Load companion desires
  const loadDesires = async () => {
    setIsDesiresFetching(true);
    setDesiresError(null);
    try {
      const response = await fetchCompanionDesires();
      const statement = response?.data?.statement || '';
      setDesireStatement(statement);
      setSavedDesire(statement);
    } catch (error) {
      console.error("Failed to fetch companion desires:", error);
      setDesiresError("Failed to load expectations. The server may be unavailable.");
      setDesireStatement('');
      setSavedDesire('');
    } finally {
      setIsDesiresFetching(false);
    }
  };

  // Load name preference
  const loadNamePreference = async () => {
    try {
      const prefs = await fetchUserPreferences();
      setIncludeNameInPrompt(!!prefs.includeNameInPrompt);
    } catch {
      // Non-critical
    }
  };

  const handleToggleNameInPrompt = async (checked: boolean) => {
    setIsNamePrefLoading(true);
    try {
      await updateIncludeNameInPrompt(checked);
      setIncludeNameInPrompt(checked);
      toast.success(checked ? "Name sharing enabled" : "Name sharing disabled");
    } catch {
      toast.error("Failed to update preference");
    } finally {
      setIsNamePrefLoading(false);
    }
  };

  // Initial data loading
  useEffect(() => {
    loadPrompt();
    fetchGoals();
    fetchInterests();
    loadDesires();
    loadNamePreference();
  }, []);

  // Handle global prompt save
  const handleSavePrompt = async () => {
    setIsPromptLoading(true);
    try {
      await updateGlobalPrompt(prompt);
      toast.success("Global prompt updated successfully!");
    } catch (error) {
      console.error("Failed to save global prompt:", error);
      toast.error("Failed to save changes. Please try again.");
    } finally {
      setIsPromptLoading(false);
    }
  };

  // Handle goals functions
  const handleAddGoal = () => {
    if (!newGoal.trim() || newPriority < 1 || newPriority > 10) {
      toast.warning("Please enter a valid goal description and priority (1-10).");
      return;
    }
    setGoals([...goals, { goal: newGoal.trim(), priority: newPriority }]);
    setNewGoal('');
    setNewPriority(5); // Reset priority
  };

  const handleRemoveGoal = (index: number) => {
    setGoals(goals.filter((_, i) => i !== index));
  };

  const handleSaveGoals = async () => {
    setIsGoalsLoading(true);
    try {
      await updateUserDefinedGoals(goals as IGoal[]);
      toast.success("User-defined goals updated successfully!");
    } catch (error) {
      console.error("Failed to save user defined goals:", error);
      toast.error("Failed to save changes. Please try again.");
    } finally {
      setIsGoalsLoading(false);
    }
  };
  
  // Handle interests functions
  const handleAddInterest = () => {
    if (!newInterest.trim() || newLevel < 1 || newLevel > 5) {
      toast.warning("Please enter a valid interest topic and level (1-5).");
      return;
    }
    setInterests([...interests, { 
      topic: newInterest.trim(), 
      level: newLevel,
      addedAt: new Date()
    }]);
    setNewInterest('');
    setNewLevel(3); // Reset level
  };

  const handleRemoveInterest = (index: number) => {
    setInterests(interests.filter((_, i) => i !== index));
  };

  const handleSaveInterests = async () => {
    setIsInterestsLoading(true);
    try {
      // Convert to IUserInterest format
      const interestsToSave = interests.map(i => ({
        ...i,
        addedAt: i.addedAt || new Date()
      }));
      await updateUserInterests(interestsToSave as IUserInterest[]);
      toast.success("User interests updated successfully!");
    } catch (error) {
      console.error("Failed to save user interests:", error);
      toast.error("Failed to save changes. Please try again.");
    } finally {
      setIsInterestsLoading(false);
    }
  };

  // Handle desires save
  const handleSaveDesires = async () => {
    if (!desireStatement.trim()) {
      toast.warning("Please enter what you expect from your companion.");
      return;
    }
    setIsDesiresLoading(true);
    try {
      await updateCompanionDesires(desireStatement.trim());
      setSavedDesire(desireStatement.trim());
      toast.success("Companion expectations updated successfully!");
    } catch (error) {
      console.error("Failed to save companion desires:", error);
      toast.error("Failed to save expectations. Please try again.");
    } finally {
      setIsDesiresLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Row 1: Global Prompt + Companion Expectations side-by-side on desktop */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Global Prompt Section */}
        <Card className="bg-white shadow-sm">
          <CardHeader>
            <CardTitle className="text-lg font-semibold text-gray-800">Global Prompt</CardTitle>
            <CardDescription className="text-gray-600">
              Custom instruction for the AI in all interactions
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isPromptFetching ? (
              <p className="text-gray-600">Loading prompt...</p>
            ) : (
              <div className="space-y-3">
                {promptError && (
                  <div className="p-3 rounded border border-amber-200 bg-amber-50 text-amber-800 flex justify-between items-center">
                    <p className="text-sm">{promptError}</p>
                    <Button variant="outline" size="sm" className="flex items-center gap-2 ml-2" onClick={loadPrompt}>
                      <RefreshCw className="h-4 w-4" /> Retry
                    </Button>
                  </div>
                )}
                <Textarea
                  id="global-prompt"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="e.g., Respond in the style of a helpful pirate."
                  rows={5}
                  className="w-full bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500"
                  disabled={isPromptLoading}
                />
                <p className="text-xs text-gray-500">Added to the AI's instructions before every response.</p>
              </div>
            )}
          </CardContent>
          <CardFooter className="border-t border-gray-200 px-6 py-3 bg-gray-50">
            <Button onClick={handleSavePrompt} disabled={isPromptLoading || isPromptFetching} className="bg-blue-600 text-white hover:bg-blue-700 focus:ring-blue-500" size="sm">
              {isPromptLoading ? "Saving..." : "Save Prompt"}
            </Button>
          </CardFooter>
        </Card>

        {/* Companion Expectations Section */}
        <Card className="bg-white shadow-sm">
          <CardHeader>
            <CardTitle className="text-lg font-semibold text-gray-800">Expectations</CardTitle>
            <CardDescription className="text-gray-600">
              What you want from the companion relationship
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isDesiresFetching ? (
              <p className="text-gray-600">Loading expectations...</p>
            ) : (
              <div className="space-y-3">
                {desiresError && (
                  <div className="p-3 rounded border border-amber-200 bg-amber-50 text-amber-800 flex justify-between items-center">
                    <p className="text-sm">{desiresError}</p>
                    <Button variant="outline" size="sm" className="flex items-center gap-2 ml-2" onClick={loadDesires}>
                      <RefreshCw className="h-4 w-4" /> Retry
                    </Button>
                  </div>
                )}
                <Textarea
                  id="desire-statement"
                  value={desireStatement}
                  onChange={(e) => setDesireStatement(e.target.value)}
                  placeholder="e.g., I want a companion who helps me learn, challenges my thinking, and encourages productivity."
                  rows={5}
                  className="w-full bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500"
                  disabled={isDesiresLoading}
                />
                <p className="text-xs text-gray-500 flex items-center">
                  <Info className="h-3 w-3 mr-1 text-amber-500" /> Shapes how the AI thinks about and interacts with you.
                </p>
                {savedDesire && savedDesire !== desireStatement && (
                  <div className="p-2 rounded border border-gray-200 bg-gray-50">
                    <p className="text-xs text-gray-500">Saved: <span className="italic">"{savedDesire}"</span></p>
                  </div>
                )}
              </div>
            )}
          </CardContent>
          <CardFooter className="border-t border-gray-200 px-6 py-3 bg-gray-50">
            <Button onClick={handleSaveDesires} disabled={isDesiresLoading || isDesiresFetching || desireStatement === savedDesire} className="bg-blue-600 text-white hover:bg-blue-700 focus:ring-blue-500" size="sm">
              {isDesiresLoading ? "Saving..." : "Save Expectations"}
            </Button>
          </CardFooter>
        </Card>
      </div>

      {/* Name in Prompt Toggle */}
      <Card className="bg-white shadow-sm">
        <CardContent className="flex items-center justify-between py-4 px-6">
          <div className="space-y-0.5">
            <Label className="text-sm font-medium text-gray-800">Share your name with the companion</Label>
            <p className="text-xs text-gray-500">When enabled, the AI will know your name and use it naturally in conversation</p>
          </div>
          <Switch
            checked={includeNameInPrompt}
            onCheckedChange={handleToggleNameInPrompt}
            disabled={isNamePrefLoading}
          />
        </CardContent>
      </Card>

      {/* Row 2: Goals + Interests side-by-side on desktop */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* User-Defined Goals Section */}
        <Card className="bg-white shadow-sm">
          <CardHeader>
            <CardTitle className="text-lg font-semibold text-gray-800">Your Goals</CardTitle>
            <CardDescription className="text-gray-600">
              Goals for your AI companion to focus on
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isGoalsFetching ? (
              <p className="text-gray-600">Loading goals...</p>
            ) : (
              <div className="space-y-3">
                {goalsError && (
                  <div className="p-3 rounded border border-amber-200 bg-amber-50 text-amber-800 flex justify-between items-center">
                    <p className="text-sm">{goalsError}</p>
                    <Button variant="outline" size="sm" className="flex items-center gap-2 ml-2" onClick={fetchGoals}>
                      <RefreshCw className="h-4 w-4" /> Retry
                    </Button>
                  </div>
                )}

                {goals.length > 0 ? (
                  <ul className="space-y-2 max-h-48 overflow-y-auto">
                    {goals.map((goal, index) => (
                      <li key={index} className="flex items-center justify-between p-2 border rounded bg-gray-50 border-gray-200">
                        <span className="text-sm flex-1 mr-2 text-gray-700">
                          <span className="font-medium text-amber-700">[{goal.priority}]</span> {goal.goal}
                        </span>
                        <Button variant="ghost" size="icon" onClick={() => handleRemoveGoal(index)} className="text-red-500 hover:bg-red-100 hover:text-red-600 h-7 w-7" disabled={isGoalsLoading}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-gray-500">No goals set yet.</p>
                )}

                <div className="space-y-2 pt-3 border-t border-gray-200">
                  <div className="flex items-center space-x-2">
                    <Input
                      id="new-goal"
                      value={newGoal}
                      onChange={(e) => setNewGoal(e.target.value)}
                      placeholder="e.g., Help me practice Spanish"
                      className="flex-grow bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500"
                      disabled={isGoalsLoading}
                    />
                    <Input
                      type="number" min="1" max="10" value={newPriority}
                      onChange={(e) => setNewPriority(parseInt(e.target.value, 10))}
                      className="w-16 bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500"
                      disabled={isGoalsLoading} title="Priority (1-10)"
                    />
                    <Button onClick={handleAddGoal} disabled={isGoalsLoading || !newGoal.trim()} className="bg-amber-600 text-white hover:bg-amber-700 focus:ring-amber-500" size="sm">
                      <Plus className="h-4 w-4" />
                    </Button>
                  </div>
                  <p className="text-xs text-gray-500 flex items-center">
                    <Info className="h-3 w-3 mr-1 text-amber-500" /> Priority: 1 (lowest) to 10 (highest)
                  </p>
                </div>
              </div>
            )}
          </CardContent>
          <CardFooter className="border-t border-gray-200 px-6 py-3 bg-gray-50">
            <Button onClick={handleSaveGoals} disabled={isGoalsLoading || isGoalsFetching} className="bg-blue-600 text-white hover:bg-blue-700 focus:ring-blue-500" size="sm">
              {isGoalsLoading ? "Saving..." : "Save Goals"}
            </Button>
          </CardFooter>
        </Card>

        {/* User Interests Section */}
        <Card className="bg-white shadow-sm">
          <CardHeader>
            <CardTitle className="text-lg font-semibold text-gray-800">Your Interests</CardTitle>
            <CardDescription className="text-gray-600">
              Help the AI understand you better
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isInterestsFetching ? (
              <p className="text-gray-600">Loading interests...</p>
            ) : (
              <div className="space-y-3">
                {interestsError && (
                  <div className="p-3 rounded border border-amber-200 bg-amber-50 text-amber-800 flex justify-between items-center">
                    <p className="text-sm">{interestsError}</p>
                    <Button variant="outline" size="sm" className="flex items-center gap-2 ml-2" onClick={fetchInterests}>
                      <RefreshCw className="h-4 w-4" /> Retry
                    </Button>
                  </div>
                )}

                {interests.length > 0 ? (
                  <ul className="space-y-2 max-h-48 overflow-y-auto">
                    {interests.map((interest, index) => (
                      <li key={index} className="flex items-center justify-between p-2 border rounded bg-gray-50 border-gray-200">
                        <div className="flex items-center gap-2 flex-1 mr-2">
                          <span className="text-sm font-medium text-gray-700">{interest.topic}</span>
                          <div className="h-1.5 w-16 bg-gray-200 rounded-full overflow-hidden">
                            <div className="h-full bg-amber-500" style={{ width: `${(interest.level / 5) * 100}%` }} />
                          </div>
                          <span className="text-xs text-gray-500">{interest.level}/5</span>
                        </div>
                        <Button variant="ghost" size="icon" onClick={() => handleRemoveInterest(index)} className="text-red-500 hover:bg-red-100 hover:text-red-600 h-7 w-7" disabled={isInterestsLoading}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-gray-500">No interests defined yet.</p>
                )}

                <div className="space-y-2 pt-3 border-t border-gray-200">
                  <div className="flex items-center space-x-2">
                    <Input
                      id="new-interest"
                      value={newInterest}
                      onChange={(e) => setNewInterest(e.target.value)}
                      placeholder="e.g., Machine Learning"
                      className="flex-grow bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500"
                      disabled={isInterestsLoading}
                    />
                    <Input
                      type="number" min="1" max="5" value={newLevel}
                      onChange={(e) => setNewLevel(parseInt(e.target.value, 10))}
                      className="w-16 bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500"
                      disabled={isInterestsLoading} title="Level (1-5)"
                    />
                    <Button onClick={handleAddInterest} disabled={isInterestsLoading || !newInterest.trim()} className="bg-amber-600 text-white hover:bg-amber-700 focus:ring-amber-500" size="sm">
                      <Plus className="h-4 w-4" />
                    </Button>
                  </div>
                  <p className="text-xs text-gray-500 flex items-center">
                    <Info className="h-3 w-3 mr-1 text-amber-500" /> Level: 1 (casual) to 5 (expert/passionate)
                  </p>
                </div>
              </div>
            )}
          </CardContent>
          <CardFooter className="border-t border-gray-200 px-6 py-3 bg-gray-50">
            <Button onClick={handleSaveInterests} disabled={isInterestsLoading || isInterestsFetching} className="bg-blue-600 text-white hover:bg-blue-700 focus:ring-blue-500" size="sm">
              {isInterestsLoading ? "Saving..." : "Save Interests"}
            </Button>
          </CardFooter>
        </Card>
      </div>

    </div>
  );
} 