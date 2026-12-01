'use client';

import React from 'react';
import { Button } from '@/components/ui/button';
import { UserCheck, MessageSquare, Clock, X, Ban, UserMinus } from 'lucide-react';
import type { SocialConnection } from '@/lib/social-api';

interface ConnectionCardProps {
    connection: SocialConnection;
    onAccept?: () => void;
    onReject?: () => void;
    onCancel?: () => void;
    onBlock?: () => void;
    onDisconnect?: () => void;
    onChat?: () => void;
}

export function ConnectionCard({ connection, onAccept, onReject, onCancel, onBlock, onDisconnect, onChat }: ConnectionCardProps) {
    const isPending = connection.status === 'pending';
    const isIncoming = isPending && connection.initiatedBy !== 'self';
    const isOutgoing = isPending && connection.initiatedBy === 'self';

    const displayName = connection.otherUser?.name
        || connection.otherUser?.username
        || 'Unknown';

    const strength = connection.connectionStrength ?? 0;
    const strengthPct = Math.min(100, Math.round(strength * 100));
    const interactionCount = connection.interactionCount ?? connection.interactions?.length ?? 0;
    const sharedInterests = connection.sharedInterests || [];

    let strengthStroke = '#d1d5db'; // gray
    if (strengthPct > 70) strengthStroke = '#22c55e'; // green
    else if (strengthPct > 40) strengthStroke = '#f59e0b'; // amber
    else if (strengthPct > 0) strengthStroke = '#60a5fa'; // blue

    // SVG ring parameters
    const ringSize = 40;
    const ringStroke = 3;
    const ringRadius = (ringSize - ringStroke) / 2;
    const ringCircum = 2 * Math.PI * ringRadius;
    const ringOffset = ringCircum - (strengthPct / 100) * ringCircum;

    // Time since last interaction
    const lastActive = connection.lastInteraction
        ? (() => {
            const days = Math.round((Date.now() - new Date(connection.lastInteraction).getTime()) / (1000 * 60 * 60 * 24));
            if (days === 0) return 'Active today';
            if (days === 1) return 'Active yesterday';
            if (days < 7) return `Active ${days}d ago`;
            return `Active ${Math.round(days / 7)}w ago`;
        })()
        : null;

    return (
        <div className="group flex items-center gap-4 p-4 rounded-xl border border-gray-200 bg-white hover:border-amber-200 hover:shadow-md transition-all duration-200">
            {/* Avatar with strength ring */}
            <div className="relative shrink-0">
                {connection.status === 'connected' ? (
                    <svg width={ringSize} height={ringSize} className="-rotate-90">
                        <circle
                            cx={ringSize / 2} cy={ringSize / 2} r={ringRadius}
                            fill="none" stroke="#e5e7eb" strokeWidth={ringStroke}
                        />
                        <circle
                            cx={ringSize / 2} cy={ringSize / 2} r={ringRadius}
                            fill="none" stroke={strengthStroke} strokeWidth={ringStroke}
                            strokeDasharray={ringCircum} strokeDashoffset={ringOffset}
                            strokeLinecap="round"
                            className="transition-all duration-500"
                        />
                    </svg>
                ) : null}
                <div className={`${connection.status === 'connected' ? 'absolute inset-[5px]' : 'h-10 w-10'} rounded-full bg-gradient-to-br from-amber-200 to-amber-400 flex items-center justify-center text-amber-900 font-bold text-sm`}>
                    {displayName.charAt(0).toUpperCase()}
                </div>
            </div>

            <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                    <span className="font-medium text-gray-900 truncate">{displayName}</span>
                    {isPending && (
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider ${isIncoming ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-500'}`}>
                            {isIncoming ? 'Incoming' : 'Sent'}
                        </span>
                    )}
                    {connection.status === 'connected' && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider bg-green-100 text-green-700">
                            Connected
                        </span>
                    )}
                </div>

                {connection.otherUser?.bio && (
                    <p className="text-xs text-gray-500 mt-0.5 truncate">{connection.otherUser.bio}</p>
                )}

                {connection.status === 'connected' && (
                    <div className="flex items-center gap-3 mt-1.5 flex-wrap">
                        <div className="flex items-center gap-1 text-xs text-gray-500">
                            <MessageSquare className="h-3 w-3" />
                            <span>{interactionCount}</span>
                        </div>
                        {lastActive && (
                            <div className="flex items-center gap-1 text-xs text-gray-400">
                                <Clock className="h-3 w-3" />
                                <span>{lastActive}</span>
                            </div>
                        )}
                        {connection.createdAt && (
                            <span className="text-[10px] text-gray-400">
                                Since {new Date(connection.createdAt).toLocaleDateString()}
                            </span>
                        )}
                    </div>
                )}

                {/* Shared interests */}
                {sharedInterests.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1.5">
                        {sharedInterests.slice(0, 4).map((interest: string) => (
                            <span key={interest} className="text-[10px] bg-amber-50 text-amber-700 border border-amber-200 px-1.5 py-0.5 rounded">
                                {interest}
                            </span>
                        ))}
                        {sharedInterests.length > 4 && (
                            <span className="text-[10px] text-gray-400">+{sharedInterests.length - 4}</span>
                        )}
                    </div>
                )}

                {isPending && !!connection.metadata?.initialMessage && (
                    <p className="text-xs text-gray-500 mt-1 truncate italic">&quot;{String(connection.metadata.initialMessage)}&quot;</p>
                )}

                {isOutgoing && connection.createdAt && (() => {
                    const ageDays = Math.floor(
                        (Date.now() - new Date(connection.createdAt).getTime()) / (1000 * 60 * 60 * 24)
                    );
                    if (ageDays < 14) return null;
                    return (
                        <p className="text-[11px] text-gray-500 mt-1">
                            Sent {ageDays}d ago — no response. Consider cancelling.
                        </p>
                    );
                })()}
            </div>

            {/* On mobile: icon-only to preserve space for the name. On sm+: icon + label. */}
            <div className="flex items-center flex-wrap gap-1.5 sm:gap-2 shrink-0">
                {isIncoming && onAccept && (
                    <Button size="sm" onClick={onAccept} className="bg-green-600 text-white hover:bg-green-700 text-xs px-2 sm:px-3">
                        <UserCheck className="h-3.5 w-3.5 sm:mr-1" />
                        <span className="hidden sm:inline">Accept</span>
                    </Button>
                )}
                {isIncoming && onReject && (
                    <Button size="sm" variant="outline" onClick={onReject} className="text-xs border-red-300 text-red-600 hover:bg-red-50 px-2 sm:px-3">
                        <X className="h-3.5 w-3.5 sm:mr-1" />
                        <span className="hidden sm:inline">Decline</span>
                    </Button>
                )}
                {isOutgoing && onCancel && (
                    <Button size="sm" variant="outline" onClick={onCancel} className="text-xs border-gray-300 text-gray-600 hover:bg-gray-50 px-2 sm:px-3">
                        <X className="h-3.5 w-3.5 sm:mr-1" />
                        <span className="hidden sm:inline">Cancel</span>
                    </Button>
                )}
                {connection.status === 'connected' && onChat && (
                    <Button size="sm" variant="outline" onClick={onChat} className="text-xs border-amber-300 text-amber-700 hover:bg-amber-50 px-2 sm:px-3">
                        <MessageSquare className="h-3.5 w-3.5 sm:mr-1" />
                        <span className="hidden sm:inline">Chat</span>
                    </Button>
                )}
                {connection.status === 'connected' && onDisconnect && (
                    <Button size="sm" variant="outline" onClick={onDisconnect} className="text-xs border-gray-300 text-gray-600 hover:bg-gray-50 px-2 sm:px-3">
                        <UserMinus className="h-3.5 w-3.5 sm:mr-1" />
                        <span className="hidden sm:inline">Disconnect</span>
                    </Button>
                )}
                {connection.status === 'connected' && onBlock && (
                    <Button size="sm" variant="ghost" onClick={onBlock} className="text-xs text-gray-400 hover:text-red-600 hover:bg-red-50 px-2">
                        <Ban className="h-3.5 w-3.5" />
                    </Button>
                )}
            </div>
        </div>
    );
}
