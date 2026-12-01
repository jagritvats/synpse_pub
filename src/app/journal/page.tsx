'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Sparkles, Wand2, Download, Clock, X, Mic, AudioLines } from 'lucide-react';
import { toast } from 'sonner';
import { IArtifact, ArtifactType, ArtifactCoverImage, fetchArtifacts, createArtifact, toggleArtifactPin, deleteArtifact, generateStandaloneArtifact, fetchGuidedPrompts, fetchJournalImageUploadEnabled, fetchArtifactMoods, searchArtifacts, fetchOnThisDay, composeJournalFromVoiceNotes, fetchTranscribedVoiceCount } from '@/lib/artifact-api';
import { downloadArtifactsMarkdown } from '@/lib/journal-export';
import { useAuth } from '@/context/auth-context';
import ArtifactCard from './components/artifact-card';
import ArtifactFilters from './components/artifact-filters';
import ArtifactEditor from './components/artifact-editor';
import VoiceRecorder from './components/voice-recorder';

function dateLabel(d: Date | string): string {
    const date = new Date(d);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const that = new Date(date); that.setHours(0, 0, 0, 0);
    const diffDays = Math.round((today.getTime() - that.getTime()) / 86400000);
    if (diffDays <= 0) return 'Today';
    if (diffDays === 1) return 'Yesterday';
    if (diffDays < 7) return date.toLocaleDateString('en-US', { weekday: 'long' });
    const sameYear = today.getFullYear() === date.getFullYear();
    return date.toLocaleDateString('en-US', sameYear ? { month: 'long', day: 'numeric' } : { month: 'long', day: 'numeric', year: 'numeric' });
}

function groupArtifacts(items: IArtifact[]): { label: string; items: IArtifact[] }[] {
    const pinned = items.filter(a => a.isPinned);
    const rest = items.filter(a => !a.isPinned);
    const groups: { label: string; items: IArtifact[] }[] = [];
    if (pinned.length) groups.push({ label: 'Pinned', items: pinned });
    let current: { label: string; items: IArtifact[] } | null = null;
    for (const a of rest) {
        const label = dateLabel(a.createdAt);
        if (!current || current.label !== label) {
            current = { label, items: [] };
            groups.push(current);
        }
        current.items.push(a);
    }
    return groups;
}

export default function JournalPage() {
    const router = useRouter();
    const { user } = useAuth();
    const voiceNotesEnabled = user?.role === 'admin' || user?.planFeatures?.voiceNotes === true;
    const [artifacts, setArtifacts] = useState<IArtifact[]>([]);
    const [lookBack, setLookBack] = useState<IArtifact[]>([]);
    const [showLookBack, setShowLookBack] = useState(true);
    const [total, setTotal] = useState(0);
    const [loading, setLoading] = useState(true);
    const [selectedType, setSelectedType] = useState('');
    const [selectedMood, setSelectedMood] = useState('');
    const [moods, setMoods] = useState<string[]>([]);
    const [searchQuery, setSearchQuery] = useState('');
    const [showCreate, setShowCreate] = useState(false);
    const [saving, setSaving] = useState(false);
    const [offset, setOffset] = useState(0);
    const [isLoadingMore, setIsLoadingMore] = useState(false);
    const [editorInitial, setEditorInitial] = useState<{ title?: string; content?: string } | undefined>(undefined);
    const [generating, setGenerating] = useState(false);
    const [prompts, setPrompts] = useState<string[]>([]);
    const [loadingPrompts, setLoadingPrompts] = useState(false);
    const [imageUploadEnabled, setImageUploadEnabled] = useState(false);
    const [showRecorder, setShowRecorder] = useState(false);
    const [composing, setComposing] = useState(false);
    // Number of recent transcribed voice notes — gates the Compose button so
    // it only appears when the action would actually have something to compose
    // from. `null` while the first fetch is in flight: hide rather than flicker.
    const [transcribedVoiceCount, setTranscribedVoiceCount] = useState<number | null>(null);

    const refreshTranscribedVoiceCount = useCallback(() => {
        if (!voiceNotesEnabled) return;
        fetchTranscribedVoiceCount(24).then(setTranscribedVoiceCount).catch(() => {});
    }, [voiceNotesEnabled]);

    useEffect(() => {
        fetchJournalImageUploadEnabled().then(setImageUploadEnabled).catch(() => {});
        fetchArtifactMoods().then(setMoods).catch(() => {});
        fetchOnThisDay().then(setLookBack).catch(() => {});
        refreshTranscribedVoiceCount();
    }, [refreshTranscribedVoiceCount]);

    const loadArtifacts = useCallback(async () => {
        setLoading(true);
        try {
            if (searchQuery.trim()) {
                // Semantic search — find by meaning, not just keywords.
                const found = await searchArtifacts(searchQuery.trim());
                setArtifacts(found);
                setTotal(found.length);
                setOffset(found.length);
            } else {
                const params: Record<string, any> = { limit: 20 };
                if (selectedType) params.type = selectedType as ArtifactType;
                if (selectedMood) params.mood = selectedMood;
                const result = await fetchArtifacts(params);
                setArtifacts(result.artifacts);
                setTotal(result.total);
                setOffset(result.artifacts.length);
            }
        } catch (error) {
            console.error('Failed to load artifacts:', error);
        } finally {
            setLoading(false);
        }
    }, [selectedType, selectedMood, searchQuery]);

    const isSearching = searchQuery.trim().length > 0;

    useEffect(() => {
        loadArtifacts();
    }, [loadArtifacts]);

    const handleCreate = async (data: { title: string; content: string; type: ArtifactType; tags: string[]; coverImage?: ArtifactCoverImage }) => {
        setSaving(true);
        try {
            await createArtifact(data);
            setShowCreate(false);
            setEditorInitial(undefined);
            loadArtifacts();
        } catch (error) {
            console.error('Failed to create artifact:', error);
        } finally {
            setSaving(false);
        }
    };

    const handleGenerate = async () => {
        setGenerating(true);
        try {
            await generateStandaloneArtifact();
            toast.success('Your companion wrote an entry');
            loadArtifacts();
        } catch (error: any) {
            const msg = error?.message?.includes('recent activity')
                ? 'Not enough recent activity to write an entry yet — chat a little first.'
                : 'Could not generate an entry right now.';
            toast.error(msg);
        } finally {
            setGenerating(false);
        }
    };

    const handleComposeFromVoice = async () => {
        setComposing(true);
        try {
            await composeJournalFromVoiceNotes({ sinceHours: 24 });
            toast.success('Composed an entry from your recent voice notes');
            loadArtifacts();
            refreshTranscribedVoiceCount();
        } catch (error: any) {
            const msg = error?.message?.includes('voice notes')
                ? 'No transcribed voice notes yet — record a few first.'
                : 'Could not compose an entry right now.';
            toast.error(msg);
        } finally {
            setComposing(false);
        }
    };

    const handleTogglePrompts = async () => {
        if (prompts.length > 0) {
            setPrompts([]);
            return;
        }
        setLoadingPrompts(true);
        try {
            const result = await fetchGuidedPrompts();
            setPrompts(result);
        } catch (error) {
            console.error('Failed to load prompts:', error);
            toast.error('Could not load prompts');
        } finally {
            setLoadingPrompts(false);
        }
    };

    const handleUsePrompt = (prompt: string) => {
        setEditorInitial({ title: prompt, content: '' });
        setShowCreate(true);
        setPrompts([]);
    };

    const handleExport = () => {
        if (artifacts.length === 0) {
            toast.error('Nothing to export yet');
            return;
        }
        downloadArtifactsMarkdown(artifacts);
        toast.success(`Exported ${artifacts.length} ${artifacts.length === 1 ? 'entry' : 'entries'}`);
    };

    const handlePin = async (id: string) => {
        try {
            await toggleArtifactPin(id);
            loadArtifacts();
        } catch (error) {
            console.error('Failed to toggle pin:', error);
        }
    };

    const handleDelete = async (id: string) => {
        try {
            await deleteArtifact(id);
            loadArtifacts();
        } catch (error) {
            console.error('Failed to delete artifact:', error);
        }
    };

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex items-center justify-between flex-wrap gap-3">
                <div>
                    <h1 className="text-2xl font-semibold text-gray-900">Journal</h1>
                    <p className="text-sm text-gray-500 mt-1">
                        {total} {total === 1 ? 'entry' : 'entries'}
                    </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                    <button
                        onClick={handleTogglePrompts}
                        disabled={loadingPrompts}
                        className="inline-flex items-center gap-1.5 px-3 py-2 border border-amber-200 text-amber-700 text-sm font-medium rounded-lg hover:bg-amber-50 transition-colors disabled:opacity-50"
                    >
                        <Sparkles className="h-4 w-4" />
                        {loadingPrompts ? 'Thinking…' : 'Prompts'}
                    </button>
                    <button
                        onClick={handleGenerate}
                        disabled={generating}
                        className="inline-flex items-center gap-1.5 px-3 py-2 border border-amber-200 text-amber-700 text-sm font-medium rounded-lg hover:bg-amber-50 transition-colors disabled:opacity-50"
                    >
                        <Wand2 className="h-4 w-4" />
                        {generating ? 'Writing…' : 'Generate'}
                    </button>
                    <button
                        onClick={handleExport}
                        className="inline-flex items-center gap-1.5 px-3 py-2 border border-gray-200 text-gray-600 text-sm font-medium rounded-lg hover:bg-gray-50 transition-colors"
                    >
                        <Download className="h-4 w-4" />
                        Export
                    </button>
                    {voiceNotesEnabled && transcribedVoiceCount !== null && transcribedVoiceCount > 2 && (
                        <button
                            onClick={handleComposeFromVoice}
                            disabled={composing}
                            className="inline-flex items-center gap-1.5 px-3 py-2 border border-amber-200 text-amber-700 text-sm font-medium rounded-lg hover:bg-amber-50 transition-colors disabled:opacity-50"
                            title="Weave your recent voice notes into one written entry"
                        >
                            <AudioLines className="h-4 w-4" />
                            {composing ? 'Composing…' : 'Compose'}
                        </button>
                    )}
                    {voiceNotesEnabled && (
                        <button
                            onClick={() => setShowRecorder(v => !v)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 border border-amber-200 text-amber-700 text-sm font-medium rounded-lg hover:bg-amber-50 transition-colors"
                        >
                            <Mic className="h-4 w-4" />
                            Record
                        </button>
                    )}
                    <button
                        onClick={() => { setEditorInitial(undefined); setShowCreate(!showCreate); }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-600 text-white text-sm font-medium rounded-lg hover:bg-amber-700 transition-colors"
                    >
                        <Plus className="h-4 w-4" />
                        New Entry
                    </button>
                </div>
            </div>

            {/* Guided prompts */}
            {prompts.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-4 space-y-2">
                    <p className="text-xs font-medium text-amber-800 uppercase tracking-wide">Prompts to write on</p>
                    {prompts.map((p, i) => (
                        <button
                            key={i}
                            onClick={() => handleUsePrompt(p)}
                            className="block w-full text-left text-sm text-gray-700 hover:text-amber-900 hover:bg-amber-100/60 rounded-md px-3 py-2 transition-colors"
                        >
                            {p}
                        </button>
                    ))}
                </div>
            )}

            {/* Create form */}
            {showCreate && (
                <ArtifactEditor
                    initialData={editorInitial}
                    onSave={handleCreate}
                    onCancel={() => { setShowCreate(false); setEditorInitial(undefined); }}
                    saving={saving}
                    imageUploadEnabled={imageUploadEnabled}
                />
            )}

            {/* Voice recorder */}
            {showRecorder && (
                <VoiceRecorder
                    onSaved={() => { loadArtifacts(); refreshTranscribedVoiceCount(); }}
                    onClose={() => setShowRecorder(false)}
                />
            )}

            {/* Looking back — gentle resurfacing of older entries */}
            {!isSearching && showLookBack && lookBack.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-4">
                    <div className="flex items-center justify-between mb-2">
                        <p className="text-xs font-medium text-amber-800 uppercase tracking-wide flex items-center gap-1.5">
                            <Clock className="h-3.5 w-3.5" /> Looking back
                        </p>
                        <button onClick={() => setShowLookBack(false)} className="text-gray-400 hover:text-gray-600">
                            <X className="h-3.5 w-3.5" />
                        </button>
                    </div>
                    <div className="space-y-1">
                        {lookBack.map(a => (
                            <button
                                key={a._id}
                                onClick={() => router.push(`/journal/${a._id}`)}
                                className="block w-full text-left text-sm text-gray-700 hover:text-amber-900 hover:bg-amber-100/50 rounded-md px-2 py-1.5 transition-colors line-clamp-1"
                            >
                                <span className="text-gray-400">{dateLabel(a.createdAt)} · </span>{a.title}
                            </button>
                        ))}
                    </div>
                </div>
            )}

            {/* Filters */}
            <ArtifactFilters
                selectedType={selectedType}
                searchQuery={searchQuery}
                onTypeChange={setSelectedType}
                onSearchChange={setSearchQuery}
                moods={moods}
                selectedMood={selectedMood}
                onMoodChange={setSelectedMood}
            />

            {/* Artifact list */}
            {loading ? (
                <div className="space-y-3">
                    {[1, 2, 3].map(i => (
                        <div key={i} className="bg-white rounded-lg border border-gray-200 p-4 animate-pulse">
                            <div className="h-4 bg-gray-200 rounded w-1/4 mb-3" />
                            <div className="h-5 bg-gray-200 rounded w-3/4 mb-2" />
                            <div className="h-4 bg-gray-100 rounded w-full" />
                        </div>
                    ))}
                </div>
            ) : artifacts.length === 0 ? (
                <div className="text-center py-16">
                    {(!selectedType && !selectedMood && !searchQuery.trim()) ? (
                        <>
                            <p className="text-gray-700 text-lg">Your journal is a quiet place to begin.</p>
                            <p className="text-gray-400 text-sm mt-1">
                                Write your first entry, or let your companion reflect on your recent days.
                            </p>
                            <div className="mt-5 flex items-center justify-center gap-2 flex-wrap">
                                <button
                                    onClick={handleGenerate}
                                    disabled={generating}
                                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-600 text-white text-sm font-medium rounded-lg hover:bg-amber-700 transition-colors disabled:opacity-50"
                                >
                                    <Wand2 className="h-4 w-4" />
                                    {generating ? 'Writing…' : 'Ask your companion to write one'}
                                </button>
                                <button
                                    onClick={() => { setEditorInitial(undefined); setShowCreate(true); }}
                                    className="inline-flex items-center gap-1.5 px-4 py-2 border border-amber-200 text-amber-800 text-sm font-medium rounded-lg hover:bg-amber-50 transition-colors"
                                >
                                    <Plus className="h-4 w-4" />
                                    Write your first entry
                                </button>
                            </div>
                        </>
                    ) : (
                        <>
                            <p className="text-gray-500 text-lg">Nothing matches yet</p>
                            <p className="text-gray-400 text-sm mt-1">Try clearing the filters or search.</p>
                        </>
                    )}
                </div>
            ) : isSearching ? (
                <div className="space-y-3">
                    {artifacts.map(artifact => (
                        <ArtifactCard
                            key={artifact._id}
                            artifact={artifact}
                            onPin={handlePin}
                            onDelete={handleDelete}
                        />
                    ))}
                </div>
            ) : (
                <div className="space-y-6">
                    {groupArtifacts(artifacts).map(group => (
                        <div key={group.label} className="space-y-3">
                            <h2 className="text-xs font-medium uppercase tracking-wide text-gray-400">{group.label}</h2>
                            {group.items.map(artifact => (
                                <ArtifactCard
                                    key={artifact._id}
                                    artifact={artifact}
                                    onPin={handlePin}
                                    onDelete={handleDelete}
                                />
                            ))}
                        </div>
                    ))}
                    {artifacts.length < total && (
                        <button
                            disabled={isLoadingMore}
                            onClick={async () => {
                                setIsLoadingMore(true);
                                try {
                                    const result = await fetchArtifacts({
                                        type: selectedType as ArtifactType || undefined,
                                        mood: selectedMood || undefined,
                                        limit: 20,
                                        offset,
                                    });
                                    setArtifacts(prev => [...prev, ...result.artifacts]);
                                    setOffset(prev => prev + result.artifacts.length);
                                } catch (error) {
                                    console.error('Failed to load more artifacts:', error);
                                } finally {
                                    setIsLoadingMore(false);
                                }
                            }}
                            className="w-full py-2 text-sm text-amber-600 hover:text-amber-700 font-medium disabled:opacity-50"
                        >
                            {isLoadingMore ? 'Loading...' : `Load more (${total - artifacts.length} remaining)`}
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}
