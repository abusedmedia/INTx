import { Center, Loader, Text } from "@mantine/core";
import { useEffect, useState } from "react";
import { api, messageOf } from "../api";
import { useExtension } from "../extension";
import { AppFrame, interfaceFrameDoc } from "../apps/AppFrame";
import { useAccent } from "../theme/AccentProvider";

type InterfacePage = {
  name: string;
  html: string;
  css: string;
  js: string;
  compiled: string;
  updatedAt: string;
};

export function AppReply({
  appId,
  input = null,
}: {
  appId: string;
  input?: Record<string, unknown> | null;
}) {
  const extension = useExtension();
  const { accent } = useAccent();
  const [page, setPage] = useState<InterfacePage | null>(null);
  const [frameAppId, setFrameAppId] = useState(appId);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancel = false;
    setPage(null);
    setError(null);
    setFrameAppId(appId);
    const show = (app: InterfacePage & { id?: string }) => {
      if (cancel) return;
      if (app.id) setFrameAppId(app.id);
      setPage(app);
    };
    api<{ interface: { app: InterfacePage & { id: string } } | null }>(`/api/agents/${appId}/interface`)
      .then((body) => {
        if (body.interface) {
          show(body.interface.app);
          return;
        }
        return api<{ app: InterfacePage }>(`/api/apps/${appId}?source=chat`).then((legacy) => show(legacy.app));
      })
      .catch(() =>
        api<{ app: InterfacePage }>(`/api/apps/${appId}?source=chat`)
          .then((legacy) => show(legacy.app))
          .catch((err: unknown) => {
            if (!cancel) setError(messageOf(err));
          }),
      );
    return () => {
      cancel = true;
    };
  }, [appId]);

  const frame = page ? interfaceFrameDoc(page, extension.origin ?? window.location.origin, accent, input) : null;

  return (
    <div className="intx-interface-chat">
      {error ? (
        <Text size="sm" c="dimmed">
          {error}
        </Text>
      ) : frame && page ? (
        <AppFrame
          appId={frameAppId}
          title={page.name}
          doc={frame.doc}
          className="intx-interface-chat-frame"
          frameKey={page.updatedAt}
          notifyTheme={frame.theme}
          activitySource="chat"
          fitContent
        />
      ) : page ? (
        <Text size="sm" c="dimmed">
          This app has no page yet.
        </Text>
      ) : (
        <Center py="sm">
          <Loader size="sm" />
        </Center>
      )}
    </div>
  );
}
