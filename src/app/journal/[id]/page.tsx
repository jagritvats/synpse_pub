'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Edit2, Pin, Trash2, Bot, User, Download, Printer, Wand2, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { IArtifact, ArtifactType, ArtifactSource, ArtifactCoverImage, fetchArtifact, updateArtifact, deleteArtifact, toggleArtifactPin, addArtifactReply, fetchJournalImageUploadEnabled, rewriteArtifact } from '@/lib/artifact-api';
import { apiClient } from '@/lib/api-client';
import { JournalPov } from '@/types/shared';
import { downloadArtifactsMarkdown, printArtifact } from '@/lib/journal-export';
import { getImageUrl } from '@/types/types';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import ArtifactEditor from '../components/artifact-editor';

const REWRITE_POVS: { value: JournalPov; label: string }[] = [
    { value: 'first_person_companion', label: "Companion's voice" },
    { value: 'second_person', label: 'To you' },
    { value: 'third_person', label: 'Narrated' },
    { value: 'letter', label: 'As a letter' },
    { value: 'dialogue', label: 'As a dialogue' },
];

const TYPE_LABELS: Record<string, string> = {
    journal_entry: 'Journal Entry',
    reflection: 'Reflection',
    note: 'Note',
    code_snippet: 'Code Snippet',
    document: 'Document',
    voice_note: 'Voice Note',
};

export default function ArtifactDetailPage() {
    const params = useParams();
    const router = useRouter();
    const searchParams = useSearchParams();
    const [artifact, setArtifact] = useState<IArtifact | null>(null);
    const [loading, setLoading] = useState(true);
    const [editing, setEditing] = useState(false);
    const [saving, setSaving] = useState(false);
    const [replyText, setReplyText] = useState('');
    const [replying, setReplying] = useState(false);
    const [imageUploadEnabled, setImageUploadEnabled] = useState(false);
    const [rewriting, setRewriting] = useState(false);

    useEffect(() => {
        fetchJournalImageUploadEnabled().then(setImageUploadEnabled).catch(() => {});
    }, []);

    // Win-back click attribution: if arrived via ?wb=<trackingToken>, ping the
    // analytics endpoint once. Channel is inferred from the document referrer
    // (web push lands here from the SW with no referrer; in-app links pass it).
    useEffect(() => {
        const trackingToken = searchParams?.get('wb');
        if (!trackingToken) return;
        const ref = typeof document !== 'undefined' ? document.referrer : '';
        const channel = !ref ? 'webPush' : 'unknown';
        apiClient('/notifications/winback/click', {
            method: 'POST',
            body: { trackingToken, channel },
        }).catch(() => {});
    }, [searchParams]);

    const handleRewrite = async (pov: JournalPov) => {
        if (!artifact) return;
        setRewriting(true);
        try {
            const updated = await rewriteArtifact(artifact._id, { pov });
            setArtifact(updated);
            toast.success('Rewritten');
        } catch {
            toast.error('Could not rewrite this entry');
        } finally {
            setRewriting(false);
        }
    };

    const handleReply = async () => {
        if (!artifact || !replyText.trim()) return;
        setReplying(true);
        try {
            const updated = await addArtifactReply(artifact._id, replyText.trim());
            setArtifact(updated);
            setReplyText('');
        } catch (error) {
            console.error('Failed to add reply:', error);
        } finally {
            setReplying(false);
        }
    };

    useEffect(() => {
        if (!params.id) return;
        setLoading(true);
        fetchArtifact(params.id as string)
            .then(setArtifact)
            .catch(() => setArtifact(null))
            .finally(() => setLoading(false));
    }, [params.id]);

    const handleSave = async (data: { title: string; content: string; type: ArtifactType; tags: string[]; coverImage?: ArtifactCoverImage }) => {
        if (!artifact) return;
        setSaving(true);
        try {
            const updated = await updateArtifact(artifact._id, data);
            setArtifact(updated);
            setEditing(false);
        } catch (error) {
            console.error('Failed to update artifact:', error);
        } finally {
            setSaving(false);
        }
    };

    const handlePin = async () => {
        if (!artifact) return;
        try {
            const updated = await toggleArtifactPin(artifact._id);
            setArtifact(updated);
        } catch (error) {
            console.error('Failed to toggle pin:', error);
        }
    };

    const handleDelete = async () => {
        if (!artifact || !confirm('Delete this entry?')) return;
        try {
            await deleteArtifact(artifact._id);
            router.push('/journal');
        } catch (error) {
            console.error('Failed to delete artifact:', error);
        }
    };

    if (loading) {
        return (
            <div className="animate-pulse space-y-4">
                <div className="h-6 bg-gray-200 rounded w-1/3" />
                <div className="h-8 bg-gray-200 rounded w-2/3" />
                <div className="h-40 bg-gray-100 rounded" />
            </div>
        );
    }

    if (!artifact) {
        return (
            <div className="text-center py-16">
                <p className="text-gray-500">Entry not found</p>
                <button onClick={() => router.push('/journal')} className="mt-4 text-amber-600 hover:text-amber-700 text-sm">
                    Back to Journal
                </button>
            </div>
        );
    }

    if (editing) {
        return (
            <div className="space-y-4">
                <button onClick={() => setEditing(false)} className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700">
                    <ArrowLeft className="h-4 w-4" /> Cancel editing
                </button>
                <ArtifactEditor
                    initialData={{ title: artifact.title, content: artifact.content, type: artifact.type, tags: artifact.tags, coverImage: artifact.coverImage }}
                    onSave={handleSave}
                    onCancel={() => setEditing(false)}
                    saving={saving}
                    imageUploadEnabled={imageUploadEnabled}
                />
            </div>
        );
    }

    const isCompanion = artifact.source !== ArtifactSource.USER_MANUAL;
    const date = new Date(artifact.createdAt).toLocaleDateString('en-US', {
        weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    });

    return (
        <div className="space-y-6">
            {/* Top bar */}
            <div className="flex items-center justify-between">
                <button onClick={() => router.push('/journal')} className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700">
                    <ArrowLeft className="h-4 w-4" /> Journal
                </button>
                <div className="flex items-center gap-2">
                    <button onClick={() => printArtifact(artifact)} className="p-2 text-gray-400 hover:text-gray-700 rounded-md hover:bg-gray-50" title="Print / Save as PDF">
                        <Printer className="h-4 w-4" />
                    </button>
                    <button onClick={() => downloadArtifactsMarkdown([artifact], `${artifact.title.slice(0, 40) || 'entry'}.md`)} className="p-2 text-gray-400 hover:text-gray-700 rounded-md hover:bg-gray-50" title="Export Markdown">
                        <Download className="h-4 w-4" />
                    </button>
                    {isCompanion && (
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <button disabled={rewriting} className="p-2 text-gray-400 hover:text-amber-600 rounded-md hover:bg-gray-50 disabled:opacity-50" title="Rewrite in another voice">
                                    {rewriting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
                                </button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                                <DropdownMenuLabel className="text-xs text-gray-500">Rewrite in…</DropdownMenuLabel>
                                {REWRITE_POVS.map(o => (
                                    <DropdownMenuItem key={o.value} onClick={() => handleRewrite(o.value)}>
                                        {o.label}
                                    </DropdownMenuItem>
                                ))}
                            </DropdownMenuContent>
                        </DropdownMenu>
                    )}
                    <button onClick={handlePin} className="p-2 text-gray-400 hover:text-amber-600 rounded-md hover:bg-gray-50" title={artifact.isPinned ? 'Unpin' : 'Pin'}>
                        <Pin className={`h-4 w-4 ${artifact.isPinned ? 'text-amber-600 fill-amber-600' : ''}`} />
                    </button>
                    <button onClick={() => setEditing(true)} className="p-2 text-gray-400 hover:text-gray-700 rounded-md hover:bg-gray-50" title="Edit">
                        <Edit2 className="h-4 w-4" />
                    </button>
                    <button onClick={handleDelete} className="p-2 text-gray-400 hover:text-red-600 rounded-md hover:bg-gray-50" title="Delete">
                        <Trash2 className="h-4 w-4" />
                    </button>
                </div>
            </div>

            {/* Article */}
            <article className={`bg-white rounded-lg border shadow-sm p-6 ${isCompanion ? 'border-l-4 border-l-amber-400' : 'border-gray-200'}`}>
                {/* Cover image */}
                {artifact.coverImage && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={getImageUrl(artifact.coverImage.url)} alt="" className="w-full max-h-72 object-cover rounded-lg mb-5" />
                )}
                {/* Voice note audio */}
                {artifact.audio && (
                    // eslint-disable-next-line jsx-a11y/media-has-caption
                    <audio controls preload="none" src={getImageUrl(artifact.audio.url)} className="w-full mb-5" />
                )}
                {/* Meta */}
                <div className="flex items-center gap-2 text-sm text-gray-500 mb-3">
                    <span className="bg-gray-100 px-2 py-0.5 rounded text-xs font-medium">
                        {TYPE_LABELS[artifact.type] || artifact.type}
                    </span>
                    {isCompanion ? (
                        <span className="inline-flex items-center gap-1 text-amber-600">
                            <Bot className="h-3.5 w-3.5" /> Companion reflection
                        </span>
                    ) : (
                        <span className="inline-flex items-center gap-1">
                            <User className="h-3.5 w-3.5" /> Your entry
                        </span>
                    )}
                    {artifact.mood && <span className="italic">{artifact.mood}</span>}
                </div>

                <h1 className="text-2xl font-semibold text-gray-900 mb-2">{artifact.title}</h1>
                <p className="text-sm text-gray-400 mb-6">{date}</p>

                {/* Content */}
                <div className={`prose prose-gray max-w-none ${artifact.type === 'code_snippet' ? 'font-mono text-sm bg-gray-50 p-4 rounded-lg overflow-x-auto whitespace-pre-wrap' : ''}`}>
                    {artifact.content.split('\n').map((line, i) => (
                        <p key={i} className={line.trim() === '' ? 'h-4' : ''}>{line}</p>
                    ))}
                </div>

                {/* Tags */}
                {artifact.tags.length > 0 && (
                    <div className="flex gap-1.5 mt-6 pt-4 border-t border-gray-100 flex-wrap">
                        {artifact.tags.map(tag => (
                            <span key={tag} className="text-xs bg-gray-100 text-gray-600 px-2 py-1 rounded">
                                {tag}
                            </span>
                        ))}
                    </div>
                )}
            </article>

            {/* Conversation — co-written replies / your turn */}
            {((artifact.replies?.length ?? 0) > 0 || isCompanion) && (
                <div className="space-y-3">
                    {artifact.replies && artifact.replies.length > 0 && (
                        <div className="space-y-2">
                            {artifact.replies.map((r, i) => (
                                <div
                                    key={i}
                                    className={`rounded-lg p-3 text-sm ${r.author === 'user' ? 'bg-amber-50 border border-amber-100' : 'bg-gray-50 border border-gray-100'}`}
                                >
                                    <p className="text-xs text-gray-400 mb-1">{r.author === 'user' ? 'You' : 'Companion'}</p>
                                    <p className="text-gray-700 whitespace-pre-wrap">{r.content}</p>
                                </div>
                            ))}
                        </div>
                    )}
                    {isCompanion && (
                        <div className="flex gap-2 items-end">
                            <textarea
                                value={replyText}
                                onChange={(e) => setReplyText(e.target.value)}
                                placeholder="Your turn… (optional)"
                                rows={2}
                                className="flex-1 text-sm border border-input bg-background text-foreground placeholder:text-muted-foreground rounded-lg p-2 focus:outline-none focus:ring-1 focus:ring-ring resize-y"
                            />
                            <button
                                onClick={handleReply}
                                disabled={!replyText.trim() || replying}
                                className="px-3 py-2 text-sm bg-amber-600 text-white rounded-lg hover:bg-amber-700 disabled:opacity-50"
                            >
                                {replying ? '…' : 'Add'}
                            </button>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
