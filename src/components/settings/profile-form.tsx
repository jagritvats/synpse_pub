"use client"

import React, { useState, useEffect } from 'react';
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "sonner"
import { ChevronDown, ChevronUp } from 'lucide-react'
import { fetchUserProfile, updateUserProfile, UserProfile } from '@/lib/settings-api';
import { apiClient } from '@/lib/api-client';
import { adminApi } from '@/lib/admin-api';
import { useAuth } from '@/context/auth-context';

export function ProfileForm() {
  const { user, setUser } = useAuth();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isFetching, setIsFetching] = useState(true);
  const [showPasswordSection, setShowPasswordSection] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const hasPassword = user?.hasPassword !== false; // default to true for legacy users
  const [showFeedbackSection, setShowFeedbackSection] = useState(false);
  const [feedbackType, setFeedbackType] = useState<string>("bug");
  const [feedbackSubject, setFeedbackSubject] = useState('');
  const [feedbackDescription, setFeedbackDescription] = useState('');
  const [isSubmittingFeedback, setIsSubmittingFeedback] = useState(false);
  const [showDeleteSection, setShowDeleteSection] = useState(false);
  const [isRequestingDeletion, setIsRequestingDeletion] = useState(false);

  useEffect(() => {
    const loadProfile = async () => {
      setIsFetching(true);
      try {
        const fetchedProfile = await fetchUserProfile();
        setProfile(fetchedProfile);
        setNameInput(fetchedProfile.name || '');
      } catch (error) {
        console.error("Failed to fetch profile:", error);
        toast.error("Failed to load profile data.");
        setProfile(null);
      } finally {
        setIsFetching(false);
      }
    };
    loadProfile();
  }, []);

  const handleChangePassword = async () => {
    if (newPassword.length < 8) {
      toast.error("New password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("Passwords do not match.");
      return;
    }
    setIsChangingPassword(true);
    try {
      if (hasPassword) {
        await apiClient('/auth/change-password', {
          method: 'POST',
          body: { currentPassword, newPassword },
        });
        toast.success("Password changed successfully!");
      } else {
        await apiClient('/auth/set-password', {
          method: 'POST',
          body: { newPassword },
        });
        toast.success("Password set successfully!");
        if (user) {
          setUser({ ...user, hasPassword: true });
        }
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowPasswordSection(false);
    } catch (err: any) {
      toast.error(err.message || "Failed to update password.");
    } finally {
      setIsChangingPassword(false);
    }
  };

  const handleSubmitFeedback = async () => {
    if (!feedbackSubject.trim() || !feedbackDescription.trim()) {
      toast.error("Please fill in all fields.");
      return;
    }
    setIsSubmittingFeedback(true);
    try {
      await adminApi.submitFeedback({
        type: feedbackType as any,
        subject: feedbackSubject.trim(),
        description: feedbackDescription.trim(),
      });
      toast.success("Feedback submitted! Thank you.");
      setFeedbackSubject('');
      setFeedbackDescription('');
      setFeedbackType('bug');
      setShowFeedbackSection(false);
    } catch (err: any) {
      toast.error(err.message || "Failed to submit feedback.");
    } finally {
      setIsSubmittingFeedback(false);
    }
  };

  const handleSaveChanges = async () => {
    if (!profile) return;
    setIsLoading(true);
    try {
      const updatedProfile = await updateUserProfile({ name: nameInput });
      setProfile(updatedProfile);
      setNameInput(updatedProfile.name || '');
      toast.success("Profile updated successfully!");
    } catch (error) {
      console.error("Failed to save profile:", error);
      toast.error("Failed to save changes. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Card className="bg-white shadow-sm">
      <CardHeader>
        <CardTitle className="text-xl font-semibold text-gray-800">Profile</CardTitle>
        <CardDescription className="text-gray-600">
          Manage your account details.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isFetching ? (
          <p className="text-gray-600">Loading profile...</p>
        ) : profile ? (
          <>
            <div className="space-y-1">
              <Label htmlFor="email" className="text-sm font-medium text-gray-700">Email</Label>
              <Input
                id="email"
                type="email"
                value={profile.email || ''}
                disabled // Email usually not editable
                className="bg-gray-100 border-gray-300 text-gray-500"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="name" className="text-sm font-medium text-gray-700">Name</Label>
              <Input
                id="name"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="Your name"
                className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500"
                disabled={isLoading}
              />
            </div>
            {/* Password Section */}
            <div className="border-t border-gray-200 pt-4 mt-4">
              <button
                type="button"
                onClick={() => setShowPasswordSection(!showPasswordSection)}
                className="flex items-center gap-2 text-sm font-medium text-gray-700 hover:text-gray-900"
              >
                {showPasswordSection ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                {hasPassword ? 'Change Password' : 'Set Password'}
              </button>
              {!hasPassword && !showPasswordSection && (
                <p className="text-xs text-gray-400 mt-1 ml-6">
                  You signed in with Google. Set a password to also log in with email.
                </p>
              )}
              {showPasswordSection && (
                <div className="space-y-3 mt-3">
                  {hasPassword && (
                    <div className="space-y-1">
                      <Label htmlFor="currentPassword" className="text-sm font-medium text-gray-700">Current Password</Label>
                      <Input
                        id="currentPassword"
                        type="password"
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        placeholder="Enter current password"
                        className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500"
                        disabled={isChangingPassword}
                      />
                    </div>
                  )}
                  <div className="space-y-1">
                    <Label htmlFor="newPassword" className="text-sm font-medium text-gray-700">
                      {hasPassword ? 'New Password' : 'Password'}
                    </Label>
                    <Input
                      id="newPassword"
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="At least 8 characters"
                      className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500"
                      disabled={isChangingPassword}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="confirmPassword" className="text-sm font-medium text-gray-700">Confirm Password</Label>
                    <Input
                      id="confirmPassword"
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500"
                      disabled={isChangingPassword}
                    />
                  </div>
                  <Button
                    type="button"
                    onClick={handleChangePassword}
                    disabled={isChangingPassword || (hasPassword && !currentPassword) || !newPassword || !confirmPassword}
                    className="bg-amber-700 text-white hover:bg-amber-800 focus:ring-amber-500"
                  >
                    {isChangingPassword ? "Saving..." : hasPassword ? "Change Password" : "Set Password"}
                  </Button>
                </div>
              )}
            </div>

            {/* Report a Bug / Send Feedback */}
            <div className="border-t border-gray-200 pt-4 mt-4">
              <button
                type="button"
                onClick={() => setShowFeedbackSection(!showFeedbackSection)}
                className="flex items-center gap-2 text-sm font-medium text-gray-700 hover:text-gray-900"
              >
                {showFeedbackSection ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                Report a Bug / Send Feedback
              </button>
              {showFeedbackSection && (
                <div className="space-y-3 mt-3">
                  <div className="space-y-1">
                    <Label className="text-sm font-medium text-gray-700">Email</Label>
                    <Input
                      type="email"
                      value={profile?.email || ''}
                      disabled
                      className="bg-gray-100 border-gray-300 text-gray-500"
                    />
                    <p className="text-xs text-gray-400">Your verified email will be used for this submission.</p>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-sm font-medium text-gray-700">Type</Label>
                    <Select value={feedbackType} onValueChange={setFeedbackType}>
                      <SelectTrigger className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="bug">Bug Report</SelectItem>
                        <SelectItem value="feedback">Feedback</SelectItem>
                        <SelectItem value="feature-request">Feature Request</SelectItem>
                        <SelectItem value="contact">Contact</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="feedbackSubject" className="text-sm font-medium text-gray-700">Subject</Label>
                    <Input
                      id="feedbackSubject"
                      value={feedbackSubject}
                      onChange={(e) => setFeedbackSubject(e.target.value)}
                      placeholder="Brief summary"
                      maxLength={200}
                      className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500"
                      disabled={isSubmittingFeedback}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="feedbackDescription" className="text-sm font-medium text-gray-700">Description</Label>
                    <Textarea
                      id="feedbackDescription"
                      value={feedbackDescription}
                      onChange={(e) => setFeedbackDescription(e.target.value)}
                      placeholder="Describe the issue or your feedback in detail..."
                      maxLength={5000}
                      rows={5}
                      className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500 resize-y"
                      disabled={isSubmittingFeedback}
                    />
                  </div>
                  <Button
                    type="button"
                    onClick={handleSubmitFeedback}
                    disabled={isSubmittingFeedback || !feedbackSubject.trim() || !feedbackDescription.trim()}
                    className="bg-amber-700 text-white hover:bg-amber-800 focus:ring-amber-500"
                  >
                    {isSubmittingFeedback ? "Submitting..." : "Submit Feedback"}
                  </Button>
                </div>
              )}
            </div>
            {/* Delete Account */}
            <div className="border-t border-gray-200 pt-4 mt-4">
              <button
                type="button"
                onClick={() => setShowDeleteSection(!showDeleteSection)}
                className="flex items-center gap-2 text-sm font-medium text-red-600 hover:text-red-700"
              >
                {showDeleteSection ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                Delete Account
              </button>
              {showDeleteSection && (
                <div className="space-y-3 mt-3">
                  <div className="rounded-md border border-red-200 bg-red-50 p-4">
                    <p className="text-sm text-red-800 font-medium mb-1">This action is irreversible.</p>
                    <p className="text-sm text-red-700">
                      All your data will be permanently deleted, including conversations, memories,
                      companion state, activities, artifacts, social connections, and all other stored data.
                    </p>
                  </div>
                  <Button
                    type="button"
                    onClick={async () => {
                      setIsRequestingDeletion(true);
                      try {
                        await apiClient('/account-deletion/request-authenticated', {
                          method: 'POST',
                          body: {},
                        });
                        toast.success("Check your email to confirm the deletion request.");
                        setShowDeleteSection(false);
                      } catch (err: any) {
                        toast.error(err.message || "Failed to submit deletion request.");
                      } finally {
                        setIsRequestingDeletion(false);
                      }
                    }}
                    disabled={isRequestingDeletion}
                    className="bg-red-600 text-white hover:bg-red-700 focus:ring-red-500"
                  >
                    {isRequestingDeletion ? "Submitting..." : "Request Account Deletion"}
                  </Button>
                </div>
              )}
            </div>
          </>
        ) : (
          <p className="text-sm text-gray-500">Could not load profile information.</p>
        )}
      </CardContent>
      <CardFooter className="border-t border-gray-200 px-6 py-4 bg-gray-50 rounded-b-lg">
        <Button
          onClick={handleSaveChanges}
          disabled={isLoading || isFetching || !profile || profile.name === nameInput}
          className="bg-blue-600 text-white hover:bg-blue-700 focus:ring-blue-500"
        >
          {isLoading ? "Saving..." : "Save Profile Changes"}
        </Button>
      </CardFooter>
    </Card>
  )
}
