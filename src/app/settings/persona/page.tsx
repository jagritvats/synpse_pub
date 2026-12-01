import React from 'react';
import { CompanionPersonaForm } from '@/components/settings/companion-persona-form';
import { ArchetypeSelector } from '@/components/settings/archetype-selector';

export default function PersonaSettingsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-medium">Companion Persona</h3>
        <p className="text-sm text-gray-500">
          Define who your companion is — their identity, personality, and background.
        </p>
      </div>
      <div>
        <h4 className="text-sm font-medium mb-2">Personality Mode</h4>
        <ArchetypeSelector />
      </div>
      <CompanionPersonaForm />
    </div>
  );
}
