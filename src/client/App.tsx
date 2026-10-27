import { Box, Center, Loader, Text } from "@mantine/core";
import { useEffect, useState, type ReactNode } from "react";
import { ActivitiesPage } from "./activities/ActivitiesPage";
import { AgentsPage } from "./agents/AgentsPage";
import { InvitePage } from "./invite/InvitePage";
import { InterfacesPage } from "./interfaces/InterfacesPage";
import { EXTENSION_SESSION, isExtensionContext, readAppLocation } from "./extension-context";
import { applyPermalink, permalinkId } from "./permalink";
import { readAppSections, type AppSection } from "./sections";
import { SettingsPage } from "./settings/SettingsPage";
import { IntxShell } from "./shell/IntxShell";
import { WelcomePage } from "./shell/WelcomePage";
import { SignIn } from "./SignIn";
import { SkillsPage } from "./skills/SkillsPage";
import { TablesPage } from "./tables/TablesPage";
import { ToolsPage } from "./tools/ToolsPage";

type User = { id: string; email: string; name: string };
type Session = { user: User; admin: boolean; sections: AppSection[]; editing: AppSection[] };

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
    interfaces: isAppsPath(readAppLocation().pathname),
  }));

  useEffect(() => {
    setKept((current) => ({
      agents: current.agents || path === "/agents",
      interfaces: current.interfaces || isAppsPath(path),
    }));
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
          };
          const admin = Boolean(body.admin);
          setSession({
            user: body.user,
            admin,
            sections: readAppSections(admin, body.sections),
            editing: readAppSections(admin, body.editing),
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

  if (session === undefined) {
    return (
      <Center mih="100vh" className="intx-signin-page">
        <Loader />
      </Center>
    );
  }
  if (path === "/invite") return <InvitePage user={session?.user ?? null} />;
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
  const showInterfaces = isAppsPath(path);
  const showDashboard =
    path !== "/agents" &&
    !isAppsPath(path) &&
    path !== "/activities" &&
    path !== "/skills" &&
    path !== "/tools" &&
    path !== "/tables" &&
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
          />
        </KeptPage>
      ) : null}
      {kept.interfaces && session.sections.includes("interfaces") ? (
        <KeptPage visible={showInterfaces}>
          <InterfacesPage
            user={session.user}
            admin={session.admin}
            sections={session.sections}
            editing={session.editing.includes("interfaces")}
            active={showInterfaces}
          />
        </KeptPage>
      ) : null}
      {showAgents && !session.sections.includes("agents") ? closed(session) : null}
      {showInterfaces && !session.sections.includes("interfaces") ? closed(session) : null}
      {path === "/activities"
        ? gated(
            session,
            "activities",
            <ActivitiesPage user={session.user} admin={session.admin} sections={session.sections} />,
          )
        : null}
      {path === "/skills"
        ? gated(
            session,
            "skills",
            <SkillsPage
              user={session.user}
              admin={session.admin}
              sections={session.sections}
              editing={session.editing.includes("skills")}
            />,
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
            />,
          )
        : null}
      {path === "/tables"
        ? gated(
            session,
            "tables",
            <TablesPage
              user={session.user}
              admin={session.admin}
              sections={session.sections}
              editing={session.editing.includes("tables")}
            />,
          )
        : null}
      {path === "/admin"
        ? gated(
            session,
            "settings",
            <SettingsPage
              user={session.user}
              admin={session.admin}
              sections={session.sections}
              editing={session.editing.includes("settings")}
            />,
          )
        : null}
      {showDashboard ? (
        <IntxShell user={session.user} admin={session.admin} sections={session.sections} section="dashboard">
          <Box className="intx-page intx-page--empty">
            <WelcomePage name={session.user.name} />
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
