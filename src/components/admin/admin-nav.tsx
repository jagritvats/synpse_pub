"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, Users, CreditCard, Settings, BarChart3, Search, MessageSquareMore, Trash2, Receipt, UserX, Gauge, AlertTriangle, UserCheck, HeartHandshake, Sparkles, Activity } from "lucide-react";
import { cn } from "@/lib/utils";

const navItems = [
  { href: "/admin", label: "Overview", icon: LayoutDashboard },
  { href: "/admin/users", label: "Users", icon: Users },
  { href: "/admin/feedback", label: "Feedback", icon: MessageSquareMore },
  { href: "/admin/deletions", label: "Deletions", icon: Trash2 },
  { href: "/admin/stale", label: "Stale Accounts", icon: UserX },
  { href: "/admin/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/admin/usage", label: "Usage Explorer", icon: Search },
  { href: "/admin/limits", label: "Limits", icon: Gauge },
  { href: "/admin/failures", label: "Failures", icon: AlertTriangle },
  { href: "/admin/ai-extraction", label: "AI Extraction", icon: Sparkles },
  { href: "/admin/ai-sessions", label: "AI Sessions", icon: Activity },
  { href: "/admin/onboarding", label: "Onboarding", icon: UserCheck },
  { href: "/admin/winback", label: "Win-back", icon: HeartHandshake },
  { href: "/admin/plans", label: "Plans", icon: CreditCard },
  { href: "/admin/subscriptions", label: "Subscriptions", icon: Receipt },
  { href: "/admin/settings", label: "Settings", icon: Settings },
];

interface AdminNavProps {
  onNavigate?: () => void;
}

export function AdminNav({ onNavigate }: AdminNavProps = {}) {
  const pathname = usePathname();

  return (
    <nav className="space-y-1">
      {navItems.map((item) => {
        const Icon = item.icon;
        const isActive =
          item.href === "/admin"
            ? pathname === "/admin"
            : pathname.startsWith(item.href);

        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            className={cn(
              "flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors",
              isActive
                ? "bg-amber-100 text-amber-900 font-medium"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            <Icon className="h-4 w-4 shrink-0" />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
