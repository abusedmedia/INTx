import {
  ActionIcon,
  Alert,
  Box,
  Button,
  Group,
  Loader,
  Paper,
  ScrollArea,
  Stack,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { IconMicrophone, IconPlayerStop } from "@tabler/icons-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, messageOf } from "../api";
import { MAX_AGENT_INSTRUCTIONS } from "../../worker/agents/agents-defaults";

type AssistMessage = { role: "user" | "assistant"; content: string };

export type AgentPromptComposerProps = {
  name: string;
  instructions: string;
  onInstructionsChange: (value: string) => void;
  disabled?: boolean;
};

export function AgentPromptComposer({
  name,
  instructions,
  onInstructionsChange,
  disabled = false,
}: AgentPromptComposerProps) {
  const [assistDraft, setAssistDraft] = useState("");
  const [assistHistory, setAssistHistory] = useState<AssistMessage[]>([]);
  const [assistBusy, setAssistBusy] = useState(false);
  const [assistError, setAssistError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [dictating, setDictating] = useState(false);
  const [dictateError, setDictateError] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const instructionsRef = useRef(instructions);

  useEffect(() => {
    instructionsRef.current = instructions;
  }, [instructions]);

  useEffect(() => {
    return () => {
      recorderRef.current?.stop();
      recorderRef.current = null;
    };
  }, []);

  async function transcribeRecording(blob: Blob) {
    if (blob.size < 1) {
      setDictateError("The recording was empty.");
      return;
    }
    setDictating(true);
    setDictateError(null);
    try {
      const form = new FormData();
      form.append("audio", blob, "dictation.webm");
      const response = await fetch("/api/dictate", { method: "POST", body: form });
      const body = (await response.json().catch(() => ({}))) as { text?: string; error?: string };
      if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status})`);
      const text = body.text?.trim() ?? "";
      if (!text) throw new Error("No speech was detected.");
      const current = instructionsRef.current.trim();
      onInstructionsChange(current ? `${current} ${text}` : text);
    } catch (err) {
      setDictateError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setDictating(false);
    }
  }

  async function toggleDictate() {
    if (disabled || dictating || assistBusy) return;
    if (recording) {
      recorderRef.current?.stop();
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: { ideal: 1 }, echoCancellation: true, noiseSuppression: true },
      });
    } catch {
      setDictateError("Allow microphone access to dictate.");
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
      setDictateError("This browser could not start a recording.");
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
    setDictateError(null);
  }

  async function sendAssist(event: FormEvent) {
    event.preventDefault();
    const trimmed = assistDraft.trim();
    if (!trimmed || assistBusy || disabled) return;
    setAssistBusy(true);
    setAssistError(null);
    const optimistic: AssistMessage[] = [...assistHistory, { role: "user", content: trimmed }];
    setAssistHistory(optimistic);
    setAssistDraft("");
    try {
      const body = await api<{ reply?: string; instructions?: string; error?: string }>(
        "/api/agents/prompt-assist",
        {
          method: "POST",
          body: JSON.stringify({
            name,
            instructions,
            message: trimmed,
            history: assistHistory,
          }),
        },
      );
      if (body.error) throw new Error(body.error);
      const reply = body.reply?.trim() ?? "";
      if (reply) {
        setAssistHistory((current) => [...current, { role: "assistant", content: reply }]);
      }
      if (typeof body.instructions === "string" && body.instructions.trim()) {
        onInstructionsChange(body.instructions);
      }
    } catch (err) {
      setAssistHistory(optimistic.slice(0, -1));
      setAssistDraft(trimmed);
      setAssistError(messageOf(err));
    } finally {
      setAssistBusy(false);
    }
  }

  const busy = disabled || dictating || assistBusy;

  return (
    <Stack gap="sm">
      <Box>
        <Group justify="space-between" align="flex-end" mb={4}>
          <Text component="label" size="sm" fw={500}>
            Instructions
          </Text>
          <ActionIcon
            variant={recording ? "filled" : "subtle"}
            color={recording ? "red" : "gray"}
            aria-label={recording ? "Stop dictation" : "Dictate instructions"}
            disabled={busy && !recording}
            onClick={() => void toggleDictate()}
          >
            {recording ? <IconPlayerStop size={18} stroke={1.5} /> : <IconMicrophone size={18} stroke={1.5} />}
          </ActionIcon>
        </Group>
        <Text size="xs" c="dimmed" mb="xs">
          System prompt for this agent. Dictate to append text, or use Assist below to draft or refine it.
        </Text>
        <Textarea
          autosize
          minRows={6}
          maxRows={14}
          value={instructions}
          maxLength={MAX_AGENT_INSTRUCTIONS}
          onChange={(event) => onInstructionsChange(event.currentTarget.value)}
          placeholder="System prompt for this agent…"
          disabled={busy}
          styles={{ input: { backgroundColor: "var(--mantine-color-gray-0)" } }}
        />
        {dictating ? (
          <Group gap="xs" mt="xs">
            <Loader size="xs" />
            <Text size="xs" c="dimmed">
              Transcribing…
            </Text>
          </Group>
        ) : null}
        {dictateError ? (
          <Text size="xs" c="red" mt="xs">
            {dictateError}
          </Text>
        ) : null}
      </Box>

      <Paper withBorder p="sm" className="intx-agent-prompt-assist">
        <Text size="sm" fw={500} mb="xs">
          Assist
        </Text>
        {assistHistory.length > 0 ? (
          <ScrollArea.Autosize mah={160} type="auto" offsetScrollbars mb="sm">
            <Stack gap="xs">
              {assistHistory.map((message, index) => (
                <Text key={`${message.role}-${index}`} size="sm" c={message.role === "user" ? undefined : "dimmed"}>
                  {message.role === "user" ? "You: " : "Assist: "}
                  {message.content}
                </Text>
              ))}
            </Stack>
          </ScrollArea.Autosize>
        ) : (
          <Text size="xs" c="dimmed" mb="sm">
            Describe what this agent should do. Assist returns a system prompt you can edit before saving.
          </Text>
        )}
        <form onSubmit={(event) => void sendAssist(event)}>
          <Group align="flex-end" wrap="nowrap" gap="xs">
            <TextInput
              flex={1}
              value={assistDraft}
              onChange={(event) => setAssistDraft(event.currentTarget.value)}
              placeholder="Describe the agent or ask for changes…"
              disabled={busy}
            />
            <Button type="submit" loading={assistBusy} disabled={busy || assistDraft.trim().length < 1}>
              Send
            </Button>
          </Group>
        </form>
        {assistError ? (
          <Alert color="red" mt="sm" title="Assist could not continue">
            {assistError}
          </Alert>
        ) : null}
      </Paper>
    </Stack>
  );
}
