import {
  ActionIcon,
  Box,
  Button,
  Center,
  Checkbox,
  Code,
  Collapse,
  Group,
  Loader,
  Modal,
  Paper,
  ScrollArea,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import {
  IconBrain,
  IconCheck,
  IconChevronRight,
  IconCopy,
  IconFileText,
  IconGitFork,
  IconMicrophone,
  IconPaperclip,
  IconPencil,
  IconTool,
  IconX,
} from "@tabler/icons-react";
import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type FormEvent } from "react";
import { createPortal } from "react-dom";
import type { ChatDocumentMeta } from "../../worker/agents/agent-documents";
import {
  applyNovaTranscript,
  emptyLiveDictation,
  joinDictationDraft,
  novaTranscriptChunk,
} from "../../worker/chat/nova-transcript";
import { api, messageOf } from "../api";
import { EmptyBody } from "../shell/EmptyBody";
import { DatabaseProposal, type DatabaseProposalMode } from "./DatabaseProposal";
import { ConnectWidget } from "../../widgets/connect/ConnectWidget";
import { readConnectModel } from "../../widgets/connect/model";
import { CONNECT_WIDGET } from "../../widgets/connect/widget";
import { readConnectionRequired, readPickerRequired } from "../../tools/connection";
import { chooseGoogleFiles } from "../tools/choose-google-files";
import { safeBrowserUrl } from "../../tools/mcp/oauth";
import { readDatabaseProposal } from "../../widgets/database/proposal";
import { isJsonObjectText, readWidgetReply, replyPlainText } from "../../widgets/registry";
import { renderChatWidget } from "../../widgets/render";
import { readSelectModel } from "../../widgets/select/model";
import { SelectWidget } from "../../widgets/select/SelectWidget";
import { SELECT_WIDGET } from "../../widgets/select/widget";
import { readSelectionModel, selectionValuesForText, type SelectionModel } from "../../widgets/selection/model";
import { SelectionWidget } from "../../widgets/selection/SelectionWidget";
import { SELECTION_WIDGET } from "../../widgets/selection/widget";
import { readTasksModel, tasksCheckedFromText } from "../../widgets/tasks/model";
import { TasksWidget } from "../../widgets/tasks/TasksWidget";
import { TASKS_WIDGET } from "../../widgets/tasks/widget";
import { TextWidget } from "../../widgets/text/TextWidget";
import { AppReply } from "./AppReply";
import { ChatMessageText, MentionTextarea } from "./MentionTextarea";
import type { MentionItem } from "./mentions";
import {
  ATTACH_DOCUMENT_ACCEPT,
  extractDocumentFile,
  formatDocumentCharacters,
  isExtractableDocumentFile,
  isTextDocumentFile,
  pasteDocumentDecision,
  readTextDocumentFile,
  type DraftDocument,
} from "./paste-document";
import { clipboardImages, PASTE_IMAGE_TYPES, pasteImageError } from "./paste-image";
import { dictateStreamUrl, startLivePcm, type LivePcmSession } from "./live-pcm";
import { absoluteTime, relativeTime } from "./relative-time";
import { askAboutSelection, readSelectionAsk, selectionAskAnchor } from "./selection-ask";

type DictateMode = "whisper" | "live";

const DICTATE_MODE_KEY = "intx-dictate-mode";

function readStoredDictateMode(): DictateMode {
  try {
    return window.localStorage.getItem(DICTATE_MODE_KEY) === "live" ? "live" : "whisper";
  } catch {
    return "whisper";
  }
}

function writeStoredDictateMode(mode: DictateMode) {
  try {
    window.localStorage.setItem(DICTATE_MODE_KEY, mode);
  } catch {
    /* ignore quota / private mode */
  }
}

export type ChatStep = { name: string; arguments: string; result: string; note: string; turn?: number };

export type ChatActivity = {
  thought: string;
  steps: ChatStep[];
  status: string;
};

export const EMPTY_CHAT_ACTIVITY: ChatActivity = {
  thought: "",
  steps: [],
  status: "Thinking…",
};

type PastedImage = { id: string; file: File; url: string };

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  steps?: ChatStep[];
  thought?: string;
  documents?: ChatDocumentMeta[];
};

export type ChatDocumentDraft = {
  title: string;
  body: string;
};

type OpenedDocument = {
  id: string;
  title: string;
  body: string;
  characters: number;
};

export type ChatPick = {
  labels: string[];
  index: number;
};

type ChatPanelProps = {
  messages: ChatMessage[];
  loading?: boolean;
  busy: boolean;
  activity?: ChatActivity | null;
  hasMore?: boolean;
  loadingOlder?: boolean;
  onLoadOlder?: () => Promise<void>;
  onSend: (content: string, documents?: ChatDocumentDraft[]) => Promise<void>;
  onConfirmDatabase?: (messageId: string) => Promise<void>;
  databaseProposalMode?: DatabaseProposalMode;
  onEdit?: (messageId: string, content: string) => Promise<void>;
  onStop?: () => Promise<void>;
  onFork?: (messageId: string) => Promise<void>;
  onClear?: () => Promise<void>;
  onError: (message: string | null) => void;
  onLoadDocument?: (documentId: string) => Promise<OpenedDocument>;
  documentsEnabled?: boolean;
  placeholder?: string;
  emptyLabel?: string;
  emptyPicture?: "agent" | "interface";
  useApps?: boolean;
  pick?: ChatPick | null;
  onPickIndex?: (index: number) => void;
  onClearPick?: () => void;
}

export function ChatPanel({
  messages,
  loading = false,
  busy,
  activity = null,
  hasMore = false,
  loadingOlder = false,
  onLoadOlder,
  onSend,
  onConfirmDatabase,
  databaseProposalMode = "create-agent",
  onEdit,
  onStop,
  onFork,
  onClear,
  onError,
  onLoadDocument,
  documentsEnabled = false,
  placeholder = "Ask something… Type @ for an app",
  emptyLabel = "Send a message to start the conversation.",
  emptyPicture,
  useApps = false,
  pick = null,
  onPickIndex,
  onClearPick,
}: ChatPanelProps) {
  const [appMentions, setAppMentions] = useState<MentionItem[]>([]);
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [pasted, setPasted] = useState<PastedImage[]>([]);
  const [draftDocuments, setDraftDocuments] = useState<DraftDocument[]>([]);
  const [attaching, setAttaching] = useState(false);
  const [openedDocument, setOpenedDocument] = useState<OpenedDocument | null>(null);
  const [openingDocument, setOpeningDocument] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [recording, setRecording] = useState(false);
  const [dictating, setDictating] = useState(false);
  const [sendDictation, setSendDictation] = useState(true);
  const [liveDictationOffered, setLiveDictationOffered] = useState(false);
  const [dictateMode, setDictateMode] = useState<DictateMode>(() => readStoredDictateMode());
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [ask, setAsk] = useState<{ text: string; left: number; top: number } | null>(null);
  const [askPrompt, setAskPrompt] = useState("");
  const [clearing, setClearing] = useState(false);
  const [loadingOlderLocal, setLoadingOlderLocal] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const keepScrollRef = useRef<{ height: number; top: number } | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const liveSocketRef = useRef<WebSocket | null>(null);
  const livePcmRef = useRef<LivePcmSession | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const liveBaseRef = useRef("");
  const liveBuffersRef = useRef(emptyLiveDictation());
  const draftRef = useRef(draft);
  const draftDocumentsRef = useRef<DraftDocument[]>([]);
  const sendDictationRef = useRef(sendDictation);
  const busyRef = useRef(busy);
  const recordingRef = useRef(false);
  const dictatingRef = useRef(false);
  const clearingRef = useRef(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const attachInputRef = useRef<HTMLInputElement>(null);
  const askTextRef = useRef("");
  const pastedRef = useRef<PastedImage[]>([]);
  pastedRef.current = pasted;
  draftDocumentsRef.current = draftDocuments;
  draftRef.current = draft;
  sendDictationRef.current = sendDictation;
  busyRef.current = busy;
  recordingRef.current = recording;
  dictatingRef.current = dictating;
  const usingLive = liveDictationOffered && dictateMode === "live";
  const waiting = busy && messages[messages.length - 1]?.role !== "assistant";
  const live = waiting ? activity : null;
  const olderLoading = loadingOlder || loadingOlderLocal;
  const canSend = Boolean(draft.trim() || draftDocuments.length > 0);

  useEffect(() => {
    const keep = keepScrollRef.current;
    const viewport = viewportRef.current;
    if (keep && viewport) {
      viewport.scrollTop = keep.top + (viewport.scrollHeight - keep.height);
      keepScrollRef.current = null;
      return;
    }
    chatEndRef.current?.scrollIntoView({ behavior: live ? "auto" : "smooth" });
  }, [messages, busy, live]);

  useEffect(() => {
    if (!useApps) return;
    let cancel = false;
    api<{ agents: { id: string; name: string; role?: string; interfaceId?: string | null }[] }>("/api/agents")
      .then((body) => {
        if (!cancel) {
          setAppMentions(
            body.agents
              .filter((item) => item.interfaceId)
              .map((item) => ({
                id: item.id,
                label: item.name,
                note: item.role === "member" ? "Shared" : undefined,
              })),
          );
        }
      })
      .catch(() => {
        if (!cancel) setAppMentions([]);
      });
    return () => {
      cancel = true;
    };
  }, [useApps]);

  useEffect(() => {
    let cancel = false;
    api<{ liveDictation?: boolean }>("/api/session")
      .then((body) => {
        if (cancel) return;
        const offered = body.liveDictation === true;
        setLiveDictationOffered(offered);
        if (!offered) {
          setDictateMode((current) => (current === "live" ? "whisper" : current));
        }
      })
      .catch(() => {
        if (!cancel) setLiveDictationOffered(false);
      });
    return () => {
      cancel = true;
    };
  }, []);

  useEffect(
    () => () => {
      stopLiveCapture();
    },
    [],
  );

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (clearingRef.current) return;
    if (busy || messages.length === 0) setConfirmingClear(false);
  }, [busy, messages.length]);

  useEffect(() => {
    function closeAsk() {
      if (!askTextRef.current) return;
      askTextRef.current = "";
      setAsk(null);
      setAskPrompt("");
    }
    function onPointerUp(event: PointerEvent) {
      if (event.pointerType === "touch") return;
      const target = event.target;
      if (target instanceof Element && target.closest("[data-selection-ask-popup]")) return;
      const root = panelRef.current;
      const found = root ? readSelectionAsk(root, window.getSelection()) : null;
      if (!found || busyRef.current || recordingRef.current || dictatingRef.current) {
        closeAsk();
        return;
      }
      const anchor = selectionAskAnchor(found.rect, { width: window.innerWidth, height: window.innerHeight });
      if (askTextRef.current !== found.text) setAskPrompt("");
      askTextRef.current = found.text;
      setAsk({ text: found.text, ...anchor });
    }
    document.addEventListener("pointerup", onPointerUp);
    return () => document.removeEventListener("pointerup", onPointerUp);
  }, []);

  useEffect(() => {
    if (!busy && !recording && !dictating) return;
    if (!askTextRef.current) return;
    askTextRef.current = "";
    setAsk(null);
    setAskPrompt("");
  }, [busy, recording, dictating]);

  useEffect(() => {
    if (!ask) return;
    function closeAsk() {
      askTextRef.current = "";
      setAsk(null);
      setAskPrompt("");
    }
    const viewport = viewportRef.current;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") closeAsk();
    }
    viewport?.addEventListener("scroll", closeAsk, { passive: true });
    window.addEventListener("resize", closeAsk);
    window.addEventListener("keydown", onKey);
    return () => {
      viewport?.removeEventListener("scroll", closeAsk);
      window.removeEventListener("resize", closeAsk);
      window.removeEventListener("keydown", onKey);
    };
  }, [ask]);

  useEffect(() => {
    if (!editingId || savingEdit) return;
    if (!messages.some((message) => message.id === editingId)) {
      setEditingId(null);
      setEditDraft("");
    }
  }, [messages, editingId, savingEdit]);

  useEffect(
    () => () => {
      for (const image of pastedRef.current) URL.revokeObjectURL(image.url);
    },
    [],
  );

  async function sendContent(content: string, documents: DraftDocument[] = draftDocumentsRef.current) {
    const trimmed = content.trim();
    const attached = documents.map(({ title, body }) => ({ title, body }));
    if ((!trimmed && attached.length < 1) || busyRef.current) return;
    setDraft("");
    setDraftDocuments([]);
    try {
      await onSend(trimmed, attached.length > 0 ? attached : undefined);
    } catch {
      setDraft(trimmed);
      setDraftDocuments(documents);
    }
  }

  function forgetDocument(id: string) {
    setDraftDocuments((current) => current.filter((document) => document.id !== id));
  }

  function rememberDocument(title: string, body: string) {
    setDraftDocuments((current) => [...current, { id: crypto.randomUUID(), title, body }]);
  }

  function rememberDocuments(documents: Array<{ title: string; body: string }>) {
    if (documents.length < 1) return;
    setDraftDocuments((current) => [
      ...current,
      ...documents.map((document) => ({
        id: crypto.randomUUID(),
        title: document.title,
        body: document.body,
      })),
    ]);
  }

  async function openDocument(documentId: string) {
    if (!onLoadDocument || openingDocument) return;
    setOpeningDocument(true);
    onError(null);
    try {
      setOpenedDocument(await onLoadDocument(documentId));
    } catch (err) {
      onError(err instanceof Error ? err.message : "The document could not be opened.");
    } finally {
      setOpeningDocument(false);
    }
  }

  function closeAsk() {
    askTextRef.current = "";
    setAsk(null);
    setAskPrompt("");
  }

  async function submitAsk(event: FormEvent) {
    event.preventDefault();
    const content = askAboutSelection(askPrompt, ask?.text ?? "");
    if (!content || busyRef.current || recordingRef.current || dictatingRef.current) return;
    closeAsk();
    await sendContent(content);
  }

  function stopLiveCapture() {
    livePcmRef.current?.stop();
    livePcmRef.current = null;
    liveStreamRef.current?.getTracks().forEach((track) => track.stop());
    liveStreamRef.current = null;
    const socket = liveSocketRef.current;
    liveSocketRef.current = null;
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      try {
        socket.send(JSON.stringify({ type: "CloseStream" }));
      } catch {
        /* closing */
      }
      socket.close();
    }
  }

  function paintLiveDraft() {
    const buffers = liveBuffersRef.current;
    setDraft(joinDictationDraft(liveBaseRef.current, buffers.finalized, buffers.interim));
  }

  async function finishLiveDictation() {
    stopLiveCapture();
    setRecording(false);
    const buffers = liveBuffersRef.current;
    const text = joinDictationDraft(liveBaseRef.current, buffers.finalized, buffers.interim).trim();
    liveBaseRef.current = "";
    liveBuffersRef.current = emptyLiveDictation();
    if (!text) {
      onError("No speech was detected.");
      setDraft(draftRef.current);
      return;
    }
    if (sendDictationRef.current) {
      setDraft("");
      await sendContent(text);
    } else {
      setDraft(text);
    }
  }

  async function startLiveDictate() {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      onError("Allow microphone access to dictate.");
      return;
    }

    liveBaseRef.current = draftRef.current.trim();
    liveBuffersRef.current = emptyLiveDictation();
    liveStreamRef.current = stream;

    let socket: WebSocket;
    try {
      socket = new WebSocket(dictateStreamUrl());
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      liveStreamRef.current = null;
      onError("This browser could not start live dictation.");
      return;
    }
    socket.binaryType = "arraybuffer";
    liveSocketRef.current = socket;

    socket.onmessage = (event) => {
      if (typeof event.data !== "string") return;
      let payload: unknown;
      try {
        payload = JSON.parse(event.data);
      } catch {
        return;
      }
      const chunk = novaTranscriptChunk(payload);
      if (!chunk) return;
      liveBuffersRef.current = applyNovaTranscript(liveBuffersRef.current, chunk);
      paintLiveDraft();
    };

    socket.onerror = () => {
      onError("Live dictation lost the connection.");
    };

    socket.onclose = () => {
      livePcmRef.current?.stop();
      livePcmRef.current = null;
      liveStreamRef.current?.getTracks().forEach((track) => track.stop());
      liveStreamRef.current = null;
      liveSocketRef.current = null;
      if (recordingRef.current) setRecording(false);
    };

    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener(
        "error",
        () => reject(new Error("Live dictation could not connect.")),
        { once: true },
      );
    }).catch((err: unknown) => {
      stopLiveCapture();
      throw err instanceof Error ? err : new Error("Live dictation could not connect.");
    });

    livePcmRef.current = startLivePcm(stream, (pcm) => {
      if (liveSocketRef.current?.readyState === WebSocket.OPEN) {
        liveSocketRef.current.send(pcm);
      }
    });
    setRecording(true);
    onError(null);
  }

  async function startWhisperDictate() {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: { ideal: 1 }, echoCancellation: true, noiseSuppression: true },
      });
    } catch {
      onError("Allow microphone access to dictate.");
      return;
    }

    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "";
    let recorder: MediaRecorder;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      onError("This browser could not start a recording.");
      return;
    }
    recordChunksRef.current = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) recordChunksRef.current.push(event.data);
    };
    let finished = false;
    recorder.onstop = () => {
      if (finished) return;
      finished = true;
      stream.getTracks().forEach((track) => track.stop());
      setRecording(false);
      const blob = new Blob(recordChunksRef.current, { type: recorder.mimeType || mimeType });
      recordChunksRef.current = [];
      void transcribeRecording(blob);
    };
    recorderRef.current = recorder;
    recorder.start();
    setRecording(true);
    onError(null);
  }

  async function toggleDictate() {
    if (dictating || busy) return;
    if (recording) {
      if (usingLive) {
        await finishLiveDictation();
      } else {
        recorderRef.current?.stop();
      }
      return;
    }

    try {
      if (usingLive) await startLiveDictate();
      else await startWhisperDictate();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Something went wrong.");
    }
  }

  async function transcribeRecording(blob: Blob) {
    if (blob.size < 1) {
      onError("The recording was empty.");
      return;
    }
    setDictating(true);
    onError(null);
    try {
      const form = new FormData();
      form.append("audio", blob, "dictation.webm");
      const response = await fetch("/api/dictate", { method: "POST", body: form });
      const body = (await response.json().catch(() => ({}))) as { text?: string; error?: string };
      if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status})`);
      const text = body.text?.trim() ?? "";
      if (!text) throw new Error("No speech was detected.");
      const current = draftRef.current.trim();
      const next = current ? `${current} ${text}` : text;
      if (sendDictationRef.current) {
        setDraft("");
        await sendContent(next);
      } else {
        setDraft(next);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setDictating(false);
    }
  }

  function onDictateMode(next: string) {
    if (next !== "whisper" && next !== "live") return;
    if (recording || dictating) return;
    setDictateMode(next);
    writeStoredDictateMode(next);
  }

  function rememberImage(file: File) {
    const image = { id: crypto.randomUUID(), file, url: URL.createObjectURL(file) };
    setPasted((current) => [...current, image]);
  }

  function forgetImage(id: string) {
    const image = pastedRef.current.find((item) => item.id === id);
    if (image) URL.revokeObjectURL(image.url);
    setPasted((current) => current.filter((item) => item.id !== id));
  }

  function onPaste(event: ClipboardEvent<HTMLFormElement>) {
    const files = clipboardImages(event.clipboardData);
    if (files.length > 0) {
      event.preventDefault();
      if (busy || dictating || recording || attaching) return;
      if (documentsEnabled) {
        void attachPickedFiles(files);
        return;
      }
      const accepted: File[] = [];
      let problem: string | null = null;
      for (const file of files) {
        const next = pasteImageError(file);
        if (next) problem ??= next;
        else accepted.push(file);
      }
      onError(problem);
      for (const file of accepted) rememberImage(file);
      return;
    }
    if (!documentsEnabled || busy || dictating || recording) return;
    const text = event.clipboardData?.getData("text/plain") ?? "";
    const decision = pasteDocumentDecision(draftRef.current, text, draftDocumentsRef.current.length);
    if (decision.action === "insert") return;
    event.preventDefault();
    if (decision.action === "error") {
      onError(decision.error);
      return;
    }
    onError(null);
    rememberDocument(decision.title, decision.body);
  }

  async function attachPickedFiles(files: File[]) {
    if (files.length < 1 || busy || dictating || recording || attaching) return;
    setAttaching(true);
    onError(null);
    try {
      let documentCount = draftDocumentsRef.current.length;
      let problem: string | null = null;
      const attached: Array<{ title: string; body: string }> = [];
      const images: File[] = [];
      for (const file of files) {
        if (!documentsEnabled) {
          const next = pasteImageError(file);
          if (next) problem ??= next;
          else images.push(file);
          continue;
        }
        if (isTextDocumentFile(file)) {
          const decision = await readTextDocumentFile(file, documentCount);
          if (decision.action === "error") {
            problem ??= decision.error;
            continue;
          }
          attached.push({ title: decision.title, body: decision.body });
          documentCount += 1;
          continue;
        }
        if (isExtractableDocumentFile(file)) {
          const decision = await extractDocumentFile(file, documentCount);
          if (decision.action === "error") {
            problem ??= decision.error;
            continue;
          }
          attached.push({ title: decision.title, body: decision.body });
          documentCount += 1;
          continue;
        }
        problem ??= "Attach a text, PDF, image, or Office file.";
      }
      rememberDocuments(attached);
      for (const file of images) rememberImage(file);
      onError(problem);
    } finally {
      setAttaching(false);
    }
  }

  async function onAttachFiles(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    input.value = "";
    await attachPickedFiles(files);
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    await sendContent(draft, draftDocuments);
  }

  function startEdit(message: ChatMessage) {
    if (!onEdit || busy || savingEdit || recording || dictating) return;
    setEditingId(message.id);
    setEditDraft(message.content);
  }

  function cancelEdit() {
    if (savingEdit) return;
    setEditingId(null);
    setEditDraft("");
  }

  async function submitEdit(event: FormEvent) {
    event.preventDefault();
    if (!onEdit || !editingId || busyRef.current || savingEdit) return;
    const content = editDraft.trim();
    if (!content) return;
    setSavingEdit(true);
    try {
      await onEdit(editingId, content);
      setEditingId(null);
      setEditDraft("");
    } catch {
      // The page reports the error and leaves this draft in place.
    } finally {
      setSavingEdit(false);
    }
  }

  async function stopSubmit() {
    if (!onStop || stopping) return;
    setStopping(true);
    onError(null);
    try {
      await onStop();
    } catch (err) {
      onError(err instanceof Error ? err.message : "The message could not be stopped.");
    } finally {
      setStopping(false);
    }
  }

  async function clearMessages() {
    if (!onClear || clearingRef.current) return;
    clearingRef.current = true;
    setClearing(true);
    onError(null);
    try {
      await onClear();
      setConfirmingClear(false);
    } catch (err) {
      onError(err instanceof Error ? err.message : "The messages could not be cleared.");
    } finally {
      clearingRef.current = false;
      setClearing(false);
    }
  }

  async function loadOlder() {
    if (!onLoadOlder || olderLoading || !hasMore) return;
    const viewport = viewportRef.current;
    if (viewport) {
      keepScrollRef.current = { height: viewport.scrollHeight, top: viewport.scrollTop };
    }
    setLoadingOlderLocal(true);
    onError(null);
    try {
      await onLoadOlder();
    } catch (err) {
      keepScrollRef.current = null;
      onError(err instanceof Error ? err.message : "Older messages could not be loaded.");
    } finally {
      setLoadingOlderLocal(false);
    }
  }

  const showPicture = Boolean(emptyPicture) && !loading && messages.length === 0;

  return (
    <Box className="intx-chat-panel" ref={panelRef}>
      {showPicture ? <EmptyBody picture={emptyPicture ?? "agent"} sentence={emptyLabel} /> : null}
      {showPicture ? null : (
      <ScrollArea flex={1} p="lg" type="auto" viewportRef={viewportRef}>
        {loading ? (
          <Center py="xl">
            <Loader size="sm" />
          </Center>
        ) : null}
        {!loading && messages.length === 0 ? (
          <Text c="dimmed" size="sm">
            {emptyLabel}
          </Text>
        ) : null}
        <Stack gap="sm">
          {!loading && hasMore && onLoadOlder ? (
            <Center>
              <Button
                type="button"
                variant="subtle"
                size="xs"
                loading={olderLoading}
                disabled={busy || olderLoading}
                onClick={() => void loadOlder()}
              >
                Load older messages
              </Button>
            </Center>
          ) : null}
          {messages.map((message, index) => {
            const editing = editingId === message.id;
            return (
            <Group key={message.id} justify={message.role === "user" ? "flex-end" : "flex-start"}>
              <Stack
                gap={6}
                className={`${isAppReply(message) ? "intx-bubble intx-bubble--interface" : "intx-bubble"}${editing ? " intx-bubble--editing" : ""}`}
              >
                {message.role === "assistant" ? (
                  <ChatTrace thought={message.thought ?? ""} steps={message.steps ?? []} />
                ) : null}
                <Paper
                  p="sm"
                  radius="md"
                  withBorder
                  bg={message.role === "user" ? "var(--mantine-primary-color-0)" : "white"}
                  style={message.role === "user" ? { borderColor: "var(--mantine-primary-color-2)" } : undefined}
                  {...(selectionAskable(message) && !editing ? { "data-selection-ask": "" } : {})}
                  onClick={(event) => {
                    if (!selectionAskable(message) || editing) return;
                    const selected = window.getSelection();
                    if (!selected || selected.isCollapsed) return;
                    if (event.target instanceof Element && event.target.closest("a")) event.preventDefault();
                  }}
                >
                  {editing ? (
                    <form
                      aria-label="Edit message"
                      onSubmit={(event) => void submitEdit(event)}
                      onKeyDown={(event) => {
                        if (event.key !== "Escape" || savingEdit) return;
                        event.preventDefault();
                        cancelEdit();
                      }}
                    >
                      <Stack gap="xs">
                        <MentionTextarea
                          value={editDraft}
                          onChange={setEditDraft}
                          placeholder="Edit message"
                          disabled={busy || savingEdit}
                          autoFocus
                          apps={useApps ? appMentions : undefined}
                        />
                        <Group justify="flex-end" gap="xs">
                          <Button
                            type="button"
                            variant="subtle"
                            color="gray"
                            size="xs"
                            disabled={savingEdit}
                            onClick={cancelEdit}
                          >
                            Cancel
                          </Button>
                          <Button type="submit" size="xs" loading={savingEdit} disabled={busy || !editDraft.trim()}>
                            Send
                          </Button>
                        </Group>
                      </Stack>
                    </form>
                  ) : (
                  <Stack gap="xs">
                    {message.content.trim() || !message.documents?.length ? (
                      <MessageBody
                        message={message}
                        apps={useApps ? appMentions : undefined}
                        disabled={busy}
                        answered={
                          messages[index + 1]?.role === "user" ? messages[index + 1]?.content : undefined
                        }
                        onSelect={(choice) => void sendContent(choice)}
                        databaseProposalMode={databaseProposalMode}
                        onConfirmDatabase={
                          onConfirmDatabase && !message.id.startsWith("pending-")
                            ? () => onConfirmDatabase(message.id)
                            : undefined
                        }
                      />
                    ) : null}
                    {message.documents && message.documents.length > 0 ? (
                      <DocumentChips
                        documents={message.documents}
                        onOpen={
                          onLoadDocument && !message.id.startsWith("pending-")
                            ? (id) => void openDocument(id)
                            : undefined
                        }
                        opening={openingDocument}
                      />
                    ) : null}
                  </Stack>
                  )}
                </Paper>
                {message.role === "assistant" ? (
                  <MessageActions
                    message={message}
                    now={now}
                    onFork={onFork}
                    onError={onError}
                  />
                ) : null}
                {message.role === "user" && onEdit && !editing ? (
                  <Box className="intx-message-actions intx-message-actions--end">
                    <Group
                      className="intx-message-actions-inner"
                      gap={6}
                      wrap="nowrap"
                      align="center"
                      role="group"
                      aria-label="Message actions"
                    >
                      <ActionIcon
                        type="button"
                        variant="subtle"
                        color="gray"
                        size="sm"
                        aria-label="Edit message"
                        disabled={busy || recording || dictating}
                        onClick={() => startEdit(message)}
                      >
                        <IconPencil size={15} stroke={1.5} />
                      </ActionIcon>
                    </Group>
                  </Box>
                ) : null}
              </Stack>
            </Group>
            );
          })}
          {live ? (
            <LiveTurn activity={live} />
          ) : waiting ? (
            <Group justify="flex-start">
              <Paper p="sm" radius="md" withBorder bg="white">
                <Text c="dimmed" size="sm">
                  Thinking…
                </Text>
              </Paper>
            </Group>
          ) : null}
          <Box ref={chatEndRef} />
        </Stack>
      </ScrollArea>
      )}

      <Paper
        p="md"
        radius={0}
        withBorder
        style={{ borderInline: "none", borderBottom: "none" }}
        component="form"
        onSubmit={(event) => void onSubmit(event)}
        onPaste={onPaste}
      >
        <Stack gap="sm">
          {pasted.length > 0 ? (
            <Group gap="xs" wrap="wrap" aria-label="Pasted images">
              {pasted.map((image, index) => (
                <Box key={image.id} className="intx-chat-paste">
                  <img className="intx-chat-paste-image" src={image.url} alt={`Pasted image ${index + 1}`} />
                  <ActionIcon
                    type="button"
                    className="intx-chat-paste-remove"
                    variant="filled"
                    color="dark"
                    size={16}
                    radius="xl"
                    aria-label={`Remove image ${index + 1}`}
                    onClick={() => forgetImage(image.id)}
                  >
                    <IconX size={10} stroke={2} />
                  </ActionIcon>
                </Box>
              ))}
            </Group>
          ) : null}
          {draftDocuments.length > 0 ? (
            <DocumentChips
              documents={draftDocuments.map((document) => ({
                id: document.id,
                title: document.title,
                characters: document.body.length,
              }))}
              onRemove={forgetDocument}
              onOpen={(id) => {
                const document = draftDocumentsRef.current.find((item) => item.id === id);
                if (!document) return;
                setOpenedDocument({
                  id: document.id,
                  title: document.title,
                  body: document.body,
                  characters: document.body.length,
                });
              }}
            />
          ) : null}
          {pick && onPickIndex && onClearPick ? (
            <PickTrail pick={pick} busy={busy} onPickIndex={onPickIndex} onClearPick={onClearPick} />
          ) : null}
          <MentionTextarea
            value={draft}
            onChange={setDraft}
            placeholder={placeholder}
            disabled={busy || dictating || recording}
            apps={useApps ? appMentions : undefined}
          />
          <Group justify="space-between" align="center" wrap="wrap" gap="sm">
            <Group gap="sm" align="center">
              <Checkbox
                label="Send dictation"
                checked={sendDictation}
                onChange={(event) => setSendDictation(event.currentTarget.checked)}
              />
              {onClear && messages.length > 0 ? (
                confirmingClear ? (
                  <Group gap={4}>
                    <Button
                      type="button"
                      variant="subtle"
                      color="red"
                      size="xs"
                      loading={clearing}
                      disabled={busy}
                      onClick={() => void clearMessages()}
                    >
                      Clear messages
                    </Button>
                    <Button
                      type="button"
                      variant="subtle"
                      color="gray"
                      size="xs"
                      disabled={clearing}
                      onClick={() => setConfirmingClear(false)}
                    >
                      Cancel
                    </Button>
                  </Group>
                ) : (
                  <Button
                    type="button"
                    variant="subtle"
                    color="gray"
                    size="xs"
                    disabled={busy || recording || dictating}
                    onClick={() => setConfirmingClear(true)}
                  >
                    Clear
                  </Button>
                )
              ) : null}
            </Group>
            <Group gap="sm">
              {liveDictationOffered ? (
                <SegmentedControl
                  size="xs"
                  value={dictateMode}
                  onChange={onDictateMode}
                  disabled={busy || recording || dictating}
                  data={[
                    { label: "Dictate", value: "whisper" },
                    { label: "Live", value: "live" },
                  ]}
                />
              ) : null}
              <input
                ref={attachInputRef}
                type="file"
                multiple
                hidden
                accept={documentsEnabled ? ATTACH_DOCUMENT_ACCEPT : PASTE_IMAGE_TYPES.join(",")}
                onChange={(event) => void onAttachFiles(event)}
              />
              <ActionIcon
                type="button"
                variant="default"
                color="gray"
                size="input-sm"
                loading={attaching}
                disabled={busy || dictating || recording}
                aria-label={documentsEnabled ? "Attach a file" : "Attach an image"}
                onClick={() => attachInputRef.current?.click()}
              >
                <IconPaperclip size={16} stroke={1.5} />
              </ActionIcon>
              <ActionIcon
                type="button"
                variant={recording ? "filled" : "default"}
                color={recording ? "red" : "gray"}
                size="input-sm"
                loading={dictating}
                disabled={busy}
                aria-label={recording ? "Stop dictation" : usingLive ? "Live dictation" : "Dictate"}
                onClick={() => void toggleDictate()}
              >
                <IconMicrophone size={16} stroke={1.5} />
              </ActionIcon>
              {busy && onStop ? (
                <Button type="button" variant="default" loading={stopping} onClick={() => void stopSubmit()}>
                  Stop
                </Button>
              ) : (
                <Button type="submit" disabled={busy || dictating || recording || !canSend}>
                  Send
                </Button>
              )}
            </Group>
          </Group>
        </Stack>
      </Paper>
      {ask ? (
        <SelectionAskPopup
          ask={ask}
          prompt={askPrompt}
          onPrompt={setAskPrompt}
          onClose={closeAsk}
          onSubmit={(event) => void submitAsk(event)}
        />
      ) : null}
      <Modal
        opened={Boolean(openedDocument)}
        onClose={() => setOpenedDocument(null)}
        title={openedDocument?.title ?? "Document"}
        size="lg"
      >
        {openedDocument ? (
          <Stack gap="xs">
            <Text size="xs" c="dimmed">
              {formatDocumentCharacters(openedDocument.characters)}
            </Text>
            <Code block className="intx-chat-document-body">
              {openedDocument.body}
            </Code>
          </Stack>
        ) : null}
      </Modal>
    </Box>
  );
}

function PickTrail({
  pick,
  busy,
  onPickIndex,
  onClearPick,
}: {
  pick: ChatPick;
  busy: boolean;
  onPickIndex: (index: number) => void;
  onClearPick: () => void;
}) {
  const trail = pick.labels.map((label, index) => ({ label, index })).reverse();
  return (
    <Group gap={4} wrap="wrap" align="center" aria-label="Selected part">
      {trail.map((item, position) => (
        <Group key={item.index} gap={4} wrap="nowrap" align="center">
          {position > 0 ? (
            <Text size="xs" c="dimmed">
              /
            </Text>
          ) : null}
          <Button
            type="button"
            size="xs"
            variant={item.index === pick.index ? "filled" : "default"}
            disabled={busy}
            aria-pressed={item.index === pick.index}
            onClick={() => onPickIndex(item.index)}
            title={item.label}
          >
            <span className="intx-chat-pick-label">{item.label}</span>
          </Button>
        </Group>
      ))}
      <ActionIcon
        type="button"
        variant="subtle"
        color="gray"
        size="sm"
        aria-label="Clear selected part"
        disabled={busy}
        onClick={onClearPick}
      >
        <IconX size={14} stroke={1.5} />
      </ActionIcon>
    </Group>
  );
}

function DocumentChips({
  documents,
  onOpen,
  onRemove,
  opening = false,
}: {
  documents: ChatDocumentMeta[];
  onOpen?: (documentId: string) => void;
  onRemove?: (documentId: string) => void;
  opening?: boolean;
}) {
  return (
    <Group gap="xs" wrap="wrap" aria-label="Attached documents">
      {documents.map((document) => (
        <Box key={document.id} className="intx-chat-document">
          <UnstyledButton
            type="button"
            className="intx-chat-document-chip"
            disabled={!onOpen || opening}
            onClick={() => onOpen?.(document.id)}
            aria-label={`Open ${document.title}`}
          >
            <IconFileText size={14} stroke={1.5} />
            <Text size="xs" lineClamp={1} className="intx-chat-document-title">
              {document.title}
            </Text>
            <Text size="xs" c="dimmed">
              {formatDocumentCharacters(document.characters)}
            </Text>
          </UnstyledButton>
          {onRemove ? (
            <ActionIcon
              type="button"
              className="intx-chat-paste-remove"
              variant="filled"
              color="dark"
              size={16}
              radius="xl"
              aria-label={`Remove ${document.title}`}
              onClick={() => onRemove(document.id)}
            >
              <IconX size={10} stroke={2} />
            </ActionIcon>
          ) : null}
        </Box>
      ))}
    </Group>
  );
}

function MessageActions({
  message,
  now,
  onFork,
  onError,
}: {
  message: ChatMessage;
  now: number;
  onFork?: (messageId: string) => Promise<void>;
  onError: (message: string | null) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [forking, setForking] = useState(false);
  const copiedTimer = useRef<number | null>(null);
  const forkingRef = useRef(false);
  const label = relativeTime(message.createdAt, now);
  const exact = absoluteTime(message.createdAt);

  useEffect(
    () => () => {
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
    },
    [],
  );

  async function copyText() {
    try {
      await navigator.clipboard.writeText(replyPlainText(message.content));
    } catch {
      onError("The message could not be copied.");
      return;
    }
    setCopied(true);
    if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
    copiedTimer.current = window.setTimeout(() => {
      copiedTimer.current = null;
      setCopied(false);
    }, 1500);
  }

  async function forkChat() {
    if (!onFork || forkingRef.current) return;
    forkingRef.current = true;
    setForking(true);
    onError(null);
    try {
      await onFork(message.id);
    } catch (err) {
      onError(err instanceof Error ? err.message : "The conversation could not be forked.");
    } finally {
      forkingRef.current = false;
      setForking(false);
    }
  }

  return (
    <Box className="intx-message-actions">
      <Group
        className="intx-message-actions-inner"
        gap={6}
        wrap="nowrap"
        align="center"
        role="group"
        aria-label="Message actions"
      >
        <ActionIcon
          type="button"
          variant="subtle"
          color={copied ? "teal" : "gray"}
          size="sm"
          aria-label={copied ? "Copied" : "Copy text"}
          onClick={() => void copyText()}
        >
          {copied ? <IconCheck size={15} stroke={1.5} /> : <IconCopy size={15} stroke={1.5} />}
        </ActionIcon>
        {onFork ? (
          <ActionIcon
            type="button"
            variant="subtle"
            color="gray"
            size="sm"
            aria-label="Fork conversation"
            loading={forking}
            onClick={() => void forkChat()}
          >
            <IconGitFork size={15} stroke={1.5} />
          </ActionIcon>
        ) : null}
        {label ? (
          <Text size="xs" c="dimmed" title={exact || undefined} style={{ whiteSpace: "nowrap" }}>
            <time dateTime={message.createdAt}>{label}</time>
          </Text>
        ) : null}
      </Group>
    </Box>
  );
}

function isAppReply(message: ChatMessage): boolean {
  return message.role === "assistant" && readWidgetReply(message.content)?.type === "app";
}

function selectionAskable(message: ChatMessage): boolean {
  if (message.role !== "assistant") return false;
  if (readDatabaseProposal(message.content)) return false;
  const type = readWidgetReply(message.content)?.type;
  return type !== "app" && type !== SELECTION_WIDGET && type !== SELECT_WIDGET && type !== TASKS_WIDGET && type !== CONNECT_WIDGET;
}

function MessageBody({
  message,
  apps,
  disabled,
  answered,
  onSelect,
  databaseProposalMode = "create-agent",
  onConfirmDatabase,
}: {
  message: ChatMessage;
  apps?: MentionItem[];
  disabled?: boolean;
  answered?: string;
  onSelect?: (labels: string) => void;
  databaseProposalMode?: DatabaseProposalMode;
  onConfirmDatabase?: () => Promise<void>;
}) {
  const renderChoice = (Widget: typeof SelectionWidget, model: SelectionModel) => (
    <Widget
      model={model}
      disabled={disabled || answered !== undefined}
      value={answered === undefined ? undefined : selectionValuesForText(model, answered)}
      onSubmit={answered === undefined ? onSelect : undefined}
    />
  );
  if (message.role === "assistant") {
    const proposal = readDatabaseProposal(message.content);
    if (proposal) {
      return (
        <DatabaseProposal
          proposal={proposal}
          mode={databaseProposalMode}
          disabled={disabled || answered !== undefined}
          onConfirm={answered === undefined ? onConfirmDatabase : undefined}
        />
      );
    }
    const reply = readWidgetReply(message.content);
    if (reply?.type === "app" && typeof reply.content === "string") {
      return <AppReply appId={reply.content} input={reply.input ?? null} />;
    }
    const selection = reply?.type === SELECTION_WIDGET ? readSelectionModel(reply.content) : null;
    if (selection) return renderChoice(SelectionWidget, selection);
    const select = reply?.type === SELECT_WIDGET ? readSelectModel(reply.content) : null;
    if (select) return renderChoice(SelectWidget, select);
    const connect = reply?.type === CONNECT_WIDGET ? readConnectModel(reply.content) : null;
    if (connect) return <ConnectWidget model={connect} />;
    const tasks = reply?.type === TASKS_WIDGET ? readTasksModel(reply.content) : null;
    if (tasks) {
      return (
        <TasksWidget
          model={tasks}
          disabled={disabled || answered !== undefined}
          value={answered === undefined ? undefined : tasksCheckedFromText(tasks, answered)}
          onSubmit={answered === undefined ? onSelect : undefined}
        />
      );
    }
    const widget = reply ? renderChatWidget(reply) : null;
    if (widget) return widget;
    if (!isJsonObjectText(message.content)) return <TextWidget content={message.content} />;
  }
  return <ChatMessageText content={message.content} apps={apps} />;
}

function liveToolLabel(status: string, steps: ChatStep[]): string {
  const calling = status.match(/^Calling (.+)…$/);
  if (calling?.[1]) return calling[1];
  const trimmed = status.trim();
  if (trimmed && trimmed !== "Done") return trimmed;
  if (steps.length > 0) return steps[steps.length - 1]?.name ?? "Thinking…";
  return "Thinking…";
}

function finishedTraceLabel(thought: string, steps: ChatStep[]): string {
  if (steps.length === 1) return "1 tool called";
  if (steps.length > 1) return `${steps.length} tools called`;
  return thought.trim() ? "Reasoning" : "";
}

function LiveTurn({ activity }: { activity: ChatActivity }) {
  const hasTrace = Boolean(activity.thought.trim() || activity.steps.length > 0);
  return (
    <Group justify="flex-start">
      <Stack gap={6} className="intx-bubble" aria-busy="true">
        {hasTrace ? (
          <ChatTrace thought={activity.thought} steps={activity.steps} live status={activity.status} />
        ) : (
          <Paper p="sm" radius="md" withBorder bg="white">
            <Group gap="xs" align="center">
              <Box aria-hidden style={{ display: "flex" }}>
                <Loader size={14} />
              </Box>
              <Text c="dimmed" size="sm" aria-live="polite">
                {activity.status || "Thinking…"}
              </Text>
            </Group>
          </Paper>
        )}
      </Stack>
    </Group>
  );
}

function ChatTrace({
  thought,
  steps,
  live = false,
  status = "",
}: {
  thought: string;
  steps: ChatStep[];
  live?: boolean;
  status?: string;
}) {
  const [open, setOpen] = useState(false);
  const text = thought.trim();
  if (!text && steps.length === 0) return null;
  const label = live ? liveToolLabel(status, steps) : finishedTraceLabel(text, steps);
  return (
    <Paper px={6} py={2} radius="md" withBorder bg="var(--mantine-color-gray-0)">
      <UnstyledButton onClick={() => setOpen((current) => !current)} aria-expanded={open} w="100%">
        <Group justify="space-between" wrap="nowrap" gap="xs" w="100%">
          <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
            {live ? (
              <Box aria-hidden style={{ display: "flex", flexShrink: 0 }}>
                <Loader size={12} />
              </Box>
            ) : steps.length > 0 ? (
              <IconTool size={12} stroke={1.5} aria-hidden style={{ flexShrink: 0 }} />
            ) : (
              <IconBrain size={12} stroke={1.5} aria-hidden style={{ flexShrink: 0 }} />
            )}
            <Text size="xs" fw={600} truncate aria-live={live ? "polite" : undefined}>
              {label}
            </Text>
          </Group>
          <IconChevronRight
            size={12}
            stroke={1.5}
            aria-hidden
            style={{ flexShrink: 0, transform: open ? "rotate(90deg)" : undefined }}
          />
        </Group>
      </UnstyledButton>
      <Collapse expanded={open}>
        <Stack gap={6} mt={4}>
          <ChatThought thought={thought} />
          <ChatSteps steps={steps} />
        </Stack>
      </Collapse>
    </Paper>
  );
}

function ChatThought({ thought }: { thought: string }) {
  const [open, setOpen] = useState(false);
  const text = thought.trim();
  if (!text) return null;
  return (
    <Paper px={6} py={2} radius="md" withBorder bg="white">
      <UnstyledButton onClick={() => setOpen((current) => !current)} aria-expanded={open} w="100%">
        <Group justify="space-between" wrap="nowrap" gap="xs" w="100%">
          <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
            <IconBrain size={12} stroke={1.5} aria-hidden style={{ flexShrink: 0 }} />
            <Text size="xs" fw={600}>
              Reasoning
            </Text>
          </Group>
          <IconChevronRight
            size={12}
            stroke={1.5}
            aria-hidden
            style={{ flexShrink: 0, transform: open ? "rotate(90deg)" : undefined }}
          />
        </Group>
      </UnstyledButton>
      <Collapse expanded={open}>
        <Text size="xs" c="dimmed" mt={4} style={{ whiteSpace: "pre-wrap" }}>
          {text}
        </Text>
      </Collapse>
    </Paper>
  );
}

function ConnectionAsk({ result }: { result: string }) {
  const needed = readConnectionRequired(result);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (!needed) return null;
  async function connect() {
    if (!needed) return;
    setBusy(true);
    setNote(null);
    try {
      const params = new URLSearchParams(window.location.search);
      const body = await api<{ url: string }>(`/api/connection/${needed.toolKey}`, {
        method: "POST",
        body: JSON.stringify({
          appId: params.get("i") ?? "",
          agentId: params.get("a") ?? "",
          returnPath: `${window.location.pathname}${window.location.search}`,
        }),
      });
      const url = safeBrowserUrl(body.url);
      if (!url) {
        setNote("The sign-in link could not be opened.");
        return;
      }
      window.location.assign(url);
    } catch (err) {
      setNote(messageOf(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Stack gap={4} mt={4}>
      <Button size="xs" loading={busy} onClick={() => void connect()} w="fit-content">
        Connect {needed.name}
      </Button>
      {note ? (
        <Text size="xs" c="red">
          {note}
        </Text>
      ) : null}
    </Stack>
  );
}

function PickerAsk({ result }: { result: string }) {
  const needed = readPickerRequired(result);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (!needed) return null;
  async function choose() {
    if (!needed) return;
    setBusy(true);
    setNote(null);
    try {
      const saved = await chooseGoogleFiles(needed.toolKey, needed.view);
      setNote(saved ? "Chosen. Send the message again." : null);
    } catch (err) {
      setNote(messageOf(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Stack gap={4} mt={4}>
      <Button size="xs" loading={busy} onClick={() => void choose()} w="fit-content">
        Choose files
      </Button>
      {note ? (
        <Text size="xs" c={note.startsWith("Chosen") ? "dimmed" : "red"}>
          {note}
        </Text>
      ) : null}
    </Stack>
  );
}

function ChatSteps({ steps }: { steps: ChatStep[] }) {
  const [opened, setOpened] = useState<Record<number, boolean>>({});
  if (steps.length === 0) return null;
  return (
    <Stack gap={6}>
      {steps.map((step, index) => {
        const open = opened[index] ?? false;
        return (
          <Paper key={`${step.name}-${index}`} px={6} py={2} radius="md" withBorder bg="white">
            <UnstyledButton
              onClick={() => setOpened((current) => ({ ...current, [index]: !open }))}
              aria-expanded={open}
              w="100%"
            >
              <Group justify="space-between" wrap="nowrap" gap="xs" w="100%">
                <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                  <IconTool size={12} stroke={1.5} aria-hidden style={{ flexShrink: 0 }} />
                  <Text size="xs" fw={600} truncate>
                    {step.name}
                  </Text>
                </Group>
                <IconChevronRight
                  size={12}
                  stroke={1.5}
                  aria-hidden
                  style={{ flexShrink: 0, transform: open ? "rotate(90deg)" : undefined }}
                />
              </Group>
            </UnstyledButton>
            <Collapse expanded={open}>
              {step.note ? (
                <Text size="xs" c="dimmed" mt={4} style={{ whiteSpace: "pre-wrap" }}>
                  {step.note}
                </Text>
              ) : null}
              {step.arguments && step.arguments !== "{}" ? (
                <Code block fz="xs" mt={4}>
                  {step.arguments}
                </Code>
              ) : null}
              <Code block fz="xs" mt={4}>
                {step.result}
              </Code>
              <ConnectionAsk result={step.result} />
              <PickerAsk result={step.result} />
            </Collapse>
          </Paper>
        );
      })}
    </Stack>
  );
}

function SelectionAskPopup({
  ask,
  prompt,
  onPrompt,
  onClose,
  onSubmit,
}: {
  ask: { text: string; left: number; top: number };
  prompt: string;
  onPrompt: (value: string) => void;
  onClose: () => void;
  onSubmit: (event: FormEvent) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, [ask.text]);
  const quote = ask.text.replace(/\s+/g, " ");
  return createPortal(
    <Box
      component="form"
      className="intx-selection-ask"
      data-selection-ask-popup=""
      style={{ top: ask.top, left: ask.left }}
      onSubmit={onSubmit}
      onMouseDown={(event) => {
        if (event.target instanceof Element && event.target.closest("input")) return;
        event.preventDefault();
      }}
    >
      <Text className="intx-selection-ask-quote" size="xs" c="dimmed">{`"${quote}"`}</Text>
      <TextInput
        ref={inputRef}
        size="xs"
        placeholder="Ask about this"
        aria-label="Ask about the selection"
        value={prompt}
        onChange={(event) => onPrompt(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          onClose();
        }}
      />
    </Box>,
    document.body,
  );
}
