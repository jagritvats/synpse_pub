"use client";

import React, { useState, useEffect, useCallback } from "react";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import {
  adminApi,
  type AdminSubscription,
  type SubscriptionStats,
} from "@/lib/admin-api";
import {
  Search,
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  RefreshCw,
  XCircle,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

const statusBadgeColors: Record<string, string> = {
  active: "bg-green-100 text-green-800",
  authenticated: "bg-emerald-100 text-emerald-800",
  pending: "bg-amber-100 text-amber-800",
  cancel_requested: "bg-orange-100 text-orange-800",
  cancelled: "bg-gray-100 text-gray-700",
  completed: "bg-blue-100 text-blue-800",
  expired: "bg-gray-100 text-gray-600",
  halted: "bg-red-100 text-red-800",
  failed: "bg-red-100 text-red-800",
  created: "bg-slate-100 text-slate-700",
};

const PAGE_SIZE = 20;

function formatDate(value?: string | null): string {
  if (!value) return "—";
  try {
    return new Date(value).toLocaleDateString();
  } catch {
    return "—";
  }
}

function formatDateTime(value?: string | null): string {
  if (!value) return "—";
  try {
    return new Date(value).toLocaleString();
  } catch {
    return "—";
  }
}

function CopyableId({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  const onCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(id);
      setCopied(true);
      toast.success("Copied");
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Copy failed");
    }
  };
  return (
    <button
      type="button"
      onClick={onCopy}
      className="inline-flex items-center gap-1 font-mono text-xs text-muted-foreground hover:text-foreground"
      title={id}
    >
      <span className="truncate max-w-[160px]">{id}</span>
      {copied ? (
        <Check className="h-3 w-3 shrink-0" />
      ) : (
        <Copy className="h-3 w-3 opacity-60 shrink-0" />
      )}
    </button>
  );
}

function ExpandedDetail({
  sub,
  actionId,
  cancellableStatuses,
  onSync,
  onCancel,
}: {
  sub: AdminSubscription;
  actionId: string | null;
  cancellableStatuses: Set<string>;
  onSync: (sub: AdminSubscription) => void;
  onCancel: (sub: AdminSubscription) => void;
}) {
  return (
    <div className="px-4 py-4 bg-muted/20">
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">Provider</dt>
          <dd className="font-medium capitalize">{sub.provider}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Record ID</dt>
          <dd><CopyableId id={sub._id} /></dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Provider customer ID</dt>
          <dd>{sub.providerCustomerId ? <CopyableId id={sub.providerCustomerId} /> : "—"}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Latest payment ID</dt>
          <dd>{sub.latestPaymentId ? <CopyableId id={sub.latestPaymentId} /> : "—"}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Created</dt>
          <dd>{formatDateTime(sub.createdAt)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Updated</dt>
          <dd>{formatDateTime(sub.updatedAt)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">User ID</dt>
          <dd><CopyableId id={sub.userId} /></dd>
        </div>
        {sub.metadata && Object.keys(sub.metadata).length > 0 && (
          <div className="sm:col-span-2">
            <dt className="text-xs text-muted-foreground">Metadata</dt>
            <dd>
              <pre className="mt-1 rounded bg-background p-2 text-xs overflow-x-auto">
                {JSON.stringify(sub.metadata, null, 2)}
              </pre>
            </dd>
          </div>
        )}
      </dl>
      {sub.provider === "razorpay" && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onSync(sub)}
            disabled={actionId === sub._id}
          >
            {actionId === sub._id ? (
              <Loader2 className="mr-2 h-3 w-3 animate-spin" />
            ) : (
              <RefreshCw className="mr-2 h-3 w-3" />
            )}
            Sync from Razorpay
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="text-red-700 hover:text-red-800"
            onClick={() => onCancel(sub)}
            disabled={actionId === sub._id || !cancellableStatuses.has(sub.status)}
          >
            {actionId === sub._id ? (
              <Loader2 className="mr-2 h-3 w-3 animate-spin" />
            ) : (
              <XCircle className="mr-2 h-3 w-3" />
            )}
            Cancel at cycle end
          </Button>
          <span className="text-xs text-muted-foreground">
            Sync pulls current state from Razorpay; cancel schedules cancellation for end of current cycle.
          </span>
        </div>
      )}
      {sub.provider === "google-play" && (
        <div className="mt-4 text-xs text-muted-foreground">
          Google Play subscriptions are managed via Play Console; cancel/refund there will fire RTDN to reconcile this record.
        </div>
      )}
    </div>
  );
}

export default function AdminSubscriptionsPage() {
  const [subs, setSubs] = useState<AdminSubscription[]>([]);
  const [stats, setStats] = useState<SubscriptionStats | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [planFilter, setPlanFilter] = useState<string>("all");
  const [currencyFilter, setCurrencyFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [actionId, setActionId] = useState<string | null>(null);

  const cancellableStatuses = new Set([
    "active",
    "authenticated",
    "pending",
    "cancel_requested",
  ]);

  const fetchSubs = useCallback(async () => {
    setLoading(true);
    try {
      const params: Record<string, string | number> = { page, limit: PAGE_SIZE };
      if (statusFilter !== "all") params.status = statusFilter;
      if (planFilter !== "all") params.plan = planFilter;
      if (currencyFilter !== "all") params.currency = currencyFilter;
      if (search) params.search = search;

      const [data, statsData] = await Promise.all([
        adminApi.getSubscriptions(params),
        adminApi.getSubscriptionStats(),
      ]);
      setSubs(data.subscriptions);
      setTotal(data.total);
      setStats(statsData);
    } catch (error) {
      console.error("Failed to fetch subscriptions:", error);
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, planFilter, currencyFilter, search]);

  useEffect(() => {
    fetchSubs();
  }, [page, statusFilter, planFilter, currencyFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setPage(1);
      fetchSubs();
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const handleAdminCancel = async (sub: AdminSubscription) => {
    if (!cancellableStatuses.has(sub.status)) return;
    if (!confirm(`Cancel ${sub.providerSubscriptionId}? This schedules cancellation at cycle end via Razorpay.`)) {
      return;
    }
    setActionId(sub._id);
    try {
      const result = await adminApi.cancelSubscription(sub._id);
      toast.success(result.message || "Cancellation scheduled");
      setSubs((prev) =>
        prev.map((s) => s._id === sub._id ? { ...s, ...result.subscription, _id: s._id } : s)
      );
    } catch (err: any) {
      toast.error(err?.message || "Failed to cancel");
    } finally {
      setActionId(null);
    }
  };

  const handleAdminSync = async (sub: AdminSubscription) => {
    setActionId(sub._id);
    try {
      const result = await adminApi.syncSubscription(sub._id);
      toast.success(result.message || "Synced from Razorpay");
      setSubs((prev) =>
        prev.map((s) => s._id === sub._id ? { ...s, ...result.subscription, _id: s._id } : s)
      );
    } catch (err: any) {
      toast.error(err?.message || "Failed to sync");
    } finally {
      setActionId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Subscriptions</h1>
        <div className="flex flex-wrap gap-3 mt-1 text-sm text-muted-foreground">
          <span>{total} total</span>
          {stats && (
            <>
              <span className="text-green-700 font-medium">
                {stats.activePaid} active (paid)
              </span>
              <span>{stats.byStatus.cancel_requested || 0} cancel-req</span>
              <span>{stats.byStatus.cancelled || 0} cancelled</span>
              <span>{stats.byStatus.halted || 0} halted</span>
              <span>{stats.byStatus.failed || 0} failed</span>
              <span>pro: {stats.byPlan.pro || 0} · max: {stats.byPlan.max || 0}</span>
            </>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search by email, username, or ID..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-44">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Statuses</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="authenticated">Authenticated</SelectItem>
            <SelectItem value="pending">Pending</SelectItem>
            <SelectItem value="cancel_requested">Cancel requested</SelectItem>
            <SelectItem value="cancelled">Cancelled</SelectItem>
            <SelectItem value="completed">Completed</SelectItem>
            <SelectItem value="expired">Expired</SelectItem>
            <SelectItem value="halted">Halted</SelectItem>
            <SelectItem value="failed">Failed</SelectItem>
            <SelectItem value="created">Created</SelectItem>
          </SelectContent>
        </Select>
        <Select value={planFilter} onValueChange={setPlanFilter}>
          <SelectTrigger className="w-28">
            <SelectValue placeholder="Plan" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Plans</SelectItem>
            <SelectItem value="pro">Pro</SelectItem>
            <SelectItem value="max">Max</SelectItem>
          </SelectContent>
        </Select>
        <Select value={currencyFilter} onValueChange={setCurrencyFilter}>
          <SelectTrigger className="w-28">
            <SelectValue placeholder="Currency" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All</SelectItem>
            <SelectItem value="INR">INR</SelectItem>
            <SelectItem value="USD">USD</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <div className="flex justify-center py-12">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-muted border-t-foreground" />
        </div>
      ) : subs.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground">
          No subscriptions found.
        </div>
      ) : (
        <>
          {/* ── Mobile card list ── */}
          <div className="md:hidden space-y-3">
            {subs.map((sub) => (
              <div key={sub._id} className="rounded-lg border bg-card overflow-hidden">
                <button
                  className="w-full text-left p-4 hover:bg-muted/30 transition-colors"
                  onClick={() => setExpandedId(expandedId === sub._id ? null : sub._id)}
                >
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="min-w-0">
                      <div className="font-medium truncate">
                        {sub.user?.username || "—"}
                      </div>
                      <div className="text-xs text-muted-foreground truncate">
                        {sub.user?.email || sub.userId}
                      </div>
                    </div>
                    {expandedId === sub._id ? (
                      <ChevronUp className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
                    )}
                  </div>
                  <div className="flex items-center gap-2 flex-wrap text-sm">
                    <Badge variant="secondary" className={statusBadgeColors[sub.status] || ""}>
                      {sub.status}
                    </Badge>
                    <span className="capitalize text-muted-foreground">{sub.plan}</span>
                    <span className="text-muted-foreground">{sub.currency}</span>
                    {sub.cancelAtCycleEnd && (
                      <span className="text-xs text-orange-700">cancels at end</span>
                    )}
                  </div>
                  <div className="mt-2 text-xs text-muted-foreground">
                    {formatDate(sub.currentStart)} → {formatDate(sub.currentEnd)}
                  </div>
                </button>

                {expandedId === sub._id && (
                  <div className="border-t">
                    <ExpandedDetail
                      sub={sub}
                      actionId={actionId}
                      cancellableStatuses={cancellableStatuses}
                      onSync={handleAdminSync}
                      onCancel={handleAdminCancel}
                    />
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* ── Desktop table ── */}
          <div className="hidden md:block border rounded-lg overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50">
                <tr>
                  <th className="text-left px-4 py-3 font-medium">User</th>
                  <th className="text-left px-4 py-3 font-medium">Plan</th>
                  <th className="text-left px-4 py-3 font-medium">Status</th>
                  <th className="text-left px-4 py-3 font-medium">Currency</th>
                  <th className="text-left px-4 py-3 font-medium">Subscription ID</th>
                  <th className="text-left px-4 py-3 font-medium">Current period</th>
                  <th className="text-left px-4 py-3 font-medium">Updated</th>
                  <th className="px-4 py-3 w-8"></th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {subs.map((sub) => (
                  <React.Fragment key={sub._id}>
                    <tr
                      className="hover:bg-muted/30 cursor-pointer"
                      onClick={() =>
                        setExpandedId(expandedId === sub._id ? null : sub._id)
                      }
                    >
                      <td className="px-4 py-3">
                        <div className="font-medium">{sub.user?.username || "—"}</div>
                        <div className="text-xs text-muted-foreground">
                          {sub.user?.email || sub.userId}
                        </div>
                      </td>
                      <td className="px-4 py-3 capitalize">{sub.plan}</td>
                      <td className="px-4 py-3">
                        <Badge variant="secondary" className={statusBadgeColors[sub.status] || ""}>
                          {sub.status}
                        </Badge>
                        {sub.cancelAtCycleEnd && (
                          <div className="mt-1 text-xs text-orange-700">cancels at period end</div>
                        )}
                      </td>
                      <td className="px-4 py-3">{sub.currency}</td>
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        <CopyableId id={sub.providerSubscriptionId} />
                      </td>
                      <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">
                        {formatDate(sub.currentStart)} → {formatDate(sub.currentEnd)}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">
                        {formatDate(sub.updatedAt)}
                      </td>
                      <td className="px-4 py-3">
                        {expandedId === sub._id ? (
                          <ChevronUp className="h-4 w-4 text-muted-foreground" />
                        ) : (
                          <ChevronDown className="h-4 w-4 text-muted-foreground" />
                        )}
                      </td>
                    </tr>
                    {expandedId === sub._id && (
                      <tr>
                        <td colSpan={8} className="p-0">
                          <ExpandedDetail
                            sub={sub}
                            actionId={actionId}
                            cancellableStatuses={cancellableStatuses}
                            onSync={handleAdminSync}
                            onCancel={handleAdminCancel}
                          />
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {total > PAGE_SIZE && (
        <div className="flex justify-center gap-2">
          <button
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page === 1}
            className="px-3 py-1 text-sm border rounded disabled:opacity-50"
          >
            Previous
          </button>
          <span className="px-3 py-1 text-sm">
            Page {page} of {pages}
          </span>
          <button
            onClick={() => setPage((p) => p + 1)}
            disabled={page >= pages}
            className="px-3 py-1 text-sm border rounded disabled:opacity-50"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
