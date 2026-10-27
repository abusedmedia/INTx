import { Center, Loader, Text } from "@mantine/core";
import { useEffect, useState } from "react";
import { api, messageOf } from "../api";
import { useExtension } from "../extension";
import { InterfaceFrame, interfaceFrameDoc } from "../interfaces/InterfaceFrame";
import { useAccent } from "../theme/AccentProvider";

type InterfacePage = {
  name: string;
  html: string;
  css: string;
  js: string;
  compiled: string;
  updatedAt: string;
};

export function InterfaceReply({
  interfaceId,
  input = null,
}: {
  interfaceId: string;
  input?: Record<string, unknown> | null;
}) {
  const extension = useExtension();
  const { accent } = useAccent();
  const [page, setPage] = useState<InterfacePage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancel = false;
    setPage(null);
    setError(null);
    api<{ interface: InterfacePage }>(`/api/interfaces/${interfaceId}`)
      .then((body) => {
        if (!cancel) setPage(body.interface);
      })
      .catch((err: unknown) => {
        if (!cancel) setError(messageOf(err));
      });
    return () => {
      cancel = true;
    };
  }, [interfaceId]);

  const frame = page ? interfaceFrameDoc(page, extension.origin ?? window.location.origin, accent, input) : null;

  return (
    <div className="intx-interface-chat">
      {error ? (
        <Text size="sm" c="dimmed">
          {error}
        </Text>
      ) : frame && page ? (
        <InterfaceFrame
          interfaceId={interfaceId}
          title={page.name}
          doc={frame.doc}
          className="intx-interface-chat-frame"
          frameKey={page.updatedAt}
          notifyTheme={frame.theme}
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
