'use client'

import { useState, useEffect } from 'react';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Info, X } from 'lucide-react';
import { Folder } from '@/types/types';

const FOLDER_COLORS = [
  { value: '#d97706', label: 'Amber' },
  { value: '#059669', label: 'Emerald' },
  { value: '#2563eb', label: 'Blue' },
  { value: '#7c3aed', label: 'Violet' },
  { value: '#dc2626', label: 'Red' },
  { value: '#ea580c', label: 'Orange' },
  { value: '#0891b2', label: 'Cyan' },
  { value: '#4b5563', label: 'Gray' },
];

interface FolderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (data: { name: string; description?: string; isIsolated?: boolean; color?: string; tags?: string[] }) => void;
  folder?: Folder | null;
}

export default function FolderDialog({ open, onOpenChange, onSave, folder }: FolderDialogProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isIsolated, setIsIsolated] = useState(false);
  const [color, setColor] = useState<string>(FOLDER_COLORS[0].value);
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');

  const isEditing = !!folder;

  useEffect(() => {
    if (folder) {
      setName(folder.name);
      setDescription(folder.description || '');
      setIsIsolated(folder.isIsolated);
      setColor(folder.color || FOLDER_COLORS[0].value);
      setTags(folder.tags || []);
    } else {
      setName('');
      setDescription('');
      setIsIsolated(false);
      setColor(FOLDER_COLORS[0].value);
      setTags([]);
    }
    setTagInput('');
  }, [folder, open]);

  const wordCount = description.trim() ? description.trim().split(/\s+/).length : 0;
  const isOverWordLimit = wordCount > 50;

  const handleAddTag = () => {
    const trimmed = tagInput.trim().toLowerCase();
    if (trimmed && !tags.includes(trimmed) && tags.length < 10) {
      setTags(prev => [...prev, trimmed]);
      setTagInput('');
    }
  };

  const handleRemoveTag = (tag: string) => {
    setTags(prev => prev.filter(t => t !== tag));
  };

  const handleTagKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddTag();
    }
  };

  const handleSave = () => {
    if (!name.trim() || isOverWordLimit) return;
    onSave({
      name: name.trim(),
      description: description.trim() || undefined,
      isIsolated,
      color,
      tags: tags.length > 0 ? tags : undefined,
    });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-white max-w-md">
        <DialogHeader>
          <DialogTitle>{isEditing ? 'Edit Folder' : 'New Folder'}</DialogTitle>
          <DialogDescription>
            {isEditing ? 'Update folder settings.' : 'Create a folder to organize your conversations.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Name */}
          <div className="space-y-1.5">
            <Label htmlFor="folder-name" className="text-sm font-medium">Name</Label>
            <Input
              id="folder-name"
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, 100))}
              placeholder="e.g., Work Projects"
              className="bg-[#FFFDF7] border-amber-100 focus-visible:ring-amber-200"
              onKeyDown={(e) => { if (e.key === 'Enter') handleSave(); }}
            />
            <p className="text-xs text-gray-400 text-right">{name.length}/100</p>
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <Label htmlFor="folder-desc" className="text-sm font-medium">Description</Label>
            <Textarea
              id="folder-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Brief description of this folder's purpose..."
              className="bg-[#FFFDF7] border-amber-100 focus-visible:ring-amber-200 min-h-[60px] resize-none"
              rows={2}
            />
            <p className={`text-xs text-right ${isOverWordLimit ? 'text-red-500' : 'text-gray-400'}`}>
              {wordCount}/50 words
            </p>
          </div>

          {/* Color */}
          <div className="space-y-1.5">
            <Label className="text-sm font-medium">Color</Label>
            <div className="flex gap-2 flex-wrap">
              {FOLDER_COLORS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  className={`w-6 h-6 rounded-full border-2 transition-all ${
                    color === c.value ? 'border-gray-800 scale-110' : 'border-transparent hover:scale-105'
                  }`}
                  style={{ backgroundColor: c.value }}
                  onClick={() => setColor(c.value)}
                  title={c.label}
                />
              ))}
            </div>
          </div>

          {/* Isolation toggle */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Label htmlFor="folder-isolated" className="text-sm font-medium">Isolated context</Label>
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Info className="h-3.5 w-3.5 text-gray-400 cursor-help" />
                  </TooltipTrigger>
                  <TooltipContent side="top" className="max-w-[220px] text-xs">
                    When enabled, conversations in this folder won't share memories or context with conversations outside it.
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
            <Switch
              id="folder-isolated"
              checked={isIsolated}
              onCheckedChange={setIsIsolated}
            />
          </div>

          {/* Tags */}
          <div className="space-y-1.5">
            <Label className="text-sm font-medium">Tags</Label>
            <div className="flex gap-2">
              <Input
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                placeholder="Add a tag..."
                className="bg-[#FFFDF7] border-amber-100 focus-visible:ring-amber-200 text-sm"
                onKeyDown={handleTagKeyDown}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="border-amber-100 text-amber-800 hover:bg-amber-50 shrink-0"
                onClick={handleAddTag}
                disabled={!tagInput.trim()}
              >
                Add
              </Button>
            </div>
            {tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                {tags.map((tag) => (
                  <Badge key={tag} variant="secondary" className="bg-amber-50 text-amber-800 border-amber-200 text-xs pl-2 pr-1 py-0.5">
                    {tag}
                    <button
                      type="button"
                      onClick={() => handleRemoveTag(tag)}
                      className="ml-1 hover:text-red-600"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </Badge>
                ))}
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            className="bg-amber-100 text-amber-800 hover:bg-amber-200"
            onClick={handleSave}
            disabled={!name.trim() || isOverWordLimit}
          >
            {isEditing ? 'Save Changes' : 'Create Folder'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
