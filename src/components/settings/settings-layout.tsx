'use client';

import { useState } from 'react'
import type React from "react"
import Link from "next/link"
import { usePathname } from 'next/navigation'
import AppHeader from '@/components/layout/AppHeader'
import { useOnlineStatus } from '@/hooks/use-online-status'
import { OfflineBanner } from '@/components/pwa/offline-banner'
import { PlayStoreBadge } from '@/components/play-store-badge'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'

export function SettingsLayout({ children }: { children: React.ReactNode }) {
  const [isNavOpen, setIsNavOpen] = useState(false);
  const isOnline = useOnlineStatus();

  return (
    <div className="flex flex-col h-screen overflow-hidden light">
      {/* Hamburger only visible on mobile via menuClassName="lg:hidden" */}
      <AppHeader
        onMenuClick={() => setIsNavOpen(true)}
        menuClassName="lg:hidden"
      />

      {/* Mobile slide-in nav drawer */}
      <Sheet open={isNavOpen} onOpenChange={setIsNavOpen}>
        <SheetContent side="left" className="w-[280px] bg-white p-0 flex flex-col">
          <SheetHeader className="px-6 pt-6 pb-4 border-b border-gray-100 shrink-0">
            <SheetTitle className="text-amber-800">Settings</SheetTitle>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto px-4 py-4">
            <SettingsNav onNavigate={() => setIsNavOpen(false)} />
          </div>
        </SheetContent>
      </Sheet>

      <div className="flex-1 overflow-y-auto bg-gray-50">
        <div className="container max-w-6xl py-6 md:py-10 px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col space-y-8">
            {/* Page heading — hidden on mobile (each subpage has its own heading) */}
            <div className="hidden lg:block space-y-2">
              <h2 className="text-3xl font-bold tracking-tight text-gray-900">Settings</h2>
              <p className="text-gray-600">Manage your account settings and preferences.</p>
            </div>
            {!isOnline && <OfflineBanner />}
            <div className="flex flex-col space-y-8 lg:flex-row lg:space-x-12 lg:space-y-0">
              {/* Desktop-only permanent sidebar */}
              <aside className="hidden lg:block lg:w-52 shrink-0 lg:sticky lg:top-10 self-start">
                <SettingsNav />
              </aside>
              <div className="flex-1 min-w-0">{children}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── Shared nav rendered in both sidebar and mobile Sheet ─────────────────────

function SettingsNav({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav className="flex flex-col space-y-5">
      <SettingsNavGroup label="Account">
        <SettingsLink href="/settings"       label="Profile"        onNavigate={onNavigate} />
        <SettingsLink href="/settings/usage" label="Usage & Plan"   onNavigate={onNavigate} />
      </SettingsNavGroup>
      <SettingsNavGroup label="Personalization">
        <SettingsLink href="/settings/persona"       label="Companion Persona"    onNavigate={onNavigate} />
        <SettingsLink href="/settings/prompt"        label="Companion Config"     onNavigate={onNavigate} />
        <SettingsLink href="/settings/communication" label="Communication Style"  onNavigate={onNavigate} />
      </SettingsNavGroup>
      <SettingsNavGroup label="AI Companion">
        <SettingsLink href="/settings/companion-state" label="Companion State"  onNavigate={onNavigate} />
        <SettingsLink href="/settings/ai-interests"    label="AI Interests"     onNavigate={onNavigate} />
        <SettingsLink href="/settings/social-graph"    label="People & Social"  onNavigate={onNavigate} />
        <SettingsLink href="/settings/knowledge-graph" label="Knowledge Graph"  onNavigate={onNavigate} />
        <SettingsLink href="/settings/memory-timeline" label="Memory Timeline"  onNavigate={onNavigate} />
        <SettingsLink href="/settings/timeline"        label="AI Timeline"      onNavigate={onNavigate} />
        <SettingsLink href="/settings/insights"        label="AI Insights"      onNavigate={onNavigate} />
      </SettingsNavGroup>
      <SettingsNavGroup label="Features">
        <SettingsLink href="/settings/activities"    label="Activities"    onNavigate={onNavigate} />
        <SettingsLink href="/settings/journaling"    label="Journaling"    onNavigate={onNavigate} />
        <SettingsLink href="/settings/integrations"  label="Integrations"  onNavigate={onNavigate} />
        <SettingsLink href="/settings/notifications" label="Notifications" onNavigate={onNavigate} />
      </SettingsNavGroup>
      <div className="px-3 pt-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-gray-400 mb-2">Mobile App</p>
        <PlayStoreBadge variant="compact" className="w-full justify-center" />
      </div>
    </nav>
  )
}

// ── Sub-components ────────────────────────────────────────────────────────────

function SettingsNavGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col space-y-1">
      <p className="px-3 py-1 text-xs font-semibold uppercase tracking-wider text-gray-400">
        {label}
      </p>
      <div className="flex flex-col">
        {children}
      </div>
    </div>
  );
}

function SettingsLink({
  href,
  label,
  onNavigate,
}: {
  href: string;
  label: string;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const isActive = pathname === href;

  return (
    <Link
      href={href}
      onClick={() => onNavigate?.()}
      className={`px-3 py-2 text-sm font-medium rounded-md transition-colors duration-150 ease-in-out whitespace-nowrap
        ${isActive
          ? 'bg-amber-100 text-amber-800 hover:bg-amber-200'
          : 'text-gray-700 hover:bg-gray-200 hover:text-gray-900'
        }`}
    >
      {label}
    </Link>
  );
}
