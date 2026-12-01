'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { SettingsLayout } from '@/components/settings/settings-layout';
import { useAuth } from '@/context/auth-context';

export default function SettingsAppLayout({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isApproved, isLoading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.push('/login');
    } else if (!isLoading && isAuthenticated && !isApproved) {
      router.push('/pending-approval');
    }
  }, [isAuthenticated, isApproved, isLoading, router]);

  if (isLoading) {
    return <div className="flex h-screen items-center justify-center">Loading...</div>;
  }

  if (!isAuthenticated) {
    return null;
  }

  return (
    <SettingsLayout>
      {children}
    </SettingsLayout>
  );
}
