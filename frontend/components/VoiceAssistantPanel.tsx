"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import {
  AlertTriangle,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  History,
  Loader2,
  MessageCircle,
  Mic,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  Waypoints,
  X,
} from "lucide-react";
import {
  buildShareableReceiptText,
  formatPktDateTime,
  getTurnOutcomeText,
  groupChatTurnsByDate,
  toWhatsAppDigits,
} from "@/lib/format";
import { downloadReceiptPng } from "@/lib/receiptPng";
import type {
  ActionCard,
  ChatTurn,
  ConfirmedReceipt,
  LiveExecutionStep,
  Proposal,
  TransactionState,
} from "@/lib/types";

export interface AgentTurnInput {
  text?: string;
  audioBase64?: string;
  audioMimeType?: string;
  imageBase64?: string;
  imageMimeType?: string;
}

interface AttachedImage {
  base64: string;
  mimeType: string;
  dataUrl: string;
  name: string;
  width: number;
  height: number;
  sizeBytes: number;
}

interface VoiceAssistantPanelProps {
  lastUserPrompt: string | null;
  agentReply: string | null;
  spokenReply: string | null;
  ttsAudioBase64: string | null;
  ttsMimeType: string;
  a2aDelegated: boolean;
  isLoading: boolean;
  error: string | null;
  consecutiveFailures: number;
  pastTurns: ChatTurn[];
  activeProposal: Proposal | null;
  activeActionCard?: ActionCard | null;
  liveStatus?: string | null;
  liveSteps?: LiveExecutionStep[];
  transactionState: TransactionState | null;
  confirmedReceipt: ConfirmedReceipt | null;
  confirmError: string | null;
  onDismissActionCard?: () => void;
  onSendTurn: (input: AgentTurnInput) => Promise<void>;
  onCancelTurn?: () => void;
  onRetryLastTurn?: () => Promise<void>;
  onConfirmProposal: () => Promise<void>;
  onDiscardProposal: () => void;
  onDismissReceipt?: () => void;
  onOpenTurnReceipt?: (receipt: ConfirmedReceipt) => void;
  onSelectTurnTrace?: (turn: ChatTurn) => void;
  onOpenAddCustomer?: () => void;
  onRefreshLedger?: () => void;
}

const MAX_RECORD_SECONDS = 60;
const MAX_IMAGE_DIM = 1600;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const JPEG_QUALITIES = [0.82, 0.7, 0.56, 0.44];

const DEMO_CHIPS = [
  "Bilal ko 1000 ka atta likh do",
  "Aaj 500 petrol aur 300 bhara kharch likh do",
  "Haji Akram ka WhatsApp reminder likho",
  "Aaj ka hisaab batao",
];

const ROTATING_LOADING_LINES = [
  "Chai pee lo, hisaab ban raha hai…",
  "Khata aur baqaya barabar gin raha hoon…",
  "Bas aik lamha, pakka hisaab nikal raha hoon…",
  "Sab entries dhyan se check ho rahi hain…",
];

const TOOL_STEP_LABELS: Record<string, string> = {
  find_customer: "Gahak dhoond raha hoon…",
  list_customers: "Gahakon ki list check kar raha hoon…",
  get_customer_balance: "Khata check kar raha hoon…",
  get_balance: "Khata check kar raha hoon…",
  get_customer_history: "Purani entries dekh raha hoon…",
  daily_closing_summary: "Roznamcha gin raha hoon…",
  list_transactions: "Roznamcha check kar raha hoon…",
  list_overdue: "Overdue khata check kar raha hoon…",
  draft_whatsapp_reminder: "WhatsApp reminder likh raha hoon…",
  propose_transaction: "Entry ka draft tayyar ho raha hai…",
  propose_expense: "Kharch ka draft tayyar ho raha hai…",
  transfer_to_agent: "Recovery agent se rabta ho raha hai…",
};

function getLiveStepLabel(
  liveStatus: string | null | undefined,
  liveSteps: LiveExecutionStep[]
): string {
  const activeStep = [...liveSteps]
    .reverse()
    .find((s) => s.status === "running" || s.status === "a2a");
  if (activeStep) {
    if (activeStep.tool.startsWith("A2A")) {
      return "Recovery agent hisaab check kar raha hai…";
    }
    if (TOOL_STEP_LABELS[activeStep.tool]) {
      return TOOL_STEP_LABELS[activeStep.tool];
    }
  }
  return liveStatus || "Baat samajh raha hoon…";
}

function formatPkr(amount: number): string {
  return Number(amount || 0).toLocaleString("en-PK");
}

function isPureRejectionText(text: string): boolean {
  const normalized = text.trim().toLowerCase().replace(/[.!?]+$/g, "");
  return /^(rukiye|ghalat hai|galat hai|nahi|cancel|radd karo|skip|chhoro)$/.test(normalized);
}

function isTtsInterruptCommand(text: string): boolean {
  const normalized = text.trim().toLowerCase().replace(/[.!?]+$/g, "");
  return /^(rukiye|ruko|stop|chup|ghalat hai|galat hai)/.test(normalized);
}

function base64ByteLength(b64: string): number {
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - pad);
}

async function compressImageToJpeg(
  file: File,
  onProgress?: (stage: string) => void
): Promise<AttachedImage> {
  const objectUrl = URL.createObjectURL(file);
  try {
    onProgress?.("1/3: Parcha image load ho rahi hai...");
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image load failed"));
      el.src = objectUrl;
    });

    onProgress?.("2/3: Parcha <= 1600px par resize ho raha hai...");
    let scale = Math.min(1, MAX_IMAGE_DIM / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas context unavailable");
    }

    onProgress?.("3/3: Size <= 2MB tayyar ho raha hai...");
    for (let dimPass = 0; dimPass < 3; dimPass += 1) {
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));
      canvas.width = width;
      canvas.height = height;
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);

      for (const quality of JPEG_QUALITIES) {
        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        const base64 = dataUrl.includes(",") ? dataUrl.split(",", 2)[1] : dataUrl;
        const sizeBytes = base64ByteLength(base64);
        if (sizeBytes <= MAX_IMAGE_BYTES) {
          return {
            base64,
            mimeType: "image/jpeg",
            dataUrl,
            name: file.name || "parcha.jpg",
            width,
            height,
            sizeBytes,
          };
        }
      }
      scale *= 0.75;
    }

    throw new Error("Parcha file compression ke baad bhi 2 MB se zyada hai. Choti photo select karein.");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function stripMarkdownAndEmojis(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^\)]+\)/g, "$1")
    .replace(/[#*_`~>|]/g, " ")
    .replace(/^\s*[-•]+\s*/gm, "")
    .replace(/\s+-\s+/g, " ")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]+/gu, " ")
    .replace(/\bRs\.?\s*/gi, "rupay ")
    .replace(/\s+/g, " ")
    .trim();
}

export default function VoiceAssistantPanel({
  lastUserPrompt,
  agentReply,
  spokenReply,
  ttsAudioBase64,
  ttsMimeType,
  a2aDelegated,
  isLoading,
  error,
  consecutiveFailures,
  pastTurns,
  activeProposal,
  activeActionCard,
  liveStatus,
  liveSteps = [],
  transactionState,
  confirmedReceipt,
  confirmError,
  onDismissActionCard,
  onSendTurn,
  onCancelTurn,
  onRetryLastTurn,
  onConfirmProposal,
  onDiscardProposal,
  onDismissReceipt,
  onOpenTurnReceipt,
  onSelectTurnTrace,
  onOpenAddCustomer,
  onRefreshLedger,
}: VoiceAssistantPanelProps) {
  const [inputText, setInputText] = useState("");
  const [receiptCopyMsg, setReceiptCopyMsg] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(true);
  const [expandedTurnId, setExpandedTurnId] = useState<string | null>(null);
  const groupedPastTurns = useMemo(() => groupChatTurnsByDate(pastTurns), [pastTurns]);
  const [attachedImage, setAttachedImage] = useState<AttachedImage | null>(null);
  const [imagePrepStage, setImagePrepStage] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [tapLockedRecording, setTapLockedRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [loadingElapsedSec, setLoadingElapsedSec] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);
  const [micBlocked, setMicBlocked] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [armedProposalId, setArmedProposalId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isLoading) return;
    const started = Date.now();
    const id = setInterval(() => {
      setLoadingElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 500);
    return () => {
      clearInterval(id);
    };
  }, [isLoading]);

  const effectiveElapsedSec = isLoading ? loadingElapsedSec : 0;
  const liveStepLabel = getLiveStepLabel(liveStatus, liveSteps);
  const rotatingLine =
    ROTATING_LOADING_LINES[
      Math.floor(effectiveElapsedSec / 3) % ROTATING_LOADING_LINES.length
    ];

  const remainingMicSec = Math.max(0, MAX_RECORD_SECONDS - recordSeconds);

  const overLimitConfirmArmed = Boolean(
    activeProposal && armedProposalId === activeProposal.proposal_id
  );

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordStartTimeRef = useRef<number>(0);
  const pointerDownTimeRef = useRef<number>(0);
  const holdingRef = useRef(false);
  const tapLockedRef = useRef(false);
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  const stopSpeech = useCallback(() => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
      audioElRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  }, []);

  const playReplyAudio = useCallback(
    (audioB64: string | null, mime: string, spokenText: string | null, fallbackReply: string | null) => {
      stopSpeech();

      if (audioB64) {
        try {
          const audio = new Audio(`data:${mime || "audio/mpeg"};base64,${audioB64}`);
          audioElRef.current = audio;
          audio.onplay = () => setIsSpeaking(true);
          audio.onended = () => {
            audioElRef.current = null;
            setIsSpeaking(false);
          };
          audio.onerror = () => {
            audioElRef.current = null;
            setIsSpeaking(false);
          };
          audio.play().catch(() => {
            audioElRef.current = null;
            setIsSpeaking(false);
          });
          return;
        } catch {
          audioElRef.current = null;
        }
      }

      const rawText = spokenText || fallbackReply || "";
      const cleanText = stripMarkdownAndEmojis(rawText);
      if (typeof window === "undefined" || !("speechSynthesis" in window) || !cleanText) {
        return;
      }
      const utterance = new SpeechSynthesisUtterance(cleanText);
      const hasUrduScript = /[\u0600-\u06FF]/.test(cleanText);
      const voices = window.speechSynthesis.getVoices();
      const preferredVoice =
        voices.find((v) => v.lang.toLowerCase().startsWith(hasUrduScript ? "ur" : "ur-pk")) ||
        voices.find((v) => v.lang.toLowerCase().startsWith("en-pk")) ||
        voices.find((v) => v.lang.toLowerCase().startsWith("en-gb"));

      if (preferredVoice) {
        utterance.voice = preferredVoice;
        utterance.lang = preferredVoice.lang;
      } else {
        utterance.lang = hasUrduScript ? "ur-PK" : "en-PK";
      }
      utterance.rate = 0.96;
      utterance.onstart = () => setIsSpeaking(true);
      utterance.onend = () => setIsSpeaking(false);
      utterance.onerror = () => setIsSpeaking(false);
      window.speechSynthesis.speak(utterance);
    },
    [stopSpeech]
  );

  useEffect(() => {
    if (agentReply && autoSpeak) {
      const timer = setTimeout(() => {
        playReplyAudio(ttsAudioBase64, ttsMimeType, spokenReply, agentReply);
      }, 0);
      return () => {
        clearTimeout(timer);
        stopSpeech();
      };
    }
    return () => {
      stopSpeech();
    };
  }, [agentReply, spokenReply, ttsAudioBase64, ttsMimeType, autoSpeak, playReplyAudio, stopSpeech]);

  const cleanupStream = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  };

  const stopRecording = () => {
    holdingRef.current = false;
    tapLockedRef.current = false;
    setTapLockedRecording(false);
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== "inactive") {
      rec.stop();
    } else {
      cleanupStream();
      setIsRecording(false);
    }
  };

  const startRecording = async () => {
    if (isLoading || isRecording) return;
    holdingRef.current = true;
    tapLockedRef.current = false;
    setTapLockedRecording(false);
    pointerDownTimeRef.current = Date.now();
    setMicError(null);
    setMicBlocked(false);
    stopSpeech();

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setMicError("Browser microphone access available nahi hai. Neeche text ya demo chips use karein.");
      setMicBlocked(true);
      holdingRef.current = false;
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!holdingRef.current && !tapLockedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "";
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (evt) => {
        if (evt.data && evt.data.size > 0) {
          chunksRef.current.push(evt.data);
        }
      };

      recorder.onstop = async () => {
        const durationMs = Date.now() - recordStartTimeRef.current;
        const finalMime = recorder.mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: finalMime });
        cleanupStream();
        setIsRecording(false);
        setTapLockedRecording(false);
        setRecordSeconds(0);

        if (durationMs < 400 || blob.size <= 2048) {
          setMicError(
            "Awaaz bohat choti thi (kam az kam 0.5 second bolein) — button ko hold karein ya tap karke bolein."
          );
          return;
        }

        const reader = new FileReader();
        reader.onloadend = async () => {
          const dataUrl = typeof reader.result === "string" ? reader.result : "";
          const base64 = dataUrl.includes(",") ? dataUrl.split(",", 2)[1] : dataUrl;
          if (base64) {
            const imgPayload = attachedImage;
            setAttachedImage(null);
            await onSendTurn({
              audioBase64: base64,
              audioMimeType: finalMime.split(";")[0],
              imageBase64: imgPayload?.base64,
              imageMimeType: imgPayload?.mimeType,
            });
          }
        };
        reader.readAsDataURL(blob);
      };

      mediaRecorderRef.current = recorder;
      recordStartTimeRef.current = Date.now();
      recorder.start();
      setIsRecording(true);
      setRecordSeconds(0);
      timerRef.current = setInterval(() => {
        const elapsedSec = Math.floor((Date.now() - recordStartTimeRef.current) / 1000);
        if (elapsedSec >= MAX_RECORD_SECONDS) {
          setRecordSeconds(MAX_RECORD_SECONDS);
          stopRecording();
        } else {
          setRecordSeconds(elapsedSec);
        }
      }, 250);
    } catch {
      cleanupStream();
      setIsRecording(false);
      holdingRef.current = false;
      tapLockedRef.current = false;
      setMicBlocked(true);
      setMicError("Mic permission nahi mili ya blocked hai. Browser permission allow karke Retry dabayein.");
    }
  };

  const handlePointerDown = () => {
    if (isLoading) return;
    if (isRecording && tapLockedRef.current) {
      stopRecording();
      return;
    }
    startRecording();
  };

  const handlePointerUp = () => {
    if (!isRecording) {
      holdingRef.current = false;
      return;
    }
    const heldMs = Date.now() - pointerDownTimeRef.current;
    if (heldMs < 250 && !tapLockedRef.current) {
      // Quick tap switches into tap-to-stop mode so users aren't cut off
      holdingRef.current = false;
      tapLockedRef.current = true;
      setTapLockedRecording(true);
      return;
    }
    stopRecording();
  };

  const handlePointerCancelOrLeave = () => {
    if (tapLockedRef.current) return;
    if (isRecording) {
      stopRecording();
    } else {
      holdingRef.current = false;
    }
  };

  const retryMicPermission = async () => {
    setMicError(null);
    setMicBlocked(false);
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
    } catch {
      setMicBlocked(true);
      setMicError("Abhi bhi mic permission blocked hai. Browser address bar mein mic allow karein.");
    }
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setMicError("Sirf parcha ya bill ki image select karein (JPG/PNG/WebP).");
      return;
    }
    try {
      setMicError(null);
      const compressed = await compressImageToJpeg(file, (stage) => {
        setImagePrepStage(stage);
      });
      setAttachedImage(compressed);
    } catch (err) {
      setMicError(
        err instanceof Error
          ? err.message
          : "Image process nahi ho saki. Dobara photo select karein."
      );
    } finally {
      setImagePrepStage(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputText.trim();
    if ((!trimmed && !attachedImage) || isLoading) return;
    if (trimmed && isTtsInterruptCommand(trimmed) && isSpeaking) {
      stopSpeech();
    }
    if (activeProposal && trimmed && !attachedImage && isPureRejectionText(trimmed)) {
      setInputText("");
      setArmedProposalId(null);
      onDiscardProposal();
      return;
    }
    if (trimmed && !attachedImage && /^(rukiye|ruko|stop|chup)[.!?]*$/i.test(trimmed)) {
      setInputText("");
      stopSpeech();
      return;
    }
    const imgPayload = attachedImage;
    setInputText("");
    setAttachedImage(null);
    await onSendTurn({
      text: trimmed || undefined,
      imageBase64: imgPayload?.base64,
      imageMimeType: imgPayload?.mimeType,
    });
  };

  return (
    <section className="rounded-3xl bg-[#FFFEF8] border border-[#E8DCC3] shadow-sm p-4 sm:p-5 space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleImagePick}
        className="hidden"
      />

      {/* Hold-to-Talk / Tap-to-Talk Mic + Scan Parcha Area */}
      <div className="flex flex-col items-center text-center pt-1 pb-2">
        <div className="flex items-center justify-center gap-4">
          <div className="relative flex items-center justify-center">
            {isRecording && (
              <span className="mic-pulse absolute inset-0 rounded-full bg-rose-500/35 pointer-events-none" />
            )}
            <button
              type="button"
              onPointerDown={handlePointerDown}
              onPointerUp={handlePointerUp}
              onPointerLeave={handlePointerCancelOrLeave}
              onPointerCancel={handlePointerCancelOrLeave}
              disabled={isLoading}
              aria-label="Hold or tap to talk to Khata Agent"
              className={`relative z-10 flex h-24 w-24 flex-col items-center justify-center rounded-full shadow-lg transition-transform select-none touch-none ${
                isRecording
                  ? "scale-95 bg-rose-600 text-white shadow-rose-500/30"
                  : isLoading
                  ? "bg-emerald-700/60 text-white cursor-wait"
                  : "bg-gradient-to-br from-[#0F6B4E] to-[#094733] text-white hover:scale-[1.03] active:scale-95 shadow-emerald-900/25"
              }`}
            >
              {isLoading ? (
                <Loader2 className="h-8 w-8 animate-spin" />
              ) : isRecording ? (
                <Square className="h-7 w-7 fill-current" />
              ) : (
                <Mic className="h-8 w-8" />
              )}
              <span
                data-testid={isRecording ? "mic-countdown" : undefined}
                className="mt-1 text-[10px] font-semibold tracking-wide uppercase tabular-nums"
              >
                {isLoading
                  ? "Soch raha..."
                  : isRecording
                  ? `0:${String(remainingMicSec).padStart(2, "0")}`
                  : "Hold / Tap"}
              </span>
            </button>
          </div>

          <button
            type="button"
            disabled={isLoading || isRecording}
            onClick={() => fileInputRef.current?.click()}
            className="flex h-20 w-24 flex-col items-center justify-center rounded-2xl border border-emerald-900/15 bg-emerald-50/90 px-2 text-emerald-950 shadow-xs transition hover:bg-emerald-100 active:scale-95 disabled:opacity-50"
            aria-label="Scan handwritten parcha or bill photo"
          >
            <Camera className="h-6 w-6 text-[#0F6B4E]" />
            <span className="mt-1.5 text-[11px] font-bold leading-tight">
              Scan Parcha / Bill
            </span>
          </button>
        </div>

        <p className="mt-2.5 text-sm font-semibold text-[#2D1F0E]">
          {isRecording
            ? tapLockedRecording
              ? `Sun raha hoon (${remainingMicSec}s baqi) — bhejney ke liye dobara tap karein`
              : `Sun raha hoon (${remainingMicSec}s baqi) — chhor dein jab baat poori ho`
            : "Bolein ya parcha / bill ki photo scan karein"}
        </p>
        <p className="text-xs text-slate-500">
          Maslan: &ldquo;Bilal ko 1000 ka atta likh do&rdquo; ya &ldquo;Aaj 500 petrol kharch likh do&rdquo;
        </p>
      </div>

      {/* Staged Parcha Compression Progress */}
      {imagePrepStage && (
        <div
          data-testid="parcha-prep-progress"
          className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6B4E]" />
          <span>{imagePrepStage}</span>
        </div>
      )}

      {/* Attached Parcha Preview Chip */}
      {attachedImage && (
        <div className="flex items-center justify-between gap-2.5 rounded-2xl border border-emerald-300 bg-emerald-50/70 p-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={attachedImage.dataUrl}
              alt="Scanned parcha preview"
              className="h-12 w-12 rounded-xl object-cover border border-emerald-200 shrink-0"
            />
            <div className="min-w-0">
              <div className="text-xs font-bold text-emerald-950 truncate">
                {attachedImage.name}
              </div>
              <div className="text-[11px] text-emerald-800 tabular-nums">
                Ready ({attachedImage.width}×{attachedImage.height} ·{" "}
                {Math.max(1, Math.round(attachedImage.sizeBytes / 1024))} KB) — Scan dabayein
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={isLoading}
              onClick={() => {
                const imgPayload = attachedImage;
                const note = inputText.trim();
                setAttachedImage(null);
                setInputText("");
                onSendTurn({
                  text: note || undefined,
                  imageBase64: imgPayload.base64,
                  imageMimeType: imgPayload.mimeType,
                });
              }}
              className="rounded-xl bg-[#0F6B4E] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#0B553D] disabled:opacity-50"
            >
              Scan
            </button>
            <button
              type="button"
              onClick={() => setAttachedImage(null)}
              className="rounded-full p-1 text-slate-500 hover:bg-emerald-100 hover:text-slate-800"
              aria-label="Remove attached image"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Text fallback input */}
      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <input
          ref={textInputRef}
          type="text"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder="Ya yahan likhein (e.g. Aaj 500 petrol kharch likh do)..."
          className="flex-1 rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F6B4E] focus:bg-white focus:outline-none"
          disabled={isLoading || transactionState === "saving"}
        />
        <button
          type="submit"
          disabled={isLoading || (!inputText.trim() && !attachedImage)}
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#0F6B4E] text-white transition hover:bg-[#0B553D] disabled:opacity-40"
          aria-label="Send message"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>

      {/* Quick Demo Prompts */}
      <div className="flex flex-wrap gap-1.5">
        {DEMO_CHIPS.map((chip) => (
          <button
            key={chip}
            type="button"
            disabled={isLoading}
            onClick={() => onSendTurn({ text: chip })}
            className="inline-flex items-center gap-1 rounded-full border border-emerald-800/15 bg-emerald-50/80 px-2.5 py-1 text-[11px] font-medium text-emerald-900 transition hover:bg-emerald-100 disabled:opacity-50"
          >
            <Sparkles className="h-3 w-3 text-emerald-700" />
            {chip}
          </button>
        ))}
      </div>

      {/* Errors + Mic Permission / Request Retry + 2nd-Failure Alternate Path */}
      {(micError || error) && (
        <div className="space-y-2 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{micError || error}</span>
            <div className="flex items-center gap-1.5">
              {micBlocked && (
                <button
                  type="button"
                  onClick={retryMicPermission}
                  className="inline-flex items-center gap-1 rounded-xl border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-800 hover:bg-rose-100"
                >
                  <RefreshCw className="h-3 w-3" />
                  Mic Retry
                </button>
              )}
              {error && !micError && onRetryLastTurn && (
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={onRetryLastTurn}
                  className="inline-flex items-center gap-1 rounded-xl border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                >
                  <RefreshCw className="h-3 w-3" />
                  Dobara Bhejein
                </button>
              )}
            </div>
          </div>

          {consecutiveFailures >= 2 && error && (
            <div
              data-testid="second-failure-alternate-path"
              className="rounded-xl border border-rose-300/80 bg-white p-2.5 space-y-2 text-slate-800"
            >
              <div className="font-bold text-rose-900">
                Baar baar masla aa raha hai — doosra rasta chunein:
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => textInputRef.current?.focus()}
                  className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
                >
                  Text se Likhein
                </button>
                {onOpenAddCustomer && (
                  <button
                    type="button"
                    onClick={onOpenAddCustomer}
                    className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100"
                  >
                    + Naya Customer
                  </button>
                )}
                {onRefreshLedger && (
                  <button
                    type="button"
                    onClick={onRefreshLedger}
                    className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
                  >
                    Khata Refresh Karein
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Guzishta Baatein (Persisted Past Conversations — below input, above current turn) */}
      {pastTurns.length > 0 && (
        <div
          data-testid="guzishta-baatein"
          className="rounded-2xl border border-slate-200/90 bg-slate-50/70 overflow-hidden"
        >
          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left hover:bg-slate-100/70 transition"
          >
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-[#0F6B4E]" />
              <span className="text-xs font-extrabold text-slate-800">
                Guzishta Baatein
              </span>
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-900 tabular-nums">
                {pastTurns.length}
              </span>
            </div>
            {historyOpen ? (
              <ChevronUp className="h-4 w-4 text-slate-500" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-500" />
            )}
          </button>

          {historyOpen && (
            <div className="border-t border-slate-200/80 px-3 py-2.5 space-y-3 max-h-80 overflow-y-auto">
              {groupedPastTurns.map((group) => (
                <div key={group.dateKey} className="space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 px-1">
                    {group.label}
                  </div>
                  <div className="space-y-1.5">
                    {group.turns.map((turn) => {
                      const isExpanded = expandedTurnId === turn.turn_id;
                      const promptLabel = turn.heard_text
                        ? `🎤 "${turn.heard_text}"`
                        : turn.prompt_text || "📄 Parcha / Voice Note";
                      const outcomeText = getTurnOutcomeText(turn);
                      const outcomeClass =
                        turn.outcome === "confirmed"
                          ? "bg-emerald-100 text-emerald-900"
                          : turn.outcome === "discarded" || turn.outcome === "failed"
                          ? "bg-rose-100 text-rose-800"
                          : turn.outcome === "proposed"
                          ? "bg-amber-100 text-amber-900"
                          : "bg-slate-200/80 text-slate-800";

                      return (
                        <div
                          key={turn.turn_id}
                          data-testid="past-turn-item"
                          className="rounded-xl border border-slate-200 bg-white overflow-hidden"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              const willExpand = expandedTurnId !== turn.turn_id;
                              setExpandedTurnId(willExpand ? turn.turn_id : null);
                              if (willExpand && onSelectTurnTrace && turn.trace && turn.trace.length > 0) {
                                onSelectTurnTrace(turn);
                              }
                            }}
                            className="flex w-full items-start justify-between gap-2 px-3 py-2 text-left hover:bg-slate-50/80 transition"
                          >
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="text-xs font-semibold text-slate-900 truncate">
                                {promptLabel}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${outcomeClass}`}
                                >
                                  {outcomeText}
                                </span>
                                {turn.trace_summary && (
                                  <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                                    {turn.trace_summary.step_count} steps ·{" "}
                                    {turn.trace_summary.total_duration_ms}ms
                                    {turn.trace_summary.a2a_delegated ? " · A2A" : ""}
                                  </span>
                                )}
                              </div>
                            </div>
                            <span className="text-[10px] text-slate-400 shrink-0 pt-0.5">
                              {isExpanded ? "Band" : "Kholein"}
                            </span>
                          </button>

                          {isExpanded && (
                            <div
                              dir="ltr"
                              data-testid="past-turn-expanded"
                              className="border-t border-[#E8DCC3] bg-[#FDF6E9] px-3 py-2.5 text-xs text-[#2D1F0E] space-y-2"
                            >
                              <div className="text-[10px] text-slate-400 tabular-nums">
                                {formatPktDateTime(turn.created_at)}
                              </div>
                              <ReactMarkdown
                                components={{
                                  p: ({ children }) => (
                                    <p className="text-xs leading-relaxed">{children}</p>
                                  ),
                                  strong: ({ children }) => (
                                    <strong className="font-bold text-slate-950">{children}</strong>
                                  ),
                                  ul: ({ children }) => (
                                    <ul className="list-disc pl-4 space-y-0.5 text-xs">{children}</ul>
                                  ),
                                  li: ({ children }) => <li>{children}</li>,
                                }}
                              >
                                {turn.reply}
                              </ReactMarkdown>

                              {turn.receipt && (
                                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-2">
                                  <span className="text-[11px] font-semibold text-emerald-950 tabular-nums">
                                    Receipt ID:{" "}
                                    <code className="font-mono font-bold">
                                      {turn.receipt.txId}
                                    </code>
                                  </span>
                                  {onOpenTurnReceipt && (
                                    <button
                                      type="button"
                                      data-testid="past-turn-receipt-btn"
                                      onClick={() => onOpenTurnReceipt(turn.receipt!)}
                                      className="rounded-lg bg-[#0F6B4E] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#0B553D]"
                                    >
                                      Receipt Dekhein (Share / Copy)
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Live Agent Reply Bubble */}
      {(lastUserPrompt || agentReply) && (
        <div className="space-y-2.5 rounded-2xl border border-[#E8DCC3] bg-[#FDF6E9] p-3.5">
          {lastUserPrompt && (
            <div className="flex justify-end">
              <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-[#0F6B4E] px-3.5 py-2 text-xs sm:text-sm text-white shadow-xs">
                {lastUserPrompt}
              </div>
            </div>
          )}

          {(isLoading || liveSteps.length > 0) && (
            <div
              data-testid="agent-staged-progress"
              className="rounded-xl border border-emerald-200/90 bg-white px-3 py-2.5 text-xs text-slate-700 space-y-2"
            >
              {isLoading && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#0F6B4E]" />
                      <span
                        data-testid="live-step-label"
                        className="font-bold text-slate-900 truncate"
                      >
                        {liveStepLabel}
                      </span>
                      <span className="shrink-0 rounded-full bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800 tabular-nums">
                        0:{String(effectiveElapsedSec).padStart(2, "0")}
                      </span>
                    </div>
                    {onCancelTurn && (
                      <button
                        type="button"
                        onClick={onCancelTurn}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 active:scale-95 transition"
                      >
                        <X className="h-3 w-3 text-rose-600" />
                        Cancel
                      </button>
                    )}
                  </div>
                  <div
                    className="h-2 w-full overflow-hidden rounded-full bg-emerald-100"
                    role="progressbar"
                    aria-label="Agent work in progress"
                  >
                    <div className="h-full w-full khata-progress-stripes opacity-90" />
                  </div>
                  <div
                    data-testid="rotating-loading-line"
                    className="text-[11px] font-medium text-emerald-900/90"
                  >
                    {rotatingLine}
                  </div>
                </div>
              )}

              {liveSteps.length > 0 && (
                <div
                  data-testid="live-execution-timeline"
                  className="space-y-1.5 border-t border-slate-100 pt-2"
                >
                  {liveSteps.map((step) => {
                    const isRunning = step.status === "running";
                    const isA2a = step.status === "a2a";
                    const argsSummary = step.args
                      ? Object.entries(step.args)
                          .slice(0, 3)
                          .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
                          .join(", ")
                      : "";

                    return (
                      <div
                        key={step.id}
                        className="flex items-start justify-between gap-2 text-[11px]"
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          {isRunning ? (
                            <Loader2 className="h-3.5 w-3.5 mt-0.5 shrink-0 animate-spin text-[#0F6B4E]" />
                          ) : isA2a ? (
                            <Waypoints className="h-3.5 w-3.5 mt-0.5 shrink-0 text-indigo-600" />
                          ) : (
                            <span className="mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                              <Check className="h-2.5 w-2.5" />
                            </span>
                          )}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-bold text-slate-800">
                                {step.tool}
                              </span>
                              {isA2a && (
                                <span className="rounded-full bg-indigo-100 px-1.5 py-0.5 text-[9px] font-bold text-indigo-800">
                                  A2A
                                </span>
                              )}
                            </div>
                            {(step.detail || argsSummary) && (
                              <div className="text-[10px] text-slate-500 truncate max-w-[260px] sm:max-w-[360px]">
                                {step.detail || argsSummary}
                              </div>
                            )}
                          </div>
                        </div>

                        {typeof step.durationMs === "number" && !isRunning && (
                          <span className="shrink-0 font-mono text-[10px] text-slate-400 tabular-nums">
                            {step.durationMs}ms
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {agentReply && !isLoading && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="inline-flex items-center rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-900">
                    Munshi AI
                  </span>
                  {a2aDelegated && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold text-indigo-800">
                      <Waypoints className="h-3 w-3" />
                      A2A → recovery_agent
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAutoSpeak((v) => !v)}
                    title={autoSpeak ? "Auto-speak ON" : "Auto-speak OFF"}
                    className={`rounded-full px-2 py-1 text-[10px] font-medium border transition ${
                      autoSpeak
                        ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                        : "border-slate-200 bg-white text-slate-500"
                    }`}
                  >
                    {autoSpeak ? "Auto TTS" : "Muted"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (isSpeaking) {
                        stopSpeech();
                      } else {
                        playReplyAudio(ttsAudioBase64, ttsMimeType, spokenReply, agentReply);
                      }
                    }}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                      isSpeaking
                        ? "border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {isSpeaking ? (
                      <>
                        <VolumeX className="h-3.5 w-3.5 text-rose-600" />
                        Rukiye / Stop
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-3.5 w-3.5 text-emerald-700" />
                        Sunein
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div
                dir="ltr"
                className="rounded-2xl rounded-tl-sm border border-[#E8DCC3] bg-[#FFFEF8] px-3.5 py-3 text-sm leading-relaxed text-[#2D1F0E] shadow-2xs space-y-2"
              >
                <ReactMarkdown
                  components={{
                    h1: ({ children }) => (
                      <h3 className="text-sm font-bold text-slate-900">{children}</h3>
                    ),
                    h2: ({ children }) => (
                      <h3 className="text-sm font-bold text-slate-900">{children}</h3>
                    ),
                    h3: ({ children }) => (
                      <h4 className="text-sm font-bold text-slate-900">{children}</h4>
                    ),
                    h4: ({ children }) => (
                      <h5 className="text-xs font-bold text-slate-900">{children}</h5>
                    ),
                    p: ({ children }) => <p className="text-sm leading-relaxed">{children}</p>,
                    strong: ({ children }) => (
                      <strong className="font-bold text-slate-950">{children}</strong>
                    ),
                    ul: ({ children }) => (
                      <ul className="list-disc pl-4 space-y-1 text-sm">{children}</ul>
                    ),
                    ol: ({ children }) => (
                      <ol className="list-decimal pl-4 space-y-1 text-sm">{children}</ol>
                    ),
                    li: ({ children }) => <li className="leading-snug">{children}</li>,
                    hr: () => <hr className="border-slate-200 my-1.5" />,
                  }}
                >
                  {agentReply}
                </ReactMarkdown>
              </div>
              {spokenReply && /[\u0600-\u06FF]/.test(spokenReply) && (
                <div
                  lang="ur"
                  className="urdu-nastaliq rounded-xl border border-slate-200/70 bg-white/80 text-xs text-slate-700"
                >
                  {spokenReply}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Interactive Inline Action Cards (Disambiguation / Delete Confirmation) */}
      {activeActionCard && activeActionCard.type === "disambiguation" && !isLoading && (
        <div
          dir="ltr"
          data-testid="disambiguation-action-card"
          className="rounded-2xl border-2 border-amber-400/50 bg-amber-50/60 p-3.5 shadow-xs space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-amber-950">
              Kaunse customer ka khata? Tap karein:
            </span>
            {onDismissActionCard && (
              <button
                type="button"
                onClick={onDismissActionCard}
                className="rounded-full p-1 text-amber-800/70 hover:bg-amber-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {activeActionCard.choices.map((choice) => (
              <button
                key={choice.id}
                type="button"
                onClick={() => {
                  onDismissActionCard?.();
                  onSendTurn({ text: `${choice.name} (${choice.area}, id: ${choice.id})` });
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 shadow-2xs transition hover:border-[#0F6B4E] hover:bg-emerald-50 active:scale-95"
              >
                <span>{choice.name}</span>
                {choice.area && <span className="text-slate-500 font-medium">{choice.area}</span>}
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-900 tabular-nums">
                  Rs. {formatPkr(choice.balance)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {activeActionCard && activeActionCard.type === "confirm_delete_customer" && !isLoading && (
        <div
          dir="ltr"
          data-testid="delete-confirm-action-card"
          className="rounded-2xl border-2 border-rose-300 bg-rose-50/70 p-3.5 shadow-xs space-y-2.5"
        >
          <div className="text-xs font-extrabold text-rose-950">
            Customer Delete Confirmation: {activeActionCard.customer_name}
            {activeActionCard.area ? ` (${activeActionCard.area})` : ""}
          </div>
          <p className="text-xs text-rose-900 tabular-nums">
            Mojooda Baqaya: <strong>Rs. {formatPkr(activeActionCard.balance)}</strong>. Kya aap waqai is customer ko khata se delete karna chahte hain?
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onDismissActionCard?.()}
              className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-xl border-2 border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 active:scale-95 transition"
            >
              <X className="h-4 w-4" />
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                const card = activeActionCard;
                onDismissActionCard?.();
                onSendTurn({
                  text: `Haan, ${card.customer_name} (id: ${card.customer_id}) ko delete kar do, confirmed=true`,
                });
              }}
              className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 active:scale-95 transition"
            >
              <Check className="h-4 w-4" />
              Delete
            </button>
          </div>
        </div>
      )}

      {/* Proposal Review & Approval Card (Write Confirmation Gate) */}
      {activeProposal && transactionState !== "saved" && (
        <div
          dir="ltr"
          data-testid="proposal-review-card"
          className="rounded-2xl border-2 border-[#0A513B]/30 bg-[#FFFEF8] p-4 shadow-sm space-y-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide ${
                    activeProposal.kind === "udhaar"
                      ? "bg-amber-100 text-amber-900"
                      : activeProposal.kind === "payment"
                      ? "bg-emerald-100 text-emerald-900"
                      : "bg-sky-100 text-sky-900"
                  }`}
                >
                  {activeProposal.kind === "udhaar"
                    ? "Draft: Udhaar"
                    : activeProposal.kind === "payment"
                    ? "Draft: Wasooli"
                    : "Draft: Kharch"}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    transactionState === "saving"
                      ? "bg-emerald-100 text-emerald-900"
                      : transactionState === "failed" || transactionState === "expired"
                      ? "bg-rose-100 text-rose-800"
                      : "bg-slate-100 text-slate-700"
                  }`}
                >
                  {transactionState === "saving" && <Loader2 className="h-3 w-3 animate-spin" />}
                  {transactionState === "saving"
                    ? "Save ho raha hai…"
                    : transactionState === "failed"
                    ? "Save nahi hua"
                    : transactionState === "expired"
                    ? "Waqt khatam (Expired)"
                    : "Ye likhna hai (Draft)"}
                </span>
              </div>
              <h3 className="mt-1.5 text-base font-extrabold text-slate-950">
                {activeProposal.customer_name || "Bismillah Kiryana Store (Dukaan Kharch)"}
              </h3>
              {activeProposal.area && (
                <p className="text-xs font-medium text-slate-600">{activeProposal.area}</p>
              )}
            </div>

            <div className="text-right">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Total
              </div>
              <div className="text-lg font-black text-slate-950">
                Rs. {formatPkr(activeProposal.total)}
              </div>
            </div>
          </div>

          {/* Line Items */}
          <div className="rounded-xl border border-slate-200/90 bg-slate-50/70 divide-y divide-slate-200/70">
            {activeProposal.items.map((item, idx) => (
              <div
                key={`${item.name}-${idx}`}
                className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
              >
                <div className="font-medium text-slate-800">
                  {item.qty !== null && item.qty !== undefined && item.qty !== ""
                    ? `${item.qty}${item.unit ? ` ${item.unit}` : ""} `
                    : ""}
                  {item.name}
                </div>
                <div className="font-bold text-slate-900 shrink-0">
                  Rs. {formatPkr(item.amount)}
                </div>
              </div>
            ))}
          </div>

          {/* Balance & Credit-Limit Position */}
          {activeProposal.new_balance !== null && (
            <div className="rounded-xl border border-[#E8DCC3] bg-[#FDF6E9] p-3 space-y-2">
              <div className="flex items-center justify-between text-sm">
                <span className="font-semibold text-slate-700">Naya Balance (confirm ke baad)</span>
                <span className="font-extrabold text-slate-950">
                  Rs. {formatPkr(activeProposal.new_balance)}
                </span>
              </div>

              {activeProposal.credit_limit !== null && activeProposal.credit_limit > 0 && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-600">
                      Credit Limit: Rs. {formatPkr(activeProposal.credit_limit)}
                    </span>
                    <span
                      className={`font-bold ${
                        activeProposal.over_limit_by > 0 ? "text-rose-700" : "text-emerald-800"
                      }`}
                    >
                      {activeProposal.over_limit_by > 0
                        ? `Limit se Rs. ${formatPkr(activeProposal.over_limit_by)} zyada`
                        : `Limit ke andar (Rs. ${formatPkr(
                            Math.max(0, activeProposal.credit_limit - activeProposal.new_balance)
                          )} baqi)`}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className={`h-full rounded-full transition-all ${
                        activeProposal.over_limit_by > 0 ? "bg-rose-600" : "bg-[#0F6B4E]"
                      }`}
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            (activeProposal.new_balance / activeProposal.credit_limit) * 100
                          )
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Over-Limit Warning & Second Confirm Gate */}
          {activeProposal.over_limit_by > 0 && transactionState !== "expired" && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                overLimitConfirmArmed
                  ? "border-rose-400 bg-rose-50 text-rose-950"
                  : "border-amber-300 bg-amber-50 text-amber-950"
              }`}
            >
              <div className="flex items-start gap-2">
                <AlertTriangle
                  className={`h-4 w-4 shrink-0 mt-0.5 ${
                    overLimitConfirmArmed ? "text-rose-600" : "text-amber-600"
                  }`}
                />
                <div className="space-y-0.5">
                  <div className="font-bold">
                    Credit Limit Alert: Rs. {formatPkr(activeProposal.over_limit_by)} zyada
                  </div>
                  <p>
                    {overLimitConfirmArmed
                      ? `Dubara tasdeeq karein: naya balance Rs. ${formatPkr(
                          activeProposal.new_balance ?? 0
                        )} credit limit se Rs. ${formatPkr(
                          activeProposal.over_limit_by
                        )} zyada ho jayega.`
                      : `Naya balance Rs. ${formatPkr(
                          activeProposal.new_balance ?? 0
                        )} limit (Rs. ${formatPkr(activeProposal.credit_limit ?? 0)}) se Rs. ${formatPkr(
                          activeProposal.over_limit_by
                        )} zyada hai.`}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Specific Failure or Expiry Reason (Never auto-retried) + 2nd-Failure Alternate Path */}
          {(transactionState === "failed" || transactionState === "expired") && confirmError && (
            <div className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900 space-y-2">
              <div>{confirmError}</div>
              {transactionState === "failed" && consecutiveFailures >= 2 && (
                <div
                  data-testid="second-failure-alternate-path"
                  className="rounded-lg border border-rose-200 bg-white p-2 text-slate-800 space-y-1.5"
                >
                  <div className="font-bold text-rose-900">
                    Baar baar save nahi ho saka — doosra rasta:
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        stopSpeech();
                        setArmedProposalId(null);
                        onDiscardProposal();
                        textInputRef.current?.focus();
                      }}
                      className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
                    >
                      Naye Sire Se Bolein
                    </button>
                    {onRefreshLedger && (
                      <button
                        type="button"
                        onClick={onRefreshLedger}
                        className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
                      >
                        Khata Refresh Karein
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Big Two-Button Approval Controls */}
          {transactionState === "expired" ? (
            <button
              type="button"
              onClick={() => {
                stopSpeech();
                setArmedProposalId(null);
                onDiscardProposal();
                textInputRef.current?.focus();
              }}
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-4 py-3 text-sm font-bold text-slate-800 hover:bg-slate-100 active:scale-[0.99]"
            >
              Dobara Entry Bolein / Likhein
            </button>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              {activeProposal.over_limit_by > 0 && !overLimitConfirmArmed ? (
                <button
                  type="button"
                  disabled={transactionState === "saving"}
                  onClick={() => {
                    stopSpeech();
                    setArmedProposalId(activeProposal.proposal_id);
                  }}
                  className="min-h-[50px] inline-flex items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-3 text-sm font-extrabold text-white shadow-xs transition hover:bg-amber-700 active:scale-95 disabled:opacity-50"
                >
                  <Check className="h-4 w-4" />
                  Theek hai
                </button>
              ) : (
                <button
                  type="button"
                  disabled={transactionState === "saving"}
                  onClick={() => {
                    stopSpeech();
                    onConfirmProposal();
                  }}
                  className={`min-h-[50px] inline-flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-extrabold text-white shadow-xs transition active:scale-95 disabled:opacity-50 ${
                    activeProposal.over_limit_by > 0
                      ? "bg-rose-600 hover:bg-rose-700"
                      : "bg-[#0F6B4E] hover:bg-[#0B553D]"
                  }`}
                >
                  {transactionState === "saving" ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Save ho raha hai...
                    </>
                  ) : activeProposal.over_limit_by > 0 ? (
                    <>
                      <Check className="h-4 w-4" />
                      Haan, Rs. {formatPkr(activeProposal.over_limit_by)} zyada pakka karein
                    </>
                  ) : transactionState === "failed" ? (
                    <>
                      <RefreshCw className="h-4 w-4" />
                      Dobara Try Karein (Theek hai)
                    </>
                  ) : (
                    <>
                      <Check className="h-4 w-4" />
                      Theek hai
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                disabled={transactionState === "saving"}
                onClick={() => {
                  stopSpeech();
                  setArmedProposalId(null);
                  onDiscardProposal();
                  textInputRef.current?.focus();
                }}
                className="min-h-[50px] inline-flex items-center justify-center gap-2 rounded-xl border-2 border-slate-300 bg-white px-4 py-3 text-sm font-extrabold text-slate-800 transition hover:bg-slate-100 active:scale-95 disabled:opacity-50"
              >
                <X className="h-4 w-4 text-rose-600" />
                Ghalat hai
              </button>
            </div>
          )}
        </div>
      )}

      {/* Confirmed Receipt Card (Parcha / Cash Memo — stays visible until dismissed) */}
      {confirmedReceipt && (() => {
        const shareText = buildShareableReceiptText(confirmedReceipt);
        const waDigits = toWhatsAppDigits(confirmedReceipt.phone);
        const kindLabel =
          confirmedReceipt.kind === "udhaar"
            ? "Udhaar"
            : confirmedReceipt.kind === "payment"
            ? "Wasooli"
            : "Kharch";

        const handleCopyReceipt = async () => {
          try {
            if (navigator.clipboard?.writeText) {
              await navigator.clipboard.writeText(shareText);
            } else {
              const ta = document.createElement("textarea");
              ta.value = shareText;
              document.body.appendChild(ta);
              ta.select();
              document.execCommand("copy");
              document.body.removeChild(ta);
            }
            setReceiptCopyMsg("Copy ho gaya");
            setTimeout(() => setReceiptCopyMsg(null), 2500);
          } catch {
            setReceiptCopyMsg("Copy ho gaya");
            setTimeout(() => setReceiptCopyMsg(null), 2500);
          }
        };

        return (
          <div
            dir="ltr"
            data-testid="confirmed-receipt-card"
            className="rounded-2xl border-2 border-emerald-500/40 bg-emerald-50/90 p-4 shadow-xs space-y-3"
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-2.5 min-w-0">
                <ShieldCheck className="h-5 w-5 shrink-0 text-[#0F6B4E] mt-0.5" />
                <div className="min-w-0 space-y-1">
                  <div className="text-sm sm:text-base font-extrabold text-emerald-950">
                    {confirmedReceipt.new_balance !== null && confirmedReceipt.customer_name
                      ? `Likh diya — ${confirmedReceipt.customer_name} ka naya balance Rs. ${formatPkr(
                          confirmedReceipt.new_balance
                        )}`
                      : `Likh diya — Roznamcha kharch Rs. ${formatPkr(
                          confirmedReceipt.total
                        )} save ho gaya`}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-emerald-900 tabular-nums">
                    <span>
                      Kul Raqam: <strong>Rs. {formatPkr(confirmedReceipt.total)}</strong>
                    </span>
                    <span data-testid="receipt-txid">
                      Receipt ID: <code className="font-mono font-bold">{confirmedReceipt.txId}</code>
                    </span>
                    <span className="inline-flex items-center rounded-full bg-emerald-200/70 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-950">
                      Saved
                    </span>
                  </div>
                </div>
              </div>

              {onDismissReceipt && (
                <button
                  type="button"
                  onClick={() => {
                    setReceiptCopyMsg(null);
                    onDismissReceipt();
                  }}
                  aria-label="Receipt band karein"
                  className="inline-flex items-center gap-1 rounded-full border border-emerald-700/20 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100 shrink-0"
                >
                  <X className="h-3.5 w-3.5" />
                  Band Karein
                </button>
              )}
            </div>

            {/* Parcha / Cash Memo Preview */}
            <div
              data-testid="receipt-memo-preview"
              className="rounded-xl border border-emerald-200/90 bg-white p-3 space-y-1.5 text-xs text-slate-800"
            >
              <div lang="ur" className="urdu-nastaliq text-sm font-bold text-[#0A513B] border-b border-slate-100">
                بسم اللہ کریانہ اسٹور — پرچہ / رسید
              </div>
              <div className="font-bold text-slate-900">
                Bismillah Kiryana Store · Receipt #{confirmedReceipt.shortId}
              </div>
              <div className="text-[11px] text-slate-500 tabular-nums">
                {formatPktDateTime(confirmedReceipt.timestamp)}
              </div>
              <div className="font-semibold text-slate-800">
                {confirmedReceipt.customer_name
                  ? `Customer: ${confirmedReceipt.customer_name}${
                      confirmedReceipt.area ? ` (${confirmedReceipt.area})` : ""
                    }`
                  : "Roznamcha: Dukaan Kharch"}
              </div>
              <ul className="space-y-0.5 border-y border-slate-100 py-1.5 tabular-nums">
                {confirmedReceipt.items.map((item, idx) => {
                  const qtyPart =
                    item.qty !== null && item.qty !== undefined && item.qty !== ""
                      ? `${item.qty}${item.unit ? ` ${item.unit}` : ""} `
                      : "";
                  return (
                    <li key={`${item.name}-${idx}`} className="flex items-center justify-between gap-2">
                      <span>
                        {qtyPart}
                        {item.name}
                      </span>
                      <span className="font-bold text-slate-900">
                        Rs. {formatPkr(item.amount)}
                      </span>
                    </li>
                  );
                })}
              </ul>
              <div className="flex items-center justify-between font-extrabold text-slate-950 tabular-nums">
                <span>Total ({kindLabel})</span>
                <span>Rs. {formatPkr(confirmedReceipt.total)}</span>
              </div>
              {(confirmedReceipt.kind === "udhaar" || confirmedReceipt.kind === "payment") &&
                confirmedReceipt.oldBalance !== null &&
                confirmedReceipt.new_balance !== null && (
                  <div className="text-[11px] font-semibold text-emerald-900 tabular-nums">
                    Purana baqaya: Rs. {formatPkr(confirmedReceipt.oldBalance)} &rarr; Naya baqaya: Rs.{" "}
                    {formatPkr(confirmedReceipt.new_balance)}
                  </div>
                )}
              <div className="flex items-center justify-between pt-0.5 text-[11px] text-slate-500">
                <span>Receipt ID: {confirmedReceipt.txId}</span>
                <span lang="ur" className="urdu-nastaliq text-xs font-bold text-[#0A513B]">
                  شکریہ!
                </span>
              </div>
            </div>

            {receiptCopyMsg && (
              <div
                data-testid="receipt-copy-feedback"
                className="rounded-lg bg-emerald-100 px-3 py-1.5 text-xs font-bold text-emerald-950"
              >
                {receiptCopyMsg}
              </div>
            )}

            {/* Receipt Actions: [Download Receipt PNG] [Copy WhatsApp] [Share to WhatsApp] */}
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                data-testid="download-receipt-png"
                onClick={() => downloadReceiptPng(confirmedReceipt)}
                className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border-2 border-[#0A513B] bg-[#0F6B4E] px-4 py-2.5 text-xs sm:text-sm font-extrabold text-white shadow-[3px_3px_0px_#0A513B] hover:bg-[#0A513B] active:scale-95 transition"
              >
                <Download className="h-4 w-4 shrink-0" />
                Receipt PNG Download karein
              </button>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="copy-receipt-button"
                  onClick={handleCopyReceipt}
                  className="min-h-[48px] inline-flex items-center justify-center gap-1.5 rounded-xl border-2 border-emerald-700/35 bg-white px-4 py-2.5 text-xs font-extrabold text-emerald-950 hover:bg-emerald-100 active:scale-95 transition"
                >
                  <Copy className="h-4 w-4 shrink-0 text-[#0F6B4E]" />
                  Copy WhatsApp
                </button>

                {waDigits ? (
                  <a
                    data-testid="whatsapp-share-link"
                    href={`https://wa.me/${waDigits}?text=${encodeURIComponent(shareText)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="min-h-[48px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#25D366] px-4 py-2.5 text-xs font-extrabold text-slate-950 shadow-2xs hover:bg-[#1EBE5D] active:scale-95 transition"
                  >
                    <MessageCircle className="h-4 w-4 shrink-0" />
                    Share to WhatsApp
                  </a>
                ) : (
                  <button
                    type="button"
                    data-testid="whatsapp-share-fallback"
                    onClick={handleCopyReceipt}
                    className="min-h-[48px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#25D366]/20 border border-[#25D366]/50 px-4 py-2.5 text-xs font-extrabold text-emerald-950 hover:bg-[#25D366]/30 active:scale-95 transition"
                  >
                    <MessageCircle className="h-4 w-4 shrink-0 text-emerald-700" />
                    Share to WhatsApp
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}
    </section>
  );
}
