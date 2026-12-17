import { ActionIcon, Box } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { IconChevronLeft } from "@tabler/icons-react";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  ASIDE_HANDLE_WIDTH,
  MIN_ASIDE_WIDTH,
  MIN_BODY_WIDTH,
  clampAsideWidth,
  getAsideWidth,
  setAsideWidth,
  subscribeAsideWidth,
} from "./aside-width";

const STEP = 16;

export function InterfaceWorkspace({
  children,
  aside,
  asideOpen = true,
  onToggleAside,
}: {
  children: ReactNode;
  aside?: ReactNode;
  asideOpen?: boolean;
  onToggleAside?: () => void;
}) {
  const preferred = useSyncExternalStore(subscribeAsideWidth, getAsideWidth, getAsideWidth);
  const isMobile = useMediaQuery("(max-width: 48em)") ?? false;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [workspaceWidth, setWorkspaceWidth] = useState(0);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);
  const hasAside = aside != null;

  useEffect(() => {
    if (!hasAside) return;
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      setWorkspaceWidth(entry.contentRect.width);
    });
    observer.observe(root);
    setWorkspaceWidth(root.getBoundingClientRect().width);
    return () => observer.disconnect();
  }, [hasAside]);

  if (!hasAside) {
    return <Box className="intx-interface-workspace">{children}</Box>;
  }

  const resizable = asideOpen && !isMobile;
  const asideWidth = resizable
    ? clampAsideWidth(preferred, workspaceWidth, ASIDE_HANDLE_WIDTH)
    : preferred;

  function applyWidth(next: number) {
    const width = clampAsideWidth(next, rootRef.current?.getBoundingClientRect().width ?? workspaceWidth);
    setAsideWidth(width);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!resizable || event.button !== 0) return;
    event.preventDefault();
    drag.current = { startX: event.clientX, startWidth: asideWidth };
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const state = drag.current;
    if (!state) return;
    applyWidth(state.startWidth + (state.startX - event.clientX));
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    drag.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!resizable) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      applyWidth(asideWidth + STEP);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      applyWidth(asideWidth - STEP);
    } else if (event.key === "Home") {
      event.preventDefault();
      applyWidth(Number.POSITIVE_INFINITY);
    } else if (event.key === "End") {
      event.preventDefault();
      applyWidth(MIN_ASIDE_WIDTH);
    }
  }

  const maxAside =
    workspaceWidth > 0 ? Math.max(0, workspaceWidth - MIN_BODY_WIDTH - ASIDE_HANDLE_WIDTH) : MIN_ASIDE_WIDTH;

  return (
    <Box
      ref={rootRef}
      className={`intx-interface-workspace${dragging ? " intx-interface-workspace--resizing" : ""}`}
      style={
        {
          "--intx-aside-width": `${asideWidth}px`,
          "--intx-body-min-width": `${MIN_BODY_WIDTH}px`,
        } as CSSProperties
      }
    >
      <div className="intx-interface-body">
        {children}
        {!asideOpen && onToggleAside ? (
          <ActionIcon
            className="intx-interface-aside-expand"
            variant="subtle"
            color="gray"
            size="sm"
            aria-label="Open sidebar"
            aria-expanded={false}
            onClick={onToggleAside}
          >
            <IconChevronLeft size={16} stroke={1.5} />
          </ActionIcon>
        ) : null}
      </div>
      {asideOpen ? (
        resizable ? (
          <div
            className="intx-interface-resize"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            aria-valuemin={Math.min(MIN_ASIDE_WIDTH, maxAside)}
            aria-valuemax={maxAside}
            aria-valuenow={asideWidth}
            tabIndex={0}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onKeyDown={onKeyDown}
          />
        ) : (
          <div className="intx-interface-gap" aria-hidden />
        )
      ) : null}
      <Box className={`intx-interface-aside${asideOpen ? "" : " intx-interface-aside--collapsed"}`}>{aside}</Box>
    </Box>
  );
}
