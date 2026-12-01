'use client';

import React from 'react';
import AppHeader from '@/components/layout/AppHeader';

export default function JournalLayout({ children }: { children: React.ReactNode }) {
    return (
        <div className="flex flex-col h-screen bg-gray-50">
            <AppHeader />
            <main className="flex-1 overflow-y-auto">
                <div className="container max-w-4xl py-8 px-4 sm:px-6 lg:px-8">
                    {children}
                </div>
            </main>
        </div>
    );
}
