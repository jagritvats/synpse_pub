'use client';

import { useRef, useState } from 'react';
import { ArtifactType, ArtifactCoverImage, uploadArtifactImage } from '@/lib/artifact-api';
import { getImageUrl } from '@/types/types';
import { X, ImagePlus, Loader2 } from 'lucide-react';

const TYPE_OPTIONS = [
    { value: 'journal_entry', label: 'Journal Entry' },
    { value: 'reflection', label: 'Reflection' },
    { value: 'note', label: 'Note' },
    { value: 'code_snippet', label: 'Code Snippet' },
    { value: 'document', label: 'Document' },
];

interface ArtifactEditorProps {
    initialData?: {
        title?: string;
        content?: string;
        type?: string;
        tags?: string[];
        coverImage?: ArtifactCoverImage;
    };
    onSave: (data: { title: string; content: string; type: ArtifactType; tags: string[]; coverImage?: ArtifactCoverImage }) => void;
    onCancel: () => void;
    saving?: boolean;
    imageUploadEnabled?: boolean;
}

export default function ArtifactEditor({ initialData, onSave, onCancel, saving, imageUploadEnabled }: ArtifactEditorProps) {
    const [title, setTitle] = useState(initialData?.title || '');
    const [content, setContent] = useState(initialData?.content || '');
    const [type, setType] = useState(initialData?.type || 'journal_entry');
    const [tagInput, setTagInput] = useState('');
    const [tags, setTags] = useState<string[]>(initialData?.tags || []);
    const [coverImage, setCoverImage] = useState<ArtifactCoverImage | undefined>(initialData?.coverImage);
    const [uploadingImage, setUploadingImage] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const handlePickImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setUploadingImage(true);
        try {
            const uploaded = await uploadArtifactImage(file);
            setCoverImage(uploaded);
        } catch (error) {
            console.error('Failed to upload cover image:', error);
        } finally {
            setUploadingImage(false);
            if (fileInputRef.current) fileInputRef.current.value = '';
        }
    };

    const handleAddTag = () => {
        const tag = tagInput.trim().toLowerCase();
        if (tag && !tags.includes(tag)) {
            setTags([...tags, tag]);
        }
        setTagInput('');
    };

    const handleTagKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            handleAddTag();
        }
    };

    const handleRemoveTag = (tag: string) => {
        setTags(tags.filter(t => t !== tag));
    };

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!title.trim() || !content.trim()) return;
        onSave({
            title: title.trim(),
            content: content.trim(),
            type: type as ArtifactType,
            tags,
            coverImage,
        });
    };

    const isCode = type === 'code_snippet';

    return (
        <form onSubmit={handleSubmit} className="bg-card rounded-lg border border-border shadow-sm p-4 space-y-4">
            <div>
                <input
                    type="text"
                    placeholder="Title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full bg-background text-lg font-medium text-foreground border-0 border-b border-input pb-2 placeholder:text-muted-foreground focus:outline-none focus:border-ring"
                    required
                />
            </div>

            {imageUploadEnabled && (
                <div>
                    <input ref={fileInputRef} type="file" accept="image/*" onChange={handlePickImage} className="hidden" />
                    {coverImage ? (
                        <div className="relative rounded-lg overflow-hidden border border-border">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={getImageUrl(coverImage.url)} alt="Cover" className="w-full max-h-48 object-cover" />
                            <button
                                type="button"
                                onClick={() => setCoverImage(undefined)}
                                className="absolute top-2 right-2 bg-black/50 text-white rounded-full p-1 hover:bg-black/70"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>
                    ) : (
                        <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            disabled={uploadingImage}
                            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground border border-dashed border-input rounded-lg px-3 py-2"
                        >
                            {uploadingImage ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
                            {uploadingImage ? 'Uploading…' : 'Add cover photo'}
                        </button>
                    )}
                </div>
            )}

            <div className="flex gap-2 items-center">
                <label className="text-sm text-muted-foreground">Type:</label>
                <select
                    value={type}
                    onChange={(e) => setType(e.target.value)}
                    className="text-sm border border-input bg-background text-foreground rounded-md px-2 py-1 focus:outline-none focus:ring-1 focus:ring-ring"
                >
                    {TYPE_OPTIONS.map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                </select>
            </div>

            <div>
                <textarea
                    placeholder={isCode ? "Paste your code here..." : "Write your thoughts..."}
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    rows={12}
                    className={`w-full border border-input bg-background text-foreground placeholder:text-muted-foreground rounded-lg p-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring resize-y ${isCode ? 'font-mono' : ''}`}
                    required
                />
            </div>

            {/* Tags */}
            <div>
                <div className="flex gap-1 flex-wrap mb-2">
                    {tags.map(tag => (
                        <span key={tag} className="inline-flex items-center gap-1 text-xs bg-gray-100 text-gray-700 px-2 py-1 rounded">
                            {tag}
                            <button type="button" onClick={() => handleRemoveTag(tag)}>
                                <X className="h-3 w-3 text-gray-400 hover:text-gray-600" />
                            </button>
                        </span>
                    ))}
                </div>
                <input
                    type="text"
                    placeholder="Add tags (press Enter)"
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    onKeyDown={handleTagKeyDown}
                    onBlur={handleAddTag}
                    className="w-full text-sm border border-input bg-background text-foreground placeholder:text-muted-foreground rounded-md px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-ring"
                />
            </div>

            <div className="flex gap-2 justify-end">
                <button
                    type="button"
                    onClick={onCancel}
                    className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800"
                >
                    Cancel
                </button>
                <button
                    type="submit"
                    disabled={!title.trim() || !content.trim() || saving}
                    className="px-4 py-2 text-sm bg-amber-600 text-white rounded-lg hover:bg-amber-700 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                    {saving ? 'Saving...' : 'Save'}
                </button>
            </div>
        </form>
    );
}
