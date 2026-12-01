'use client';

import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Sparkles, Eye, ThumbsUp, ThumbsDown, Trash2, CheckCircle } from 'lucide-react';
import {
    markSuggestionSeen,
    markSuggestionActedOn,
    recordSuggestionFeedback,
    deleteSuggestion,
    type SerendipitySuggestion,
} from '@/lib/social-api';
import { toast } from 'sonner';

interface SuggestionCardProps {
    suggestion: SerendipitySuggestion;
    onUpdate?: () => void;
}

const TYPE_STYLES: Record<string, { bg: string; text: string }> = {
    'memory-recall': { bg: 'bg-purple-100', text: 'text-purple-700' },
    'cross-context': { bg: 'bg-blue-100', text: 'text-blue-700' },
    'social-connection': { bg: 'bg-green-100', text: 'text-green-700' },
    'topic-exploration': { bg: 'bg-amber-100', text: 'text-amber-700' },
    'creative-prompt': { bg: 'bg-pink-100', text: 'text-pink-700' },
};

export function SuggestionCard({ suggestion, onUpdate }: SuggestionCardProps) {
    const [processingAction, setProcessingAction] = useState<string | null>(null);

    const style = TYPE_STYLES[suggestion.type] || { bg: 'bg-gray-100', text: 'text-gray-700' };
    const relevancePct = Math.round(suggestion.relevanceScore * 100);

    const handleAction = async (action: string, fn: () => Promise<unknown>) => {
        setProcessingAction(action);
        try {
            await fn();
            onUpdate?.();
        } catch {
            toast.error(`Failed to ${action}.`);
        } finally {
            setProcessingAction(null);
        }
    };

    return (
        <div className={`rounded-xl border bg-white p-5 transition-all duration-200 hover:shadow-md ${suggestion.seen ? 'border-gray-200' : 'border-amber-300 shadow-sm'}`}>
            {/* Header */}
            <div className="flex items-start justify-between gap-3 mb-3">
                <div className="flex items-center gap-2 flex-wrap">
                    <Sparkles className="h-4 w-4 text-amber-500 shrink-0" />
                    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider ${style.bg} ${style.text}`}>
                        {suggestion.type.replace(/-/g, ' ')}
                    </span>
                    <span className="text-xs text-gray-400">
                        Relevance: <strong className="text-gray-600">{relevancePct}%</strong>
                    </span>
                    {suggestion.actedOn && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-green-600 font-medium">
                            <CheckCircle className="h-3 w-3" /> Acted on
                        </span>
                    )}
                </div>
                <span className="text-[10px] text-gray-400 whitespace-nowrap">
                    {new Date(suggestion.createdAt).toLocaleDateString()}
                </span>
            </div>

            {/* Content */}
            <p className="text-sm text-gray-800 leading-relaxed">{suggestion.content}</p>

            {/* Reasoning */}
            {suggestion.reasoning && (
                <p className="text-xs text-gray-500 mt-2 italic">💡 {suggestion.reasoning}</p>
            )}

            {/* Actions */}
            <div className="flex items-center flex-wrap gap-2 mt-4 pt-3 border-t border-gray-100">
                {!suggestion.seen && (
                    <Button
                        size="sm" variant="ghost"
                        className="text-xs text-gray-500 hover:text-gray-700"
                        disabled={processingAction !== null}
                        onClick={() => handleAction('mark seen', () => markSuggestionSeen(suggestion.id))}
                    >
                        <Eye className="h-3.5 w-3.5 mr-1" /> Mark Seen
                    </Button>
                )}
                {!suggestion.actedOn && (
                    <Button
                        size="sm" variant="ghost"
                        className="text-xs text-amber-600 hover:text-amber-700"
                        disabled={processingAction !== null}
                        onClick={() => handleAction('mark acted on', () => markSuggestionActedOn(suggestion.id))}
                    >
                        <CheckCircle className="h-3.5 w-3.5 mr-1" /> Acted On
                    </Button>
                )}
                <Button
                    size="sm" variant="ghost"
                    className="text-xs text-green-600 hover:text-green-700"
                    disabled={processingAction !== null}
                    onClick={() => handleAction('submit feedback', () => recordSuggestionFeedback(suggestion.id, { rating: 5, actedOn: true }))}
                >
                    <ThumbsUp className="h-3.5 w-3.5 mr-1" /> Helpful
                </Button>
                <Button
                    size="sm" variant="ghost"
                    className="text-xs text-red-500 hover:text-red-600"
                    disabled={processingAction !== null}
                    onClick={() => handleAction('submit feedback', () => recordSuggestionFeedback(suggestion.id, { rating: 1, actedOn: false }))}
                >
                    <ThumbsDown className="h-3.5 w-3.5" />
                </Button>
                <div className="flex-1" />
                <Button
                    size="sm" variant="ghost"
                    className="text-xs text-gray-400 hover:text-red-500"
                    disabled={processingAction !== null}
                    onClick={() => handleAction('delete', () => deleteSuggestion(suggestion.id))}
                >
                    <Trash2 className="h-3.5 w-3.5" />
                </Button>
            </div>
        </div>
    );
}
