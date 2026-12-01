'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { Loader2, UserPlus, Users, Clock, SendHorizonal } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/auth-context';
import {
    fetchConnections,
    fetchPendingRequests,
    sendConnectionRequest,
    acceptConnection,
    rejectConnection,
    cancelConnectionRequest,
    blockConnection,
    disconnectConnection,
    type SocialConnection,
} from '@/lib/social-api';
import { ConnectionCard } from '@/components/social/connection-card';

export default function ConnectionsPage() {
    const router = useRouter();
    const { isAuthenticated, isLoading: isAuthLoading } = useAuth();

    useEffect(() => {
        if (!isAuthLoading && !isAuthenticated) {
            router.push('/login');
        }
    }, [isAuthLoading, isAuthenticated, router]);
    const [connections, setConnections] = useState<SocialConnection[]>([]);
    const [pending, setPending] = useState<SocialConnection[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [targetUsername, setTargetUsername] = useState('');
    const [connectMessage, setConnectMessage] = useState('');
    const [isSending, setIsSending] = useState(false);

    const load = useCallback(async () => {
        setIsLoading(true);
        try {
            const [conns, pend] = await Promise.all([
                fetchConnections('connected'),
                fetchPendingRequests(),
            ]);
            setConnections(Array.isArray(conns) ? conns : []);
            setPending(Array.isArray(pend) ? pend : []);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to load connections.';
            toast.error(msg);
        } finally {
            setIsLoading(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const handleSendRequest = async () => {
        if (!targetUsername.trim()) { toast.error('Enter a username to connect with.'); return; }
        setIsSending(true);
        try {
            await sendConnectionRequest(targetUsername.trim(), connectMessage.trim() || undefined);
            toast.success('Connection request sent!');
            setTargetUsername('');
            setConnectMessage('');
            await load();
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to send request.';
            toast.error(msg);
        } finally {
            setIsSending(false);
        }
    };

    const handleAccept = async (connectionUserId: string) => {
        try {
            await acceptConnection(connectionUserId);
            toast.success('Connection accepted!');
            await load();
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to accept connection.';
            toast.error(msg);
        }
    };

    const handleReject = async (connectionUserId: string) => {
        try {
            await rejectConnection(connectionUserId);
            toast.success('Connection request declined.');
            await load();
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to decline connection.';
            toast.error(msg);
        }
    };

    // Confirmation modal state
    const [confirmAction, setConfirmAction] = useState<null | {
        title: string;
        description: string;
        username: string;
        confirmLabel: string;
        run: (username: string) => Promise<void>;
    }>(null);

    const requestConfirm = (
        action: 'block' | 'disconnect' | 'reject',
        username: string,
        displayName: string
    ) => {
        const config = {
            block: {
                title: `Block ${displayName}?`,
                description: 'They won\'t be able to send you messages or connection requests. You can undo this from their profile later.',
                confirmLabel: 'Block',
                run: handleBlock,
            },
            disconnect: {
                title: `Disconnect from ${displayName}?`,
                description: 'You\'ll no longer be connected. You can send a new request later.',
                confirmLabel: 'Disconnect',
                run: handleDisconnect,
            },
            reject: {
                title: `Decline request from ${displayName}?`,
                description: 'They won\'t be notified of the decline.',
                confirmLabel: 'Decline',
                run: handleReject,
            },
        }[action];
        setConfirmAction({ ...config, username });
    };

    const handleCancel = async (connectionUserId: string) => {
        try {
            await cancelConnectionRequest(connectionUserId);
            toast.success('Connection request cancelled.');
            await load();
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to cancel request.';
            toast.error(msg);
        }
    };

    const handleBlock = async (connectionUserId: string) => {
        try {
            await blockConnection(connectionUserId);
            toast.success('User blocked.');
            await load();
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to block user.';
            toast.error(msg);
        }
    };

    const handleDisconnect = async (connectionUserId: string) => {
        try {
            await disconnectConnection(connectionUserId);
            toast.success('Disconnected.');
            await load();
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to disconnect.';
            toast.error(msg);
        }
    };

    const handleChat = (otherUsername: string) => {
        router.push(`/social/algo-chat?user=${encodeURIComponent(otherUsername)}`);
    };

    const getOtherUsername = (conn: SocialConnection) => {
        return conn.otherUser?.username || 'unknown';
    };

    if (isLoading) {
        return (
            <div className="flex items-center justify-center py-20 text-gray-500">
                <Loader2 className="h-6 w-6 animate-spin mr-2" /> Loading connections…
            </div>
        );
    }

    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-2xl font-bold tracking-tight text-gray-900">Connections</h2>
                <p className="text-sm text-gray-500 mt-1">
                    Manage your social connections, accept requests, and start conversations.
                </p>
            </div>

            {/* Connect with someone */}
            <Card className="bg-white shadow-sm">
                <CardHeader>
                    <CardTitle className="text-lg font-semibold text-gray-800 flex items-center gap-2">
                        <UserPlus className="h-5 w-5 text-amber-600" /> Connect With Someone
                    </CardTitle>
                    <CardDescription className="text-gray-600">
                        Send a connection request to start building your social network.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <div className="flex flex-col sm:flex-row gap-3">
                        <Input
                            value={targetUsername}
                            onChange={(e) => setTargetUsername(e.target.value)}
                            placeholder="Username"
                            className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500 sm:flex-1"
                            disabled={isSending}
                        />
                        <Input
                            value={connectMessage}
                            onChange={(e) => setConnectMessage(e.target.value)}
                            placeholder="Optional message…"
                            className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500 sm:flex-1"
                            disabled={isSending}
                        />
                        <Button onClick={handleSendRequest} disabled={isSending || !targetUsername.trim()} className="bg-amber-600 text-white hover:bg-amber-700">
                            {isSending ? <Loader2 className="h-4 w-4 animate-spin" /> : <><SendHorizonal className="h-4 w-4 mr-1" /> Send</>}
                        </Button>
                    </div>
                </CardContent>
            </Card>

            {/* Pending Received */}
            {pending.filter((c) => c.initiatedBy !== 'self').length > 0 && (
                <Card className="bg-white shadow-sm border-l-4 border-l-blue-400">
                    <CardHeader>
                        <CardTitle className="text-lg font-semibold text-gray-800 flex items-center gap-2">
                            <Clock className="h-5 w-5 text-blue-500" /> Pending Received
                            <span className="text-xs bg-blue-100 text-blue-700 rounded-full px-2 py-0.5 ml-auto">
                                {pending.filter((c) => c.initiatedBy !== 'self').length}
                            </span>
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        {pending.filter((c) => c.initiatedBy !== 'self').map((conn) => {
                            const otherId = getOtherUsername(conn);
                            const displayName = conn.otherUser?.name || otherId;
                            return (
                                <ConnectionCard
                                    key={conn._id || `${conn.userA}-${conn.userB}`}
                                    connection={conn}

                                    onAccept={() => handleAccept(otherId)}
                                    onReject={() => requestConfirm('reject', otherId, displayName)}
                                />
                            );
                        })}
                    </CardContent>
                </Card>
            )}

            {/* Pending Sent */}
            {pending.filter((c) => c.initiatedBy === 'self').length > 0 && (
                <Card className="bg-white shadow-sm border-l-4 border-l-gray-300">
                    <CardHeader>
                        <CardTitle className="text-lg font-semibold text-gray-800 flex items-center gap-2">
                            <SendHorizonal className="h-5 w-5 text-gray-500" /> Pending Sent
                            <span className="text-xs bg-gray-100 text-gray-600 rounded-full px-2 py-0.5 ml-auto">
                                {pending.filter((c) => c.initiatedBy === 'self').length}
                            </span>
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        {pending.filter((c) => c.initiatedBy === 'self').map((conn) => {
                            const otherId = getOtherUsername(conn);
                            return (
                                <ConnectionCard
                                    key={conn._id || `${conn.userA}-${conn.userB}`}
                                    connection={conn}

                                    onCancel={() => handleCancel(otherId)}
                                />
                            );
                        })}
                    </CardContent>
                </Card>
            )}

            {/* Active Connections */}
            <Card className="bg-white shadow-sm">
                <CardHeader>
                    <CardTitle className="text-lg font-semibold text-gray-800 flex items-center gap-2">
                        <Users className="h-5 w-5 text-green-600" /> Your Network
                        <span className="text-xs bg-green-100 text-green-700 rounded-full px-2 py-0.5 ml-auto">{connections.length}</span>
                    </CardTitle>
                </CardHeader>
                <CardContent>
                    {connections.length === 0 ? (
                        <div className="text-center py-10">
                            <Users className="h-12 w-12 text-gray-300 mx-auto mb-3" />
                            <p className="text-sm text-gray-500">No connections yet. Send a request above to get started!</p>
                        </div>
                    ) : (
                        <div className="space-y-3">
                            {connections.map((conn) => {
                                const otherId = getOtherUsername(conn);
                                const displayName = conn.otherUser?.name || otherId;
                                return (
                                    <ConnectionCard
                                        key={conn._id || `${conn.userA}-${conn.userB}`}
                                        connection={conn}

                                        onChat={() => handleChat(otherId)}
                                        onDisconnect={() => requestConfirm('disconnect', otherId, displayName)}
                                        onBlock={() => requestConfirm('block', otherId, displayName)}
                                    />
                                );
                            })}
                        </div>
                    )}
                </CardContent>
            </Card>

            <Dialog
                open={!!confirmAction}
                onOpenChange={(open) => {
                    if (!open) setConfirmAction(null);
                }}
            >
                <DialogContent>
                    {confirmAction && (
                        <>
                            <DialogHeader>
                                <DialogTitle>{confirmAction.title}</DialogTitle>
                                <DialogDescription>{confirmAction.description}</DialogDescription>
                            </DialogHeader>
                            <DialogFooter>
                                <Button
                                    variant="outline"
                                    onClick={() => setConfirmAction(null)}
                                >
                                    Cancel
                                </Button>
                                <Button
                                    className="bg-red-600 text-white hover:bg-red-700"
                                    onClick={async () => {
                                        const action = confirmAction;
                                        setConfirmAction(null);
                                        await action.run(action.username);
                                    }}
                                >
                                    {confirmAction.confirmLabel}
                                </Button>
                            </DialogFooter>
                        </>
                    )}
                </DialogContent>
            </Dialog>
        </div>
    );
}
