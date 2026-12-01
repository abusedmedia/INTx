import { Center, Input, Loader } from "@mantine/core";
import Editor from "@monaco-editor/react";
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import "./monaco";

const LINE = 19;
const PAD = 16;
const HANDLE = 8;

function rowsToHeight(rows: number): number {
  return Math.max(1, rows) * LINE + PAD;
}

export function CodeField({
  label,
  description,
  value,
  onChange,
  language = "json",
  path,
  minRows = 4,
  maxRows = 24,
  lineNumbers = "off",
  folding = false,
  resizable = true,
  readOnly = false,
  disabled = false,
  placeholder,
}: {
  label?: string;
  description?: ReactNode;
  value: string;
  onChange?: (value: string) => void;
  language?: string;
  path: string;
  minRows?: number;
  maxRows?: number;
  lineNumbers?: "on" | "off";
  folding?: boolean;
  resizable?: boolean;
  readOnly?: boolean;
  disabled?: boolean;
  placeholder?: string;
}) {
  const locked = readOnly || disabled;
  const minHeight = rowsToHeight(minRows);
  const maxHeight = rowsToHeight(maxRows);
  const [height, setHeight] = useState(minHeight);
  const drag = useRef<{ startY: number; startHeight: number } | null>(null);

  useEffect(() => {
    setHeight((current) => Math.min(maxHeight, Math.max(minHeight, current)));
  }, [minHeight, maxHeight]);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!resizable || event.button !== 0) return;
    event.preventDefault();
    drag.current = { startY: event.clientY, startHeight: height };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.classList.add("intx-code-field-resize--active");
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const state = drag.current;
    if (!state) return;
    const next = state.startHeight + (event.clientY - state.startY);
    setHeight(Math.min(maxHeight, Math.max(minHeight, next)));
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    drag.current = null;
    event.currentTarget.classList.remove("intx-code-field-resize--active");
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  return (
    <Input.Wrapper label={label} description={description} className="intx-code-field">
      <div
        className={`intx-code-field-frame${locked ? " intx-code-field-frame--readonly" : ""}`}
        style={{ height }}
      >
        <Editor
          height="100%"
          language={language}
          theme="light"
          path={path}
          value={value}
          loading={
            <Center h="100%">
              <Loader size="sm" />
            </Center>
          }
          onChange={(next) => {
            if (locked || !onChange) return;
            onChange(next ?? "");
          }}
          options={{
            readOnly: locked,
            minimap: { enabled: false },
            fontSize: 13,
            lineHeight: LINE,
            scrollBeyondLastLine: false,
            wordWrap: "on",
            tabSize: 2,
            automaticLayout: true,
            fixedOverflowWidgets: true,
            lineNumbers,
            lineNumbersMinChars: 2,
            glyphMargin: false,
            folding,
            showFoldingControls: folding ? "always" : "never",
            foldingHighlight: folding,
            renderLineHighlight: locked ? "none" : "line",
            overviewRulerLanes: 0,
            hideCursorInOverviewRuler: true,
            overviewRulerBorder: false,
            scrollbar: {
              verticalScrollbarSize: 8,
              horizontalScrollbarSize: 8,
            },
            padding: { top: 8, bottom: 8 },
            placeholder,
            ariaLabel: typeof label === "string" ? label : "Code",
          }}
        />
      </div>
      {resizable ? (
        <div
          className="intx-code-field-resize"
          role="separator"
          aria-orientation="horizontal"
          aria-label={typeof label === "string" ? `Resize ${label}` : "Resize editor"}
          aria-valuemin={minHeight}
          aria-valuemax={maxHeight}
          aria-valuenow={Math.round(height)}
          tabIndex={0}
          style={{ height: HANDLE }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onKeyDown={(event) => {
            if (event.key === "ArrowUp") {
              event.preventDefault();
              setHeight((current) => Math.max(minHeight, current - LINE));
            } else if (event.key === "ArrowDown") {
              event.preventDefault();
              setHeight((current) => Math.min(maxHeight, current + LINE));
            }
          }}
        />
      ) : null}
    </Input.Wrapper>
  );
}
