export type MessageRole = "user" | "assistant" | "system";
export type MessageStatus = "PENDING" | "PROCESSING" | "COMPLETED" | "ERROR";

export interface PlanFeatures {
  thinking: boolean;
  activities: boolean;
  telegram: boolean;
  social: boolean;
  imageGeneration: boolean;
  voiceNotes: boolean;
  // Journal-first pivot: AI threads + in-journal AI are paid add-ons.
  chat?: boolean;
  journalAI?: boolean;
}

export interface AppMaintenanceConfig {
  enabled: boolean;
  title: string;
  message: string;
}

export interface AppAnnouncement {
  id: string;
  title: string;
  message: string;
  enabled: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface ImageAttachment {
  id: string;
  type: "image";
  url: string;
  mimeType: string;
  width?: number;
  height?: number;
  thumbnailUrl?: string;
  source: "user_upload" | "ai_generated";
  generationPrompt?: string;
}

export interface Message {
  id: string;
  sessionId: string;
  role: MessageRole;
  content: string;
  timestamp: Date;
  status?: MessageStatus;
  clientTempId?: string; // For matching SSE updates with client-generated messages
  metadata?: {
    activityId?: string;
    activityType?: string;
    activityName?: string;
    error?: boolean;
    errorMessage?: string;
    // Action execution fields
    actionExecuted?: boolean;
    actionId?: string;
    actionName?: string;
    actionSuccess?: boolean;
    actionMessage?: string;
    [key: string]: any;
  };
  attachments?: ImageAttachment[];
  isDeleted?: boolean; // Flag to mark the message as deleted
}

export type SessionStatus = "active" | "archived" | "favorite";

export interface Folder {
  id: string;
  name: string;
  description: string;
  tags: string[];
  suggestedTags: string[];
  isIsolated: boolean;
  color?: string;
  icon?: string;
  sortOrder: number;
  createdAt: Date;
}

export type Thread = {
  id: string;
  title: string;
  sessionId: string;
  userId: string;
  status: SessionStatus;
  lastActive: Date;
  messages: Message[];
  metadata?: Record<string, any>;
  deletedAt?: string;
  folderId?: string | null;
};

export type Mood = {
  emoji: string;
  description: string;
};

// --- Notification Preferences ---
// Mirrors server/src/models/user-state.model.ts (IDailyReflectionPrefs / INotificationPrefs)
export interface DailyReflectionPrefs {
  enabled: boolean;
  hourLocal: number;       // 0-23, hour of day in user's local timezone
  timezone: string;        // IANA, e.g. "America/Los_Angeles"
  lastSentDate?: string;   // YYYY-MM-DD
}

export interface NotificationPrefs {
  dailyReflection?: DailyReflectionPrefs;
}

export interface AdminMobileNotificationTestRequest {
  email: string;
  title: string;
  body: string;
}

export interface AdminMobileNotificationTestResponse {
  message: string;
  recipient: {
    userId: string;
    username: string;
    email: string;
  };
  registeredDeviceTokens: number;
  expoDeviceTokens: number;
  sent: number;
}

// Import the new API client
import { apiClient } from "@/lib/api-client";
import { storeAuthToken } from "@/lib/offline-queue";
import { enqueueMessage } from "@/lib/offline-queue";

// --- API Definitions using apiClient --- G

/**
 * Build an authenticated URL for uploaded images.
 * img tags can't send Authorization headers, so we pass token as query param.
 */
export function getImageUrl(path: string): string {
  const isProduction = process.env.NODE_ENV === "production";
  const base = process.env.NEXT_PUBLIC_EXPRESS_API_BASE_URL || (isProduction ? "" : "http://localhost:5000");
  const token = typeof window !== "undefined" ? localStorage.getItem("authToken") : null;
  return `${base}${path}${token ? `?token=${encodeURIComponent(token)}` : ""}`;
}

export const chatApi = {
  // Fetches threads (sessions) for the current user with cursor-based pagination
  fetchThreads: async (before?: string): Promise<{ threads: Thread[]; hasMore: boolean; oldestTimestamp: string | null }> => {
    try {
      const params = new URLSearchParams();
      params.set('limit', '10');
      if (before) params.set('before', before);

      const data: any = await apiClient(`/chat/sessions?${params.toString()}`);

      // Map backend sessions to frontend Threads
      const threads = (data.sessions || []).map((session: any) => ({
        id: session._id,
        sessionId: session._id,
        title:
          session.metadata?.title || `Session ${session._id.substring(0, 5)}`,
        userId: session.userId,
        status: session.metadata?.status || "active",
        lastActive: new Date(session.updatedAt || session.createdAt),
        messages: [],
        metadata: session.metadata,
        folderId: session.folderId || null,
      }));
      return {
        threads,
        hasMore: data.hasMore ?? false,
        oldestTimestamp: data.oldestTimestamp ?? null,
      };
    } catch (error) {
      console.error("Failed to fetch threads:", error);
      return { threads: [], hasMore: false, oldestTimestamp: null };
    }
  },

  // Creates a new thread (session), optionally inside a folder
  createThread: async (title: string, folderId?: string | null): Promise<Thread | null> => {
    try {
      const newSession: any = await apiClient("/chat/sessions", {
        method: "POST",
        body: {
          metadata: {
            title: title,
            status: "active",
          },
          folderId: folderId || undefined,
        },
      });

      return {
        id: newSession._id,
        sessionId: newSession._id,
        title: newSession.metadata?.title || title,
        userId: newSession.userId,
        status: newSession.metadata?.status || "active",
        lastActive: new Date(newSession.updatedAt || newSession.createdAt),
        messages: [],
        metadata: newSession.metadata,
        folderId: newSession.folderId || null,
      };
    } catch (error) {
      console.error("Failed to create thread:", error);
      return null;
    }
  },

  // Fetches messages for a specific thread (session) with cursor-based pagination
  fetchMessages: async (sessionId: string, before?: string): Promise<{ messages: Message[]; hasMore: boolean; oldestTimestamp: string | null }> => {
    const backendSessionId = sessionId;
    try {
      const params = new URLSearchParams();
      params.set('limit', '30');
      if (before) params.set('before', before);

      const data: any = await apiClient(
        `/chat/${backendSessionId}/messages?${params.toString()}`
      );

      const messages = (data.messages || []).map((msg: any) => ({
        id: msg._id,
        content: msg.content,
        role: msg.role,
        timestamp: new Date(msg.timestamp),
        sessionId: msg.sessionId,
        status: msg.status,
        metadata: msg.metadata,
        attachments: msg.attachments,
      }));

      return {
        messages,
        hasMore: data.hasMore ?? false,
        oldestTimestamp: data.oldestTimestamp ?? null,
      };
    } catch (error: any) {
      // Handle 404 specifically
      if (error.status === 404) {
        console.warn(
          `Session ${backendSessionId} not found, returning empty messages.`
        );
        return { messages: [], hasMore: false, oldestTimestamp: null };
      }
      console.error(
        `Failed to fetch messages for session ${backendSessionId}:`,
        error
      );
      return { messages: [], hasMore: false, oldestTimestamp: null };
    }
  },

  // Sends a message to a specific thread (session)
  sendMessage: async (
    sessionId: string,
    messageContent: string,
    clientTempId: string,
    attachmentIds?: string[]
  ): Promise<void> => {
    const backendSessionId = sessionId;

    // Queue message for later if offline
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      await enqueueMessage({
        id: clientTempId,
        sessionId: backendSessionId,
        content: messageContent,
        clientTempId,
        timestamp: Date.now(),
      });
      // Register for Background Sync if available
      if ("serviceWorker" in navigator && "SyncManager" in window) {
        const reg = await navigator.serviceWorker.ready;
        await (reg as any).sync.register("send-messages");
      }
      return;
    }

    try {
      await apiClient(`/chat/${backendSessionId}/message`, {
        method: "POST",
        body: {
          message: messageContent,
          clientTempId: clientTempId,
          attachmentIds,
        },
      });
    } catch (error) {
      console.error(
        `Failed to send message to session ${backendSessionId}:`,
        error
      );
      throw error; // Re-throw for UI handling
    }
  },

  uploadImage: async (
    sessionId: string,
    file: File
  ): Promise<ImageAttachment> => {
    const formData = new FormData();
    formData.append("image", file);

    return apiClient(`/chat/${sessionId}/upload`, {
      method: "POST",
      body: formData,
    });
  },

  // Update session status (e.g., favorite, archive)
  updateSessionStatus: async (
    sessionId: string,
    status: SessionStatus
  ): Promise<boolean> => {
    const backendSessionId = sessionId;
    try {
      await apiClient(`/chat/sessions/${backendSessionId}/status`, {
        method: "PATCH",
        body: { status: status },
      });
      return true;
    } catch (error: any) {
      console.error(
        `Error updating status for session ${backendSessionId}:`,
        error
      );
      return false;
    }
  },

  // Soft delete a message
  deleteMessage: async (
    sessionId: string,
    messageId: string
  ): Promise<boolean> => {
    try {
      await apiClient(`/chat/${sessionId}/messages/${messageId}`, {
        method: "DELETE",
      });
      return true;
    } catch (error: any) {
      console.error(`Error deleting message ${messageId}:`, error);
      return false;
    }
  },

  // Restore a soft-deleted message
  restoreMessage: async (
    sessionId: string,
    messageId: string
  ): Promise<boolean> => {
    try {
      await apiClient(`/chat/${sessionId}/messages/${messageId}/restore`, {
        method: "PATCH",
      });
      return true;
    } catch (error: any) {
      console.error(`Error restoring message ${messageId}:`, error);
      return false;
    }
  },

  // Fetch action logs for a message
  getActionLogsForMessage: async (messageId: string): Promise<any[]> => {
    try {
      const response = await apiClient(`/action-logs/message/${messageId}`);
      return response.actionLogs || [];
    } catch (error) {
      console.error(
        `Error fetching action logs for message ${messageId}:`,
        error
      );
      return [];
    }
  },

  // Fetch action logs for a session
  getActionLogsForSession: async (sessionId: string): Promise<any[]> => {
    try {
      const response = await apiClient(`/action-logs/session/${sessionId}`);
      return response.actionLogs || [];
    } catch (error) {
      console.error(
        `Error fetching action logs for session ${sessionId}:`,
        error
      );
      return [];
    }
  },

  // Rename a session
  renameSession: async (sessionId: string, title: string): Promise<boolean> => {
    try {
      await apiClient(`/chat/sessions/${sessionId}/title`, {
        method: "PATCH",
        body: { title },
      });
      return true;
    } catch (error) {
      console.error(`Error renaming session ${sessionId}:`, error);
      return false;
    }
  },

  // Soft-delete a session (30-day retention)
  deleteSession: async (sessionId: string): Promise<boolean> => {
    try {
      await apiClient(`/chat/sessions/${sessionId}`, { method: "DELETE" });
      return true;
    } catch (error) {
      console.error(`Error deleting session ${sessionId}:`, error);
      return false;
    }
  },

  // Restore a soft-deleted session
  restoreSession: async (sessionId: string): Promise<Thread | null> => {
    try {
      const session: any = await apiClient(`/chat/sessions/${sessionId}/restore`, { method: "POST" });
      return {
        id: session._id,
        sessionId: session._id,
        title: session.metadata?.title || `Session ${session._id.substring(0, 5)}`,
        userId: session.userId,
        status: session.metadata?.status || "active",
        lastActive: new Date(session.updatedAt || session.createdAt),
        messages: [],
        metadata: session.metadata,
        folderId: session.folderId || null,
      };
    } catch (error) {
      console.error(`Error restoring session ${sessionId}:`, error);
      return null;
    }
  },

  // Fetch soft-deleted sessions
  fetchDeletedThreads: async (): Promise<Thread[]> => {
    try {
      const sessions: any[] = await apiClient("/chat/sessions/deleted");
      return sessions.map((session: any) => ({
        id: session._id,
        sessionId: session._id,
        title: session.metadata?.title || `Session ${session._id.substring(0, 5)}`,
        userId: session.userId,
        status: session.metadata?.status || "active",
        lastActive: new Date(session.updatedAt || session.createdAt),
        messages: [],
        metadata: session.metadata,
        deletedAt: session.deletedAt,
        folderId: session.folderId || null,
      }));
    } catch (error) {
      console.error("Failed to fetch deleted threads:", error);
      return [];
    }
  },

  // Branch a session from a specific message
  branchSession: async (sessionId: string, messageId: string): Promise<Thread | null> => {
    try {
      const session: any = await apiClient(`/chat/sessions/${sessionId}/branch`, {
        method: "POST",
        body: { messageId },
      });
      return {
        id: session._id,
        sessionId: session._id,
        title: session.metadata?.title || "Branch",
        userId: session.userId,
        status: session.metadata?.status || "active",
        lastActive: new Date(session.updatedAt || session.createdAt),
        messages: [],
        metadata: session.metadata,
        folderId: session.folderId || null,
      };
    } catch (error) {
      console.error(`Error branching session ${sessionId}:`, error);
      return null;
    }
  },

  // --- Folder API ---

  fetchFolders: async (): Promise<Folder[]> => {
    try {
      const folders: any[] = await apiClient("/folders");
      return folders.map((f: any) => ({
        id: f._id,
        name: f.name,
        description: f.description || "",
        tags: f.tags || [],
        suggestedTags: f.suggestedTags || [],
        isIsolated: f.isIsolated || false,
        color: f.color,
        icon: f.icon,
        sortOrder: f.sortOrder ?? 0,
        createdAt: new Date(f.createdAt),
      }));
    } catch (error) {
      console.error("Failed to fetch folders:", error);
      return [];
    }
  },

  createFolder: async (data: { name: string; description?: string; isIsolated?: boolean; color?: string; icon?: string }): Promise<Folder | null> => {
    try {
      const f: any = await apiClient("/folders", { method: "POST", body: data });
      return {
        id: f._id,
        name: f.name,
        description: f.description || "",
        tags: f.tags || [],
        suggestedTags: f.suggestedTags || [],
        isIsolated: f.isIsolated || false,
        color: f.color,
        icon: f.icon,
        sortOrder: f.sortOrder ?? 0,
        createdAt: new Date(f.createdAt),
      };
    } catch (error) {
      console.error("Failed to create folder:", error);
      return null;
    }
  },

  updateFolder: async (folderId: string, data: Partial<Pick<Folder, "name" | "description" | "isIsolated" | "color" | "icon" | "tags">>): Promise<Folder | null> => {
    try {
      const f: any = await apiClient(`/folders/${folderId}`, { method: "PATCH", body: data });
      return {
        id: f._id,
        name: f.name,
        description: f.description || "",
        tags: f.tags || [],
        suggestedTags: f.suggestedTags || [],
        isIsolated: f.isIsolated || false,
        color: f.color,
        icon: f.icon,
        sortOrder: f.sortOrder ?? 0,
        createdAt: new Date(f.createdAt),
      };
    } catch (error) {
      console.error(`Failed to update folder ${folderId}:`, error);
      return null;
    }
  },

  deleteFolder: async (folderId: string): Promise<boolean> => {
    try {
      await apiClient(`/folders/${folderId}`, { method: "DELETE" });
      return true;
    } catch (error) {
      console.error(`Failed to delete folder ${folderId}:`, error);
      return false;
    }
  },

  moveSessionToFolder: async (sessionId: string, folderId: string | null): Promise<boolean> => {
    try {
      await apiClient(`/chat/sessions/${sessionId}/folder`, {
        method: "PATCH",
        body: { folderId },
      });
      return true;
    } catch (error) {
      console.error(`Failed to move session ${sessionId} to folder:`, error);
      return false;
    }
  },

  reorderFolders: async (orderedIds: string[]): Promise<boolean> => {
    try {
      await apiClient("/folders/reorder", { method: "PATCH", body: { orderedIds } });
      return true;
    } catch (error) {
      console.error("Failed to reorder folders:", error);
      return false;
    }
  },

  // --- SSE Listener Setup --- G
  // Note: EventSource doesn't easily support custom headers like Authorization.
  // We'll need to pass the token via query parameter, requiring backend adjustment.
  listenToSessionEvents: (
    sessionId: string,
    onMessage: (message: Message) => void,
    onStatusUpdate: (update: any) => void,
    onTyping: (typing: any) => void,
    onActivityUpdate?: (activityUpdate: any) => void,
    onConnectionStatusChange?: (status: "connected" | "reconnecting" | "disconnected") => void,
    onStreamStart?: (messageId: string) => void,
    onStreamToken?: (messageId: string, token: string) => void,
    onActionProgress?: (data: { messageId: string; actionName: string; status: string }) => void
  ) => {
    const backendSessionId = sessionId;
    let eventSource: EventSource | null = null;
    let reconnectAttempts = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    let lastMessageTimestamp: string | null = null;

    const connect = () => {
      const isProduction = process.env.NODE_ENV === "production";
      const backendBaseUrl =
        process.env.NEXT_PUBLIC_EXPRESS_API_BASE_URL ||
        (isProduction ? "/api" : "http://localhost:5000/api");

      const connectWithToken = (token: string) => {
        const url = `${backendBaseUrl}/chat/${backendSessionId}/events?token=${encodeURIComponent(
          token
        )}`;

        eventSource = new EventSource(url);

        eventSource.onopen = () => {
          const wasReconnect = reconnectAttempts > 0;
          reconnectAttempts = 0; // Reset backoff on successful connection
          onConnectionStatusChange?.("connected");

          // Catch up on missed messages after reconnect
          if (wasReconnect && lastMessageTimestamp) {
            fetch(
              `${backendBaseUrl}/chat/${backendSessionId}/messages?since=${encodeURIComponent(lastMessageTimestamp)}`,
              { headers: { Authorization: `Bearer ${token}` } }
            )
              .then((r) => (r.ok ? r.json() : { messages: [] }))
              .then((data: any) => {
                const msgs = data.messages || data;
                (Array.isArray(msgs) ? msgs : []).forEach((m: any) =>
                  onMessage({
                    id: m._id || m.id,
                    content: m.content,
                    role: m.role,
                    timestamp: new Date(m.timestamp),
                    sessionId: m.sessionId,
                    status: m.status,
                    metadata: m.metadata,
                    attachments: m.attachments,
                  } as Message)
                );
              })
              .catch(() => {});
          }
        };

        eventSource.addEventListener("messageUpdate", (event) => {
          try {
            const messageData = JSON.parse(event.data);
            const mappedMessage = {
              id: messageData.messageId,
              clientTempId: messageData.clientTempId,
              content: messageData.content,
              role: messageData.role,
              timestamp: new Date(messageData.timestamp),
              sessionId: messageData.sessionId,
              status: messageData.status,
              metadata: messageData.metadata,
              attachments: messageData.attachments,
            } as Message & { clientTempId?: string };
            onMessage(mappedMessage);
            lastMessageTimestamp = messageData.timestamp || new Date().toISOString();
          } catch (e) {
            console.error("Error parsing messageUpdate event:", event.data, e);
          }
        });

        eventSource.addEventListener("statusUpdate", (event) => {
          try {
            const statusData = JSON.parse(event.data);
            onStatusUpdate(statusData);
          } catch (e) {
            console.error("Error parsing statusUpdate event:", event.data, e);
          }
        });

        eventSource.addEventListener("typing", (event) => {
          try {
            const typingData = JSON.parse(event.data);
            onTyping(typingData);
          } catch (e) {
            console.error("Error parsing typing event:", event.data, e);
          }
        });

        if (onActivityUpdate) {
          eventSource.addEventListener("activityUpdate", (event) => {
            try {
              const activityData = JSON.parse(event.data);
              onActivityUpdate(activityData);
            } catch (e) {
              console.error("Error parsing activityUpdate event:", event.data, e);
            }
          });
        }

        if (onStreamStart) {
          eventSource.addEventListener("streamStart", (event) => {
            try {
              const data = JSON.parse(event.data);
              onStreamStart(data.messageId);
            } catch (e) {
              console.error("Error parsing streamStart event:", event.data, e);
            }
          });
        }

        if (onStreamToken) {
          eventSource.addEventListener("streamToken", (event) => {
            try {
              const data = JSON.parse(event.data);
              onStreamToken("", data.token);
            } catch (e) {
              console.error("Error parsing streamToken event:", event.data, e);
            }
          });
        }

        if (onActionProgress) {
          eventSource.addEventListener("actionProgress", (event) => {
            try {
              onActionProgress(JSON.parse(event.data));
            } catch (e) {
              console.error("Error parsing actionProgress event:", event.data, e);
            }
          });
        }

        eventSource.onerror = async () => {
          onTyping?.({ isTyping: false });
          onConnectionStatusChange?.("reconnecting");
          eventSource?.close();

          if (reconnectAttempts >= 5) {
            onConnectionStatusChange?.("disconnected");
            return;
          }

          reconnectAttempts++;

          // Try to refresh the access token — but don't let failure block reconnection.
          // The refresh endpoint requires an httpOnly refreshToken cookie.
          // If that cookie is missing, the refresh will fail silently and we'll
          // reconnect with the existing localStorage token (which may still be valid).
          try {
            const refreshData = await apiClient<{ accessToken: string; user?: unknown }>(
              "/auth/refresh",
              {
                method: "POST",
                body: { clientType: "web" },
                includeAuth: false,
                targetBackend: "express",
              }
            );
            if (refreshData?.accessToken) {
              localStorage.setItem("authToken", refreshData.accessToken);
              document.cookie = `authToken=${refreshData.accessToken}; path=/; max-age=${24 * 60 * 60}; SameSite=Lax`;
              storeAuthToken(refreshData.accessToken).catch(() => {});
            }
          } catch {
            // Refresh failed (likely missing refreshToken cookie).
            // Fall through — reconnect will use existing token from localStorage.
          }

          // Always attempt reconnect — the existing token may still be valid
          const existingToken = localStorage.getItem("authToken");
          if (!existingToken) {
            onConnectionStatusChange?.("disconnected");
            return;
          }

          const delay = Math.min(1000 * 2 ** reconnectAttempts, 10000);
          reconnectTimer = setTimeout(connect, delay);
        };
      };

      const token = localStorage.getItem("authToken");
      if (token) {
        connectWithToken(token);
        return;
      }

      apiClient<{ accessToken: string; user?: unknown }>("/auth/refresh", {
        method: "POST",
        body: { clientType: "web" },
        includeAuth: false,
        targetBackend: "express",
      })
        .then((refreshData) => {
          if (!refreshData?.accessToken) {
            throw new Error("No access token returned");
          }
          localStorage.setItem("authToken", refreshData.accessToken);
          document.cookie = `authToken=${refreshData.accessToken}; path=/; max-age=${24 * 60 * 60}; SameSite=Lax`;
          storeAuthToken(refreshData.accessToken).catch(() => {});
          connectWithToken(refreshData.accessToken);
        })
        .catch(() => {
          console.warn(
            `SSE Connection Aborted: No auth token found for session ${backendSessionId}. User needs to log in.`
          );
        });
    };

    connect(); // Initial connection attempt

    // Return cleanup function
    return () => {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      eventSource?.close();
    };
  },
};
