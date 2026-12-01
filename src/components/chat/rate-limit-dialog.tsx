'use client';

import { useRouter } from 'next/navigation';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Zap } from 'lucide-react';

interface RateLimitDialogProps {
  open: boolean;
  resetAt: string | null;
  onClose: () => void;
}

function getResetMessage(resetAt: string | null): string {
  if (!resetAt) {
    return "You've reached today's message limit. Upgrade your plan for more messages, or wait for the daily reset.";
  }

  const resetDate = new Date(resetAt);
  if (Number.isNaN(resetDate.getTime())) {
    return "You've reached today's message limit. Upgrade your plan for more messages, or wait for the daily reset.";
  }

  const resetTime = resetDate.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });

  return `You've reached today's message limit. Upgrade your plan for more messages, or wait until ${resetTime} when it resets.`;
}

export function RateLimitDialog({ open, resetAt, onClose }: RateLimitDialogProps) {
  const router = useRouter();

  const handleUpgrade = () => {
    onClose();
    router.push('/settings/usage');
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-2 mb-1">
            <div className="h-8 w-8 rounded-full bg-amber-100 flex items-center justify-center shrink-0">
              <Zap className="h-4 w-4 text-amber-600" />
            </div>
            <DialogTitle className="text-gray-900">Daily limit reached</DialogTitle>
          </div>
          <DialogDescription className="text-gray-600 text-sm leading-relaxed">
            {getResetMessage(resetAt)}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onClose} className="text-gray-600">
            Wait
          </Button>
          <Button
            onClick={handleUpgrade}
            className="bg-amber-600 hover:bg-amber-700 text-white"
          >
            <Zap className="h-4 w-4 mr-1.5" />
            Upgrade Plan
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
