"use client";

import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Loader2, Search, X } from "lucide-react";
import { adminApi, type AdminUser } from "@/lib/admin-api";

interface UserPickerProps {
  value: AdminUser | null;
  onChange: (user: AdminUser | null) => void;
  placeholder?: string;
}

/**
 * Debounced user search with a results dropdown. Selecting a user collapses
 * the dropdown and shows a single-row "selected" chip with a clear button.
 */
export function UserPicker({ value, onChange, placeholder }: UserPickerProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!query.trim() || query.length < 2) {
      setResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await adminApi.getUsers({ search: query, limit: 10 });
        setResults(res.users || []);
        setOpen(true);
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm font-medium truncate">{value.name || value.username}</span>
          <span className="text-xs text-muted-foreground truncate">{value.email}</span>
          <Badge variant="secondary" className="text-[10px]">
            {value.plan}
          </Badge>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            onChange(null);
            setQuery("");
            setResults([]);
            setOpen(false);
          }}
          aria-label="Clear selected user"
        >
          <X className="h-3 w-3" />
        </Button>
      </div>
    );
  }

  return (
    <div className="relative">
      <div className="relative">
        <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input
          className="pl-9"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => results.length && setOpen(true)}
          placeholder={placeholder || "Search users by name, username or email"}
        />
        {loading && (
          <Loader2 className="absolute right-3 top-2.5 h-4 w-4 animate-spin text-muted-foreground" />
        )}
      </div>
      {open && results.length > 0 && (
        <div className="absolute z-20 mt-1 w-full max-h-72 overflow-y-auto rounded-md border bg-popover shadow-md">
          {results.map((u) => (
            <button
              key={u._id || u.id}
              type="button"
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted"
              onClick={() => {
                onChange(u);
                setOpen(false);
                setQuery("");
              }}
            >
              <div className="flex flex-col min-w-0">
                <span className="font-medium truncate">{u.name || u.username}</span>
                <span className="text-xs text-muted-foreground truncate">{u.email}</span>
              </div>
              <Badge variant="secondary" className="text-[10px] shrink-0">
                {u.plan}
              </Badge>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
