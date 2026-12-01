'use client';

import { useEffect, useRef, useState } from 'react';
import { Mic, Square, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { createVoiceNote } from '@/lib/artifact-api';

type Status = 'idle' | 'recording' | 'saving';

function pickMimeType(): string {
    if (typeof MediaRecorder === 'undefined') return '';
    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
    for (const c of candidates) {
        try {
            if (MediaRecorder.isTypeSupported(c)) return c;
        } catch {
            /* ignore */
        }
    }
    return '';
}

function formatElapsed(sec: number): string {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
}

export default function VoiceRecorder({ onSaved, onClose }: { onSaved: () => void; onClose: () => void }) {
    const [status, setStatus] = useState<Status>('idle');
    const [elapsed, setElapsed] = useState(0);

    const recorderRef = useRef<MediaRecorder | null>(null);
    const chunksRef = useRef<Blob[]>([]);
    const streamRef = useRef<MediaStream | null>(null);
    const recognitionRef = useRef<any>(null);
    const transcriptRef = useRef<string>('');
    const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const startedAtRef = useRef<number>(0);

    // Clean up on unmount.
    useEffect(() => {
        return () => {
            timerRef.current && clearInterval(timerRef.current);
            try { recognitionRef.current?.stop(); } catch { /* ignore */ }
            streamRef.current?.getTracks().forEach((t) => t.stop());
        };
    }, []);

    const startSpeechRecognition = () => {
        const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
        if (!SR) return; // No browser transcription — server Gemini will handle it.
        try {
            const recognition = new SR();
            recognition.continuous = true;
            recognition.interimResults = true;
            recognition.lang = navigator.language || 'en-US';
            recognition.onresult = (event: any) => {
                for (let i = event.resultIndex; i < event.results.length; i++) {
                    const result = event.results[i];
                    if (result.isFinal) transcriptRef.current += result[0].transcript + ' ';
                }
            };
            recognition.onerror = () => { /* fall back to server transcription */ };
            recognition.start();
            recognitionRef.current = recognition;
        } catch {
            /* ignore — server transcription covers it */
        }
    };

    const startRecording = async () => {
        if (typeof MediaRecorder === 'undefined') {
            toast.error('Recording is not supported in this browser');
            return;
        }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            streamRef.current = stream;
            transcriptRef.current = '';
            chunksRef.current = [];

            const mimeType = pickMimeType();
            const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
            recorder.ondataavailable = (e) => {
                if (e.data.size > 0) chunksRef.current.push(e.data);
            };
            recorder.onstop = () => void finishRecording();
            recorder.start();
            recorderRef.current = recorder;

            startSpeechRecognition();

            startedAtRef.current = Date.now();
            setElapsed(0);
            timerRef.current = setInterval(() => {
                setElapsed(Math.floor((Date.now() - startedAtRef.current) / 1000));
            }, 1000);
            setStatus('recording');
        } catch (err) {
            console.error('Microphone error:', err);
            toast.error('Could not access the microphone. Check your permissions.');
        }
    };

    const stopRecording = () => {
        timerRef.current && clearInterval(timerRef.current);
        try { recognitionRef.current?.stop(); } catch { /* ignore */ }
        // onstop handler runs finishRecording.
        try { recorderRef.current?.stop(); } catch { /* ignore */ }
    };

    const finishRecording = async () => {
        setStatus('saving');
        streamRef.current?.getTracks().forEach((t) => t.stop());

        const mimeType = recorderRef.current?.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mimeType });
        const durationSec = Math.max(1, Math.floor((Date.now() - startedAtRef.current) / 1000));
        const transcript = transcriptRef.current.trim();
        const ext = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : 'webm';

        try {
            await createVoiceNote(blob, { durationSec, transcript: transcript || undefined, filename: `voice-note.${ext}` });
            toast.success(transcript ? 'Voice note saved' : 'Voice note saved — transcribing…');
            onSaved();
            onClose();
        } catch (err) {
            console.error('Failed to save voice note:', err);
            toast.error('Could not save the voice note');
            setStatus('idle');
        }
    };

    return (
        <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-4">
            <div className="flex items-center justify-between mb-3">
                <p className="text-xs font-medium text-amber-800 uppercase tracking-wide flex items-center gap-1.5">
                    <Mic className="h-3.5 w-3.5" /> Voice note
                </p>
                {status !== 'saving' && (
                    <button onClick={onClose} className="text-gray-400 hover:text-gray-600" aria-label="Close">
                        <X className="h-4 w-4" />
                    </button>
                )}
            </div>

            <div className="flex items-center gap-3">
                {status === 'idle' && (
                    <button
                        onClick={startRecording}
                        className="inline-flex items-center gap-2 px-4 py-2 bg-amber-600 text-white text-sm font-medium rounded-lg hover:bg-amber-700 transition-colors"
                    >
                        <Mic className="h-4 w-4" /> Start recording
                    </button>
                )}

                {status === 'recording' && (
                    <>
                        <span className="flex items-center gap-2 text-sm text-gray-700">
                            <span className="h-2.5 w-2.5 rounded-full bg-red-500 animate-pulse" />
                            Recording · {formatElapsed(elapsed)}
                        </span>
                        <button
                            onClick={stopRecording}
                            className="inline-flex items-center gap-2 px-4 py-2 bg-gray-900 text-white text-sm font-medium rounded-lg hover:bg-gray-800 transition-colors"
                        >
                            <Square className="h-3.5 w-3.5" /> Stop & save
                        </button>
                    </>
                )}

                {status === 'saving' && (
                    <span className="flex items-center gap-2 text-sm text-gray-600">
                        <Loader2 className="h-4 w-4 animate-spin" /> Saving…
                    </span>
                )}
            </div>

            <p className="text-xs text-gray-500 mt-3">
                Your recording is saved and transcribed into a journal entry. Speak naturally — you can compose a written entry from several notes later.
            </p>
        </div>
    );
}
