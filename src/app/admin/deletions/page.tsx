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
import { Button } from "@/components/ui/button";
import {
  adminApi,
  type AdminDeletionRequest,
} from "@/lib/admin-api";
import { Search, ChevronDown, ChevronUp, CheckCircle, XCircle } from "lucide-react";
import { toast } from "sonner";

const statusBadgeColors: Record<string, string> = {
  pending_verification: "bg-gray-100 text-gray-600",
  verified: "bg-amber-100 text-amber-800",
  approved: "bg-blue-100 text-blue-800",
  completed: "bg-green-100 text-green-800",
  rejected: "bg-red-100 text-red-800",
};

const statusLabels: Record<string, string> = {
  pending_verification: "Pending Verification",
  verified: "Verified",
  approved: "Approved",
  completed: "Completed",
  rejected: "Rejected",
};

export default function AdminDeletionsPage() {
  const [requests, setRequests] = useState<AdminDeletionRequest[]>([]);
  const [stats, setStats] = useState<Record<string, number>>({});
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [processingId, setProcessingId] = useState<string | null>(null);

  const fetchRequests = async () => {
    setLoading(true);
    try {
      const params: any = { page, limit: 20 };
      if (statusFilter !== "all") params.status = statusFilter;
      if (search) params.search = search;

      const [data, statsData] = await Promise.all([
        adminApi.getDeletionRequests(params),
        adminApi.getDeletionStats(),
      ]);
      setRequests(data.requests);
      setTotal(data.total);
      setStats(statsData);
    } catch (error) {
      console.error("Failed to fetch deletion requests:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRequests();
  }, [page, statusFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setPage(1);
      fetchRequests();
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const handleApprove = async (id: string) => {
    if (!confirm("This will permanently delete the user and ALL their data. This cannot be undone. Continue?")) {
      return;
    }
    setProcessingId(id);
    try {
      const result = await adminApi.approveDeletion(id);
      if (result.success) {
        toast.success(result.message);
        fetchRequests();
      } else {
        toast.error(result.message);
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to approve deletion.");
    } finally {
      setProcessingId(null);
    }
  };

  const handleReject = async (id: string) => {
    setProcessingId(id);
    try {
      const result = await adminApi.rejectDeletion(id);
      if (result.success) {
        toast.success(result.message);
        fetchRequests();
      } else {
        toast.error(result.message);
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to reject request.");
    } finally {
      setProcessingId(null);
    }
  };

  const pages = Math.ceil(total / 20);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Deletion Requests</h1>
        <p className="text-muted-foreground">{total} requests total</p>
      </div>

      {/* Stats */}
      <div className="flex flex-wrap gap-3">
        {Object.entries(stats).map(([status, count]) => (
          <div
            key={status}
            className="flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm"
          >
            <Badge variant="secondary" className={statusBadgeColors[status]}>
              {statusLabels[status] || status}
            </Badge>
            <span className="font-medium">{count}</span>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-4">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search by email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-48">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Statuses</SelectItem>
            <SelectItem value="pending_verification">Pending Verification</SelectItem>
            <SelectItem value="verified">Verified</SelectItem>
            <SelectItem value="approved">Approved</SelectItem>
            <SelectItem value="completed">Completed</SelectItem>
            <SelectItem value="rejected">Rejected</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* List */}
      {loading ? (
        <p className="text-muted-foreground py-8 text-center">Loading...</p>
      ) : requests.length === 0 ? (
        <p className="text-muted-foreground py-8 text-center">No deletion requests found.</p>
      ) : (
        <div className="space-y-2">
          {requests.map((req) => {
            const isExpanded = expandedId === req._id;
            return (
              <div
                key={req._id}
                className="rounded-lg border bg-card"
              >
                <button
                  type="button"
                  className="w-full flex items-center justify-between px-4 py-3 text-left hover:bg-muted/50 transition-colors"
                  onClick={() => setExpandedId(isExpanded ? null : req._id)}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Badge
                      variant="secondary"
                      className={statusBadgeColors[req.status]}
                    >
                      {statusLabels[req.status] || req.status}
                    </Badge>
                    <span className="font-medium truncate">{req.email}</span>
                    <span className="text-xs text-muted-foreground">
                      {new Date(req.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  {isExpanded ? (
                    <ChevronUp className="h-4 w-4 text-muted-foreground shrink-0" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />
                  )}
                </button>

                {isExpanded && (
                  <div className="px-4 pb-4 pt-1 border-t space-y-3">
                    <div className="grid grid-cols-2 gap-2 text-sm">
                      <div>
                        <span className="text-muted-foreground">User ID:</span>{" "}
                        <span className="font-mono text-xs">{req.userId}</span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Requested:</span>{" "}
                        {new Date(req.createdAt).toLocaleString()}
                      </div>
                      {req.processedAt && (
                        <div>
                          <span className="text-muted-foreground">Processed:</span>{" "}
                          {new Date(req.processedAt).toLocaleString()}
                        </div>
                      )}
                      {req.completedAt && (
                        <div>
                          <span className="text-muted-foreground">Completed:</span>{" "}
                          {new Date(req.completedAt).toLocaleString()}
                        </div>
                      )}
                    </div>
                    {req.reason && (
                      <div className="text-sm">
                        <span className="text-muted-foreground">Reason:</span>
                        <p className="mt-1 whitespace-pre-wrap text-sm bg-muted/50 rounded p-2">
                          {req.reason}
                        </p>
                      </div>
                    )}
                    {req.status === "verified" && (
                      <div className="flex gap-2 pt-2">
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={processingId === req._id}
                          onClick={() => handleApprove(req._id)}
                        >
                          <CheckCircle className="mr-1.5 h-3.5 w-3.5" />
                          {processingId === req._id ? "Processing..." : "Approve & Delete"}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={processingId === req._id}
                          onClick={() => handleReject(req._id)}
                        >
                          <XCircle className="mr-1.5 h-3.5 w-3.5" />
                          Reject
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {pages > 1 && (
        <div className="flex items-center justify-center gap-2 pt-4">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </Button>
          <span className="text-sm text-muted-foreground">
            Page {page} of {pages}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= pages}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
