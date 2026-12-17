import {
  ActionIcon,
  AppShell,
  Avatar,
  Box,
  Burger,
  Button,
  Center,
  Checkbox,
  Group,
  Loader,
  Menu,
  NavLink,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import {
  IconActivity,
  IconAddressBook,
  IconApi,
  IconArrowsRightLeft,
  IconBrandGoogleDrive,
  IconBrandTrello,
  IconClock,
  IconCloud,
  IconCode,
  IconCpu,
  IconDatabase,
  IconFileSpreadsheet,
  IconFileText,
  IconGitBranch,
  IconMail,
  IconLayout,
  IconLogout,
  IconPlugConnected,
  IconPlus,
  IconPointFilled,
  IconRobot,
  IconRoute,
  IconSettings,
  IconShare,
  IconStarFilled,
  IconTool,
  IconUpload,
  IconUser,
  IconUsers,
  IconWebhook,
  IconWorld,
} from "@tabler/icons-react";
import { BRIDGE_PLUGIN_KEY } from "../../tools/bridge/key";
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { enabledAgentTriggers, type AgentTriggerFlags } from "../../agent-triggers";
import { useBranding } from "../theme/AccentProvider";
import { pageTitle } from "../page-title";
import { readAppLocation } from "../extension-context";
import { useExtension } from "../extension";
import { followSectionLink } from "../navigation";
import type { AppSection } from "../sections";
import type { GrantableSettingsPageId, SettingsPageId } from "../../worker/access/settings-pages";
import { MCP_PLUGIN_KEY } from "../../tools/mcp/key";
import {
  countSidebarSections,
  sidebarNavItems,
  sidebarSections,
  sidebarStatus,
  type SidebarGroupDef,
} from "./sidebar-list";
import { SidebarCreateImportRow } from "./SidebarCreateImportRow";
import { renderSidebarSections, SidebarOrderNav } from "./SidebarOrderNav";
import { MOBILE_NAV, useShellNav } from "./ShellNavProvider";

export type ShellAgent = {
  id: string;
  name: string;
  createdAt: string;
  instructions: string;
  provider: string;
  model: string;
  folder?: string;
  starred?: boolean;
  archived?: boolean;
  role?: "owner" | "member";
  running?: boolean;
  triggers: AgentTriggerFlags;
};

const TRIGGER_ICON = {
  scheduleEnabled: IconClock,
  apiEnabled: IconApi,
  webhookEnabled: IconWebhook,
  mcpEnabled: IconPlugConnected,
} as const;

function AgentTriggerMarks({ triggers }: { triggers: AgentTriggerFlags }) {
  const marks = enabledAgentTriggers(triggers);
  if (marks.length === 0) return null;
  return (
    <span className="intx-agent-triggers">
      {marks.map((mark) => {
        const Icon = TRIGGER_ICON[mark.key];
        return (
          <span key={mark.key} className="intx-agent-trigger" title={mark.label}>
            <Icon size={14} stroke={1.5} aria-hidden />
          </span>
        );
      })}
      <span className="intx-sr">{marks.map((mark) => mark.label).join(", ")}</span>
    </span>
  );
}

type ShellUser = { email: string; name: string; pictureUrl?: string };

function userInitials(label: string): string {
  const parts = label.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]!}${parts[parts.length - 1]![0]!}`.toUpperCase();
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return "?";
}

function HeaderUserMenu({ user, displayName }: { user: ShellUser; displayName: string }) {
  const profileHref = "/settings?nav=profile";
  const pictureUrl = (user.pictureUrl ?? "").trim() || null;
  const showEmail = user.email.trim() && user.email !== displayName;

  return (
    <Menu position="bottom-end" width={220} withinPortal>
      <Menu.Target>
        <UnstyledButton className="intx-header-user-btn" aria-label="Account menu">
          <Avatar src={pictureUrl} alt="" radius="xl" size={32}>
            {userInitials(displayName)}
          </Avatar>
        </UnstyledButton>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label className="intx-header-menu-name">{displayName}</Menu.Label>
        {showEmail ? (
          <Menu.Label className="intx-header-menu-email" c="dimmed">
            {user.email}
          </Menu.Label>
        ) : null}
        <Menu.Item
          component="a"
          href={profileHref}
          leftSection={<IconUser size={16} stroke={1.5} />}
          onClick={followSectionLink}
        >
          Profile
        </Menu.Item>
        <Menu.Divider />
        <Menu.Item
          component="button"
          type="submit"
          form="intx-header-logout"
          leftSection={<IconLogout size={16} stroke={1.5} />}
          color="red"
        >
          Sign out
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}

type AgentShellProps = {
  section: "agents";
  user: ShellUser;
  admin: boolean;
  sections: AppSection[];
  agents: ShellAgent[];
  loadingAgents: boolean;
  selectedAgentId: string | null;
  onSelectAgent: (id: string) => void;
  onNewAgent: () => void;
  onImport: () => void;
  editing: boolean;
  children: ReactNode;
};

type InterfaceItem = {
  id: string;
  name: string;
  createdAt: string;
  folder?: string;
  starred?: boolean;
  archived?: boolean;
  running?: boolean;
  role?: "owner" | "member";
};

type InterfaceShellProps = {
  section: "apps";
  user: ShellUser;
  admin: boolean;
  sections: AppSection[];
  apps: InterfaceItem[];
  loadingInterfaces: boolean;
  selectedAppId: string | null;
  onSelectInterface: (id: string | null) => void;
  onNewInterface: () => void;
  onImport: () => void;
  editing: boolean;
  children: ReactNode;
};

export type SettingsNavId = "profile" | "users" | "groups" | "agents" | "cost" | "promote";

type SettingsGroupItem = { id: string; name: string };

type SettingsShellProps = {
  section: "settings";
  user: ShellUser;
  admin: boolean;
  sections: AppSection[];
  settingsNav: SettingsNavId;
  onSelectSettingsNav: (id: SettingsNavId) => void;
  groups: SettingsGroupItem[];
  loadingGroups: boolean;
  selectedGroupId: string | null;
  onSelectGroup: (id: string) => void;
  onNewGroup: () => void;
  settingsPages: SettingsPageId[];
  settingsEditing: GrantableSettingsPageId[];
  children: ReactNode;
};

export type ToolListKind =
  | "code"
  | "api"
  | "pg"
  | "mcp"
  | "dropbox"
  | "drive"
  | "sheets"
  | "docs"
  | "gmail"
  | "trello"
  | "hubspot"
  | "browser"
  | "artifacts"
  | "bridge";

const TOOL_KIND_ICON = {
  code: IconCode,
  api: IconApi,
  pg: IconDatabase,
  mcp: IconPlugConnected,
  dropbox: IconCloud,
  drive: IconBrandGoogleDrive,
  sheets: IconFileSpreadsheet,
  docs: IconFileText,
  gmail: IconMail,
  trello: IconBrandTrello,
  hubspot: IconAddressBook,
  browser: IconWorld,
  artifacts: IconGitBranch,
  bridge: IconArrowsRightLeft,
} as const;

type ToolItem = {
  key: string;
  name: string;
  createdAt: string;
  folder?: string;
  starred?: boolean;
  enabled: boolean;
  running?: boolean;
  kind: ToolListKind | null;
};

const FLAT_GROUP: SidebarGroupDef<{ name: string; createdAt: string }> = {
  id: "",
  label: "",
  match: () => true,
};

const TOOL_KIND_GROUPS: {
  id: ToolListKind | "other";
  label: string;
  match: (tool: ToolItem) => boolean;
}[] = [
  { id: "code", label: "Code", match: (tool) => tool.kind === "code" },
  { id: "api", label: "APIs", match: (tool) => tool.kind === "api" },
  { id: "pg", label: "Postgres", match: (tool) => tool.kind === "pg" },
  { id: "mcp", label: "MCPs", match: (tool) => tool.kind === "mcp" },
  { id: "browser", label: "Browser", match: (tool) => tool.kind === "browser" },
  { id: "artifacts", label: "Artifacts", match: (tool) => tool.kind === "artifacts" },
  { id: "dropbox", label: "Dropbox", match: (tool) => tool.kind === "dropbox" },
  { id: "trello", label: "Trello", match: (tool) => tool.kind === "trello" },
  { id: "hubspot", label: "HubSpot", match: (tool) => tool.kind === "hubspot" },
  { id: "drive", label: "Google Drive", match: (tool) => tool.kind === "drive" },
  { id: "sheets", label: "Google Sheets", match: (tool) => tool.kind === "sheets" },
  { id: "docs", label: "Google Docs", match: (tool) => tool.kind === "docs" },
  { id: "gmail", label: "Gmail", match: (tool) => tool.kind === "gmail" },
  { id: "bridge", label: "Bridges", match: (tool) => tool.kind === "bridge" },
];

type ToolsShellProps = {
  section: "tools";
  user: ShellUser;
  admin: boolean;
  sections: AppSection[];
  tools: ToolItem[];
  loadingTools: boolean;
  selectedToolKey: string | null;
  onSelectTool: (key: string) => void;
  onNewTool: () => void;
  onNewInstance: (pluginKey: string) => void;
  editing: boolean;
  workerLoaders?: boolean;
  browserRun?: boolean;
  artifactsEnabled?: boolean;
  onImport?: () => void;
  children: ReactNode;
};

type WorkflowItem = {
  id: string;
  name: string;
  createdAt: string;
  folder?: string;
  starred?: boolean;
  archived?: boolean;
  enabled: boolean;
  triggers: AgentTriggerFlags;
};

type WorkflowsShellProps = {
  section: "workflows";
  user: ShellUser;
  admin: boolean;
  sections: AppSection[];
  workflows: WorkflowItem[];
  loadingWorkflows: boolean;
  selectedWorkflowId: string | null;
  onSelectWorkflow: (id: string) => void;
  onNewWorkflow: () => void;
  onImport: () => void;
  editing: boolean;
  children: ReactNode;
};

type ActivityAgentItem = {
  id: string;
  name: string;
  description: string;
  running: boolean;
};

type ActivityOption = { id: string; label: string };

export type ActivityKind = "agents" | "apps" | "workflows" | "tools" | "cost";

type ActivitiesShellProps = {
  section: "activities";
  user: ShellUser;
  admin: boolean;
  sections: AppSection[];
  kind: ActivityKind;
  onKind: (kind: ActivityKind) => void;
  owners: { id: string; email: string; name: string }[];
  launchers: ActivityOption[];
  ownerId: string;
  launcherId: string;
  onOwner: (id: string) => void;
  onLauncher: (id: string) => void;
  agents: ActivityAgentItem[];
  loadingAgents: boolean;
  emptyLabel: string;
  selectedAgentId: string | null;
  onSelectAgent: (id: string) => void;
  children: ReactNode;
};

type ModelProviderItem = {
  id: string;
  label: string;
  description: string;
  ready: boolean;
};

type ModelsShellProps = {
  section: "models";
  user: ShellUser;
  admin: boolean;
  sections: AppSection[];
  editing: boolean;
  providers: ModelProviderItem[];
  selectedProviderId: string | null;
  onSelectProvider: (id: string) => void;
  onNewProvider: () => void;
  onImport: () => void;
  children: ReactNode;
};

type SectionShellProps = {
  section: "dashboard";
  user: ShellUser;
  admin: boolean;
  sections: AppSection[];
  children: ReactNode;
};

type HeaderNavItem = {
  id: AppSection;
  label: string;
  href: string | null;
  icon: typeof IconRobot;
};

const HEADER_SECTIONS: HeaderNavItem[] = [
  { id: "agents", label: "Agents", href: "/agents", icon: IconRobot },
  { id: "workflows", label: "Workflows", href: "/workflows", icon: IconRoute },
  { id: "tools", label: "Tools", href: "/tools", icon: IconTool },
  { id: "models", label: "Models", href: "/models", icon: IconCpu },
  { id: "activities", label: "Activities", href: "/activities", icon: IconActivity },
  { id: "settings", label: "Settings", href: "/settings", icon: IconSettings },
];

function headerNavVisible(id: AppSection, open: readonly AppSection[]): boolean {
  return open.includes(id);
}

type ShellSection = AppSection | "dashboard";

function NavbarBody({
  sectionItems,
  section,
  account,
  onNavigate,
  gap = 4,
  children,
}: {
  sectionItems: HeaderNavItem[];
  section: ShellSection;
  account: string | null;
  onNavigate: () => void;
  gap?: number | "xs";
  children?: ReactNode;
}) {
  return (
    <Stack gap={gap} h="100%">
      {sectionItems.length > 0 ? (
        <Box component="nav" className="intx-nav-sections" aria-label="Sections" hiddenFrom="sm">
          {sectionItems.map((item) => {
            const Icon = item.icon;
            if (!item.href) {
              return (
                <NavLink
                  key={item.id}
                  className="intx-navlink"
                  label={item.label}
                  leftSection={<Icon size={18} stroke={1.5} />}
                  disabled
                />
              );
            }
            return (
              <NavLink
                key={item.id}
                className="intx-navlink"
                component="a"
                href={item.href}
                label={item.label}
                leftSection={<Icon size={18} stroke={1.5} />}
                active={section === item.id}
                onClick={(event) => {
                  if (event.currentTarget instanceof HTMLAnchorElement) {
                    followSectionLink(event as MouseEvent<HTMLAnchorElement>);
                  }
                  onNavigate();
                }}
              />
            );
          })}
        </Box>
      ) : null}
      {sectionItems.length > 0 && children ? (
        <Box hiddenFrom="sm" className="intx-nav-sections-rule" />
      ) : null}
      {children}
      {account ? (
        <Text size="xs" c="dimmed" className="intx-nav-account" hiddenFrom="sm">
          {account}
        </Text>
      ) : null}
    </Stack>
  );
}

function NameFilter({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <TextInput
      className="intx-nav-filter"
      size="xs"
      placeholder="Filter"
      aria-label="Filter by name"
      value={value}
      onChange={(event) => onChange(event.currentTarget.value)}
    />
  );
}

const SETTINGS_NAV: { id: SettingsNavId; label: string; icon: typeof IconUser }[] = [
  { id: "profile", label: "Profile", icon: IconUser },
  { id: "users", label: "Users", icon: IconAddressBook },
  { id: "groups", label: "Groups", icon: IconUsers },
  { id: "agents", label: "Agents", icon: IconRobot },
  { id: "cost", label: "Cost", icon: IconActivity },
  { id: "promote", label: "Promote", icon: IconArrowsRightLeft },
];

function settingsNavVisible(
  id: SettingsNavId,
  pages: readonly SettingsPageId[],
  admin: boolean,
): boolean {
  if (id === "profile") return true;
  if (id === "promote") return admin;
  return pages.includes(id);
}

export function IntxShell(
  props:
    | AgentShellProps
    | InterfaceShellProps
    | ToolsShellProps
    | WorkflowsShellProps
    | SettingsShellProps
    | ActivitiesShellProps
    | ModelsShellProps
    | SectionShellProps,
) {
  const { user, sections, section, children } = props;
  const { companyName, companyLogo } = useBranding();
  const extension = useExtension();
  const agentsProps = props.section === "agents" ? props : null;
  const appsProps = props.section === "apps" ? props : null;
  const toolsProps = props.section === "tools" ? props : null;
  const workflowsProps = props.section === "workflows" ? props : null;
  const settingsProps = props.section === "settings" ? props : null;
  const activitiesProps = props.section === "activities" ? props : null;
  const modelsProps = props.section === "models" ? props : null;

  useEffect(() => {
    const sectionLabel =
      section === "dashboard" ? null : (HEADER_SECTIONS.find((item) => item.id === section)?.label ?? null);
    let itemName: string | null = null;
    if (agentsProps?.selectedAgentId) {
      itemName = agentsProps.agents.find((agent) => agent.id === agentsProps.selectedAgentId)?.name ?? null;
    } else if (appsProps?.selectedAppId) {
      itemName = appsProps.apps.find((app) => app.id === appsProps.selectedAppId)?.name ?? null;
    } else if (toolsProps?.selectedToolKey) {
      itemName = toolsProps.tools.find((tool) => tool.key === toolsProps.selectedToolKey)?.name ?? null;
    } else if (workflowsProps?.selectedWorkflowId) {
      itemName = workflowsProps.workflows.find((workflow) => workflow.id === workflowsProps.selectedWorkflowId)?.name ?? null;
    } else if (activitiesProps?.selectedAgentId) {
      itemName =
        activitiesProps.agents.find((agent) => agent.id === activitiesProps.selectedAgentId)?.name ?? null;
    } else if (modelsProps?.selectedProviderId) {
      itemName = modelsProps.providers.find((provider) => provider.id === modelsProps.selectedProviderId)?.label ?? null;
    } else if (settingsProps) {
      if (settingsProps.selectedGroupId) {
        itemName =
          settingsProps.groups.find((group) => group.id === settingsProps.selectedGroupId)?.name ?? null;
      } else {
        itemName = SETTINGS_NAV.find((item) => item.id === settingsProps.settingsNav)?.label ?? null;
      }
    }
    document.title = pageTitle(companyName, sectionLabel, itemName);
  }, [companyName, section, agentsProps, appsProps, toolsProps, workflowsProps, settingsProps, activitiesProps, modelsProps]);
  const showNav =
    agentsProps !== null ||
    appsProps !== null ||
    toolsProps !== null ||
    workflowsProps !== null ||
    settingsProps !== null ||
    activitiesProps !== null ||
    modelsProps !== null;
  const displayName = user.name?.trim() || user.email;
  const isMobile = useMediaQuery(MOBILE_NAV, false, { getInitialValueInEffect: false });
  const { mobileOpened, desktopOpened, toggleNav, closeMobile } = useShellNav();
  const navOpened = showNav
    ? isMobile
      ? mobileOpened
      : desktopOpened
    : isMobile
      ? mobileOpened
      : false;
  const sectionItems = HEADER_SECTIONS.filter((item) => headerNavVisible(item.id, sections));
  const accountLine = null;

  function closeNavIfMobile() {
    closeMobile();
  }
  const [nameQuery, setNameQuery] = useState("");
  const [showArchivedWorkflows, setShowArchivedWorkflows] = useState(false);
  const workflowNavItems = workflowsProps
    ? sidebarNavItems(workflowsProps.workflows, showArchivedWorkflows)
    : [];
  const workflowSections = workflowsProps ? sidebarSections(workflowNavItems, nameQuery, [FLAT_GROUP]) : null;
  const workflowShown = workflowSections ? countSidebarSections(workflowSections) : 0;
  const workflowNote = workflowsProps
    ? sidebarStatus(
        workflowsProps.loadingWorkflows,
        workflowNavItems.length,
        workflowShown,
        workflowsProps.editing ? "No workflows yet. Create one to stitch tools." : "No workflows yet.",
      )
    : null;

  return (
    <AppShell
      header={{ height: 56 }}
      navbar={
        showNav
          ? {
              width: 260,
              breakpoint: "sm",
              collapsed: { mobile: !mobileOpened, desktop: !desktopOpened },
            }
          : sectionItems.length > 0
            ? {
                width: 260,
                breakpoint: "sm",
                collapsed: { mobile: !mobileOpened, desktop: true },
              }
            : { width: 0, breakpoint: "sm", collapsed: { mobile: true, desktop: true } }
      }
      padding={0}
    >
      <AppShell.Header className="intx-header">
        <Group h="100%" px={{ base: "sm", sm: "lg" }} justify="space-between" wrap="nowrap" gap="sm">
          <Group gap="sm" wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
            {showNav || sectionItems.length > 0 ? (
              <Burger
                className={showNav ? undefined : "intx-header-burger--mobile"}
                hiddenFrom={showNav ? undefined : "sm"}
                opened={navOpened}
                onClick={toggleNav}
                aria-label={navOpened ? "Close menu" : "Open menu"}
                size="sm"
              />
            ) : null}
            <a className="intx-brand" href="/" onClick={followSectionLink}>
              {companyLogo ? (
                <img className="intx-brand-logo" src={companyLogo} alt={companyName} />
              ) : (
                companyName
              )}
            </a>
            {sectionItems.length > 0 ? (
              <Box component="nav" className="intx-header-nav" aria-label="Sections" visibleFrom="sm">
                {sectionItems.map((item) =>
                  item.href ? (
                    <a
                      key={item.id}
                      className={`intx-header-link${section === item.id ? " intx-header-link--active" : ""}`}
                      href={item.href}
                      aria-current={section === item.id ? "page" : undefined}
                      onClick={followSectionLink}
                    >
                      {item.label}
                    </a>
                  ) : (
                    <span key={item.id} className="intx-header-link intx-header-link--placeholder" aria-disabled="true">
                      {item.label}
                    </span>
                  ),
                )}
              </Box>
            ) : null}
          </Group>
          {extension.active ? (
            <Button
              variant="subtle"
              color="gray"
              size="compact-sm"
              onClick={() => {
                const loc = readAppLocation();
                extension.open(`${loc.pathname}${loc.search}`);
              }}
            >
              Open
            </Button>
          ) : (
            <Group gap="xs" wrap="nowrap" className="intx-header-actions">
              <HeaderUserMenu user={user} displayName={displayName} />
              <form method="post" action="/auth/logout" id="intx-header-logout" hidden aria-hidden="true" />
            </Group>
          )}
        </Group>
      </AppShell.Header>

      {agentsProps ? (
      <AppShell.Navbar className="intx-navbar" p={8}>
        <NavbarBody
          sectionItems={sectionItems}
          section={section}
          account={accountLine}
          onNavigate={closeNavIfMobile}
        >
          {agentsProps.editing ? (
            <SidebarCreateImportRow
              newLabel="New agent"
              onNew={() => {
                closeNavIfMobile();
                agentsProps.onNewAgent();
              }}
              onImport={() => {
                closeNavIfMobile();
                agentsProps.onImport();
              }}
            />
          ) : null}
          <SidebarOrderNav
            section="agents"
            items={agentsProps.agents}
            idOf={(agent) => agent.id}
            fallback={[FLAT_GROUP]}
            loading={agentsProps.loadingAgents}
            empty={agentsProps.editing ? "No agents yet. Create one to start chatting." : "No agents yet."}
            groupIcon={() => <IconRobot size={18} stroke={1.5} />}
            renderItem={(agent) => (
                    <NavLink
                      key={agent.id}
                      className="intx-navlink"
                      label={agent.name}
                      aria-busy={agent.running || undefined}
                      leftSection={
                        agent.running ? (
                          <Loader size={18} aria-label={`${agent.name} is running`} />
                        ) : agent.starred ? (
                          <IconStarFilled size={18} stroke={1.5} />
                        ) : (
                          <IconRobot size={18} stroke={1.5} />
                        )
                      }
                      rightSection={
                        agent.role === "member" || enabledAgentTriggers(agent.triggers).length > 0 ? (
                          <span className="intx-agent-triggers">
                            {agent.role === "member" ? (
                              <span className="intx-nav-mark" title="Shared">
                                <IconShare size={14} stroke={1.5} aria-hidden />
                                <span className="intx-sr">Shared</span>
                              </span>
                            ) : null}
                            <AgentTriggerMarks triggers={agent.triggers} />
                          </span>
                        ) : undefined
                      }
                      active={agent.id === agentsProps.selectedAgentId}
                      onClick={() => {
                        closeNavIfMobile();
                        agentsProps.onSelectAgent(agent.id);
                      }}
                    />
                  )}
          />
        </NavbarBody>
      </AppShell.Navbar>
      ) : null}

      {appsProps ? (
        <AppShell.Navbar className="intx-navbar" p={8}>
          <NavbarBody
            sectionItems={sectionItems}
            section={section}
            account={accountLine}
            onNavigate={closeNavIfMobile}
          >
            {appsProps.editing ? (
              <SidebarCreateImportRow
                newLabel="New app"
                onNew={() => {
                  closeNavIfMobile();
                  appsProps.onNewInterface();
                }}
                onImport={() => {
                  closeNavIfMobile();
                  appsProps.onImport();
                }}
              />
            ) : null}
            <SidebarOrderNav
              section="apps"
              items={appsProps.apps}
              idOf={(item) => item.id}
              fallback={[FLAT_GROUP]}
              loading={appsProps.loadingInterfaces}
              empty={appsProps.editing ? "No apps yet. Create one to start." : "No apps yet."}
              groupIcon={() => <IconLayout size={18} stroke={1.5} />}
              renderItem={(item) => (
                      <NavLink
                        key={item.id}
                        className="intx-navlink"
                        label={item.name}
                        aria-busy={item.running || undefined}
                        leftSection={
                          item.running ? (
                            <Loader size={18} aria-label={`${item.name} is running`} />
                          ) : item.starred ? (
                            <IconStarFilled size={18} stroke={1.5} />
                          ) : (
                            <IconLayout size={18} stroke={1.5} />
                          )
                        }
                        rightSection={
                          item.role === "member" ? (
                            <span className="intx-nav-mark" title="Shared">
                              <IconShare size={14} stroke={1.5} aria-hidden />
                              <span className="intx-sr">Shared</span>
                            </span>
                          ) : undefined
                        }
                        active={item.id === appsProps.selectedAppId}
                        onClick={() => {
                          closeNavIfMobile();
                          appsProps.onSelectInterface(item.id);
                        }}
                      />
                    )}
            />
          </NavbarBody>
        </AppShell.Navbar>
      ) : null}

      {toolsProps ? (
        <AppShell.Navbar className="intx-navbar" p={8}>
          <NavbarBody
            sectionItems={sectionItems}
            section={section}
            account={accountLine}
            onNavigate={closeNavIfMobile}
          >
            {toolsProps.editing ? (
              <Group className="intx-nav-create-row" gap={4} wrap="nowrap" grow>
                <Box style={{ flex: 1, minWidth: 0 }}>
                <Menu position="bottom-start" width={260}>
                  <Menu.Target>
                    <NavLink className="intx-navlink" label="New tool" leftSection={<IconPlus size={18} stroke={1.5} />} />
                  </Menu.Target>
                  <Menu.Dropdown>
                  {toolsProps.workerLoaders !== false ? (
                    <Menu.Item
                      leftSection={<IconCode size={16} stroke={1.5} />}
                      onClick={() => {
                        closeNavIfMobile();
                        toolsProps.onNewTool();
                      }}
                    >
                      Code
                    </Menu.Item>
                  ) : null}
                  <Menu.Item
                    leftSection={<IconApi size={16} stroke={1.5} />}
                    onClick={() => {
                      closeNavIfMobile();
                      toolsProps.onNewInstance("http_request");
                    }}
                  >
                    API Request
                  </Menu.Item>
                  {toolsProps.browserRun ? (
                    <Menu.Item
                      leftSection={<IconWorld size={16} stroke={1.5} />}
                      onClick={() => {
                        closeNavIfMobile();
                        toolsProps.onNewInstance("browser");
                      }}
                    >
                      Browser
                    </Menu.Item>
                  ) : null}
                  {toolsProps.artifactsEnabled ? (
                    <Menu.Item
                      leftSection={<IconGitBranch size={16} stroke={1.5} />}
                      onClick={() => {
                        closeNavIfMobile();
                        toolsProps.onNewInstance("artifacts");
                      }}
                    >
                      Artifacts
                    </Menu.Item>
                  ) : null}
                  <Menu.Item
                    leftSection={<IconDatabase size={16} stroke={1.5} />}
                    onClick={() => {
                      closeNavIfMobile();
                      toolsProps.onNewInstance("postgres");
                    }}
                  >
                    PostGres Connection
                  </Menu.Item>
                  <Menu.Item
                    leftSection={<IconPlugConnected size={16} stroke={1.5} />}
                    onClick={() => {
                      closeNavIfMobile();
                      toolsProps.onNewInstance(MCP_PLUGIN_KEY);
                    }}
                  >
                    MCP Connection
                  </Menu.Item>
                  <Menu.Item
                    leftSection={<IconCloud size={16} stroke={1.5} />}
                    onClick={() => {
                      closeNavIfMobile();
                      toolsProps.onNewInstance("dropbox");
                    }}
                  >
                    DropBox Connection
                  </Menu.Item>
                  <Menu.Item
                    leftSection={<IconBrandTrello size={16} stroke={1.5} />}
                    onClick={() => {
                      closeNavIfMobile();
                      toolsProps.onNewInstance("trello");
                    }}
                  >
                    Trello Connection
                  </Menu.Item>
                  <Menu.Item
                    leftSection={<IconAddressBook size={16} stroke={1.5} />}
                    onClick={() => {
                      closeNavIfMobile();
                      toolsProps.onNewInstance("hubspot");
                    }}
                  >
                    HubSpot Connection
                  </Menu.Item>
                  <Menu.Item
                    leftSection={<IconBrandGoogleDrive size={16} stroke={1.5} />}
                    onClick={() => {
                      closeNavIfMobile();
                      toolsProps.onNewInstance("drive");
                    }}
                  >
                    Google Drive Connection
                  </Menu.Item>
                  <Menu.Item
                    leftSection={<IconFileSpreadsheet size={16} stroke={1.5} />}
                    onClick={() => {
                      closeNavIfMobile();
                      toolsProps.onNewInstance("sheets");
                    }}
                  >
                    Google Sheets Connection
                  </Menu.Item>
                  <Menu.Item
                    leftSection={<IconFileText size={16} stroke={1.5} />}
                    onClick={() => {
                      closeNavIfMobile();
                      toolsProps.onNewInstance("docs");
                    }}
                  >
                    Google Docs Connection
                  </Menu.Item>
                  <Menu.Item
                    leftSection={<IconMail size={16} stroke={1.5} />}
                    onClick={() => {
                      closeNavIfMobile();
                      toolsProps.onNewInstance("gmail");
                    }}
                  >
                    Gmail Connection
                  </Menu.Item>
                  <Menu.Item
                    leftSection={<IconArrowsRightLeft size={16} stroke={1.5} />}
                    onClick={() => {
                      closeNavIfMobile();
                      toolsProps.onNewInstance(BRIDGE_PLUGIN_KEY);
                    }}
                  >
                    INTx Bridge
                  </Menu.Item>
                  </Menu.Dropdown>
                </Menu>
                </Box>
                {toolsProps.onImport ? (
                  <NavLink
                    className="intx-navlink"
                    label="Import"
                    leftSection={<IconUpload size={18} stroke={1.5} />}
                    onClick={() => {
                      closeNavIfMobile();
                      toolsProps.onImport?.();
                    }}
                  />
                ) : null}
              </Group>
            ) : null}
            <SidebarOrderNav
              section="tools"
              items={toolsProps.tools}
              idOf={(tool) => tool.key}
              fallback={TOOL_KIND_GROUPS}
              loading={toolsProps.loadingTools}
              empty="No tools yet."
              groupIcon={(group) => {
                const GroupIcon = group.id in TOOL_KIND_ICON ? TOOL_KIND_ICON[group.id as ToolListKind] : IconTool;
                return <GroupIcon size={18} stroke={1.5} />;
              }}
              renderItem={(tool) => {
                      const ToolIcon = tool.kind ? TOOL_KIND_ICON[tool.kind] : IconTool;
                      const status = tool.enabled ? "Enabled" : "Off";
                      return (
                        <NavLink
                          key={tool.key}
                          className="intx-navlink"
                          label={tool.name}
                          aria-busy={tool.running || undefined}
                          leftSection={
                            tool.running ? (
                              <Loader size={18} aria-label={`${tool.name} is running`} />
                            ) : tool.starred ? (
                              <IconStarFilled size={18} stroke={1.5} />
                            ) : (
                              <ToolIcon size={18} stroke={1.5} />
                            )
                          }
                          rightSection={
                            <span
                              className={tool.enabled ? "intx-nav-dot intx-nav-dot--on" : "intx-nav-dot"}
                              title={status}
                            >
                              <IconPointFilled size={12} aria-hidden />
                              <span className="intx-sr">{status}</span>
                            </span>
                          }
                          active={tool.key === toolsProps.selectedToolKey}
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            closeNavIfMobile();
                            toolsProps.onSelectTool(tool.key);
                          }}
                        />
                      );
                    }}
            />
          </NavbarBody>
        </AppShell.Navbar>
      ) : null}

      {workflowsProps ? (
        <AppShell.Navbar className="intx-navbar" p={8}>
          <NavbarBody sectionItems={sectionItems} section={section} account={accountLine} onNavigate={closeNavIfMobile}>
            {workflowsProps.editing ? (
              <SidebarCreateImportRow
                newLabel="New workflow"
                onNew={() => {
                  closeNavIfMobile();
                  workflowsProps.onNewWorkflow();
                }}
                onImport={() => {
                  closeNavIfMobile();
                  workflowsProps.onImport();
                }}
              />
            ) : null}
            <NameFilter value={nameQuery} onChange={setNameQuery} />
            {workflowsProps.workflows.some((workflow) => workflow.archived === true) ? (
              <Checkbox
                className="intx-nav-archived"
                size="xs"
                label="Show archived"
                checked={showArchivedWorkflows}
                onChange={(event) => setShowArchivedWorkflows(event.currentTarget.checked)}
                px="sm"
                pb={4}
              />
            ) : null}
            <ScrollArea flex={1} type="auto" offsetScrollbars>
              {workflowsProps.loadingWorkflows ? (
                <Center py="md">
                  <Loader size="sm" />
                </Center>
              ) : null}
              {workflowNote ? (
                <Text c="dimmed" size="sm" px="sm">
                  {workflowNote}
                </Text>
              ) : null}
              {workflowSections
                ? renderSidebarSections(
                    workflowSections,
                    (workflow) => (
                    <NavLink
                      key={workflow.id}
                      className="intx-navlink"
                      label={workflow.name}
                      leftSection={
                        workflow.starred ? <IconStarFilled size={18} stroke={1.5} /> : <IconRoute size={18} stroke={1.5} />
                      }
                      rightSection={
                        enabledAgentTriggers(workflow.triggers).length > 0 ? (
                          <AgentTriggerMarks triggers={workflow.triggers} />
                        ) : undefined
                      }
                      active={workflow.id === workflowsProps.selectedWorkflowId}
                      onClick={() => {
                        closeNavIfMobile();
                        workflowsProps.onSelectWorkflow(workflow.id);
                      }}
                    />
                    ),
                    () => <IconRoute size={18} stroke={1.5} />,
                  )
                : null}
            </ScrollArea>
          </NavbarBody>
        </AppShell.Navbar>
      ) : null}

      {activitiesProps ? (
        <AppShell.Navbar className="intx-navbar" p={8}>
          <NavbarBody
            sectionItems={sectionItems}
            section={section}
            account={accountLine}
            onNavigate={closeNavIfMobile}
            gap="xs"
          >
            <SegmentedControl
              fullWidth
              size="xs"
              value={activitiesProps.kind}
              data={[
                { label: "Agents", value: "agents" },
                { label: "Apps", value: "apps" },
                { label: "Workflows", value: "workflows" },
                { label: "Tools", value: "tools" },
                { label: "Cost", value: "cost" },
              ]}
              onChange={(value) => activitiesProps.onKind(value as ActivityKind)}
            />
            {activitiesProps.admin && activitiesProps.kind !== "tools" && activitiesProps.kind !== "cost" ? (
              <Select
                label="Owner"
                size="xs"
                data={[
                  { value: "all", label: "All owners" },
                  ...activitiesProps.owners.map((owner) => ({ value: owner.id, label: owner.email })),
                ]}
                value={activitiesProps.ownerId}
                allowDeselect={false}
                searchable={activitiesProps.owners.length > 8}
                nothingFoundMessage="No owners"
                comboboxProps={{ withinPortal: true }}
                onChange={(value) => {
                  if (value) activitiesProps.onOwner(value);
                }}
              />
            ) : null}
            {activitiesProps.kind === "agents" ? (
            <Select
              label="Launcher"
              size="xs"
              data={[
                { value: "all", label: "All launchers" },
                ...activitiesProps.launchers.map((launcher) => ({ value: launcher.id, label: launcher.label })),
              ]}
              value={activitiesProps.launcherId}
              allowDeselect={false}
              searchable={activitiesProps.launchers.length > 8}
              nothingFoundMessage="No launchers"
              comboboxProps={{ withinPortal: true }}
              onChange={(value) => {
                if (value) activitiesProps.onLauncher(value);
              }}
            />
            ) : null}
            <ScrollArea flex={1} mih={0} type="auto" offsetScrollbars>
              {activitiesProps.loadingAgents ? (
                <Center py="md">
                  <Loader size="sm" />
                </Center>
              ) : null}
              {!activitiesProps.loadingAgents && activitiesProps.agents.length === 0 ? (
                <Text c="dimmed" size="sm" px="sm">
                  {activitiesProps.emptyLabel}
                </Text>
              ) : null}
              {activitiesProps.agents.map((agent) => (
                <NavLink
                  key={agent.id}
                  className="intx-navlink"
                  label={agent.name}
                  description={agent.description}
                  aria-busy={agent.running || undefined}
                  leftSection={
                    agent.running ? (
                      <Loader size={18} aria-label={`${agent.name} is running`} />
                    ) : (
                      <IconActivity size={18} stroke={1.5} />
                    )
                  }
                  active={agent.id === activitiesProps.selectedAgentId}
                  onClick={() => {
                    closeNavIfMobile();
                    activitiesProps.onSelectAgent(agent.id);
                  }}
                />
              ))}
            </ScrollArea>
          </NavbarBody>
        </AppShell.Navbar>
      ) : null}

      {modelsProps ? (
        <AppShell.Navbar className="intx-navbar" p={8}>
          <NavbarBody sectionItems={sectionItems} section={section} account={accountLine} onNavigate={closeNavIfMobile}>
            {modelsProps.editing ? (
              <SidebarCreateImportRow
                newLabel="New provider"
                onNew={() => {
                  closeNavIfMobile();
                  modelsProps.onNewProvider();
                }}
                onImport={() => {
                  closeNavIfMobile();
                  modelsProps.onImport();
                }}
              />
            ) : null}
            <ScrollArea flex={1} type="auto" offsetScrollbars>
              {modelsProps.providers.map((provider) => (
                <NavLink
                  key={provider.id}
                  className="intx-navlink"
                  label={provider.label}
                  description={provider.description}
                  leftSection={<IconCpu size={18} stroke={1.5} />}
                  rightSection={
                    <span
                      className={provider.ready ? "intx-nav-dot intx-nav-dot--on" : "intx-nav-dot"}
                      title={provider.ready ? "Ready" : "API key is not set"}
                    >
                      <IconPointFilled size={12} aria-hidden />
                      <span className="intx-sr">{provider.ready ? "Ready" : "API key is not set"}</span>
                    </span>
                  }
                  active={provider.id === modelsProps.selectedProviderId}
                  onClick={() => {
                    closeNavIfMobile();
                    modelsProps.onSelectProvider(provider.id);
                  }}
                />
              ))}
            </ScrollArea>
          </NavbarBody>
        </AppShell.Navbar>
      ) : null}

      {settingsProps ? (
        <AppShell.Navbar className="intx-navbar" p={8}>
          <NavbarBody
            sectionItems={sectionItems}
            section={section}
            account={accountLine}
            onNavigate={closeNavIfMobile}
          >
            <ScrollArea flex={1} type="auto" offsetScrollbars>
              {SETTINGS_NAV.filter((item) =>
                settingsNavVisible(item.id, settingsProps.settingsPages, settingsProps.admin),
              ).map((item) => {
                const Icon = item.icon;
                if (item.id !== "groups") {
                  return (
                    <NavLink
                      key={item.id}
                      className="intx-navlink"
                      label={item.label}
                      leftSection={<Icon size={18} stroke={1.5} />}
                      active={settingsProps.settingsNav === item.id}
                      onClick={() => {
                        closeNavIfMobile();
                        settingsProps.onSelectSettingsNav(item.id);
                      }}
                    />
                  );
                }
                return (
                  <NavLink
                    key={item.id}
                    className="intx-navlink"
                    label={item.label}
                    leftSection={<Icon size={18} stroke={1.5} />}
                    active={settingsProps.settingsNav === "groups" && settingsProps.selectedGroupId === null}
                    opened={settingsProps.settingsNav === "groups"}
                    onClick={() => {
                      closeNavIfMobile();
                      settingsProps.onSelectSettingsNav("groups");
                    }}
                  >
                    {settingsProps.settingsEditing.includes("groups") ? (
                    <NavLink
                      className="intx-navlink"
                      label="New group"
                      leftSection={<IconPlus size={18} stroke={1.5} />}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        closeNavIfMobile();
                        settingsProps.onNewGroup();
                      }}
                    />
                    ) : null}
                    {settingsProps.loadingGroups ? (
                      <Center py="xs">
                        <Loader size="sm" />
                      </Center>
                    ) : null}
                    {!settingsProps.loadingGroups && settingsProps.groups.length === 0 ? (
                      <Text c="dimmed" size="sm" px="sm" py="xs">
                        No groups yet.
                      </Text>
                    ) : null}
                    {settingsProps.groups.map((group) => (
                      <NavLink
                        key={group.id}
                        className="intx-navlink"
                        label={group.name}
                        leftSection={<IconUsers size={18} stroke={1.5} />}
                        active={
                          settingsProps.settingsNav === "groups" && group.id === settingsProps.selectedGroupId
                        }
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          closeNavIfMobile();
                          settingsProps.onSelectGroup(group.id);
                        }}
                      />
                    ))}
                  </NavLink>
                );
              })}
            </ScrollArea>
          </NavbarBody>
        </AppShell.Navbar>
      ) : null}

      {!showNav && sectionItems.length > 0 ? (
        <AppShell.Navbar className="intx-navbar" p={8}>
          <NavbarBody
            sectionItems={sectionItems}
            section={section}
            account={accountLine}
            onNavigate={closeNavIfMobile}
          />
        </AppShell.Navbar>
      ) : null}

      <AppShell.Main className="intx-main">{children}</AppShell.Main>
    </AppShell>
  );
}
