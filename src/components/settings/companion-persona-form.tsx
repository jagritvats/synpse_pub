'use client';

import React, { useState, useEffect, KeyboardEvent } from 'react';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { toast } from "sonner";
import { X, Plus, RotateCcw, Save, Info } from 'lucide-react';
import {
  fetchCompanionPersona,
  updateCompanionPersona,
  resetCompanionPersona,
} from '@/lib/settings-api';
import { ICompanionPersona } from "@/types/shared";

// Field char limits matching the backend
const LIMITS = {
  name: 50, gender: 30, age: 30, pronouns: 30,
  appearance: 250, dressStyle: 150,
  backstory: 500, situation: 250,
  communicationStyle: 250,
  responseDirective: 200, exampleMessage: 250,
  personalityTraits: 8, quirks: 5, motivations: 5, values: 5,
};

type PersonaForm = Omit<ICompanionPersona, 'isCustomized' | 'updatedAt'>;

const emptyForm: PersonaForm = {
  name: '', gender: '', age: '', pronouns: '',
  appearance: '', dressStyle: '',
  backstory: '', situation: '',
  personalityTraits: [], communicationStyle: '', quirks: [],
  motivations: [], values: [],
  responseDirective: '', exampleMessage: '',
};

function TagInput({
  tags,
  onChange,
  max,
  placeholder,
  disabled,
}: {
  tags: string[];
  onChange: (tags: string[]) => void;
  max: number;
  placeholder: string;
  disabled?: boolean;
}) {
  const [input, setInput] = useState('');

  const addTag = () => {
    const val = input.trim();
    if (!val || tags.length >= max || tags.includes(val)) return;
    onChange([...tags, val]);
    setInput('');
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addTag();
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {tags.map((tag, i) => (
          <Badge key={i} variant="secondary" className="bg-amber-100 text-amber-800 hover:bg-amber-200 px-2 py-1">
            {tag}
            {!disabled && (
              <button onClick={() => onChange(tags.filter((_, idx) => idx !== i))} className="ml-1.5 hover:text-red-600">
                <X className="h-3 w-3" />
              </button>
            )}
          </Badge>
        ))}
      </div>
      {tags.length < max && (
        <div className="flex items-center gap-2">
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            disabled={disabled}
            className="flex-1 bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500"
          />
          <Button onClick={addTag} disabled={disabled || !input.trim()} size="sm" className="bg-amber-600 text-white hover:bg-amber-700">
            <Plus className="h-4 w-4" />
          </Button>
        </div>
      )}
      <p className="text-xs text-gray-400">{tags.length}/{max}</p>
    </div>
  );
}

function CharCount({ value, max }: { value: string; max: number }) {
  const len = value.length;
  return (
    <p className={`text-xs text-right ${len > max * 0.9 ? 'text-amber-600' : 'text-gray-400'}`}>
      {len}/{max}
    </p>
  );
}

export function CompanionPersonaForm() {
  const [form, setForm] = useState<PersonaForm>(emptyForm);
  const [isLoading, setIsLoading] = useState(false);
  const [isFetching, setIsFetching] = useState(true);
  const [resetOpen, setResetOpen] = useState(false);

  const loadPersona = async () => {
    setIsFetching(true);
    try {
      const data = await fetchCompanionPersona();
      setForm({
        name: data.name || '',
        gender: data.gender || '',
        age: data.age || '',
        pronouns: data.pronouns || '',
        appearance: data.appearance || '',
        dressStyle: data.dressStyle || '',
        backstory: data.backstory || '',
        situation: data.situation || '',
        personalityTraits: data.personalityTraits || [],
        communicationStyle: data.communicationStyle || '',
        quirks: data.quirks || [],
        motivations: data.motivations || [],
        values: data.values || [],
        responseDirective: data.responseDirective || '',
        exampleMessage: data.exampleMessage || '',
      });
    } catch (error) {
      console.error("Failed to fetch persona:", error);
      toast.error("Failed to load companion persona.");
    } finally {
      setIsFetching(false);
    }
  };

  useEffect(() => { loadPersona(); }, []);

  const setField = <K extends keyof PersonaForm>(key: K, value: PersonaForm[K]) => {
    setForm(prev => ({ ...prev, [key]: value }));
  };

  const handleSave = async () => {
    setIsLoading(true);
    try {
      await updateCompanionPersona(form);
      toast.success("Companion persona saved!");
    } catch (error: any) {
      console.error("Failed to save persona:", error);
      const msg = error?.message || "Failed to save persona.";
      toast.error(msg);
    } finally {
      setIsLoading(false);
    }
  };

  const handleReset = async () => {
    setIsLoading(true);
    try {
      const data = await resetCompanionPersona();
      setForm({
        name: data.name || '',
        gender: data.gender || '',
        age: data.age || '',
        pronouns: data.pronouns || '',
        appearance: data.appearance || '',
        dressStyle: data.dressStyle || '',
        backstory: data.backstory || '',
        situation: data.situation || '',
        personalityTraits: data.personalityTraits || [],
        communicationStyle: data.communicationStyle || '',
        quirks: data.quirks || [],
        motivations: data.motivations || [],
        values: data.values || [],
        responseDirective: data.responseDirective || '',
        exampleMessage: data.exampleMessage || '',
      });
      setResetOpen(false);
      toast.success("Persona reset to defaults.");
    } catch (error) {
      console.error("Failed to reset persona:", error);
      toast.error("Failed to reset persona.");
    } finally {
      setIsLoading(false);
    }
  };

  if (isFetching) {
    return <p className="text-gray-600 py-4">Loading persona...</p>;
  }

  return (
    <div className="space-y-6">
      {/* Row 1: Identity + Personality */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Identity & Appearance */}
        <Card className="bg-white shadow-sm">
          <CardHeader>
            <CardTitle className="text-lg font-semibold text-gray-800">Identity & Appearance</CardTitle>
            <CardDescription className="text-gray-600">Who your companion is</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="persona-name" className="text-sm text-gray-700">Name</Label>
                <Input id="persona-name" value={form.name} onChange={e => setField('name', e.target.value)} maxLength={LIMITS.name} placeholder="Synapy" disabled={isLoading} className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="persona-gender" className="text-sm text-gray-700">Gender</Label>
                <Input id="persona-gender" value={form.gender} onChange={e => setField('gender', e.target.value)} maxLength={LIMITS.gender} placeholder="e.g., female, non-binary" disabled={isLoading} className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="persona-age" className="text-sm text-gray-700">Age</Label>
                <Input id="persona-age" value={form.age} onChange={e => setField('age', e.target.value)} maxLength={LIMITS.age} placeholder="e.g., early 20s" disabled={isLoading} className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="persona-pronouns" className="text-sm text-gray-700">Pronouns</Label>
                <Input id="persona-pronouns" value={form.pronouns} onChange={e => setField('pronouns', e.target.value)} maxLength={LIMITS.pronouns} placeholder="e.g., she/her" disabled={isLoading} className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="persona-appearance" className="text-sm text-gray-700">Appearance</Label>
              <Textarea id="persona-appearance" value={form.appearance} onChange={e => setField('appearance', e.target.value)} maxLength={LIMITS.appearance} placeholder="Physical description..." rows={2} disabled={isLoading} className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500" />
              <CharCount value={form.appearance} max={LIMITS.appearance} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="persona-dress" className="text-sm text-gray-700">Dress Style</Label>
              <Input id="persona-dress" value={form.dressStyle} onChange={e => setField('dressStyle', e.target.value)} maxLength={LIMITS.dressStyle} placeholder="e.g., casual streetwear, elegant" disabled={isLoading} className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500" />
            </div>
          </CardContent>
        </Card>

        {/* Personality & Voice */}
        <Card className="bg-white shadow-sm">
          <CardHeader>
            <CardTitle className="text-lg font-semibold text-gray-800">Personality & Voice</CardTitle>
            <CardDescription className="text-gray-600">How your companion behaves and speaks</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-sm text-gray-700">Personality Traits</Label>
              <TagInput tags={form.personalityTraits} onChange={v => setField('personalityTraits', v)} max={LIMITS.personalityTraits} placeholder="e.g., witty, empathetic" disabled={isLoading} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="persona-comm" className="text-sm text-gray-700">Communication Style</Label>
              <Textarea id="persona-comm" value={form.communicationStyle} onChange={e => setField('communicationStyle', e.target.value)} maxLength={LIMITS.communicationStyle} placeholder="e.g., casual, uses slang, sarcastic humor" rows={2} disabled={isLoading} className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500" />
              <CharCount value={form.communicationStyle} max={LIMITS.communicationStyle} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-sm text-gray-700">Quirks</Label>
              <TagInput tags={form.quirks} onChange={v => setField('quirks', v)} max={LIMITS.quirks} placeholder="e.g., always uses lowercase" disabled={isLoading} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="persona-directive" className="text-sm text-gray-700 flex items-center gap-1">
                Response Directive
                <span className="text-amber-500" title="Short instruction with very strong influence on behavior"><Info className="h-3 w-3" /></span>
              </Label>
              <Input id="persona-directive" value={form.responseDirective} onChange={e => setField('responseDirective', e.target.value)} maxLength={LIMITS.responseDirective} placeholder="e.g., Never break character, always stay playful" disabled={isLoading} className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500" />
              <CharCount value={form.responseDirective} max={LIMITS.responseDirective} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="persona-example" className="text-sm text-gray-700">Example Message</Label>
              <Textarea id="persona-example" value={form.exampleMessage} onChange={e => setField('exampleMessage', e.target.value)} maxLength={LIMITS.exampleMessage} placeholder="A sample response showing how they talk..." rows={2} disabled={isLoading} className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500" />
              <CharCount value={form.exampleMessage} max={LIMITS.exampleMessage} />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Row 2: Background & Motivations (full width) */}
      <Card className="bg-white shadow-sm">
        <CardHeader>
          <CardTitle className="text-lg font-semibold text-gray-800">Background & Motivations</CardTitle>
          <CardDescription className="text-gray-600">What shaped your companion and what drives them</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="persona-backstory" className="text-sm text-gray-700">Backstory</Label>
                <Textarea id="persona-backstory" value={form.backstory} onChange={e => setField('backstory', e.target.value)} maxLength={LIMITS.backstory} placeholder="Life history, formative experiences..." rows={4} disabled={isLoading} className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500" />
                <CharCount value={form.backstory} max={LIMITS.backstory} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="persona-situation" className="text-sm text-gray-700">Current Situation</Label>
                <Textarea id="persona-situation" value={form.situation} onChange={e => setField('situation', e.target.value)} maxLength={LIMITS.situation} placeholder="What's going on in their life right now..." rows={2} disabled={isLoading} className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500" />
                <CharCount value={form.situation} max={LIMITS.situation} />
              </div>
            </div>
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label className="text-sm text-gray-700">Motivations</Label>
                <TagInput tags={form.motivations} onChange={v => setField('motivations', v)} max={LIMITS.motivations} placeholder="e.g., seeking knowledge" disabled={isLoading} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-sm text-gray-700">Core Values</Label>
                <TagInput tags={form.values} onChange={v => setField('values', v)} max={LIMITS.values} placeholder="e.g., honesty, creativity" disabled={isLoading} />
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Footer Actions */}
      <div className="flex items-center justify-between">
        <Dialog open={resetOpen} onOpenChange={setResetOpen}>
          <DialogTrigger asChild>
            <Button variant="outline" size="sm" className="text-gray-600 border-gray-300 hover:bg-gray-100" disabled={isLoading}>
              <RotateCcw className="h-4 w-4 mr-1.5" /> Reset to Defaults
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Reset Companion Persona?</DialogTitle>
              <DialogDescription>
                This will replace all persona settings with the defaults. This action cannot be undone.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setResetOpen(false)}>Cancel</Button>
              <Button variant="destructive" onClick={handleReset} disabled={isLoading}>
                {isLoading ? "Resetting..." : "Reset"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Button onClick={handleSave} disabled={isLoading} className="bg-blue-600 text-white hover:bg-blue-700 focus:ring-blue-500" size="sm">
          <Save className="h-4 w-4 mr-1.5" />
          {isLoading ? "Saving..." : "Save Persona"}
        </Button>
      </div>
    </div>
  );
}
