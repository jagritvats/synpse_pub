'use client';

import { IArtifact, ArtifactSource } from '@/lib/artifact-api';
import { getImageUrl } from '@/types/types';
import { Pin, User, Bot, Mic } from 'lucide-react';
import { useRouter } from 'next/navigation';

const TYPE_COLORS: Record<string, string> = {
    journal_entry: 'bg-amber-100 text-amber-800',
    reflection: 'bg-purple-100 text-purple-800',
    note: 'bg-blue-100 text-blue-800',
    code_snippet: 'bg-green-100 text-green-800',
    document: 'bg-gray-100 text-gray-800',
    voice_note: 'bg-rose-100 text-rose-800',
};

const TYPE_LABELS: Record<string, string> = {
    journal_entry: 'Journal',
    reflection: 'Reflection',
    note: 'Note',
    code_snippet: 'Code',
    document: 'Document',
    voice_note: 'Voice',
};

function timeAgo(date: Date | string): string {
    const now = new Date();
    const d = new Date(date);
    const diffMs = now.getTime() - d.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return 'just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7) return `${diffDays}d ago`;
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

interface ArtifactCardProps {
    artifact: IArtifact;
    onPin?: (id: string) => void;
    onDelete?: (id: string) => void;
}

export default function ArtifactCard({ artifact, onPin, onDelete }: ArtifactCardProps) {
    const router = useRouter();
    const isCompanion = artifact.source !== ArtifactSource.USER_MANUAL;
    const preview = (artifact.summary || artifact.content).replace(/[#*`]/g, '').slice(0, 150);

    return (
        <div
            onClick={() => router.push(`/journal/${artifact._id}`)}
            className={`bg-white rounded-lg shadow-sm border cursor-pointer hover:shadow-md transition-shadow p-4 ${isCompanion ? 'border-l-4 border-l-amber-400' : 'border-gray-200'
                }`}
        >
            {artifact.coverImage && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                    src={getImageUrl(artifact.coverImage.thumbnailUrl || artifact.coverImage.url)}
                    alt=""
                    className="w-full h-28 object-cover rounded-md mb-3"
                />
            )}
            <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                    <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${TYPE_COLORS[artifact.type] || TYPE_COLORS.document}`}>
                        {TYPE_LABELS[artifact.type] || artifact.type}
                    </span>
                    {artifact.mood && (
                        <span className="text-xs text-gray-500 italic">{artifact.mood}</span>
                    )}
                    {isCompanion ? (
                        <Bot className="h-3.5 w-3.5 text-amber-600" />
                    ) : (
                        <User className="h-3.5 w-3.5 text-gray-400" />
                    )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                    {artifact.isPinned && (
                        <Pin className="h-3.5 w-3.5 text-amber-600 fill-amber-600" />
                    )}
                    <span className="text-xs text-gray-400">{timeAgo(artifact.createdAt)}</span>
                </div>
            </div>

            <h3 className="font-medium text-gray-900 mt-2 line-clamp-1 flex items-center gap-1.5">
                {artifact.audio && <Mic className="h-3.5 w-3.5 text-rose-500 shrink-0" />}
                <span className="line-clamp-1">{artifact.title}</span>
            </h3>
            <p className="text-sm text-gray-500 mt-1 line-clamp-2">{preview}</p>

            {artifact.audio && (
                // eslint-disable-next-line jsx-a11y/media-has-caption
                <audio
                    controls
                    preload="none"
                    src={getImageUrl(artifact.audio.url)}
                    onClick={(e) => e.stopPropagation()}
                    className="w-full mt-3 h-9"
                />
            )}

            {artifact.tags.length > 0 && (
                <div className="flex gap-1 mt-2 flex-wrap">
                    {artifact.tags.slice(0, 3).map(tag => (
                        <span key={tag} className="text-xs bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded">
                            {tag}
                        </span>
                    ))}
                    {artifact.tags.length > 3 && (
                        <span className="text-xs text-gray-400">+{artifact.tags.length - 3}</span>
                    )}
                </div>
            )}
        </div>
    );
}
