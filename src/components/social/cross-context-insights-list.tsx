'use client';

import React from 'react';
import { Lightbulb, Compass, Sparkles } from 'lucide-react';
import type { CrossContextItem } from '@/lib/social-api';

interface CrossContextInsightsListProps {
    items: CrossContextItem[];
    compact?: boolean;
    emptyMessage?: string;
}

const TYPE_STYLES: Record<string, {
    border: string;
    bg: string;
    iconBg: string;
    iconColor: string;
    badge: string;
    Icon: typeof Lightbulb;
    label: string;
}> = {
    insight: {
        border: 'border-l-indigo-400',
        bg: 'bg-indigo-50/40',
        iconBg: 'bg-indigo-100',
        iconColor: 'text-indigo-600',
        badge: 'bg-indigo-100 text-indigo-700',
        Icon: Lightbulb,
        label: 'Insight',
    },
    suggestion: {
        border: 'border-l-amber-400',
        bg: 'bg-amber-50/40',
        iconBg: 'bg-amber-100',
        iconColor: 'text-amber-600',
        badge: 'bg-amber-100 text-amber-700',
        Icon: Sparkles,
        label: 'Suggestion',
    },
    connection: {
        border: 'border-l-emerald-400',
        bg: 'bg-emerald-50/40',
        iconBg: 'bg-emerald-100',
        iconColor: 'text-emerald-600',
        badge: 'bg-emerald-100 text-emerald-700',
        Icon: Compass,
        label: 'Connection',
    },
};

const DEFAULT_STYLE = TYPE_STYLES.insight;

export function CrossContextInsightsList({
    items,
    compact = false,
    emptyMessage,
}: CrossContextInsightsListProps) {
    if (!items || items.length === 0) {
        if (emptyMessage) {
            return <p className="text-xs text-gray-500">{emptyMessage}</p>;
        }
        return null;
    }

    return (
        <div className={compact ? 'space-y-2' : 'space-y-2.5'}>
            {items.map((item, i) => {
                const style = TYPE_STYLES[item.type] || DEFAULT_STYLE;
                const Icon = style.Icon;
                return (
                    <div
                        key={i}
                        className={`flex gap-3 ${compact ? 'p-2.5' : 'p-3'} rounded-lg border border-gray-200 border-l-4 ${style.border} ${style.bg} transition-colors`}
                    >
                        <div className={`h-7 w-7 rounded-full ${style.iconBg} flex items-center justify-center shrink-0`}>
                            <Icon className={`h-3.5 w-3.5 ${style.iconColor}`} />
                        </div>
                        <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2 mb-0.5">
                                <h4 className="text-sm font-semibold text-gray-900 leading-tight">
                                    {item.title || 'Insight'}
                                </h4>
                                <span className={`text-[9px] ${style.badge} px-1.5 py-0.5 rounded font-medium uppercase tracking-wide shrink-0`}>
                                    {style.label}
                                </span>
                            </div>
                            {item.description && (
                                <p className={`${compact ? 'text-xs' : 'text-[13px]'} text-gray-600 leading-relaxed`}>
                                    {item.description}
                                </p>
                            )}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}
