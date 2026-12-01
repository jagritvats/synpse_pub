"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Check, X, Ban, Shield, Loader2, User } from "lucide-react";
import { adminApi, type AdminUser } from "@/lib/admin-api";
import { toast } from "sonner";

interface UserTableProps {
  users: AdminUser[];
  onRefresh: () => void;
}

const statusBadge = (status: string) => {
  const variants: Record<string, string> = {
    pending: "bg-amber-100 text-amber-800",
    approved: "bg-green-100 text-green-800",
    rejected: "bg-red-100 text-red-800",
    suspended: "bg-gray-100 text-gray-800",
  };
  return (
    <Badge className={variants[status] || "bg-gray-100"}>
      {status}
    </Badge>
  );
};

const planBadge = (plan: string) => {
  const variants: Record<string, string> = {
    free: "bg-gray-100 text-gray-800",
    pro: "bg-blue-100 text-blue-800",
    max: "bg-purple-100 text-purple-800",
  };
  return (
    <Badge className={variants[plan] || "bg-gray-100"}>
      {plan}
    </Badge>
  );
};

export function UserTable({ users, onRefresh }: UserTableProps) {
  const [loadingAction, setLoadingAction] = useState<string | null>(null);

  const handleAction = async (
    action: "approve" | "reject" | "suspend",
    userId: string
  ) => {
    setLoadingAction(`${action}-${userId}`);
    try {
      if (action === "approve") await adminApi.approveUser(userId);
      else if (action === "reject") await adminApi.rejectUser(userId);
      else if (action === "suspend") await adminApi.suspendUser(userId);
      toast.success(`User ${action}d successfully`);
      onRefresh();
    } catch (error: any) {
      toast.error(`Failed to ${action} user: ${error.message}`);
    } finally {
      setLoadingAction(null);
    }
  };

  const handlePlanChange = async (userId: string, plan: string) => {
    setLoadingAction(`plan-${userId}`);
    try {
      await adminApi.changeUserPlan(userId, plan);
      toast.success(`Plan updated to ${plan}`);
      onRefresh();
    } catch (error: any) {
      toast.error(`Failed to update plan: ${error.message}`);
    } finally {
      setLoadingAction(null);
    }
  };

  const handleRoleToggle = async (userId: string, currentRole: string) => {
    const newRole = currentRole === "admin" ? "user" : "admin";
    setLoadingAction(`role-${userId}`);
    try {
      await adminApi.changeUserRole(userId, newRole);
      toast.success(`Role updated to ${newRole}`);
      onRefresh();
    } catch (error: any) {
      toast.error(`Failed to update role: ${error.message}`);
    } finally {
      setLoadingAction(null);
    }
  };

  if (users.length === 0) {
    return (
      <div className="rounded-lg border py-12 text-center text-muted-foreground text-sm">
        No users found
      </div>
    );
  }

  return (
    <>
      {/* ── Mobile card view (hidden on md+) ── */}
      <div className="md:hidden space-y-3">
        {users.map((user) => {
          const userId = user._id || user.id;
          return (
            <div key={userId} className="rounded-lg border bg-card p-4 space-y-3">
              {/* Header row: name + status */}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium truncate">{user.username}</div>
                  <div className="text-xs text-muted-foreground truncate">{user.email}</div>
                </div>
                {statusBadge(user.status)}
              </div>

              {/* Controls row: plan + role + date */}
              <div className="flex items-center gap-2 flex-wrap">
                <Select
                  value={user.plan}
                  onValueChange={(val) => handlePlanChange(userId!, val)}
                  disabled={loadingAction === `plan-${userId}`}
                >
                  <SelectTrigger className="h-8 w-24 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="free">Free</SelectItem>
                    <SelectItem value="pro">Pro</SelectItem>
                    <SelectItem value="max">Max</SelectItem>
                  </SelectContent>
                </Select>

                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs gap-1"
                  onClick={() => handleRoleToggle(userId!, user.role)}
                  disabled={loadingAction === `role-${userId}`}
                  title={`Current: ${user.role}. Click to toggle.`}
                >
                  {loadingAction === `role-${userId}` ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : user.role === "admin" ? (
                    <>
                      <Shield className="h-3 w-3 text-amber-600" />
                      Admin
                    </>
                  ) : (
                    <>
                      <User className="h-3 w-3 text-muted-foreground" />
                      User
                    </>
                  )}
                </Button>

                <span className="text-xs text-muted-foreground ml-auto">
                  {new Date(user.createdAt).toLocaleDateString()}
                </span>
              </div>

              {/* Action buttons */}
              <div className="flex items-center gap-2 pt-1">
                {user.status === "pending" && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1 text-xs text-green-700 border-green-200 hover:bg-green-50"
                      onClick={() => handleAction("approve", userId!)}
                      disabled={loadingAction === `approve-${userId}`}
                    >
                      {loadingAction === `approve-${userId}` ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Check className="h-3 w-3" />
                      )}
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1 text-xs text-red-700 border-red-200 hover:bg-red-50"
                      onClick={() => handleAction("reject", userId!)}
                      disabled={loadingAction === `reject-${userId}`}
                    >
                      {loadingAction === `reject-${userId}` ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <X className="h-3 w-3" />
                      )}
                      Reject
                    </Button>
                  </>
                )}
                {user.status === "approved" && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1 text-xs"
                    onClick={() => handleAction("suspend", userId!)}
                    disabled={loadingAction === `suspend-${userId}`}
                  >
                    {loadingAction === `suspend-${userId}` ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Ban className="h-3 w-3 text-gray-600" />
                    )}
                    Suspend
                  </Button>
                )}
                {(user.status === "rejected" || user.status === "suspended") && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1 text-xs text-green-700 border-green-200 hover:bg-green-50"
                    onClick={() => handleAction("approve", userId!)}
                    disabled={loadingAction === `approve-${userId}`}
                  >
                    {loadingAction === `approve-${userId}` ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Check className="h-3 w-3" />
                    )}
                    Re-approve
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* ── Desktop table view (hidden below md) ── */}
      <div className="hidden md:block rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>User</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Plan</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Joined</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {users.map((user) => {
              const userId = user._id || user.id;
              return (
                <TableRow key={userId}>
                  <TableCell>
                    <div>
                      <div className="font-medium">{user.username}</div>
                      <div className="text-sm text-muted-foreground">
                        {user.email}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>{statusBadge(user.status)}</TableCell>
                  <TableCell>
                    <Select
                      value={user.plan}
                      onValueChange={(val) => handlePlanChange(userId!, val)}
                      disabled={loadingAction === `plan-${userId}`}
                    >
                      <SelectTrigger className="w-24">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="free">Free</SelectItem>
                        <SelectItem value="pro">Pro</SelectItem>
                        <SelectItem value="max">Max</SelectItem>
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleRoleToggle(userId!, user.role)}
                      disabled={loadingAction === `role-${userId}`}
                      title={`Current: ${user.role}. Click to toggle.`}
                    >
                      {user.role === "admin" ? (
                        <Shield className="h-4 w-4 text-amber-600" />
                      ) : (
                        <span className="text-xs text-muted-foreground">user</span>
                      )}
                    </Button>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {new Date(user.createdAt).toLocaleDateString()}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      {user.status === "pending" && (
                        <>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleAction("approve", userId!)}
                            disabled={loadingAction === `approve-${userId}`}
                            title="Approve"
                          >
                            {loadingAction === `approve-${userId}` ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Check className="h-4 w-4 text-green-600" />
                            )}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleAction("reject", userId!)}
                            disabled={loadingAction === `reject-${userId}`}
                            title="Reject"
                          >
                            {loadingAction === `reject-${userId}` ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <X className="h-4 w-4 text-red-600" />
                            )}
                          </Button>
                        </>
                      )}
                      {user.status === "approved" && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleAction("suspend", userId!)}
                          disabled={loadingAction === `suspend-${userId}`}
                          title="Suspend"
                        >
                          {loadingAction === `suspend-${userId}` ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Ban className="h-4 w-4 text-gray-600" />
                          )}
                        </Button>
                      )}
                      {(user.status === "rejected" || user.status === "suspended") && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleAction("approve", userId!)}
                          disabled={loadingAction === `approve-${userId}`}
                          title="Re-approve"
                        >
                          {loadingAction === `approve-${userId}` ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Check className="h-4 w-4 text-green-600" />
                          )}
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
