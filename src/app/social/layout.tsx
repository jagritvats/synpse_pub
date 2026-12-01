'use client';

import React from 'react';
import AppHeader from '@/components/layout/AppHeader';
import { SocialNav } from '@/components/social/social-nav';

export default function SocialLayout({ children }: { children: React.ReactNode }) {
    return (
        <div className="flex flex-col h-screen bg-gray-50">
            <AppHeader />
            <SocialNav />
            <main className="flex-1 overflow-y-auto">
                <div className="container max-w-5xl py-8 px-4 sm:px-6 lg:px-8">
                    {children}
                </div>
            </main>
        </div>
    );
}
