'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useSearchParams, useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { AlertCircle, CheckCircle, Loader2 } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { storeAuthToken } from '@/lib/offline-queue';

export default function VerifyEmailPage() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const token = searchParams.get('token');

  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setStatus('error');
      setError('Missing verification token.');
      return;
    }

    const verify = async () => {
      try {
        const data = await apiClient<{
          verified: boolean;
          accessToken: string;
          user: any;
        }>(`/auth/verify-email-token?token=${encodeURIComponent(token)}`, {
          method: 'GET',
          includeAuth: false,
        });

        // Save session (same as login/register flow)
        const userToStore = { ...data.user };
        if (!userToStore.id && userToStore._id) {
          userToStore.id = String(userToStore._id);
          delete userToStore._id;
        }

        localStorage.setItem('authToken', data.accessToken);
        localStorage.setItem('userData', JSON.stringify(userToStore));
        document.cookie = `authToken=${data.accessToken}; path=/; max-age=${24 * 60 * 60}; SameSite=Lax`;
        storeAuthToken(data.accessToken).catch(() => {});

        setStatus('success');

        // Redirect based on approval and onboarding state
        const nextPath = (userToStore.status === 'approved' || userToStore.role === 'admin')
          ? (!userToStore.onboardingComplete ? '/onboarding' : '/chat')
          : '/pending-approval';
        setTimeout(() => router.push(nextPath), 2000);
      } catch (err: any) {
        setStatus('error');
        setError(err.message || 'Verification failed. The link may have expired.');
      }
    };

    verify();
  }, [token, router]);

  if (!token) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-gray-100">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <CardTitle className="text-2xl font-bold">Invalid Link</CardTitle>
            <CardDescription>This verification link is missing a token.</CardDescription>
          </CardHeader>
          <CardContent className="text-center">
            <Link href="/login" className="underline">Go to login</Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-center min-h-screen bg-gray-100">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl font-bold">Email Verification</CardTitle>
          <CardDescription>
            {status === 'loading' && 'Verifying your email...'}
            {status === 'success' && 'Your email has been verified!'}
            {status === 'error' && 'Verification failed'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {status === 'loading' && (
            <div className="flex justify-center py-8">
              <Loader2 className="h-8 w-8 animate-spin text-yellow-600" />
            </div>
          )}

          {status === 'success' && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-700">
                <CheckCircle className="h-4 w-4 shrink-0" />
                <span>Email verified successfully. Redirecting...</span>
              </div>
            </div>
          )}

          {status === 'error' && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
              <div className="text-center text-sm">
                <Link href="/login" className="underline">Go to login</Link>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
