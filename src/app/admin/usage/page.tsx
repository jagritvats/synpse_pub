"use client";

import { useEffect, useState } from "react";
import { adminApi, type UsageExplorerResponse } from "@/lib/admin-api";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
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
import { Badge } from "@/components/ui/badge";
import { Loader2 } from "lucide-react";

function formatTokens(value: number): string {
  return value.toLocaleString();
}

export default function AdminUsageExplorerPage() {
  const [data, setData] = useState<UsageExplorerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [days, setDays] = useState("7");
  const [family, setFamily] = useState("all");
  const [email, setEmail] = useState("");
  const [feature, setFeature] = useState("");
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const loadData = async (
    nextPage = page,
    overrides?: Partial<{
      days: string;
      family: string;
      email: string;
      feature: string;
      provider: string;
      model: string;
      search: string;
    }>
  ) => {
    setLoading(true);
    try {
      const resolvedDays = overrides?.days ?? days;
      const resolvedFamily = overrides?.family ?? family;
      const resolvedEmail = overrides?.email ?? email;
      const resolvedFeature = overrides?.feature ?? feature;
      const resolvedProvider = overrides?.provider ?? provider;
      const resolvedModel = overrides?.model ?? model;
      const resolvedSearch = overrides?.search ?? search;
      const response = await adminApi.getUsageExplorer({
        days: Number(resolvedDays),
        family: resolvedFamily === "all" ? undefined : resolvedFamily,
        email: resolvedEmail.trim() || undefined,
        feature: resolvedFeature.trim() || undefined,
        provider: resolvedProvider.trim() || undefined,
        model: resolvedModel.trim() || undefined,
        search: resolvedSearch.trim() || undefined,
        page: nextPage,
        limit: 20,
      });
      setData(response);
      setPage(nextPage);
    } catch (error) {
      console.error("Failed to load usage explorer:", error);
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData(1);
  }, [days, family]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Usage Explorer</h1>
          <p className="text-muted-foreground text-sm">
            Global token visibility with type filters and user drill-down
          </p>
        </div>
        <Select value={days} onValueChange={setDays}>
          <SelectTrigger className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="7">Last 7 days</SelectItem>
            <SelectItem value="14">Last 14 days</SelectItem>
            <SelectItem value="30">Last 30 days</SelectItem>
            <SelectItem value="90">Last 90 days</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Filters */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle>Filters</CardTitle>
          <CardDescription>Filter by usage type, user email, model, provider, or feature.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <Select value={family} onValueChange={setFamily}>
            <SelectTrigger>
              <SelectValue placeholder="Family" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All families</SelectItem>
              <SelectItem value="chat">Chat</SelectItem>
              <SelectItem value="thinking">Thinking</SelectItem>
              <SelectItem value="auxiliary">Auxiliary</SelectItem>
            </SelectContent>
          </Select>
          <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" />
          <Input value={feature} onChange={(e) => setFeature(e.target.value)} placeholder="Feature" />
          <Input value={provider} onChange={(e) => setProvider(e.target.value)} placeholder="Provider" />
          <Input value={model} onChange={(e) => setModel(e.target.value)} placeholder="Model" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" />
          <div className="sm:col-span-2 lg:col-span-3 xl:col-span-6 flex gap-3">
            <Button onClick={() => loadData(1)}>Apply Filters</Button>
            <Button
              variant="outline"
              onClick={() => {
                setFamily("all");
                setEmail("");
                setFeature("");
                setProvider("");
                setModel("");
                setSearch("");
                setPage(1);
                loadData(1, {
                  family: "all",
                  email: "",
                  feature: "",
                  provider: "",
                  model: "",
                  search: "",
                });
              }}
            >
              Clear
            </Button>
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : !data ? (
        <p className="py-8 text-center text-muted-foreground">Failed to load usage explorer.</p>
      ) : (
        <>
          {/* Summary cards — 2-col on mobile */}
          <div className="grid gap-3 grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-xs">Total Tokens</CardTitle></CardHeader>
              <CardContent className="text-xl font-semibold">{formatTokens(data.totals.totalTokens)}</CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-xs">Prompt Tokens</CardTitle></CardHeader>
              <CardContent className="text-xl font-semibold">{formatTokens(data.totals.promptTokens)}</CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-xs">Completion</CardTitle></CardHeader>
              <CardContent className="text-xl font-semibold">{formatTokens(data.totals.completionTokens)}</CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-xs">Messages</CardTitle></CardHeader>
              <CardContent className="text-xl font-semibold">{formatTokens(data.totals.totalMessages)}</CardContent>
            </Card>
            <Card className="col-span-2 md:col-span-1">
              <CardHeader className="pb-2"><CardTitle className="text-xs">Active Users</CardTitle></CardHeader>
              <CardContent className="text-xl font-semibold">{formatTokens(data.totals.activeUsers)}</CardContent>
            </Card>
          </div>

          {/* Breakdowns */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Breakdown by Family</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {data.breakdownByFamily.map((row) => (
                  <div key={row.family} className="flex items-center justify-between gap-4">
                    <Badge variant="secondary">{row.family}</Badge>
                    <div className="text-sm text-right">
                      <div className="font-medium">{formatTokens(row.totalTokens)} tokens</div>
                      <div className="text-muted-foreground">{formatTokens(row.totalMessages || 0)} messages</div>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Top Features</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {data.breakdownByFeature.slice(0, 8).map((row) => (
                  <div key={row.feature} className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="font-medium truncate">{row.feature}</div>
                      <div className="text-xs text-muted-foreground">{row.family}</div>
                    </div>
                    <div className="text-sm font-medium shrink-0">{formatTokens(row.totalTokens)}</div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          {/* Top Users — scrollable table on mobile */}
          <Card>
            <CardHeader>
              <CardTitle>Top Users</CardTitle>
              <CardDescription>Highest token consumers for the current filter set.</CardDescription>
            </CardHeader>
            <CardContent className="p-0 sm:p-6">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>User</TableHead>
                      <TableHead>Plan</TableHead>
                      <TableHead className="text-right">Tokens</TableHead>
                      <TableHead className="text-right">Prompt</TableHead>
                      <TableHead className="text-right">Completion</TableHead>
                      <TableHead className="text-right">Messages</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.users.slice(0, 10).map((user) => (
                      <TableRow key={user.userId}>
                        <TableCell>
                          <div className="font-medium">{user.username}</div>
                          <div className="text-xs text-muted-foreground">{user.email}</div>
                        </TableCell>
                        <TableCell className="capitalize">{user.plan}</TableCell>
                        <TableCell className="text-right">{formatTokens(user.totalTokens)}</TableCell>
                        <TableCell className="text-right">{formatTokens(user.promptTokens)}</TableCell>
                        <TableCell className="text-right">{formatTokens(user.completionTokens)}</TableCell>
                        <TableCell className="text-right">{formatTokens(user.totalMessages)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          {/* Usage Entries — scrollable on mobile */}
          <Card>
            <CardHeader>
              <CardTitle>Usage Entries</CardTitle>
              <CardDescription>Raw ledger rows for the current filter set.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 p-0 sm:p-6">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>When</TableHead>
                      <TableHead>User</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Model</TableHead>
                      <TableHead className="text-right">Prompt</TableHead>
                      <TableHead className="text-right">Completion</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.entries.map((entry) => (
                      <TableRow key={entry.id}>
                        <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                          {new Date(entry.timestamp).toLocaleString()}
                        </TableCell>
                        <TableCell>
                          <div className="font-medium whitespace-nowrap">{entry.username}</div>
                          <div className="text-xs text-muted-foreground">{entry.email}</div>
                        </TableCell>
                        <TableCell>
                          <div className="font-medium whitespace-nowrap">{entry.feature}</div>
                          <div className="text-xs text-muted-foreground whitespace-nowrap">
                            {entry.family} · {entry.usageSource}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="whitespace-nowrap">{entry.provider}</div>
                          <div className="text-xs text-muted-foreground">{entry.model}</div>
                        </TableCell>
                        <TableCell className="text-right">{formatTokens(entry.promptTokens)}</TableCell>
                        <TableCell className="text-right">{formatTokens(entry.completionTokens)}</TableCell>
                        <TableCell className="text-right font-medium">{formatTokens(entry.totalTokens)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <div className="flex items-center justify-between px-4 sm:px-0 pb-4 sm:pb-0">
                <p className="text-sm text-muted-foreground">
                  Page {data.pagination.page} of {Math.max(1, data.pagination.pages)}
                </p>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={data.pagination.page <= 1}
                    onClick={() => loadData(data.pagination.page - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={data.pagination.page >= data.pagination.pages}
                    onClick={() => loadData(data.pagination.page + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
