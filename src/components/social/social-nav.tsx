'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { User, Users, Sparkles, MessageCircle } from 'lucide-react';
import { fetchUnreadCount, fetchPendingRequests } from '@/lib/social-api';

const TABS = [
    { href: '/social/profile', label: 'Profile', icon: User, badgeKey: null },
    { href: '/social/connections', label: 'Connections', icon: Users, badgeKey: 'pending' as const },
    { href: '/social/discover', label: 'Discover', icon: Sparkles, badgeKey: null },
    { href: '/social/algo-chat', label: 'Messages', icon: MessageCircle, badgeKey: 'unread' as const },
] as const;

export function SocialNav() {
    const pathname = usePathname();
    const [badges, setBadges] = useState<{ pending: number; unread: number }>({ pending: 0, unread: 0 });

    const loadBadges = useCallback(async () => {
        try {
            const [pendingRes, unreadRes] = await Promise.all([
                fetchPendingRequests().catch(() => []),
                fetchUnreadCount().catch(() => ({ count: 0 })),
            ]);
            setBadges({
                pending: Array.isArray(pendingRes) ? pendingRes.length : 0,
                unread: unreadRes?.count || 0,
            });
        } catch {
            // Silent
        }
    }, []);

    useEffect(() => {
        loadBadges();
        const interval = setInterval(loadBadges, 30000); // Poll every 30s
        return () => clearInterval(interval);
    }, [loadBadges]);

    return (
        <nav className="flex gap-1 border-b border-gray-200 bg-white/80 backdrop-blur-sm px-2 overflow-x-auto">
            {TABS.map(({ href, label, icon: Icon, badgeKey }) => {
                const isActive = pathname === href;
                const badgeCount = badgeKey ? badges[badgeKey] : 0;
                return (
                    <Link
                        key={href}
                        href={href}
                        className={`relative flex items-center gap-2 px-4 py-3 text-sm font-medium whitespace-nowrap border-b-2 transition-colors duration-150
              ${isActive
                                ? 'border-amber-600 text-amber-800'
                                : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                            }`}
                    >
                        <Icon className="h-4 w-4" />
                        {label}
                        {badgeCount > 0 && (
                            <span className="bg-amber-600 text-white text-[10px] font-bold rounded-full h-4 min-w-[16px] flex items-center justify-center px-1">
                                {badgeCount > 99 ? '99+' : badgeCount}
                            </span>
                        )}
                    </Link>
                );
            })}
        </nav>
    );
}
