"use client";

import React, { useState, useEffect } from "react";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { adminApi, type AdminFeedback, type FeedbackStats } from "@/lib/admin-api";
import { Search, ChevronDown, ChevronUp } from "lucide-react";

const typeLabels: Record<string, string> = {
  bug: "Bug Report",
  feedback: "Feedback",
  "feature-request": "Feature Request",
  contact: "Contact",
};

const typeBadgeColors: Record<string, string> = {
  bug: "bg-red-100 text-red-800",
  feedback: "bg-blue-100 text-blue-800",
  "feature-request": "bg-purple-100 text-purple-800",
  contact: "bg-gray-100 text-gray-800",
};

const statusBadgeColors: Record<string, string> = {
  open: "bg-amber-100 text-amber-800",
  reviewed: "bg-blue-100 text-blue-800",
  closed: "bg-gray-100 text-gray-600",
};

export default function AdminFeedbackPage() {
  const [feedbacks, setFeedbacks] = useState<AdminFeedback[]>([]);
  const [stats, setStats] = useState<FeedbackStats | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const fetchFeedbacks = async () => {
    setLoading(true);
    try {
      const params: any = { page, limit: 20 };
      if (statusFilter !== "all") params.status = statusFilter;
      if (typeFilter !== "all") params.type = typeFilter;
      if (search) params.search = search;

      const [data, statsData] = await Promise.all([
        adminApi.getFeedback(params),
        adminApi.getFeedbackStats(),
      ]);
      setFeedbacks(data.feedbacks);
      setTotal(data.total);
      setStats(statsData);
    } catch (error) {
      console.error("Failed to fetch feedback:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchFeedbacks();
  }, [page, statusFilter, typeFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setPage(1);
      fetchFeedbacks();
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const handleStatusChange = async (
    feedbackId: string,
    newStatus: "open" | "reviewed" | "closed"
  ) => {
    setUpdatingId(feedbackId);
    try {
      await adminApi.updateFeedbackStatus(feedbackId, newStatus);
      setFeedbacks((prev) =>
        prev.map((f) => (f._id === feedbackId ? { ...f, status: newStatus } : f))
      );
      const statsData = await adminApi.getFeedbackStats();
      setStats(statsData);
    } catch (error) {
      console.error("Failed to update status:", error);
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">User Feedback</h1>
        <div className="flex flex-wrap gap-3 mt-1 text-sm text-muted-foreground">
          <span>{total} total</span>
          {stats && (
            <>
              <span className="text-amber-700 font-medium">
                {stats.byStatus.open || 0} open
              </span>
              <span>{stats.byStatus.reviewed || 0} reviewed</span>
              <span>{stats.byStatus.closed || 0} closed</span>
            </>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search by subject or email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-36">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Statuses</SelectItem>
            <SelectItem value="open">Open</SelectItem>
            <SelectItem value="reviewed">Reviewed</SelectItem>
            <SelectItem value="closed">Closed</SelectItem>
          </SelectContent>
        </Select>
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-44">
            <SelectValue placeholder="Type" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Types</SelectItem>
            <SelectItem value="bug">Bug Report</SelectItem>
            <SelectItem value="feedback">Feedback</SelectItem>
            <SelectItem value="feature-request">Feature Request</SelectItem>
            <SelectItem value="contact">Contact</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <div className="flex justify-center py-12">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-muted border-t-foreground" />
        </div>
      ) : feedbacks.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground">
          No feedback found.
        </div>
      ) : (
        <>
          {/* ── Mobile card list ── */}
          <div className="md:hidden space-y-3">
            {feedbacks.map((fb) => (
              <div key={fb._id} className="rounded-lg border bg-card overflow-hidden">
                <button
                  className="w-full text-left p-4 hover:bg-muted/30 transition-colors"
                  onClick={() => setExpandedId(expandedId === fb._id ? null : fb._id)}
                >
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="min-w-0">
                      <div className="font-medium text-sm truncate">{fb.subject}</div>
                      <div className="text-xs text-muted-foreground truncate">{fb.email}</div>
                    </div>
                    {expandedId === fb._id ? (
                      <ChevronUp className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
                    )}
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant="secondary" className={typeBadgeColors[fb.type] || ""}>
                      {typeLabels[fb.type] || fb.type}
                    </Badge>
                    <span className="text-xs text-muted-foreground ml-auto">
                      {new Date(fb.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                </button>

                {/* Status selector (always visible) */}
                <div className="flex items-center gap-3 px-4 pb-3 border-t bg-muted/10 pt-2">
                  <span className="text-xs text-muted-foreground">Status:</span>
                  <Select
                    value={fb.status}
                    onValueChange={(v) => handleStatusChange(fb._id, v as any)}
                    disabled={updatingId === fb._id}
                  >
                    <SelectTrigger className="h-7 w-28 text-xs">
                      <Badge variant="secondary" className={statusBadgeColors[fb.status] || ""}>
                        {fb.status}
                      </Badge>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="open">Open</SelectItem>
                      <SelectItem value="reviewed">Reviewed</SelectItem>
                      <SelectItem value="closed">Closed</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {/* Expanded description */}
                {expandedId === fb._id && (
                  <div className="px-4 py-3 border-t bg-muted/20">
                    <p className="text-sm whitespace-pre-wrap">{fb.description}</p>
                    <p className="text-xs text-muted-foreground mt-2">
                      Submitted: {new Date(fb.createdAt).toLocaleString()}
                    </p>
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
                  <th className="text-left px-4 py-3 font-medium">Type</th>
                  <th className="text-left px-4 py-3 font-medium">Subject</th>
                  <th className="text-left px-4 py-3 font-medium">Status</th>
                  <th className="text-left px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 w-8"></th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {feedbacks.map((fb) => (
                  <React.Fragment key={fb._id}>
                    <tr
                      className="hover:bg-muted/30 cursor-pointer"
                      onClick={() =>
                        setExpandedId(expandedId === fb._id ? null : fb._id)
                      }
                    >
                      <td className="px-4 py-3 text-muted-foreground">
                        {fb.email}
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          variant="secondary"
                          className={typeBadgeColors[fb.type] || ""}
                        >
                          {typeLabels[fb.type] || fb.type}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 font-medium max-w-[300px] truncate">
                        {fb.subject}
                      </td>
                      <td className="px-4 py-3">
                        <Select
                          value={fb.status}
                          onValueChange={(v) =>
                            handleStatusChange(fb._id, v as any)
                          }
                          disabled={updatingId === fb._id}
                        >
                          <SelectTrigger
                            className="w-28 h-7 text-xs"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <Badge
                              variant="secondary"
                              className={statusBadgeColors[fb.status] || ""}
                            >
                              {fb.status}
                            </Badge>
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="open">Open</SelectItem>
                            <SelectItem value="reviewed">Reviewed</SelectItem>
                            <SelectItem value="closed">Closed</SelectItem>
                          </SelectContent>
                        </Select>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">
                        {new Date(fb.createdAt).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3">
                        {expandedId === fb._id ? (
                          <ChevronUp className="h-4 w-4 text-muted-foreground" />
                        ) : (
                          <ChevronDown className="h-4 w-4 text-muted-foreground" />
                        )}
                      </td>
                    </tr>
                    {expandedId === fb._id && (
                      <tr>
                        <td colSpan={6} className="px-4 py-4 bg-muted/20">
                          <p className="text-sm whitespace-pre-wrap">
                            {fb.description}
                          </p>
                          <p className="text-xs text-muted-foreground mt-2">
                            Submitted: {new Date(fb.createdAt).toLocaleString()}
                          </p>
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

      {total > 20 && (
        <div className="flex justify-center gap-2">
          <button
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page === 1}
            className="px-3 py-1 text-sm border rounded disabled:opacity-50"
          >
            Previous
          </button>
          <span className="px-3 py-1 text-sm">
            Page {page} of {Math.ceil(total / 20)}
          </span>
          <button
            onClick={() => setPage((p) => p + 1)}
            disabled={page >= Math.ceil(total / 20)}
            className="px-3 py-1 text-sm border rounded disabled:opacity-50"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
