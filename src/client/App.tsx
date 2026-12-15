import { Box, Center, Loader, Text } from "@mantine/core";
import { useEffect, useState, type ReactNode } from "react";
import { ActivitiesPage } from "./activities/ActivitiesPage";
import { AgentsPage } from "./agents/AgentsPage";
import { AppsPage } from "./apps/AppsPage";
import { PublicApp } from "./apps/PublicApp";
import { EXTENSION_SESSION, isExtensionContext, readAppLocation } from "./extension-context";
import { applyPermalink, permalinkId } from "./permalink";
import { readAppSections, type AppSection } from "./sections";
import { readSettingsEditing, readSettingsPages } from "./settings/session-settings";
import type { GrantableSettingsPageId, SettingsPageId } from "../worker/access/settings-pages";
import { isPublicAppPath } from "../worker/apps/public-app";
import { ModelsPage } from "./models/ModelsPage";
import { SettingsPage } from "./settings/SettingsPage";
import { IntxShell } from "./shell/IntxShell";
import { WelcomePage } from "./shell/WelcomePage";
import { SignIn } from "./SignIn";
import { ToolsPage } from "./tools/ToolsPage";
import { WorkflowsPage } from "./workflows/WorkflowsPage";

type User = { id: string; email: string; name: string; pictureUrl: string };
type Session = {
  user: User;
  admin: boolean;
  sections: AppSection[];
  editing: AppSection[];
  settingsPages: SettingsPageId[];
  settingsEditing: GrantableSettingsPageId[];
  workerLoaders: boolean;
  browserRun: boolean;
  artifactsEnabled: boolean;
};

function isAppsPath(path: string): boolean {
  return path === "/apps" || path === "/interfaces";
}

function usePathname(): string {
  const [path, setPath] = useState(() => readAppLocation().pathname);
  useEffect(() => {
    const sync = () => setPath(readAppLocation().pathname);
    window.addEventListener("popstate", sync);
    window.addEventListener("hashchange", sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener("hashchange", sync);
    };
  }, []);
  return path;
}

export function App() {
  const path = usePathname();
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [kept, setKept] = useState(() => ({
    agents: readAppLocation().pathname === "/agents",
    apps: isAppsPath(readAppLocation().pathname),
  }));

  useEffect(() => {
    setKept((current) => ({
      agents: current.agents || path === "/agents",
      apps: current.apps || isAppsPath(path),
    }));
  }, [path]);

  useEffect(() => {
    if (path !== "/admin") return;
    const next = `/settings${readAppLocation().search}`;
    const url = isExtensionContext()
      ? `${window.location.pathname}${window.location.search}#${next}`
      : `${next}${window.location.hash}`;
    window.history.replaceState({}, "", url);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, [path]);

  useEffect(() => {
    if (path !== "/interfaces") return;
    const next = `/apps${readAppLocation().search}`;
    const url = isExtensionContext()
      ? `${window.location.pathname}${window.location.search}#${next}`
      : `${next}${window.location.hash}`;
    window.history.replaceState({}, "", url);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, [path]);

  useEffect(() => {
    let cancel = false;
    let generation = 0;
    const load = () => {
      const request = ++generation;
      fetch("/api/session")
        .then(async (response) => {
          if (cancel || request !== generation) return;
          if (!response.ok) {
            setSession(null);
            return;
          }
          const body = (await response.json()) as {
            user: User;
            admin?: boolean;
            sections?: unknown;
            editing?: unknown;
            settingsPages?: unknown;
            settingsEditing?: unknown;
            workerLoaders?: unknown;
            browserRun?: unknown;
            artifactsEnabled?: unknown;
          };
          const admin = Boolean(body.admin);
          setSession({
            user: body.user,
            admin,
            sections: readAppSections(admin, body.sections),
            editing: readAppSections(admin, body.editing),
            settingsPages: readSettingsPages(admin, body.settingsPages),
            settingsEditing: readSettingsEditing(admin, body.settingsEditing),
            workerLoaders: body.workerLoaders === true,
            browserRun: body.browserRun === true,
            artifactsEnabled: body.artifactsEnabled === true,
          });
        })
        .catch(() => {
          if (!cancel && request === generation) setSession(null);
        });
    };
    load();
    if (!isExtensionContext()) {
      return () => {
        cancel = true;
      };
    }
    const onSession = () => load();
    window.addEventListener(EXTENSION_SESSION, onSession);
    return () => {
      cancel = true;
      window.removeEventListener(EXTENSION_SESSION, onSession);
    };
  }, []);

  useEffect(() => {
    if (!isExtensionContext() || path !== "/") return;
    const id = permalinkId(readAppLocation().search, "a");
    if (!id) return;
    const next = `${window.location.pathname}${window.location.search}#/agents?a=${encodeURIComponent(id)}`;
    window.history.replaceState({}, "", next);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, [path]);

  if (isPublicAppPath(path)) return <PublicApp path={path} />;

  if (session === undefined) {
    return (
      <Center mih="100vh" className="intx-signin-page">
        <Loader />
      </Center>
    );
  }
  if (!session) return <SignIn />;
  const agentLink = !isExtensionContext() && path === "/" ? permalinkId(readAppLocation().search, "a") : null;
  if (agentLink) {
    const url = new URL(window.location.href);
    url.pathname = "/agents";
    applyPermalink(url, "a", agentLink);
    window.location.replace(`${url.pathname}${url.search}${url.hash}`);
    return (
      <Center mih="100vh">
        <Loader />
      </Center>
    );
  }

  const showAgents = path === "/agents";
  const showApps = isAppsPath(path);
  const showDashboard =
    path !== "/agents" &&
    !isAppsPath(path) &&
    path !== "/activities" &&
    path !== "/tools" &&
    path !== "/workflows" &&
    path !== "/models" &&
    path !== "/settings" &&
    path !== "/admin";

  return (
    <>
      {kept.agents && session.sections.includes("agents") ? (
        <KeptPage visible={showAgents}>
          <AgentsPage
            user={session.user}
            admin={session.admin}
            sections={session.sections}
            editing={session.editing.includes("agents")}
            active={showAgents}
            artifactsEnabled={session.artifactsEnabled}
          />
        </KeptPage>
      ) : null}
      {kept.apps && session.sections.includes("apps") ? (
        <KeptPage visible={showApps}>
          <AppsPage
            user={session.user}
            admin={session.admin}
            sections={session.sections}
            editing={session.editing.includes("apps")}
            active={showApps}
          />
        </KeptPage>
      ) : null}
      {showAgents && !session.sections.includes("agents") ? closed(session) : null}
      {showApps && !session.sections.includes("apps") ? closed(session) : null}
      {path === "/activities"
        ? gated(
            session,
            "activities",
            <ActivitiesPage user={session.user} admin={session.admin} sections={session.sections} />,
          )
        : null}
      {path === "/tools"
        ? gated(
            session,
            "tools",
            <ToolsPage
              user={session.user}
              admin={session.admin}
              sections={session.sections}
              editing={session.editing.includes("tools")}
              workerLoaders={session.workerLoaders}
              browserRun={session.browserRun}
              artifactsEnabled={session.artifactsEnabled}
            />,
          )
        : null}
      {path === "/models"
        ? gated(
            session,
            "models",
            <ModelsPage
              user={session.user}
              admin={session.admin}
              sections={session.sections}
              editing={session.editing.includes("models")}
            />,
          )
        : null}
      {path === "/workflows"
        ? gated(
            session,
            "workflows",
            <WorkflowsPage
              user={session.user}
              admin={session.admin}
              sections={session.sections}
              editing={session.editing.includes("workflows")}
            />,
          )
        : null}
      {path === "/settings"
        ? gated(
            session,
            "settings",
            <SettingsPage
              user={session.user}
              admin={session.admin}
              sections={session.sections}
              settingsPages={session.settingsPages}
              settingsEditing={session.settingsEditing}
            />,
          )
        : null}
      {showDashboard ? (
        <IntxShell user={session.user} admin={session.admin} sections={session.sections} section="dashboard">
          <Box className="intx-page intx-page--empty">
            <WelcomePage name={session.user.name} sections={session.sections} />
          </Box>
        </IntxShell>
      ) : null}
    </>
  );
}

function KeptPage({ visible, children }: { visible: boolean; children: ReactNode }) {
  return (
    <div className="intx-kept-page" hidden={!visible} inert={!visible ? true : undefined}>
      {children}
    </div>
  );
}

function closed(session: Session) {
  return (
    <IntxShell user={session.user} admin={session.admin} sections={session.sections} section="dashboard">
      <Center className="intx-page intx-page--empty">
        <Text c="dimmed">This section is not open to you.</Text>
      </Center>
    </IntxShell>
  );
}

function gated(session: Session, section: AppSection, page: ReactNode) {
  if (session.sections.includes(section)) return page;
  return closed(session);
}
