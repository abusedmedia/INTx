import { ActionIcon, Box, Group, Loader, Stack, Text, Textarea } from "@mantine/core";
import { IconMicrophone, IconPlayerStop } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { MAX_AGENT_INSTRUCTIONS } from "../../worker/agents/agents-defaults";

export type AgentPromptComposerProps = {
  instructions: string;
  onInstructionsChange: (value: string) => void;
  disabled?: boolean;
};

export function AgentPromptComposer({
  instructions,
  onInstructionsChange,
  disabled = false,
}: AgentPromptComposerProps) {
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
    if (disabled || dictating) return;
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

  const busy = disabled || dictating;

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
          System prompt for this agent. Dictate to append text.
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
    </Stack>
  );
}
