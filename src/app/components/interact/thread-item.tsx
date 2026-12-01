'use client'

import { useState, useRef, useEffect } from 'react';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MessageSquare, Copy, Edit2, Star, Archive, Globe, Trash2, RotateCcw, MoreHorizontal, FolderInput, FolderPlus, Check, X as XIcon, Watch } from 'lucide-react';
import { Thread, SessionStatus, Folder } from '@/types/types';
import { toast } from "@/hooks/use-toast";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  DropdownMenuPortal,
} from "@/components/ui/dropdown-menu";

interface ThreadItemProps {
  item: Pick<Thread, 'id' | 'title' | 'status' | 'sessionId'> & { type?: 'global' | 'normal'; folderId?: string | null };
  activeThreadId: string;
  onSelectThread: (id: string) => void;
  onUpdateThread: (thread: Thread) => void;
  onDelete?: (sessionId: string) => void;
  onRestore?: (sessionId: string) => void;
  isDeleted?: boolean;
  folders?: Folder[];
  onMoveToFolder?: (sessionId: string, folderId: string | null) => void;
  onRequestNewFolder?: (sessionId: string) => void;
}

export default function ThreadItem({ item, activeThreadId, onSelectThread, onUpdateThread, onDelete, onRestore, isDeleted, folders, onMoveToFolder, onRequestNewFolder }: ThreadItemProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [title, setTitle] = useState(item.title);
  const editInputRef = useRef<HTMLInputElement>(null);

  const isGlobal = item.id.startsWith('global-') || item.type === 'global';
  const isWearOs = item.sessionId?.startsWith('wearos-') || item.id.startsWith('wearos-');
  const isActive = item.id === activeThreadId;

  useEffect(() => {
    if (isEditing && editInputRef.current) {
      editInputRef.current.focus();
    }
  }, [isEditing]);

  const handleSave = () => {
    if (title.trim() === '') return;
    onUpdateThread({ ...item, title: title.trim() } as Thread);
    setIsEditing(false);
  };

  const handleCopyId = (e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard.writeText(item.sessionId || item.id);
    toast({ title: "Session ID Copied", description: `${item.sessionId || item.id}` });
  };

  const handleToggleFavorite = (e: React.MouseEvent) => {
    if (isGlobal) return;
    e.stopPropagation();
    const newStatus = item.status === 'favorite' ? 'active' : 'favorite';
    onUpdateThread({ ...item, status: newStatus } as Thread);
  };

  const handleToggleArchive = (e: React.MouseEvent) => {
    if (isGlobal) return;
    e.stopPropagation();
    const newStatus = item.status === 'archived' ? 'active' : 'archived';
    onUpdateThread({ ...item, status: newStatus } as Thread);
  };

  return (
    <div
      className={`p-2 rounded-md cursor-pointer mb-1 group ${isActive ? 'bg-amber-100 font-medium' : 'hover:bg-amber-50'}`}
      onClick={() => onSelectThread(item.id)}
    >
      <div className="flex justify-between items-center text-sm">
          <span className="flex items-center min-w-0 flex-1">
           {isGlobal && <Globe className="h-3 w-3 mr-1.5 text-blue-500 shrink-0" />}
           {isWearOs && !isGlobal && <Watch className="h-3 w-3 mr-1.5 text-amber-700 shrink-0" />}
           <span className="truncate">{item.title}</span>
          </span>
        <div className="flex items-center space-x-0.5 shrink-0">
          {/* Compact action buttons for non-deleted items */}
          {!isDeleted && !isGlobal && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6 text-gray-400 hover:text-amber-800 opacity-0 group-hover:opacity-100 transition-opacity"
                  onClick={(e) => e.stopPropagation()}
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48" onClick={(e) => e.stopPropagation()}>
                <DropdownMenuItem onClick={handleCopyId}>
                  <Copy className="h-3.5 w-3.5 mr-2" />
                  Copy ID
                </DropdownMenuItem>
                <DropdownMenuItem onClick={handleToggleFavorite}>
                  <Star className={`h-3.5 w-3.5 mr-2 ${item.status === 'favorite' ? 'text-amber-500' : ''}`} />
                  {item.status === 'favorite' ? 'Remove Favorite' : 'Favorite'}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={handleToggleArchive}>
                  <Archive className={`h-3.5 w-3.5 mr-2 ${item.status === 'archived' ? 'text-amber-800' : ''}`} />
                  {item.status === 'archived' ? 'Unarchive' : 'Archive'}
                </DropdownMenuItem>

                {/* Move to folder submenu */}
                {onMoveToFolder && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger>
                        <FolderInput className="h-3.5 w-3.5 mr-2" />
                        Move to...
                      </DropdownMenuSubTrigger>
                      <DropdownMenuPortal>
                        <DropdownMenuSubContent className="w-44">
                          {folders && folders.length > 0 && (
                            <>
                              {folders.map((folder) => (
                                <DropdownMenuItem
                                  key={folder.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onMoveToFolder(item.sessionId || item.id, folder.id);
                                  }}
                                >
                                  <span
                                    className="w-2.5 h-2.5 rounded-full mr-2 shrink-0"
                                    style={{ backgroundColor: folder.color || '#d97706' }}
                                  />
                                  <span className="truncate flex-1">{folder.name}</span>
                                  {item.folderId === folder.id && (
                                    <Check className="h-3.5 w-3.5 ml-auto text-amber-700 shrink-0" />
                                  )}
                                </DropdownMenuItem>
                              ))}
                              <DropdownMenuSeparator />
                            </>
                          )}
                          {item.folderId && (
                            <DropdownMenuItem
                              onClick={(e) => {
                                e.stopPropagation();
                                onMoveToFolder(item.sessionId || item.id, null);
                              }}
                            >
                              <XIcon className="h-3.5 w-3.5 mr-2 text-gray-400" />
                              Remove from folder
                            </DropdownMenuItem>
                          )}
                          {onRequestNewFolder && (
                            <DropdownMenuItem
                              onClick={(e) => {
                                e.stopPropagation();
                                onRequestNewFolder(item.sessionId || item.id);
                              }}
                            >
                              <FolderPlus className="h-3.5 w-3.5 mr-2 text-amber-700" />
                              New Folder...
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuSubContent>
                      </DropdownMenuPortal>
                    </DropdownMenuSub>
                  </>
                )}

                {onDelete && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-red-600 focus:text-red-600"
                      onClick={(e) => { e.stopPropagation(); onDelete(item.sessionId || item.id); }}
                    >
                      <Trash2 className="h-3.5 w-3.5 mr-2" />
                      Delete
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {/* Global thread: just copy ID */}
          {!isDeleted && isGlobal && (
            <Button variant="ghost" size="icon" className="h-6 w-6 text-gray-400 hover:text-amber-800" onClick={handleCopyId}>
              <Copy className="h-3 w-3" />
            </Button>
          )}
          {/* Deleted thread: restore button */}
          {isDeleted && onRestore && (
            <Button variant="ghost" size="icon" className="h-6 w-6 text-gray-400 hover:text-green-600" onClick={(e) => { e.stopPropagation(); onRestore(item.sessionId || item.id); }} title="Restore">
              <RotateCcw className="h-3 w-3" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
