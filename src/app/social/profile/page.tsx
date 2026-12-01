'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/auth-context';
import { SocialProfileForm } from '@/components/social/social-profile-form';

export default function SocialProfilePage() {
    const router = useRouter();
    const { isAuthenticated, isLoading: isAuthLoading } = useAuth();

    useEffect(() => {
        if (!isAuthLoading && !isAuthenticated) {
            router.push('/login');
        }
    }, [isAuthLoading, isAuthenticated, router]);

    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-2xl font-bold tracking-tight text-gray-900">Your Social Profile</h2>
                <p className="text-sm text-gray-500 mt-1">
                    Manage how you appear in the social network and configure matchmaking.
                </p>
            </div>
            <SocialProfileForm />
        </div>
    );
}
