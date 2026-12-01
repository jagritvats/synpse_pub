'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { Menu, Settings, Archive, LogIn, LogOut, User as UserIcon, Trash2, MoreHorizontal, Lock, Edit2, Trash, ChevronRight, ChevronDown, Loader2, PlusCircle, BookOpen } from 'lucide-react'
import { Thread, Message, Mood, Folder, chatApi } from '@/types/types'
import ThreadItem from '@/app/components/interact/thread-item'
import ChatView from '@/app/components/interact/chat-view'
import SessionsView from '@/app/components/interact/sessions-view'
import FolderDialog from '@/app/components/interact/folder-dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { MessageListSkeleton } from '@/components/skeletons/message-skeleton'
import { ThreadListSkeleton } from '@/components/skeletons/thread-skeleton'
import { toast } from "sonner"
import { fetchUserMood, fetchUserJournal, fetchRecentThought } from '@/lib/settings-api'
import { cacheSet, cacheGet } from '@/lib/offline-cache'
import { useOnlineStatus } from '@/hooks/use-online-status'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { useAuth } from '@/context/auth-context'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import Link from 'next/link'
import AppHeader from '@/components/layout/AppHeader'
import NewSessionDialog from '@/app/components/interact/NewSessionDialog'
import { cacheThreads, getCachedThreads, cacheMessages, getCachedMessages } from '@/lib/conversation-cache'
import { RateLimitDialog } from '@/components/chat/rate-limit-dialog'

export default function SerendipityCompanion() {
  const { user, isAuthenticated, isApproved, isLoading: isAuthLoading, logout } = useAuth()
  const isOnline = useOnlineStatus()
  const router = useRouter()
  const searchParams = useSearchParams()
  const [allThreads, setAllThreads] = useState<Thread[]>([])
  const [displayThreads, setDisplayThreads] = useState<Thread[]>([])
  const [activeThreadId, setActiveThreadId] = useState<string>('')
  const [currentMessages, setCurrentMessages] = useState<Message[]>([])
  const [isLoadingMessages, setIsLoadingMessages] = useState<boolean>(false)
  const [hasMoreMessages, setHasMoreMessages] = useState<boolean>(false)
  const [oldestTimestamp, setOldestTimestamp] = useState<string | null>(null)
  const [isLoadingOlder, setIsLoadingOlder] = useState<boolean>(false)
  const [isSendingMessage, setIsSendingMessage] = useState<boolean>(false)
  const [isTyping, setIsTyping] = useState<boolean>(false)
  const [journal, setJournal] = useState('')
  const [connectionLevel, setConnectionLevel] = useState(50)
  const [sseConnectionStatus, setSSEConnectionStatus] = useState<"connected" | "reconnecting" | "disconnected">("connected")
  const [companionThought, setCompanionThought] = useState('')
  const [userMood, setUserMood] = useState<Mood>({ emoji: '😊', description: 'Content' })
  const [isSidebarOpen, setIsSidebarOpen] = useState(false)
  const [isLoadingThreads, setIsLoadingThreads] = useState(true)
  const [hasMoreThreads, setHasMoreThreads] = useState(false)
  const [oldestThreadTimestamp, setOldestThreadTimestamp] = useState<string | null>(null)
  const [isLoadingMoreThreads, setIsLoadingMoreThreads] = useState(false)
  const [activeView, setActiveView] = useState<'chat' | 'sessions'>('chat')
  const [isArchiveOpen, setIsArchiveOpen] = useState(false)
  const [isDeletedOpen, setIsDeletedOpen] = useState(false)
  const [deletedThreads, setDeletedThreads] = useState<Thread[]>([])
  const [isNewSessionDialogOpen, setIsNewSessionDialogOpen] = useState(false)
  const [folders, setFolders] = useState<Folder[]>([])
  const [folderCollapseState, setFolderCollapseState] = useState<Record<string, boolean>>({})
  const [isFolderDialogOpen, setIsFolderDialogOpen] = useState(false)
  const [editingFolder, setEditingFolder] = useState<Folder | null>(null)
  const [pendingMoveSessionId, setPendingMoveSessionId] = useState<string | null>(null)
  const [rateLimitState, setRateLimitState] = useState<{ open: boolean; resetAt: string | null }>({ open: false, resetAt: null })

  useEffect(() => {
    if (!isAuthLoading && !isAuthenticated) {
      router.replace('/login');
    } else if (!isAuthLoading && isAuthenticated && !isApproved) {
      router.replace('/pending-approval');
    }
  }, [isAuthLoading, isAuthenticated, isApproved, router]);

  // Load folder collapse state from localStorage
  useEffect(() => {
    try {
      const saved = localStorage.getItem('synapse-folder-collapse');
      if (saved) setFolderCollapseState(JSON.parse(saved));
    } catch { /* ignore */ }
  }, []);

  // Persist folder collapse state
  const toggleFolderCollapse = useCallback((folderId: string) => {
    setFolderCollapseState(prev => {
      const next = { ...prev, [folderId]: !prev[folderId] };
      try { localStorage.setItem('synapse-folder-collapse', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, []);

  // Fetch folders
  useEffect(() => {
    if (!isAuthLoading && isAuthenticated) {
      chatApi.fetchFolders().then(setFolders).catch(() => {});
    }
  }, [isAuthLoading, isAuthenticated]);

  const empathicResponses = [
    "I'm here for you. Want to talk about it?",
    "That sounds challenging. How are you coping?",
    "I'm glad you shared that with me. How can I support you?",
    "It's okay to feel that way. What do you need right now?",
    "I appreciate your openness. Let's explore this together.",
  ]

  // Listen for service worker messages (e.g., offline queue auth failure)
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const handler = (event: MessageEvent) => {
      if (event.data?.type === 'AUTH_EXPIRED_QUEUE_BLOCKED') {
        toast.error(`Log in again to send ${event.data.queueSize} queued message(s).`);
      }
    };
    navigator.serviceWorker.addEventListener('message', handler);
    return () => navigator.serviceWorker.removeEventListener('message', handler);
  }, []);

  // Load persisted mood, journal, and companion thought on mount (with offline cache)
  useEffect(() => {
    if (!isAuthLoading && isAuthenticated) {
      fetchUserMood().then(res => {
        if (res?.mood) { setUserMood(res.mood); cacheSet("user-state", "mood", res.mood); }
      }).catch(async () => {
        const cached = await cacheGet<Mood>("user-state", "mood");
        if (cached) setUserMood(cached);
      });
      fetchUserJournal().then(res => {
        if (res?.journal) { setJournal(res.journal); cacheSet("user-state", "journal", res.journal); }
      }).catch(async () => {
        const cached = await cacheGet<string>("user-state", "journal");
        if (cached) setJournal(cached);
      });
      fetchRecentThought().then(thought => {
        if (thought?.thought) { setCompanionThought(thought.thought); cacheSet("companion-state", "recentThought", thought.thought); }
      }).catch(async () => {
        const cached = await cacheGet<string>("companion-state", "recentThought");
        if (cached) setCompanionThought(cached);
      });
    }
  }, [isAuthLoading, isAuthenticated]);

  useEffect(() => {
    let isCancelled = false;
    if (!isAuthLoading && isAuthenticated) {
      const querySessionId = searchParams.get('sessionId');
      let initialSessionId: string | null = null;

      if (querySessionId) {
        initialSessionId = querySessionId;
      } else if (user) {
        initialSessionId = `global-${user.id}`;
      } else {
        initialSessionId = ''; // Ensure it's always a string
      }

      setActiveThreadId(prevId => {
        if (prevId !== initialSessionId && initialSessionId) {
          return initialSessionId;
        }
        return prevId;
      });

      const fetchInitialData = async () => {
        if (isCancelled) return;
        setIsLoadingThreads(true);
        try {
          const result = await chatApi.fetchThreads()
          if (isCancelled) return;
          setAllThreads(result.threads)
          const threadsForSidebar = result.threads.filter(t => !t.sessionId.startsWith('global-'));
          setDisplayThreads(threadsForSidebar)
          setHasMoreThreads(result.hasMore)
          setOldestThreadTimestamp(result.oldestTimestamp)
          cacheThreads(result.threads) // Cache for offline
        } catch (error) {
          if (isCancelled) return;
          console.error("Error fetching initial threads:", error);
          // Fall back to cached threads when offline
          const cached = await getCachedThreads()
          if (!isCancelled && cached.length > 0) {
            setAllThreads(cached)
            setDisplayThreads(cached.filter(t => !t.sessionId.startsWith('global-')))
          }
        } finally {
          if (!isCancelled) setIsLoadingThreads(false);
        }
      }
      if (user) {
        fetchInitialData()
      } else {
        setAllThreads([]);
        setDisplayThreads([]);
        setActiveThreadId('');
      }
    } else if (!isAuthLoading && !isAuthenticated) {
      setAllThreads([]);
      setDisplayThreads([]);
      setActiveThreadId('');
    }

    return () => { isCancelled = true; };
  }, [isAuthLoading, isAuthenticated, user, searchParams]);

  useEffect(() => {
    if (!activeThreadId || isAuthLoading || !isAuthenticated) return

    let isCancelled = false;

    const fetchMessages = async () => {
      setIsLoadingMessages(true)
      setCurrentMessages([])
      setHasMoreMessages(false)
      setOldestTimestamp(null)
      try {
        const result = await chatApi.fetchMessages(activeThreadId)
        if (!isCancelled) {
          setCurrentMessages(result.messages)
          setHasMoreMessages(result.hasMore)
          setOldestTimestamp(result.oldestTimestamp)
          cacheMessages(activeThreadId, result.messages) // Cache for offline
        }
      } catch (error) {
        console.error("Error fetching messages:", error)
        if (!isCancelled) {
          // Fall back to cached messages when offline
          const cached = await getCachedMessages(activeThreadId)
          if (cached.length > 0) {
            setCurrentMessages(cached)
          } else {
            toast.error("Could not load messages for this session.")
          }
        }
      } finally {
        if (!isCancelled) {
          setIsLoadingMessages(false)
        }
      }
    }

    fetchMessages()

    return () => {
      isCancelled = true;
    };
  }, [activeThreadId, isAuthLoading, isAuthenticated])

  useEffect(() => {
    if (!activeThreadId || isAuthLoading || !isAuthenticated) {
      return;
    }

    setIsTyping(false)

    const handleNewMessage = (newMessage: Message & { clientTempId?: string }) => {
      setCurrentMessages(prevMessages => {
        const { clientTempId, ...messageData } = newMessage;

        // Strip undefined values so they don't overwrite existing fields (e.g. attachments)
        const defined: Record<string, any> = {};
        for (const [k, v] of Object.entries(messageData)) {
          if (v !== undefined) defined[k] = v;
        }

        if (messageData.role === 'user' && clientTempId) {
          const optimisticIndex = prevMessages.findIndex(msg => msg.id === clientTempId);
          if (optimisticIndex > -1) {
            const updatedMessages = [...prevMessages];
            // Keep the temp ID as the stable key to avoid React remount flicker,
            // but store the real server ID for status update reconciliation
            updatedMessages[optimisticIndex] = {
              ...updatedMessages[optimisticIndex],
              ...defined,
              id: clientTempId, // preserve original ID for stable React key
              _serverId: messageData.id, // store server ID for reconciliation
            } as Message;
            return updatedMessages;
          }
        }

        // When the final assistant message arrives, it replaces the streaming placeholder
        if (messageData.role === 'assistant' && streamingMessageId && messageData.id === streamingMessageId) {
          streamingMessageId = null; // Clear streaming state
        }

        const existingIndex = prevMessages.findIndex(msg => msg.id === messageData.id);
        let next: Message[];
        if (existingIndex > -1) {
          next = [...prevMessages];
          next[existingIndex] = { ...next[existingIndex], ...defined };
        } else {
          next = [...prevMessages, { ...messageData } as Message];
        }

        // When the assistant message arrives, reconcile any orphan PENDING
        // user-role optimistic messages — the response proves the server
        // received them, even if the user-echo SSE event was dropped.
        if (messageData.role === 'assistant') {
          next = next.map(m =>
            m.role === 'user' && m.status === 'PENDING'
              ? { ...m, status: 'COMPLETED' as const }
              : m
          );
        }
        return next;
      });

      if (newMessage.role === 'assistant') {
        setIsTyping(false);
        // Release the send button as soon as the assistant lands via SSE —
        // don't wait for the HTTP POST to round-trip. The POST stays open
        // through the entire AI pipeline; SSE delivers the result first.
        setIsSendingMessage(false);
      }
    }

    const handleStatusUpdate = (statusUpdate: { messageId: string; status: Message['status'] }) => {
      setCurrentMessages(prevMessages => {
        // Try matching by id first, then by _serverId (for reconciled optimistic messages)
        const messageIndex = prevMessages.findIndex(
          msg => msg.id === statusUpdate.messageId || (msg as any)._serverId === statusUpdate.messageId
        );

        if (messageIndex > -1) {
          const updatedMessages = [...prevMessages];
          updatedMessages[messageIndex] = { ...updatedMessages[messageIndex], status: statusUpdate.status };
          return updatedMessages;
        } else {
          return prevMessages;
        }
      });
    }

    const handleTyping = (typingUpdate: { isTyping: boolean; messageId?: string }) => {
      setIsTyping(typingUpdate.isTyping);
    }

    const handleActivityUpdate = (activityUpdate: { activityId: string | null; isActive: boolean | null; type: string | null; name: string | null }) => {
      // Activity end is handled by ChatView component via the custom DOM event
    }

    // Streaming handlers — tokens arrive one at a time
    let streamingMessageId: string | null = null;

    const handleStreamStart = (messageId: string) => {
      streamingMessageId = messageId;
      setCurrentMessages(prev => [...prev, {
        id: messageId,
        role: 'assistant' as const,
        content: '',
        timestamp: new Date(),
        sessionId: activeThreadId,
        status: 'PROCESSING' as const,
      }]);
      setIsTyping(false);
    };

    const handleStreamToken = (_unused: string, token: string) => {
      if (!streamingMessageId) return;
      setCurrentMessages(prev => {
        // Double-check streaming message still exists and is in PROCESSING state
        const target = prev.find(m => m.id === streamingMessageId);
        if (!target || target.status === 'COMPLETED') {
          streamingMessageId = null;
          return prev;
        }
        return prev.map(m =>
          m.id === streamingMessageId ? { ...m, content: m.content + token } : m
        );
      });
    };

    const handleActionProgress = (data: { messageId: string; actionName: string; status: string }) => {
      setCurrentMessages(prev => prev.map(m =>
        m.id === data.messageId
          ? {
              ...m,
              metadata: {
                ...m.metadata,
                actionInProgress: data.status === "executing" ? data.actionName : undefined,
                actionExecuted: data.status === "success" ? true : m.metadata?.actionExecuted,
                actionName: data.actionName,
                actionSuccess: data.status === "success" ? true : data.status === "failed" ? false : m.metadata?.actionSuccess,
              },
            }
          : m
      ));
    };

    const cleanup = chatApi.listenToSessionEvents(
      activeThreadId,
      handleNewMessage,
      handleStatusUpdate,
      handleTyping,
      handleActivityUpdate,
      setSSEConnectionStatus,
      handleStreamStart,
      handleStreamToken,
      handleActionProgress
    )

    return () => {
      if (typeof cleanup === 'function') {
        cleanup();
      }
      setIsTyping(false)
      setSSEConnectionStatus("connected")
    }
  }, [activeThreadId, isAuthLoading, isAuthenticated])

  // Derive connection level from message count
  useEffect(() => {
    setConnectionLevel(Math.min(100, currentMessages.length * 2))
  }, [currentMessages.length])

  // Removed: post-message refresh — thought is fetched when Insights tab is opened instead

  const handleUpdateThread = useCallback(async (updatedThread: Thread) => {
    setAllThreads(prevThreads =>
      prevThreads.map(thread =>
        thread.id === updatedThread.id ? updatedThread : thread
      )
    )
    setDisplayThreads(prevThreads =>
      prevThreads.map(thread =>
        thread.id === updatedThread.id ? updatedThread : thread
      )
    )
    await chatApi.updateSessionStatus(updatedThread.id, updatedThread.status)
  }, [])

  const handleCreateThread = async (title: string) => {
    if (!navigator.onLine) {
      toast.error("Can't create conversations while offline.");
      return;
    }
    try {
      const newThread = await chatApi.createThread(title)
      if (newThread) {
        setAllThreads(prev => [...prev, newThread])
        setDisplayThreads(prev => [...prev, newThread])
        setActiveThreadId(newThread.id)
        setActiveView('chat')
        setIsSidebarOpen(false)
        toast.success("New conversation created.")
      } else {
        throw new Error("API did not return new thread object")
      }
    } catch (error) {
      console.error("Error creating thread:", error)
      toast.error("Failed to create new conversation.")
    }
  }

  const handleSelectThread = (id: string) => {
    setActiveThreadId(id)
    setActiveView('chat')
    setIsSidebarOpen(false)
    setCurrentMessages([])
    setHasMoreMessages(false)
    setOldestTimestamp(null)
    setIsTyping(false)
  }

  const loadOlderMessages = useCallback(async () => {
    if (!activeThreadId || !oldestTimestamp || isLoadingOlder || !hasMoreMessages) return
    setIsLoadingOlder(true)
    try {
      const result = await chatApi.fetchMessages(activeThreadId, oldestTimestamp)
      // Use functional updater to avoid race with SSE appending new messages
      setCurrentMessages(prev => [...result.messages, ...prev])
      setHasMoreMessages(result.hasMore)
      setOldestTimestamp(result.oldestTimestamp)
    } catch (error) {
      console.error("Error loading older messages:", error)
    } finally {
      setIsLoadingOlder(false)
    }
  }, [activeThreadId, oldestTimestamp, isLoadingOlder, hasMoreMessages])

  const loadMoreThreads = useCallback(async () => {
    if (!oldestThreadTimestamp || isLoadingMoreThreads || !hasMoreThreads) return
    setIsLoadingMoreThreads(true)
    try {
      const result = await chatApi.fetchThreads(oldestThreadTimestamp)
      setAllThreads(prev => [...prev, ...result.threads])
      setDisplayThreads(prev => [...prev, ...result.threads.filter(t => !t.sessionId.startsWith('global-'))])
      setHasMoreThreads(result.hasMore)
      setOldestThreadTimestamp(result.oldestTimestamp)
    } catch (error) {
      console.error("Error loading more threads:", error)
    } finally {
      setIsLoadingMoreThreads(false)
    }
  }, [oldestThreadTimestamp, isLoadingMoreThreads, hasMoreThreads])

  const handleSendMessage = useCallback(async (messageContent: string, attachments?: any[]) => {
    if (!activeThreadId || isAuthLoading || !isAuthenticated || isSendingMessage) return
    setIsSendingMessage(true)

    const optimisticMessage: Message = {
      id: `temp-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      content: messageContent,
      role: 'user',
      timestamp: new Date(),
      sessionId: activeThreadId,
      status: 'PENDING',
      attachments: attachments,
    }

    setCurrentMessages(prev => [...prev, optimisticMessage])
    setIsTyping(true)

    try {
      const attachmentIds = attachments?.map(a => a.id)
      await chatApi.sendMessage(activeThreadId, messageContent, optimisticMessage.id, attachmentIds)
      // Success path: don't unconditionally clear isSendingMessage here. The
      // SSE assistant handler already cleared it the moment the response
      // landed (typically before this POST returns). Clearing here too would
      // stomp on a subsequent send if the user got fast enough to fire one.
      // Fallback: if SSE dropped entirely, the optimistic message will still
      // be PENDING after the POST returns. In that case force-clear state
      // and mark the user message COMPLETED so the input doesn't stay stuck.
      setCurrentMessages(prev => {
        const stillPending = prev.some(
          msg => msg.id === optimisticMessage.id && msg.status === 'PENDING'
        )
        if (stillPending) {
          setIsSendingMessage(false)
          setIsTyping(false)
          return prev.map(msg =>
            msg.id === optimisticMessage.id ? { ...msg, status: 'COMPLETED' as const } : msg
          )
        }
        return prev
      })
    } catch (error: any) {
      console.error("Failed to send message:", error)
      if (error?.status === 429) {
        setRateLimitState({ open: true, resetAt: error?.response?.resetAt ?? null })
        // Remove the optimistic message — the user can retry after upgrading / waiting
        setCurrentMessages(prev => prev.filter(msg => msg.id !== optimisticMessage.id))
      } else {
        toast.error("Could not send message.")
        setCurrentMessages(prev => prev.map(msg =>
          msg.id === optimisticMessage.id ? { ...msg, status: 'ERROR' } : msg
        ))
      }
      setIsTyping(false)
      setIsSendingMessage(false)
    }
  }, [activeThreadId, isAuthLoading, isAuthenticated, isSendingMessage])

  const handleDeleteThread = useCallback(async (sessionId: string) => {
    if (sessionId.startsWith('global-')) return;
    const success = await chatApi.deleteSession(sessionId);
    if (success) {
      const deleted = allThreads.find(t => t.sessionId === sessionId || t.id === sessionId);
      setAllThreads(prev => prev.filter(t => t.id !== sessionId && t.sessionId !== sessionId));
      setDisplayThreads(prev => prev.filter(t => t.id !== sessionId && t.sessionId !== sessionId));
      if (deleted) setDeletedThreads(prev => [...prev, { ...deleted, deletedAt: new Date().toISOString() }]);
      if (activeThreadId === sessionId && user) {
        setActiveThreadId(`global-${user.id}`);
      }
      toast.success("Conversation deleted. You can restore it within 30 days.");
    } else {
      toast.error("Failed to delete conversation.");
    }
  }, [allThreads, activeThreadId, user]);

  const handleRestoreThread = useCallback(async (sessionId: string) => {
    const restored = await chatApi.restoreSession(sessionId);
    if (restored) {
      setDeletedThreads(prev => prev.filter(t => t.sessionId !== sessionId && t.id !== sessionId));
      setAllThreads(prev => [...prev, restored]);
      setDisplayThreads(prev => [...prev, restored]);
      toast.success("Conversation restored.");
    } else {
      toast.error("Failed to restore conversation.");
    }
  }, []);

  const handleBranchFromMessage = useCallback(async (messageId: string) => {
    if (!activeThreadId) return;
    const newThread = await chatApi.branchSession(activeThreadId, messageId);
    if (newThread) {
      setAllThreads(prev => [...prev, newThread]);
      setDisplayThreads(prev => [...prev, newThread]);
      setActiveThreadId(newThread.id);
      toast.success("Conversation branched.");
    } else {
      toast.error("Failed to branch conversation.");
    }
  }, [activeThreadId]);

  // --- Folder management callbacks ---

  const handleMoveToFolder = useCallback(async (sessionId: string, folderId: string | null) => {
    const success = await chatApi.moveSessionToFolder(sessionId, folderId);
    if (success) {
      setAllThreads(prev => prev.map(t =>
        (t.sessionId === sessionId || t.id === sessionId) ? { ...t, folderId } : t
      ));
      setDisplayThreads(prev => prev.map(t =>
        (t.sessionId === sessionId || t.id === sessionId) ? { ...t, folderId } : t
      ));
      toast.success(folderId ? "Moved to folder." : "Removed from folder.");
    } else {
      toast.error("Failed to move conversation.");
    }
  }, []);

  const handleCreateFolder = useCallback(async (data: { name: string; description?: string; isIsolated?: boolean; color?: string; tags?: string[] }) => {
    const folder = await chatApi.createFolder(data);
    if (folder) {
      setFolders(prev => [...prev, folder]);
      toast.success(`Folder "${folder.name}" created.`);
      // If there was a pending move, execute it now
      if (pendingMoveSessionId) {
        await handleMoveToFolder(pendingMoveSessionId, folder.id);
        setPendingMoveSessionId(null);
      }
    } else {
      toast.error("Failed to create folder.");
    }
  }, [pendingMoveSessionId, handleMoveToFolder]);

  const handleUpdateFolder = useCallback(async (folderId: string, data: { name: string; description?: string; isIsolated?: boolean; color?: string; tags?: string[] }) => {
    const updated = await chatApi.updateFolder(folderId, data);
    if (updated) {
      setFolders(prev => prev.map(f => f.id === folderId ? updated : f));
      toast.success("Folder updated.");
    } else {
      toast.error("Failed to update folder.");
    }
  }, []);

  const handleDeleteFolder = useCallback(async (folderId: string) => {
    const success = await chatApi.deleteFolder(folderId);
    if (success) {
      setFolders(prev => prev.filter(f => f.id !== folderId));
      // Unassign threads from the deleted folder
      setAllThreads(prev => prev.map(t => t.folderId === folderId ? { ...t, folderId: null } : t));
      setDisplayThreads(prev => prev.map(t => t.folderId === folderId ? { ...t, folderId: null } : t));
      toast.success("Folder deleted.");
    } else {
      toast.error("Failed to delete folder.");
    }
  }, []);

  const handleRequestNewFolder = useCallback((sessionId: string) => {
    setPendingMoveSessionId(sessionId);
    setEditingFolder(null);
    setIsFolderDialogOpen(true);
  }, []);

  const handleFolderDialogSave = useCallback(async (data: { name: string; description?: string; isIsolated?: boolean; color?: string; tags?: string[] }) => {
    if (editingFolder) {
      await handleUpdateFolder(editingFolder.id, data);
    } else {
      await handleCreateFolder(data);
    }
  }, [editingFolder, handleUpdateFolder, handleCreateFolder]);

  // --- Thread grouping for sidebar ---

  const sortedFolders = useMemo(() =>
    [...folders].sort((a, b) => a.sortOrder - b.sortOrder),
    [folders]
  );

  const { folderedThreads, unfiledThreads } = useMemo(() => {
    const active = displayThreads.filter(t => t.status !== 'archived');
    const byFolder: Record<string, Thread[]> = {};
    const unfiled: Thread[] = [];

    for (const thread of active) {
      if (thread.folderId && folders.some(f => f.id === thread.folderId)) {
        if (!byFolder[thread.folderId]) byFolder[thread.folderId] = [];
        byFolder[thread.folderId].push(thread);
      } else {
        unfiled.push(thread);
      }
    }
    return { folderedThreads: byFolder, unfiledThreads: unfiled };
  }, [displayThreads, folders]);

  // Fetch deleted threads when the deleted section is opened
  useEffect(() => {
    if (isDeletedOpen && deletedThreads.length === 0) {
      chatApi.fetchDeletedThreads().then(setDeletedThreads);
    }
  }, [isDeletedOpen]);

  const getInitials = (name?: string) => {
    if (!name) return '?';
    const names = name.split(' ');
    if (names.length === 1) return names[0].charAt(0).toUpperCase();
    return (names[0].charAt(0) + names[names.length - 1].charAt(0)).toUpperCase();
  };

  const activeOrFavoriteThreads = displayThreads.filter(t => t.status !== 'archived')
  const archivedThreads = displayThreads.filter(t => t.status === 'archived')

  const currentThread = activeThreadId.startsWith('global-')
    ? undefined
    : allThreads.find(t => t.id === activeThreadId);

  if (isAuthLoading || !isAuthenticated || !isApproved) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-[#FFFDF7]">
        <Loader2 className="h-6 w-6 animate-spin text-amber-500" />
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen bg-[#FFFDF7]">
      <RateLimitDialog
        open={rateLimitState.open}
        resetAt={rateLimitState.resetAt}
        onClose={() => setRateLimitState({ open: false, resetAt: null })}
      />
      <AppHeader onMenuClick={() => setIsSidebarOpen(true)} />

      <Sheet open={isSidebarOpen} onOpenChange={setIsSidebarOpen}>
        <SheetContent side="left" className="bg-[#FFFDF7] border-r border-amber-100 w-[300px] sm:w-[350px] flex flex-col">
          <SheetHeader>
            <SheetTitle className="text-amber-800">Conversations</SheetTitle>
            <SheetDescription>Select a conversation or start a new one</SheetDescription>
          </SheetHeader>
          {/* New conversation — full-width, below the header (kept clear of the close button) */}
          <Button
            variant="outline"
            className="w-full mt-4 justify-start border-amber-200 text-amber-800 hover:bg-amber-50 shrink-0"
            onClick={() => setIsNewSessionDialogOpen(true)}
          >
            <PlusCircle className="h-4 w-4 mr-2" />
            New conversation
          </Button>
          <div className="flex-1 min-h-0 mt-4 overflow-hidden flex flex-col">
            {/* Global Thread Item - Only show if user is logged in */}
            {user && (
              <ThreadItem
                key="global-session"
                item={{
                  id: `global-${user.id}`,
                  sessionId: `global-${user.id}`,
                  title: "Global",
                  status: 'active', // Global is always active
                  type: 'global'
                }}
                activeThreadId={activeThreadId}
                onSelectThread={handleSelectThread}
                onUpdateThread={() => { }} // No-op for global
              />
            )}
            {/* Divider */}
            <hr className="my-2 border-amber-100" />
            {/* Folder-grouped sessions */}
            <div className="flex-1 overflow-y-auto pr-2 mb-2">
              {isLoadingThreads ? (
                <ThreadListSkeleton />
              ) : (sortedFolders.length > 0 || unfiledThreads.length > 0) ? (
                <>
                  {/* Folder sections */}
                  {sortedFolders.map(folder => {
                    const threads = folderedThreads[folder.id] || [];
                    const isCollapsed = folderCollapseState[folder.id] === true;
                    return (
                      <div key={folder.id} className="mb-1">
                        <div
                          className="flex items-center justify-between px-2 py-1.5 rounded-md hover:bg-amber-50 cursor-pointer group/folder"
                          onClick={() => toggleFolderCollapse(folder.id)}
                        >
                          <div className="flex items-center min-w-0 flex-1 text-sm font-medium text-amber-800">
                            {isCollapsed
                              ? <ChevronRight className="h-3.5 w-3.5 mr-1 shrink-0 text-amber-600" />
                              : <ChevronDown className="h-3.5 w-3.5 mr-1 shrink-0 text-amber-600" />
                            }
                            <span
                              className="w-2.5 h-2.5 rounded-full mr-1.5 shrink-0"
                              style={{ backgroundColor: folder.color || '#d97706' }}
                            />
                            <span className="truncate">{folder.name}</span>
                            {folder.isIsolated && (
                              <Lock className="h-3 w-3 ml-1 text-gray-400 shrink-0" />
                            )}
                            <span className="ml-1.5 text-xs text-gray-400 font-normal shrink-0">
                              {threads.length}
                            </span>
                          </div>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-5 w-5 text-gray-400 hover:text-amber-800 opacity-0 group-hover/folder:opacity-100 transition-opacity shrink-0"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <MoreHorizontal className="h-3 w-3" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-36" onClick={(e) => e.stopPropagation()}>
                              <DropdownMenuItem onClick={() => { setEditingFolder(folder); setIsFolderDialogOpen(true); }}>
                                <Edit2 className="h-3.5 w-3.5 mr-2" />
                                Edit
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                className="text-red-600 focus:text-red-600"
                                onClick={() => handleDeleteFolder(folder.id)}
                              >
                                <Trash className="h-3.5 w-3.5 mr-2" />
                                Delete
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                        {!isCollapsed && threads.map(thread => (
                          <div key={thread.id} className="pl-4">
                            <ThreadItem
                              item={thread}
                              activeThreadId={activeThreadId}
                              onSelectThread={handleSelectThread}
                              onUpdateThread={handleUpdateThread}
                              onDelete={handleDeleteThread}
                              folders={sortedFolders}
                              onMoveToFolder={handleMoveToFolder}
                              onRequestNewFolder={handleRequestNewFolder}
                            />
                          </div>
                        ))}
                      </div>
                    );
                  })}
                  {/* Unfiled threads at root level */}
                  {unfiledThreads.map(thread => (
                    <ThreadItem
                      key={thread.id}
                      item={thread}
                      activeThreadId={activeThreadId}
                      onSelectThread={handleSelectThread}
                      onUpdateThread={handleUpdateThread}
                      onDelete={handleDeleteThread}
                      folders={sortedFolders}
                      onMoveToFolder={handleMoveToFolder}
                      onRequestNewFolder={handleRequestNewFolder}
                    />
                  ))}
                  {hasMoreThreads && (
                    <button
                      onClick={loadMoreThreads}
                      disabled={isLoadingMoreThreads}
                      className="w-full text-xs text-amber-600 hover:text-amber-800 py-2 text-center disabled:opacity-50"
                    >
                      {isLoadingMoreThreads ? 'Loading...' : 'Load more conversations'}
                    </button>
                  )}
                </>
              ) : (
                <p className="text-xs text-center text-gray-400 py-4">No active conversations.</p>
              )}
            </div>
            {/* Archived Section */}
            {archivedThreads.length > 0 && (
              <Collapsible open={isArchiveOpen} onOpenChange={setIsArchiveOpen} className="overflow-hidden flex flex-col flex-shrink-0 border-t border-amber-100 pt-2">
                <CollapsibleTrigger className="flex items-center justify-between w-full text-sm font-medium text-amber-700 hover:bg-amber-50 p-2 rounded-md">
                  <div className="flex items-center">
                    <Archive className="h-4 w-4 mr-2" />
                    Archived ({archivedThreads.length})
                  </div>
                  <span>{isArchiveOpen ? '▲' : '▼'}</span>
                </CollapsibleTrigger>
                <CollapsibleContent className="overflow-y-auto pr-2 mt-1 flex-1">
                  {archivedThreads.map(thread => (
                    <ThreadItem
                      key={thread.id}
                      item={thread}
                      activeThreadId={activeThreadId}
                      onSelectThread={handleSelectThread}
                      onUpdateThread={handleUpdateThread}
                      onDelete={handleDeleteThread}
                    />
                  ))}
                </CollapsibleContent>
              </Collapsible>
            )}
            {/* Recently Deleted Section */}
            <Collapsible open={isDeletedOpen} onOpenChange={setIsDeletedOpen} className="overflow-hidden flex flex-col flex-shrink-0 border-t border-red-100 pt-2">
              <CollapsibleTrigger className="flex items-center justify-between w-full text-sm font-medium text-red-700 hover:bg-red-50 p-2 rounded-md">
                <div className="flex items-center">
                  <Trash2 className="h-4 w-4 mr-2" />
                  Recently Deleted {deletedThreads.length > 0 ? `(${deletedThreads.length})` : ''}
                </div>
                <span>{isDeletedOpen ? '▲' : '▼'}</span>
              </CollapsibleTrigger>
              <CollapsibleContent className="overflow-y-auto pr-2 mt-1 flex-1">
                {deletedThreads.length > 0 ? deletedThreads.map(thread => (
                  <ThreadItem
                    key={thread.id}
                    item={thread}
                    activeThreadId={activeThreadId}
                    onSelectThread={handleSelectThread}
                    onUpdateThread={() => {}}
                    isDeleted
                    onRestore={handleRestoreThread}
                  />
                )) : (
                  <p className="text-xs text-center text-gray-400 py-2">No deleted conversations.</p>
                )}
              </CollapsibleContent>
            </Collapsible>
            <NewSessionDialog
              isOpen={isNewSessionDialogOpen}
              onOpenChange={setIsNewSessionDialogOpen}
              onCreateThread={handleCreateThread}
            />
          </div>
          {/* Journal entry point — pinned footer, always visible */}
          <button
            onClick={() => { router.push('/journal'); setIsSidebarOpen(false); }}
            className="flex items-center w-full text-sm font-medium text-amber-800 hover:bg-amber-50 p-2 rounded-md pt-3 mt-2 border-t border-amber-100 shrink-0"
          >
            <BookOpen className="h-4 w-4 mr-2 text-amber-600" />
            Journal
          </button>
        </SheetContent>
      </Sheet>

      {/* Folder create/edit dialog */}
      <FolderDialog
        open={isFolderDialogOpen}
        onOpenChange={(open) => {
          setIsFolderDialogOpen(open);
          if (!open) {
            setEditingFolder(null);
            setPendingMoveSessionId(null);
          }
        }}
        onSave={handleFolderDialogSave}
        folder={editingFolder}
      />

      {isAuthLoading ? (
        <div className="flex-1 flex flex-col p-4 overflow-hidden">
          <div className="flex-1">
            <MessageListSkeleton />
          </div>
          <div className="mt-4 flex items-center bg-white rounded-full border border-amber-100 px-4 py-2 shadow-sm">
            <Skeleton className="flex-1 h-5 bg-amber-100/30 rounded-full" />
            <Skeleton className="h-8 w-8 rounded-full ml-2 bg-amber-100/50" />
          </div>
        </div>
      ) : isAuthenticated && activeView === 'chat' ? (
        <ChatView
          sessionId={activeThreadId}
          currentMessages={currentMessages}
          isLoadingMessages={isLoadingMessages}
          isSendingMessage={isSendingMessage}
          isTyping={isTyping}
          onSendMessage={handleSendMessage}
          currentThread={currentThread}
          onUpdateThread={handleUpdateThread}
          setConnectionLevel={setConnectionLevel}
          connectionLevel={connectionLevel}
          companionThought={companionThought}
          userMood={userMood}
          setUserMood={setUserMood}
          journal={journal}
          setJournal={setJournal}
          empathicResponses={empathicResponses}
          userPlan={user?.plan || 'free'}
          onBack={user ? () => handleSelectThread(`global-${user.id}`) : undefined}
          setCurrentMessages={setCurrentMessages}
          initialMessage={searchParams.get('command') ?? undefined}
          sseConnectionStatus={sseConnectionStatus}
          onBranchFromMessage={handleBranchFromMessage}
          onDeleteSession={currentThread ? () => handleDeleteThread(currentThread.id) : undefined}
          hasMoreMessages={hasMoreMessages}
          isLoadingOlder={isLoadingOlder}
          onLoadOlder={loadOlderMessages}
        />
      ) : isAuthenticated && activeView === 'sessions' ? (
        <SessionsView
          threads={displayThreads}
          folders={sortedFolders}
          onUpdateThread={handleUpdateThread}
          onCreateThread={handleCreateThread}
          onSelectThread={(id) => router.push(`/chat?sessionId=${encodeURIComponent(id)}`)}
          onBack={() => setActiveView('chat')}
          hasMoreThreads={hasMoreThreads}
          isLoadingMoreThreads={isLoadingMoreThreads}
          onLoadMoreThreads={loadMoreThreads}
        />
      ) : (
        <div className="flex flex-1 justify-center items-center">Redirecting...</div>
      )}
    </div>
  )
}