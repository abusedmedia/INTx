import { Box, Center, Loader, Text } from "@mantine/core";
import { useEffect, useState } from "react";
import { publicIdFromPath } from "../../worker/apps/public-app";
import { api, messageOf } from "../api";
import { useExtension } from "../extension";
import { pageTitle } from "../page-title";
import { useAccent, useBranding } from "../theme/AccentProvider";
import { AppFrame, interfaceFrameDoc } from "./AppFrame";

type PublicPage = {
  name: string;
  html: string;
  css: string;
  js: string;
  compiled: string;
};

export function PublicApp({ path }: { path: string }) {
  const id = publicIdFromPath(path);
  const { accent } = useAccent();
  const { companyName } = useBranding();
  const extension = useExtension();
  const [page, setPage] = useState<PublicPage | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.title = pageTitle(companyName, page?.name);
  }, [companyName, page?.name]);

  useEffect(() => {
    if (!id) {
      setPage(null);
      setError("This page is not available.");
      return;
    }
    let cancel = false;
    setPage(undefined);
    setError(null);
    api<{ app: PublicPage }>(`/api/pub/${id}`)
      .then((body) => {
        if (!cancel) setPage(body.app);
      })
      .catch((err: unknown) => {
        if (cancel) return;
        setPage(null);
        setError(messageOf(err));
      });
    return () => {
      cancel = true;
    };
  }, [id]);

  if (!page) {
    return (
      <Center mih="100vh" className="intx-public-app">
        {page === undefined ? <Loader /> : <Text c="dimmed">{error ?? "This page is not available."}</Text>}
      </Center>
    );
  }

  const origin = extension.origin ?? window.location.origin;
  const frame = interfaceFrameDoc(page, origin, accent);
  if (!frame) {
    return (
      <Center mih="100vh" className="intx-public-app">
        <Text c="dimmed">This page is empty.</Text>
      </Center>
    );
  }

  return (
    <Box className="intx-public-app">
      <AppFrame
        appId={id ?? ""}
        callsPath={id ? `/api/pub/${id}/calls` : undefined}
        activitySource="public"
        title={page.name}
        doc={frame.doc}
        className="intx-interface-frame"
        notifyTheme={frame.theme}
      />
    </Box>
  );
}
