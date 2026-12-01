'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/auth-context';
import LandingPage from './home/page';

export default function Home() {
  const { isAuthenticated, isApproved, isEmailVerified, isLoading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (isLoading) return;
    if (!isAuthenticated) return;
    if (!isEmailVerified) { router.replace('/verify'); return; }
    if (!isApproved) { router.replace('/pending-approval'); return; }
    router.replace('/chat');
  }, [isLoading, isAuthenticated, isApproved, isEmailVerified, router]);

  if (isLoading || isAuthenticated) return null;
  return <LandingPage />;
}
