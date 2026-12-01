'use client';

import React, { useState, useEffect } from 'react';
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "sonner";
import { Heart, Compass } from 'lucide-react';
import { fetchArchetype, updateArchetype } from '@/lib/settings-api';
import { cn } from '@/lib/utils';

const ARCHETYPES = [
  {
    id: "warm",
    label: "Warm Companion",
    description: "Your attached friend who gets to know you, takes charge, and makes every conversation feel personal",
    icon: Heart,
  },
  {
    id: "guide",
    label: "Supportive Guide",
    description: "A thoughtful coach who helps you think through problems, vent, plan, and grow",
    icon: Compass,
  },
] as const;

export function ArchetypeSelector() {
  const [selected, setSelected] = useState<string>("warm");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchArchetype()
      .then((data) => setSelected(data.archetype))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const handleSelect = async (archetype: string) => {
    if (archetype === selected) return;
    const prev = selected;
    setSelected(archetype);
    try {
      await updateArchetype(archetype);
      toast.success(`Switched to ${ARCHETYPES.find(a => a.id === archetype)?.label}`);
    } catch {
      setSelected(prev);
      toast.error("Failed to update archetype");
    }
  };

  if (loading) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {ARCHETYPES.map((a) => (
          <div key={a.id} className="h-28 rounded-lg border border-border bg-muted/30 animate-pulse" />
        ))}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      {ARCHETYPES.map((archetype) => {
        const Icon = archetype.icon;
        const isActive = selected === archetype.id;
        return (
          <Card
            key={archetype.id}
            onClick={() => handleSelect(archetype.id)}
            className={cn(
              "cursor-pointer transition-all hover:shadow-md",
              isActive
                ? "border-amber-500 bg-amber-50/50 dark:bg-amber-950/20 ring-1 ring-amber-500/30"
                : "border-border hover:border-amber-300"
            )}
          >
            <CardContent className="p-4">
              <div className="flex items-start gap-3">
                <div className={cn(
                  "mt-0.5 rounded-full p-2",
                  isActive ? "bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300" : "bg-muted text-muted-foreground"
                )}>
                  <Icon className="h-4 w-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className={cn(
                    "font-medium text-sm",
                    isActive && "text-amber-800 dark:text-amber-200"
                  )}>
                    {archetype.label}
                  </p>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    {archetype.description}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
