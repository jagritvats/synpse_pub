'use client';

import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';

const TYPE_OPTIONS = [
    { value: '', label: 'All' },
    { value: 'journal_entry', label: 'Journal' },
    { value: 'reflection', label: 'Reflection' },
    { value: 'note', label: 'Note' },
    { value: 'voice_note', label: 'Voice' },
    { value: 'code_snippet', label: 'Code' },
    { value: 'document', label: 'Document' },
];

interface ArtifactFiltersProps {
    selectedType: string;
    searchQuery: string;
    onTypeChange: (type: string) => void;
    onSearchChange: (search: string) => void;
    moods?: string[];
    selectedMood?: string;
    onMoodChange?: (mood: string) => void;
}

export default function ArtifactFilters({
    selectedType,
    searchQuery,
    onTypeChange,
    onSearchChange,
    moods = [],
    selectedMood = '',
    onMoodChange,
}: ArtifactFiltersProps) {
    const [localSearch, setLocalSearch] = useState(searchQuery);

    // Debounce search
    useEffect(() => {
        const timer = setTimeout(() => {
            onSearchChange(localSearch);
        }, 300);
        return () => clearTimeout(timer);
    }, [localSearch, onSearchChange]);

    return (
        <div className="space-y-3">
            {/* Type filter pills */}
            <div className="flex gap-2 flex-wrap">
                {TYPE_OPTIONS.map(opt => (
                    <button
                        key={opt.value}
                        onClick={() => onTypeChange(opt.value)}
                        className={`text-sm px-3 py-1 rounded-full border transition-colors ${selectedType === opt.value
                                ? 'bg-amber-100 border-amber-300 text-amber-800'
                                : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
                            }`}
                    >
                        {opt.label}
                    </button>
                ))}
            </div>

            {/* Mood filter (calm — only shown when moods exist) */}
            {onMoodChange && moods.length > 0 && (
                <div className="flex gap-2 flex-wrap">
                    <button
                        onClick={() => onMoodChange('')}
                        className={`text-xs px-2.5 py-1 rounded-full border transition-colors ${selectedMood === ''
                                ? 'bg-amber-100 border-amber-300 text-amber-800'
                                : 'bg-white border-gray-200 text-gray-500 hover:bg-gray-50'
                            }`}
                    >
                        All moods
                    </button>
                    {moods.map(m => (
                        <button
                            key={m}
                            onClick={() => onMoodChange(selectedMood === m ? '' : m)}
                            className={`text-xs px-2.5 py-1 rounded-full border transition-colors capitalize ${selectedMood === m
                                    ? 'bg-amber-100 border-amber-300 text-amber-800'
                                    : 'bg-white border-gray-200 text-gray-500 hover:bg-gray-50'
                                }`}
                        >
                            {m}
                        </button>
                    ))}
                </div>
            )}

            {/* Search input */}
            <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <input
                    type="text"
                    placeholder="Search entries..."
                    value={localSearch}
                    onChange={(e) => setLocalSearch(e.target.value)}
                    className="w-full pl-9 pr-4 py-2 text-sm rounded-lg border border-input bg-background text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
                />
            </div>
        </div>
    );
}
