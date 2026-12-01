import { useRef, useState, useEffect, useLayoutEffect, useCallback } from 'react';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Send, Copy, ArrowLeft, Star, Archive, Loader2, ClipboardCopy, ImagePlus, X, Trash2 } from 'lucide-react';
import { Thread, Message, ImageAttachment, chatApi } from "@/types/types"
import MessageItem from '@/app/components/interact/message-item';
import { MessageListSkeleton } from '@/components/skeletons/message-skeleton';
import { PushSuggestion } from '@/components/pwa/push-suggestion';
import { SSEConnectionBanner, type SSEConnectionStatus } from '@/components/pwa/sse-connection-status';
import CompanionSpace from '@/app/components/companion-view';
import { toast } from "sonner";
import { useAuth } from '@/context/auth-context';
import ReactMarkdown from "react-markdown";

interface ChatViewProps {
  sessionId: string;
  currentMessages: Message[];
  isLoadingMessages: boolean;
  isSendingMessage: boolean;
  isTyping: boolean;
  onSendMessage: (messageContent: string, attachments?: ImageAttachment[]) => Promise<void>;
  currentThread: Thread | undefined;
  onUpdateThread: (thread: Thread) => void;
  setConnectionLevel: React.Dispatch<React.SetStateAction<number>>;
  connectionLevel: number;
  companionThought: string;
  userMood: { emoji: string; description: string };
  setUserMood: React.Dispatch<React.SetStateAction<{ emoji: string; description: string }>>;
  journal: string;
  setJournal: React.Dispatch<React.SetStateAction<string>>;
  empathicResponses: string[];
  onBack?: () => void;
  setCurrentMessages: React.Dispatch<React.SetStateAction<Message[]>>;
  /** If provided, pre-fills the message input on mount (e.g. from an activity template) */
  initialMessage?: string;
  userPlan?: string;
  sseConnectionStatus?: SSEConnectionStatus;
  onBranchFromMessage?: (messageId: string) => void;
  onDeleteSession?: () => void;
  hasMoreMessages?: boolean;
  isLoadingOlder?: boolean;
  onLoadOlder?: () => void;
}

export default function ChatView({
  sessionId,
  currentMessages,
  isLoadingMessages,
  isSendingMessage,
  isTyping,
  onSendMessage,
  currentThread,
  onUpdateThread,
  setConnectionLevel,
  connectionLevel,
  companionThought,
  userMood,
  setUserMood,
  journal,
  setJournal,
  empathicResponses,
  onBack,
  setCurrentMessages,
  initialMessage,
  userPlan,
  sseConnectionStatus = "connected",
  onBranchFromMessage,
  onDeleteSession,
  hasMoreMessages = false,
  isLoadingOlder = false,
  onLoadOlder,
}: ChatViewProps) {
  const [inputMessage, setInputMessage] = useState(initialMessage ?? '');
  const [activeActivityId, setActiveActivityId] = useState<string | null>(null);
  const [activeActivityType, setActiveActivityType] = useState<string | null>(null);
  const [activityStartTimestamp, setActivityStartTimestamp] = useState<Date | null>(null);
  const [pendingImages, setPendingImages] = useState<{ file: File; preview: string; attachment?: ImageAttachment }[]>([]);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputContainerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { user } = useAuth();
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const canUploadImages =
    user?.role === 'admin' || user?.planFeatures?.imageGeneration === true;

  useEffect(() => {
    if (currentMessages && currentMessages.length > 0) {
      const assistantMessages = currentMessages.filter(msg => msg.role === 'assistant');
      if (assistantMessages.length > 0) {
        const lastAssistantMessage = assistantMessages[assistantMessages.length - 1];
        if (lastAssistantMessage.metadata?.activityId) {
          if (activeActivityId !== lastAssistantMessage.metadata.activityId) {
            setActivityStartTimestamp(new Date());
          }
          setActiveActivityId(lastAssistantMessage.metadata.activityId);
          setActiveActivityType(lastAssistantMessage.metadata.activityType || "activity");
        } else {
          setActiveActivityId(null);
          setActiveActivityType(null);
          setActivityStartTimestamp(null);
        }
      }
    }
  }, [currentMessages, activeActivityId]);

  // Handle activityUpdate SSE events
  useEffect(() => {
    // Event handler for activity updates from the backend
    const handleActivityUpdate = (activityData: {
      activityId: string | null;
      isActive: boolean | null;
      type: string | null;
      name: string | null;
      endTime?: string | null;
    }) => {
      console.log("SSE activityUpdate received:", activityData);

      // Check if activityData exists
      if (!activityData) {
        console.warn("Received empty activityData in SSE activityUpdate");
        return;
      }

      // If activity is ended/inactive, reset activity status
      if (activityData.activityId && activityData.isActive === false) {
        setActiveActivityId(null);
        setActiveActivityType(null);
        setActivityStartTimestamp(null);
        console.log(`Activity ${activityData.activityId} ended, activity status reset`);
      }
    };

    // Add event listener for activityUpdate events
    const handleCustomEvent = (e: any) => {
      handleActivityUpdate(e.detail);
    };

    document.querySelector('body')?.addEventListener('sse:activityUpdate', handleCustomEvent);

    return () => {
      // Clean up event listener
      document.querySelector('body')?.removeEventListener('sse:activityUpdate', handleCustomEvent);
    };
  }, []);

  // Auto-scroll only when a new message is appended at the end (not when older messages are prepended)
  const lastMessageIdRef = useRef<string | null>(null);
  const isPrependingRef = useRef(false);
  useEffect(() => {
    if (isPrependingRef.current) {
      isPrependingRef.current = false;
      return;
    }
    if (currentMessages.length > 0) {
      const lastMsg = currentMessages[currentMessages.length - 1];
      if (lastMsg.id !== lastMessageIdRef.current) {
        lastMessageIdRef.current = lastMsg.id;
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
      }
    }
  }, [currentMessages]);

  // Get the Radix scroll viewport for scroll detection
  const viewportRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const viewport = scrollAreaRef.current?.querySelector(
      '[data-radix-scroll-area-viewport]'
    ) as HTMLDivElement | null;
    viewportRef.current = viewport;
  }, []);

  // Scroll position preservation when older messages are prepended
  const prevFirstMsgIdRef = useRef<string | null>(null);
  const prevScrollHeightRef = useRef(0);
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) {
      prevFirstMsgIdRef.current = currentMessages.length > 0 ? currentMessages[0].id : null;
      return;
    }

    const prevFirstId = prevFirstMsgIdRef.current;
    const newFirstId = currentMessages.length > 0 ? currentMessages[0].id : null;

    // Detect prepend: first message ID changed (older messages inserted before existing ones)
    if (prevFirstId && newFirstId && prevFirstId !== newFirstId && prevScrollHeightRef.current > 0) {
      const addedHeight = viewport.scrollHeight - prevScrollHeightRef.current;
      if (addedHeight > 0) {
        viewport.scrollTop += addedHeight;
        isPrependingRef.current = true;
      }
    }

    // Update refs for next render cycle
    prevFirstMsgIdRef.current = newFirstId;
    prevScrollHeightRef.current = viewport.scrollHeight;
  }, [currentMessages]);

  // Scroll-up detection to load older messages (with ref-based guard to prevent rapid re-fires)
  const isLoadingOlderRef = useRef(isLoadingOlder);
  isLoadingOlderRef.current = isLoadingOlder;
  const onLoadOlderRef = useRef(onLoadOlder);
  onLoadOlderRef.current = onLoadOlder;

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !hasMoreMessages) return;

    let ticking = false;
    const handleScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        if (viewport.scrollTop < 200 && !isLoadingOlderRef.current && onLoadOlderRef.current) {
          onLoadOlderRef.current();
        }
      });
    };

    viewport.addEventListener('scroll', handleScroll, { passive: true });
    return () => viewport.removeEventListener('scroll', handleScroll);
  }, [hasMoreMessages]);

  // Keep input visible when mobile keyboard opens
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const handleResize = () => {
      if (window.innerHeight - vv.height > 150) {
        inputContainerRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
      }
    };
    vv.addEventListener('resize', handleResize);
    return () => vv.removeEventListener('resize', handleResize);
  }, []);

  const handleImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!canUploadImages) return;
    const file = e.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) return;

    const preview = URL.createObjectURL(file);
    setIsUploadingImage(true);

    try {
      const attachment = await chatApi.uploadImage(sessionId, file);
      setPendingImages(prev => [...prev, { file, preview, attachment }]);
    } catch (error) {
      console.error('Image upload failed:', error);
    } finally {
      setIsUploadingImage(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const removeImage = (index: number) => {
    setPendingImages(prev => {
      URL.revokeObjectURL(prev[index].preview);
      return prev.filter((_, i) => i !== index);
    });
  };

  const handleSend = async () => {
    if (inputMessage.trim() === '' && pendingImages.length === 0) return;
    navigator.vibrate?.(30); // Haptic feedback
    const messageText = inputMessage.trim() || (pendingImages.length > 0 ? '[Image]' : '');
    const attachments = pendingImages
      .filter(img => img.attachment)
      .map(img => img.attachment!);
    setInputMessage('');
    // Clean up previews
    pendingImages.forEach(img => URL.revokeObjectURL(img.preview));
    setPendingImages([]);
    await onSendMessage(messageText, attachments.length > 0 ? attachments : undefined);
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleCopySessionId = () => {
    const idToCopy = sessionId;
    navigator.clipboard.writeText(idToCopy);
    toast.success("Session ID copied to clipboard.");
  };

  const toggleFavorite = () => {
    if (!currentThread) return;
    const newStatus = currentThread.status === 'favorite' ? 'active' : 'favorite';
    onUpdateThread({ ...currentThread, status: newStatus });
  };

  const toggleArchive = () => {
    if (!currentThread) return;
    const newStatus = currentThread.status === 'archived' ? 'active' : 'archived';
    onUpdateThread({ ...currentThread, status: newStatus });
  };

  const handleSubmit = (e?: React.FormEvent<HTMLFormElement>) => {
    e?.preventDefault();
    if (!inputMessage.trim() || isSendingMessage) return;

    const messageToSend = inputMessage.trim();
    setInputMessage('');
    onSendMessage(messageToSend);

    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const isGlobalSession = sessionId.startsWith('global-');
  const currentTitle = isGlobalSession ? "Global Chat" : currentThread?.title || "Chat";

  // Render activity status if there's an active activity
  const ActivityStatusIndicator = activeActivityId ? (
    <div className="text-xs flex items-center text-purple-700 font-medium py-1 px-2 bg-purple-50 rounded-full mx-auto mb-2">
      <span className="w-2 h-2 bg-purple-500 rounded-full mr-1 animate-pulse"></span>
      <span>Activity in progress: {activeActivityType}</span>
    </div>
  ) : null;

  return (
    <>
      {!isGlobalSession && currentThread && (
        <div className="bg-white border-b border-amber-100 p-2 px-4 flex items-center justify-between">
          <div className="flex items-center">
            <Button
              variant="ghost"
              size="icon"
              className="mr-2 text-amber-800"
              onClick={onBack}
            >
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <div>
              <h2 className="text-sm font-medium text-amber-800">{currentTitle}</h2>
              <div className="flex items-center text-xs text-gray-500">
                <span className="truncate max-w-[100px] sm:max-w-[150px]">Session: {sessionId.substring(0, 8)}...</span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-5 w-5 ml-1 text-gray-400 hover:text-amber-800"
                  onClick={handleCopySessionId}
                >
                  <ClipboardCopy className="h-3 w-3" />
                </Button>
              </div>
            </div>
          </div>
          <div className="flex items-center">
            <Button
              variant="ghost"
              size="icon"
              className={`h-8 w-8 ${currentThread.status === 'favorite' ? 'text-amber-500' : 'text-gray-400'}`}
              onClick={toggleFavorite}
              title={currentThread.status === 'favorite' ? 'Unfavorite' : 'Favorite'}
            >
              <Star className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className={`h-8 w-8 ${currentThread.status === 'archived' ? 'text-amber-800' : 'text-gray-400'}`}
              onClick={toggleArchive}
              title={currentThread.status === 'archived' ? 'Unarchive' : 'Archive'}
            >
              <Archive className="h-4 w-4" />
            </Button>
            {onDeleteSession && (
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-gray-400 hover:text-red-500"
                onClick={onDeleteSession}
                title="Delete session"
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
      )}
      {isGlobalSession && (
        <div className="bg-white border-b border-amber-100 p-2 px-4 flex items-center justify-between">
          <div className="flex items-center">
            <Button
              variant="ghost"
              size="icon"
              className="mr-2 text-amber-800 invisible"
            >
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <div>
              <h2 className="text-sm font-medium text-amber-800">Global</h2>
              <div className="flex items-center text-xs text-gray-500">
              </div>
            </div>
          </div>
        </div>
      )}

      <SSEConnectionBanner status={sseConnectionStatus} />
      <div className="flex-1 flex flex-col p-2 sm:p-4 overflow-hidden">
        {ActivityStatusIndicator}
        <ScrollArea className="flex-1 pr-2" ref={scrollAreaRef}>
          {isLoadingOlder && (
            <div className="flex justify-center py-2">
              <Loader2 className="h-4 w-4 animate-spin text-amber-600" />
            </div>
          )}
          {isLoadingMessages ? (
            <MessageListSkeleton />
          ) : (
            currentMessages.map(message => (
              <MessageItem
                key={message.id}
                message={message}
                possiblyInActivity={
                  message.role === 'user' &&
                  !!activeActivityId &&
                  !!activityStartTimestamp &&
                  message.timestamp >= activityStartTimestamp
                }
                activeActivityId={activeActivityId}
                isTyping={false}
                onDelete={(messageId) => {
                  // Update the message in the current state to mark it as deleted
                  const updatedMessages = currentMessages.map(msg =>
                    msg.id === messageId ? { ...msg, isDeleted: true } : msg
                  );
                  // Update the messages in the parent component
                  setCurrentMessages(updatedMessages);
                }}
                onRestore={(messageId) => {
                  // Update the message in the current state to unmark it as deleted
                  const updatedMessages = currentMessages.map(msg =>
                    msg.id === messageId ? { ...msg, isDeleted: false } : msg
                  );
                  // Update the messages in the parent component
                  setCurrentMessages(updatedMessages);
                }}
                onBranch={onBranchFromMessage}
              />
            ))
          )}
          {isTyping && !currentMessages.some(m => m.role === 'assistant' && m.status === 'PROCESSING') && (
            <MessageItem key="typing-indicator" message={{
              id: 'typing',
              role: 'assistant',
              content: '...',
              timestamp: new Date(),
              sessionId: sessionId,
              status: 'PROCESSING'
            }} isTyping={true} />
          )}
          <div ref={messagesEndRef} />
        </ScrollArea>
        <PushSuggestion messageCount={currentMessages.length} />
        {/* Image preview strip */}
        {pendingImages.length > 0 && (
          <div className="mt-2 flex gap-2 px-2">
            {pendingImages.map((img, idx) => (
              <div key={idx} className="relative w-16 h-16 rounded-lg overflow-hidden border border-amber-200">
                <img src={img.preview} alt="Preview" className="w-full h-full object-cover" />
                <button
                  onClick={() => removeImage(idx)}
                  className="absolute top-0 right-0 bg-black/50 rounded-bl-lg p-0.5"
                >
                  <X className="h-3 w-3 text-white" />
                </button>
              </div>
            ))}
            {isUploadingImage && (
              <div className="w-16 h-16 rounded-lg border border-amber-200 flex items-center justify-center bg-amber-50">
                <Loader2 className="h-4 w-4 animate-spin text-amber-600" />
              </div>
            )}
          </div>
        )}
        <div ref={inputContainerRef} className="mt-2 sm:mt-4 flex items-center bg-white rounded-full border border-amber-100 px-3 sm:px-4 py-2 shadow-sm mb-[var(--safe-bottom)]">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleImageSelect}
            className="hidden"
          />
          <Button
            variant="ghost"
            size="icon"
            className={`h-8 w-8 rounded-full flex-shrink-0 ${
              canUploadImages
                ? 'text-amber-600 hover:text-amber-800 hover:bg-amber-50'
                : 'text-gray-300 cursor-not-allowed'
            }`}
            onClick={() => {
              if (canUploadImages) fileInputRef.current?.click();
            }}
            disabled={isSendingMessage || isUploadingImage || !canUploadImages}
            title={canUploadImages ? undefined : 'Image upload requires the Max plan'}
          >
            <ImagePlus className="h-4 w-4" />
          </Button>
          <Input
            value={inputMessage}
            onChange={(e) => setInputMessage(e.target.value)}
            onKeyDown={handleKeyPress}
            placeholder="Share your thoughts..."
            className="flex-1 border-none shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 bg-transparent"
            disabled={false}
          />
          <Button
            onClick={handleSend}
            disabled={isSendingMessage || (inputMessage.trim() === '' && pendingImages.length === 0)}
            size="icon"
            className="bg-amber-100 hover:bg-amber-200 text-amber-800 rounded-full h-8 w-8"
          >
            {isSendingMessage ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
          </Button>
        </div>
      </div>
      <CompanionSpace
        userMood={userMood}
        setUserMood={setUserMood}
        connectionLevel={connectionLevel}
        companionThought={companionThought}
        journal={journal}
        setJournal={setJournal}
        empathicResponses={empathicResponses}
        userPlan={userPlan || 'free'}
      />
    </>
  );
}
