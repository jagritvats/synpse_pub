"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Activity, MessageSquare, Workflow, BarChart3 } from "lucide-react";
import { SessionList } from "@/components/admin/ai-sessions/session-list";
import { TurnList } from "@/components/admin/ai-sessions/turn-list";
import { TurnTraceViewer } from "@/components/admin/ai-sessions/turn-trace-viewer";
import { WorkflowTable } from "@/components/admin/ai-sessions/workflow-table";
import { AnalyticsPanel } from "@/components/admin/ai-sessions/analytics-panel";

export default function AISessionsPage() {
  const [days, setDays] = useState(7);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [selectedTurnId, setSelectedTurnId] = useState<string | null>(null);
  const [viewerOpen, setViewerOpen] = useState(false);

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold flex items-center gap-2">
            <Activity className="h-6 w-6" /> AI Session Inspector
          </h1>
          <p className="text-sm text-muted-foreground">
            Drill into every AI call your account fired — context layers,
            async tails, model, tokens, latency. Scoped to your own sessions.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Range</span>
          <Select value={String(days)} onValueChange={(v) => setDays(Number(v))}>
            <SelectTrigger className="w-[120px] h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="1">Last 24h</SelectItem>
              <SelectItem value="7">Last 7 days</SelectItem>
              <SelectItem value="30">Last 30 days</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <Tabs defaultValue="sessions">
        <TabsList>
          <TabsTrigger value="sessions" className="text-xs">
            <MessageSquare className="h-3 w-3 mr-1" /> Sessions
          </TabsTrigger>
          <TabsTrigger value="workflows" className="text-xs">
            <Workflow className="h-3 w-3 mr-1" /> Background Workflows
          </TabsTrigger>
          <TabsTrigger value="analytics" className="text-xs">
            <BarChart3 className="h-3 w-3 mr-1" /> Analytics
          </TabsTrigger>
        </TabsList>

        <TabsContent value="sessions" className="pt-3">
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            <div className="md:col-span-2">
              <SessionList
                days={days}
                selectedSessionId={selectedSessionId}
                onSelect={(id) => {
                  setSelectedSessionId(id);
                  setSelectedTurnId(null);
                }}
              />
            </div>
            <div className="md:col-span-3">
              <TurnList
                sessionId={selectedSessionId}
                selectedTurnId={selectedTurnId}
                onSelect={(turnId) => {
                  setSelectedTurnId(turnId);
                  setViewerOpen(true);
                }}
              />
            </div>
          </div>
        </TabsContent>

        <TabsContent value="workflows" className="pt-3">
          <WorkflowTable days={days} />
        </TabsContent>

        <TabsContent value="analytics" className="pt-3">
          <AnalyticsPanel days={days} />
        </TabsContent>
      </Tabs>

      <TurnTraceViewer
        turnId={selectedTurnId}
        open={viewerOpen}
        onClose={() => setViewerOpen(false)}
      />
    </div>
  );
}
