'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
    Plus, Trash2, Play, ChevronDown, ChevronUp,
    Swords, Brain, Gamepad2, Sparkles, Clock, MessageSquare, BarChart3, X
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
    Card, CardContent, CardDescription, CardHeader, CardTitle,
} from '@/components/ui/card';
import {
    Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';

import {
    ActivityTemplate, ActivityType, IActivity,
    getTemplates, saveTemplate, deleteTemplate,
    fetchActivities, endActivity, templateToCommand, formatDuration,
} from '@/lib/activity-api';

// ─── Shared native select style ───────────────────────────────────────────────

const selectCls =
    'w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-amber-500 focus:ring-1 focus:ring-amber-500 outline-none';

// ─── Type icons & labels ───────────────────────────────────────────────────────

const TYPE_META: Record<ActivityType, { label: string; Icon: React.FC<any>; color: string; bg: string }> = {
    roleplay: { label: 'Roleplay', Icon: Swords, color: 'text-purple-700', bg: 'bg-purple-100' },
    game: { label: 'Game', Icon: Gamepad2, color: 'text-blue-700', bg: 'bg-blue-100' },
    brainstorm: { label: 'Brainstorm', Icon: Brain, color: 'text-green-700', bg: 'bg-green-100' },
    custom: { label: 'Custom', Icon: Sparkles, color: 'text-amber-700', bg: 'bg-amber-100' },
    normal: { label: 'Normal', Icon: MessageSquare, color: 'text-gray-700', bg: 'bg-gray-100' },
};

function TypeBadge({ type }: { type: ActivityType }) {
    const meta = TYPE_META[type] ?? TYPE_META.normal;
    return (
        <span className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full ${meta.bg} ${meta.color}`}>
            <meta.Icon className="h-3 w-3" />
            {meta.label}
        </span>
    );
}

// ─── Custom fields editor (for 'custom' type) ─────────────────────────────────

interface Field { key: string; value: string }

function CustomFieldsEditor({ fields, onChange }: { fields: Field[]; onChange: (f: Field[]) => void }) {
    const add = () => onChange([...fields, { key: '', value: '' }]);
    const set = (i: number, k: keyof Field, v: string) => {
        onChange(fields.map((f, idx) => idx === i ? { ...f, [k]: v } : f));
    };
    const remove = (i: number) => onChange(fields.filter((_, idx) => idx !== i));

    return (
        <div className="space-y-2">
            {fields.map((f, i) => (
                <div key={i} className="flex items-center gap-2">
                    <Input
                        value={f.key}
                        onChange={(e) => set(i, 'key', e.target.value)}
                        placeholder="Key"
                        className="w-1/3"
                    />
                    <Input
                        value={f.value}
                        onChange={(e) => set(i, 'value', e.target.value)}
                        placeholder="Value"
                        className="flex-1"
                    />
                    <Button variant="ghost" size="icon" onClick={() => remove(i)} className="text-red-500 hover:text-red-600 h-8 w-8">
                        <X className="h-4 w-4" />
                    </Button>
                </div>
            ))}
            <Button variant="outline" size="sm" onClick={add} className="text-xs">
                <Plus className="h-3 w-3 mr-1" /> Add field
            </Button>
        </div>
    );
}

// ─── Create Template Dialog ────────────────────────────────────────────────────

const EMPTY_DRAFT = {
    type: 'roleplay' as ActivityType,
    name: '',
    description: '',
    config: {} as Record<string, string | string[] | Field[]>,
    goal: '',
};

function CreateTemplateDialog({
    open, onClose, onSave,
}: { open: boolean; onClose: () => void; onSave: (t: ActivityTemplate) => void }) {
    const [step, setStep] = useState<1 | 2 | 3>(1);
    const [draft, setDraft] = useState({ ...EMPTY_DRAFT });

    const reset = () => { setDraft({ ...EMPTY_DRAFT }); setStep(1); };
    const handleClose = () => { reset(); onClose(); };

    const handleSave = () => {
        if (!draft.name.trim()) { toast.error('Please enter a name for the template.'); return; }
        onSave({ ...draft, id: crypto.randomUUID(), createdAt: new Date().toISOString() });
        reset(); onClose();
    };

    const setConfig = (key: string, value: string | string[] | Field[]) =>
        setDraft((prev) => ({ ...prev, config: { ...prev.config, [key]: value } }));

    const cfg = draft.config as Record<string, any>;

    return (
        <Dialog open={open} onOpenChange={(o) => !o && handleClose()}>
            <DialogContent className="max-w-lg">
                <DialogHeader>
                    <DialogTitle>Create Activity Template</DialogTitle>
                    <DialogDescription>
                        Define a reusable activity context that gives the AI a rich starting point.
                    </DialogDescription>
                </DialogHeader>

                {/* Step indicator */}
                <div className="flex items-center gap-2 text-xs text-gray-500 pb-2 border-b border-gray-100">
                    {(['Basics', 'Config', 'Goal'] as const).map((label, i) => (
                        <React.Fragment key={label}>
                            <span className={`font-medium ${step === i + 1 ? 'text-amber-700' : ''}`}>
                                {i + 1}. {label}
                            </span>
                            {i < 2 && <span>›</span>}
                        </React.Fragment>
                    ))}
                </div>

                {/* ── Step 1: Basics ── */}
                {step === 1 && (
                    <div className="space-y-4 py-2">
                        <div className="space-y-2">
                            <Label htmlFor="tpl-name">Name <span className="text-red-500">*</span></Label>
                            <Input
                                id="tpl-name"
                                value={draft.name}
                                onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
                                placeholder="e.g. Medieval Fantasy Adventure"
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="tpl-type">Type</Label>
                            <select
                                id="tpl-type"
                                className={selectCls}
                                value={draft.type}
                                onChange={(e) => setDraft((p) => ({ ...p, type: e.target.value as ActivityType, config: {} }))}
                            >
                                <option value="roleplay">🗡️ Roleplay</option>
                                <option value="game">🎮 Game</option>
                                <option value="brainstorm">🧠 Brainstorm</option>
                                <option value="custom">✨ Custom</option>
                            </select>
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="tpl-desc">Description <span className="text-gray-400 font-normal text-xs">(optional)</span></Label>
                            <Input
                                id="tpl-desc"
                                value={draft.description}
                                onChange={(e) => setDraft((p) => ({ ...p, description: e.target.value }))}
                                placeholder="A short summary for yourself"
                            />
                        </div>
                    </div>
                )}

                {/* ── Step 2: Type-specific config ── */}
                {step === 2 && (
                    <div className="space-y-4 py-2">

                        {draft.type === 'roleplay' && (
                            <>
                                <div className="space-y-2">
                                    <Label htmlFor="cfg-scenario">
                                        Scenario <span className="text-gray-400 font-normal text-xs">(what&apos;s the story about?)</span>
                                    </Label>
                                    <Textarea
                                        id="cfg-scenario"
                                        rows={3}
                                        value={cfg.scenario ?? ''}
                                        onChange={(e) => setConfig('scenario', e.target.value)}
                                        placeholder="e.g. A knight sets out to recover a stolen crown from a dragon's lair"
                                    />
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div className="space-y-2">
                                        <Label htmlFor="cfg-setting">Setting</Label>
                                        <Input
                                            id="cfg-setting"
                                            value={cfg.setting ?? ''}
                                            onChange={(e) => setConfig('setting', e.target.value)}
                                            placeholder="e.g. Medieval Europe"
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <Label htmlFor="cfg-era">Era <span className="text-gray-400 font-normal text-xs">(optional)</span></Label>
                                        <Input
                                            id="cfg-era"
                                            value={cfg.era ?? ''}
                                            onChange={(e) => setConfig('era', e.target.value)}
                                            placeholder="e.g. 12th century"
                                        />
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div className="space-y-2">
                                        <Label htmlFor="cfg-userchar">Your character</Label>
                                        <Input
                                            id="cfg-userchar"
                                            value={cfg.userCharacter ?? ''}
                                            onChange={(e) => setConfig('userCharacter', e.target.value)}
                                            placeholder="e.g. Sir Roland"
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <Label htmlFor="cfg-aichar">AI character</Label>
                                        <Input
                                            id="cfg-aichar"
                                            value={cfg.aiCharacter ?? ''}
                                            onChange={(e) => setConfig('aiCharacter', e.target.value)}
                                            placeholder="e.g. The Narrator"
                                        />
                                    </div>
                                </div>
                            </>
                        )}

                        {draft.type === 'game' && (
                            <>
                                <div className="space-y-2">
                                    <Label htmlFor="cfg-gametype">Game Type</Label>
                                    <select
                                        id="cfg-gametype"
                                        className={selectCls}
                                        value={cfg.gameType ?? 'tictactoe'}
                                        onChange={(e) => setConfig('gameType', e.target.value)}
                                    >
                                        <option value="tictactoe">Tic-Tac-Toe</option>
                                        <option value="hangman">Hangman</option>
                                        <option value="wordguess">Word Guess</option>
                                        <option value="chess">Chess</option>
                                        <option value="other">Other (describe in goal)</option>
                                    </select>
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="cfg-difficulty">Difficulty</Label>
                                    <select
                                        id="cfg-difficulty"
                                        className={selectCls}
                                        value={cfg.difficulty ?? 'normal'}
                                        onChange={(e) => setConfig('difficulty', e.target.value)}
                                    >
                                        <option value="easy">Easy</option>
                                        <option value="normal">Normal</option>
                                        <option value="hard">Hard</option>
                                    </select>
                                </div>
                            </>
                        )}

                        {draft.type === 'brainstorm' && (
                            <>
                                <div className="space-y-2">
                                    <Label htmlFor="cfg-topic">Topic <span className="text-red-500 text-xs">*</span></Label>
                                    <Input
                                        id="cfg-topic"
                                        value={cfg.topic ?? ''}
                                        onChange={(e) => setConfig('topic', e.target.value)}
                                        placeholder="e.g. Product names for a productivity app"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="cfg-constraints">
                                        Constraints <span className="text-gray-400 font-normal text-xs">(comma-separated)</span>
                                    </Label>
                                    <Input
                                        id="cfg-constraints"
                                        value={cfg.constraintsRaw ?? ''}
                                        onChange={(e) => {
                                            setConfig('constraintsRaw', e.target.value);
                                            setConfig(
                                                'constraints',
                                                e.target.value.split(',').map((s: string) => s.trim()).filter(Boolean)
                                            );
                                        }}
                                        placeholder="e.g. short, memorable, one word"
                                    />
                                </div>
                            </>
                        )}

                        {draft.type === 'custom' && (
                            <div className="space-y-2">
                                <Label>Context fields</Label>
                                <p className="text-xs text-gray-500">Add any key-value pairs the AI should know at start.</p>
                                <CustomFieldsEditor
                                    fields={(cfg.fields as Field[]) ?? []}
                                    onChange={(fields) => setConfig('fields', fields)}
                                />
                            </div>
                        )}
                    </div>
                )}

                {/* ── Step 3: Goal ── */}
                {step === 3 && (
                    <div className="space-y-4 py-2">
                        <div className="space-y-2">
                            <Label htmlFor="tpl-goal">
                                Goal <span className="text-gray-400 font-normal text-xs">(optional, injected into AI context)</span>
                            </Label>
                            <Textarea
                                id="tpl-goal"
                                rows={3}
                                value={draft.goal}
                                onChange={(e) => setDraft((p) => ({ ...p, goal: e.target.value }))}
                                placeholder="e.g. Guide the user to find the lost artifact while staying in character"
                            />
                        </div>
                        <p className="text-xs text-gray-500">
                            This goal is included in the AI&apos;s system prompt when the activity starts.
                        </p>
                    </div>
                )}

                <DialogFooter className="gap-2 pt-2">
                    {step > 1 && (
                        <Button variant="outline" onClick={() => setStep((s) => (s - 1) as 1 | 2)}>
                            Back
                        </Button>
                    )}
                    <Button variant="outline" onClick={handleClose}>Cancel</Button>
                    {step < 3 ? (
                        <Button
                            onClick={() => {
                                if (step === 1 && !draft.name.trim()) { toast.error('Please enter a name first.'); return; }
                                setStep((s) => (s + 1) as 2 | 3);
                            }}
                            className="bg-amber-600 text-white hover:bg-amber-700"
                        >
                            Next
                        </Button>
                    ) : (
                        <Button onClick={handleSave} className="bg-amber-600 text-white hover:bg-amber-700">
                            Save Template
                        </Button>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

// ─── Template Card ─────────────────────────────────────────────────────────────

function getConfigSummary(template: ActivityTemplate): string | null {
    const c = template.config as Record<string, any>;
    if (template.type === 'roleplay' && c.scenario) return `"${c.scenario}"`;
    if (template.type === 'game' && c.gameType) return c.gameType;
    if (template.type === 'brainstorm' && c.topic) return `Topic: ${c.topic}`;
    return null;
}

function TemplateCard({ template, onDelete, onStart }: {
    template: ActivityTemplate;
    onDelete: () => void;
    onStart: () => void;
}) {
    const meta = TYPE_META[template.type] ?? TYPE_META.normal;
    const [expanded, setExpanded] = useState(false);
    const configSummary = getConfigSummary(template);
    const cfg = template.config as Record<string, any>;

    return (
        <div className="group rounded-lg border border-gray-200 bg-white hover:border-amber-200 hover:shadow-sm transition-all duration-150">
            <div className="flex items-start justify-between p-4">
                <div className="flex items-start gap-3 flex-1 min-w-0">
                    <div className={`p-2 rounded-md ${meta.bg} mt-0.5 shrink-0`}>
                        <meta.Icon className={`h-4 w-4 ${meta.color}`} />
                    </div>
                    <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                            <h4 className="text-sm font-semibold text-gray-800 truncate">{template.name}</h4>
                            <TypeBadge type={template.type} />
                        </div>
                        {template.description && (
                            <p className="text-xs text-gray-500 mt-0.5 line-clamp-1">{template.description}</p>
                        )}
                        {configSummary && (
                            <p className="text-xs text-gray-400 mt-0.5 italic">{configSummary}</p>
                        )}
                    </div>
                </div>

                <div className="flex items-center gap-1 ml-2 shrink-0">
                    <Button
                        variant="ghost" size="icon"
                        onClick={() => setExpanded((e) => !e)}
                        className="h-8 w-8 text-gray-400 hover:text-gray-600"
                        title="Details"
                    >
                        {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </Button>
                    <Button
                        variant="ghost" size="icon"
                        onClick={onDelete}
                        className="h-8 w-8 text-red-400 hover:text-red-600 hover:bg-red-50"
                        title="Delete"
                    >
                        <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                        size="sm" onClick={onStart}
                        className="h-8 gap-1 bg-amber-600 text-white hover:bg-amber-700 text-xs"
                    >
                        <Play className="h-3 w-3" /> Start
                    </Button>
                </div>
            </div>

            {expanded && (
                <div className="px-4 pb-4 border-t border-gray-100 pt-3 space-y-2">
                    {template.goal && (
                        <div>
                            <span className="text-xs font-medium text-gray-500">Goal: </span>
                            <span className="text-xs text-gray-700">{template.goal}</span>
                        </div>
                    )}
                    {Object.keys(cfg).length > 0 && (
                        <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                            {Object.entries(cfg)
                                .filter(([k]) => !['constraintsRaw', 'fields'].includes(k))
                                .map(([k, v]) => (
                                    <div key={k} className="flex gap-1">
                                        <span className="text-xs text-gray-400 capitalize">{k}:</span>
                                        <span className="text-xs text-gray-600 truncate">
                                            {Array.isArray(v) ? v.join(', ') : String(v)}
                                        </span>
                                    </div>
                                ))}
                            {cfg.fields?.map((f: Field, i: number) => (
                                <div key={i} className="flex gap-1">
                                    <span className="text-xs text-gray-400">{f.key}:</span>
                                    <span className="text-xs text-gray-600">{f.value}</span>
                                </div>
                            ))}
                        </div>
                    )}
                    <p className="text-xs text-gray-400">
                        Created {new Date(template.createdAt).toLocaleDateString()}
                    </p>
                </div>
            )}
        </div>
    );
}

// ─── Activity History ─────────────────────────────────────────────────────────

function ActivityHistory() {
    const [activities, setActivities] = useState<IActivity[]>([]);
    const [loading, setLoading] = useState(true);
    const [endingId, setEndingId] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const list = await fetchActivities({ limit: 20 });
            setActivities(list);
        } catch {
            toast.error('Failed to load activity history.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const handleEnd = async (activityId: string) => {
        setEndingId(activityId);
        try {
            await endActivity(activityId);
            toast.success('Activity ended.');
            setActivities((prev) =>
                prev.map((a) => a._id === activityId
                    ? { ...a, isActive: false, endTime: new Date().toISOString() }
                    : a
                )
            );
        } catch {
            toast.error('Failed to end activity.');
        } finally {
            setEndingId(null);
        }
    };

    if (loading) {
        return (
            <div className="space-y-2">
                {[1, 2, 3].map((i) => (
                    <div key={i} className="h-14 rounded-lg bg-gray-100 animate-pulse" />
                ))}
            </div>
        );
    }

    if (!activities.length) {
        return (
            <div className="text-center py-12 text-gray-400">
                <MessageSquare className="h-8 w-8 mx-auto mb-2 opacity-40" />
                <p className="text-sm">No activities yet. Start one from the chat!</p>
            </div>
        );
    }

    return (
        <div className="space-y-2">
            {activities.map((activity) => {
                const meta = TYPE_META[activity.type] ?? TYPE_META.normal;
                const duration = formatDuration(activity.startTime, activity.endTime);
                const score = activity.engagement?.userParticipationScore ?? 0;
                const msgCount = activity.engagement?.messageCount ?? 0;

                return (
                    <div
                        key={activity._id}
                        className="flex items-center gap-3 p-3 rounded-lg border border-gray-100 bg-white hover:border-gray-200 transition-colors"
                    >
                        <div className={`p-1.5 rounded-md ${meta.bg} shrink-0`}>
                            <meta.Icon className={`h-3.5 w-3.5 ${meta.color}`} />
                        </div>

                        <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                                <span className="text-sm font-medium text-gray-700 truncate">{activity.name}</span>
                                {activity.isActive && (
                                    <span className="inline-flex items-center gap-1 text-xs font-medium px-1.5 py-0.5 rounded-full bg-green-100 text-green-700">
                                        <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
                                        Active
                                    </span>
                                )}
                            </div>
                            <div className="flex items-center gap-3 mt-0.5">
                                <span className="flex items-center gap-1 text-xs text-gray-400">
                                    <Clock className="h-3 w-3" /> {duration}
                                </span>
                                <span className="flex items-center gap-1 text-xs text-gray-400">
                                    <MessageSquare className="h-3 w-3" /> {msgCount} msgs
                                </span>
                                <span className="flex items-center gap-1 text-xs text-gray-400">
                                    <BarChart3 className="h-3 w-3" /> {score.toFixed(1)}/10
                                </span>
                            </div>
                        </div>

                        {activity.isActive && (
                            <Button
                                variant="outline" size="sm"
                                onClick={() => handleEnd(activity._id)}
                                disabled={endingId === activity._id}
                                className="text-xs h-7 text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700 shrink-0"
                            >
                                {endingId === activity._id ? 'Ending…' : 'End'}
                            </Button>
                        )}
                    </div>
                );
            })}
        </div>
    );
}

// ─── Main Component ────────────────────────────────────────────────────────────

export function ActivitySettings() {
    const router = useRouter();
    const [templates, setTemplates] = useState<ActivityTemplate[]>([]);
    const [showCreate, setShowCreate] = useState(false);

    useEffect(() => { setTemplates(getTemplates()); }, []);

    const handleSave = (template: ActivityTemplate) => {
        saveTemplate(template);
        setTemplates(getTemplates());
        toast.success(`Template "${template.name}" saved.`);
    };

    const handleDelete = (id: string) => {
        deleteTemplate(id);
        setTemplates(getTemplates());
        toast.success('Template deleted.');
    };

    const handleStart = (template: ActivityTemplate) => {
        const command = templateToCommand(template);
        router.push(`/chat?activityTemplate=${encodeURIComponent(template.id)}&command=${encodeURIComponent(command)}`);
    };

    return (
        <div className="space-y-8">
            {/* ── Templates ── */}
            <Card className="bg-white shadow-sm">
                <CardHeader>
                    <div className="flex items-center justify-between">
                        <div>
                            <CardTitle className="text-xl font-semibold text-gray-800">Activity Templates</CardTitle>
                            <CardDescription className="text-gray-600 mt-1">
                                Reusable activity configs. Give the AI a rich context before the chat starts.
                            </CardDescription>
                        </div>
                        <Button onClick={() => setShowCreate(true)} className="bg-amber-600 text-white hover:bg-amber-700 gap-1.5">
                            <Plus className="h-4 w-4" /> New Template
                        </Button>
                    </div>
                </CardHeader>
                <CardContent>
                    {templates.length === 0 ? (
                        <button
                            onClick={() => setShowCreate(true)}
                            className="w-full border-2 border-dashed border-gray-200 rounded-lg py-12 text-center hover:border-amber-300 hover:bg-amber-50/40 transition-colors group"
                        >
                            <Sparkles className="h-8 w-8 mx-auto mb-2 text-gray-300 group-hover:text-amber-400 transition-colors" />
                            <p className="text-sm font-medium text-gray-500 group-hover:text-amber-700">Create your first template</p>
                            <p className="text-xs text-gray-400 mt-1">Define scenarios, games, or brainstorm topics.</p>
                        </button>
                    ) : (
                        <div className="space-y-3">
                            {templates.map((t) => (
                                <TemplateCard
                                    key={t.id}
                                    template={t}
                                    onDelete={() => handleDelete(t.id)}
                                    onStart={() => handleStart(t)}
                                />
                            ))}
                        </div>
                    )}
                </CardContent>
            </Card>

            {/* ── History ── */}
            <Card className="bg-white shadow-sm">
                <CardHeader>
                    <CardTitle className="text-xl font-semibold text-gray-800">Activity History</CardTitle>
                    <CardDescription className="text-gray-600 mt-1">
                        Your recent activities — from templates or started directly in chat.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <ActivityHistory />
                </CardContent>
            </Card>

            <CreateTemplateDialog
                open={showCreate}
                onClose={() => setShowCreate(false)}
                onSave={handleSave}
            />
        </div>
    );
}
