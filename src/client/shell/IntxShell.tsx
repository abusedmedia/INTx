import {
  ActionIcon,
  AppShell,
  Burger,
  Button,
  Center,
  Group,
  Loader,
  Menu,
  Modal,
  NavLink,
  ScrollArea,
  Select,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { useDisclosure, useMediaQuery } from "@mantine/hooks";
import {
  IconActivity,
  IconApi,
  IconBook,
  IconBrandGoogleDrive,
  IconBrandTrello,
  IconCloud,
  IconCode,
  IconCpu,
  IconDatabase,
  IconFile,
  IconLayout,
  IconLogout,
  IconMail,
  IconPalette,
  IconPlugConnected,
  IconPlus,
  IconTable,
  IconTool,
  IconTrash,
  IconUpload,
  IconUser,
  IconUsers,
} from "@tabler/icons-react";
import { useState, type MouseEvent, type ReactNode } from "react";
import { readAppLocation } from "../extension-context";
import { useExtension } from "../extension";
import { followSectionLink } from "../navigation";
import type { AppSection } from "../sections";
import { MCP_PLUGIN_KEY } from "../../tools/mcp/key";
import { sidebarItems, sidebarStatus } from "./sidebar-list";

export type ShellAgent = {
  id: string;
  name: string;
  createdAt: string;
  instructions: string;
  provider: string;
  model: string;
  role?: "owner" | "member";
  running?: boolean;
};

type ShellUser = { email: string; name: string };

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
  editing: boolean;
  children: ReactNode;
};

type InterfaceItem = {
  id: string;
  name: string;
  createdAt: string;
  running?: boolean;
  kind?: "code" | "record";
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
  editing: boolean;
  children: ReactNode;
};

export type SettingsNavId = "theme" | "groups" | "invitations" | "users" | "model";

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
  onDeleteGroup: (id: string, event: MouseEvent) => void;
  editing: boolean;
  children: ReactNode;
};

export type ToolListKind = "code" | "api" | "pg" | "mcp" | "dropbox" | "drive" | "trello";

const TOOL_KIND_ICON = {
  code: IconCode,
  api: IconApi,
  pg: IconDatabase,
  mcp: IconPlugConnected,
  dropbox: IconCloud,
  drive: IconBrandGoogleDrive,
  trello: IconBrandTrello,
} as const;

type ToolItem = {
  key: string;
  name: string;
  createdAt: string;
  enabled: boolean;
  running?: boolean;
  kind: ToolListKind | null;
};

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
  children: ReactNode;
};

type TableItem = {
  id: string;
  kind: "app" | "agent";
  name: string;
  createdAt: string;
  ownerEmail: string;
  scope?: "app" | "user" | "";
};

export function tableRecordNote(record: { kind: string; ownerEmail: string; scope?: string }): string {
  if (record.kind === "agent") return `Agent · ${record.ownerEmail}`;
  if (record.scope === "user") return record.ownerEmail ? `User · ${record.ownerEmail}` : "User";
  return record.ownerEmail ? `App · ${record.ownerEmail}` : "App · Built in";
}

type SkillItem = {
  id: string;
  name: string;
  createdAt: string;
  description: string;
  role: "owner" | "member";
  ownerEmail: string;
};

function skillListNote(skill: SkillItem): string | undefined {
  if (skill.role !== "member") return skill.description || undefined;
  const note = ["Shared"];
  if (skill.ownerEmail) note.push(skill.ownerEmail);
  if (skill.description) note.push(skill.description);
  return note.join(" · ");
}

type SkillsShellProps = {
  section: "skills";
  user: ShellUser;
  admin: boolean;
  sections: AppSection[];
  skills: SkillItem[];
  loadingSkills: boolean;
  selectedSkillId: string | null;
  onSelectSkill: (id: string) => void;
  onNewSkill: () => void;
  onImportSkill: () => void;
  editing: boolean;
  children: ReactNode;
};

type TablesShellProps = {
  section: "tables";
  user: ShellUser;
  admin: boolean;
  sections: AppSection[];
  records: TableItem[];
  loadingRecords: boolean;
  selectedAppId: string | null;
  onSelectRecord: (recordKey: string) => void;
  onDeleteRecord: (kind: "app" | "agent", id: string) => void | Promise<void>;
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

type ActivitiesShellProps = {
  section: "activities";
  user: ShellUser;
  admin: boolean;
  sections: AppSection[];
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

type SectionShellProps = {
  section: "dashboard";
  user: ShellUser;
  admin: boolean;
  sections: AppSection[];
  children: ReactNode;
};

const HEADER_SECTIONS: { id: AppSection; label: string; href: string }[] = [
  { id: "apps", label: "Apps", href: "/apps" },
  { id: "agents", label: "Agents", href: "/agents" },
  { id: "skills", label: "Skills", href: "/skills" },
  { id: "tools", label: "Tools", href: "/tools" },
  { id: "tables", label: "Tables", href: "/tables" },
  { id: "activities", label: "Activities", href: "/activities" },
  { id: "settings", label: "Settings", href: "/admin" },
];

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

const SETTINGS_NAV: { id: SettingsNavId; label: string; icon: typeof IconPalette }[] = [
  { id: "theme", label: "Theme", icon: IconPalette },
  { id: "groups", label: "Groups", icon: IconUsers },
  { id: "invitations", label: "Invitations", icon: IconMail },
  { id: "users", label: "Users", icon: IconUser },
  { id: "model", label: "Model", icon: IconCpu },
];

export function IntxShell(
  props:
    | AgentShellProps
    | InterfaceShellProps
    | ToolsShellProps
    | SkillsShellProps
    | TablesShellProps
    | SettingsShellProps
    | ActivitiesShellProps
    | SectionShellProps,
) {
  const { user, sections, section, children } = props;
  const extension = useExtension();
  const agentsProps = props.section === "agents" ? props : null;
  const appsProps = props.section === "apps" ? props : null;
  const toolsProps = props.section === "tools" ? props : null;
  const skillsProps = props.section === "skills" ? props : null;
  const tablesProps = props.section === "tables" ? props : null;
  const settingsProps = props.section === "settings" ? props : null;
  const activitiesProps = props.section === "activities" ? props : null;
  const showNav =
    agentsProps !== null ||
    appsProps !== null ||
    toolsProps !== null ||
    skillsProps !== null ||
    tablesProps !== null ||
    settingsProps !== null ||
    activitiesProps !== null;
  const displayName = user.name?.trim() || user.email;
  const isMobile = useMediaQuery("(max-width: 48em)") ?? false;
  const [mobileOpened, { toggle: toggleMobile, close: closeMobile }] = useDisclosure(false);
  const [desktopOpened, { toggle: toggleDesktop }] = useDisclosure(true);
  const navOpened = isMobile ? mobileOpened : desktopOpened;

  function toggleNav() {
    if (isMobile) toggleMobile();
    else toggleDesktop();
  }

  function closeNavIfMobile() {
    if (isMobile) closeMobile();
  }
  const [pendingDelete, setPendingDelete] = useState<{
    id: string;
    name: string;
    recordKind: "app" | "agent";
  } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [nameQuery, setNameQuery] = useState("");
  const agentItems = agentsProps ? sidebarItems(agentsProps.agents, nameQuery) : [];
  const interfaceItems = appsProps ? sidebarItems(appsProps.apps, nameQuery) : [];
  const toolItems = toolsProps ? sidebarItems(toolsProps.tools, nameQuery) : [];
  const skillItems = skillsProps ? sidebarItems(skillsProps.skills, nameQuery) : [];
  const tableItems = tablesProps ? sidebarItems(tablesProps.records, nameQuery) : [];
  const agentNote = agentsProps
    ? sidebarStatus(
        agentsProps.loadingAgents,
        agentsProps.agents.length,
        agentItems.length,
        agentsProps.editing ? "No agents yet. Create one to start chatting." : "No agents yet.",
      )
    : null;
  const interfaceNote = appsProps
    ? sidebarStatus(
        appsProps.loadingInterfaces,
        appsProps.apps.length,
        interfaceItems.length,
        appsProps.editing ? "No apps yet. Create one to start." : "No apps yet.",
      )
    : null;
  const toolNote = toolsProps
    ? sidebarStatus(toolsProps.loadingTools, toolsProps.tools.length, toolItems.length, "No tools yet.")
    : null;
  const skillNote = skillsProps
    ? sidebarStatus(skillsProps.loadingSkills, skillsProps.skills.length, skillItems.length, "No skills yet.")
    : null;
  const tableNote = tablesProps
    ? sidebarStatus(tablesProps.loadingRecords, tablesProps.records.length, tableItems.length, "No records yet.")
    : null;

  function closeDelete() {
    if (!deleting) setPendingDelete(null);
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await tablesProps?.onDeleteRecord(pendingDelete.recordKind, pendingDelete.id);
      setPendingDelete(null);
    } finally {
      setDeleting(false);
    }
  }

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
          : { width: 0, breakpoint: "sm", collapsed: { mobile: true, desktop: true } }
      }
      padding={0}
    >
      <AppShell.Header className="intx-header">
        <Group h="100%" px={{ base: "sm", sm: "lg" }} justify="space-between" wrap="nowrap" gap="sm">
          <Group gap="sm" wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
            {showNav ? (
              <Burger
                opened={navOpened}
                onClick={toggleNav}
                aria-label={navOpened ? "Close menu" : "Open menu"}
                size="sm"
              />
            ) : null}
            <Text
              className="intx-brand"
              component="a"
              href="/"
              onClick={followSectionLink}
              style={{ textDecoration: "none" }}
            >
              INTx
            </Text>
            <nav className="intx-header-nav" aria-label="Sections">
              {HEADER_SECTIONS.filter((item) => sections.includes(item.id)).map((item) => (
                <a
                  key={item.id}
                  className={`intx-header-link${section === item.id ? " intx-header-link--active" : ""}`}
                  href={item.href}
                  aria-current={section === item.id ? "page" : undefined}
                  onClick={followSectionLink}
                >
                  {item.label}
                </a>
              ))}
            </nav>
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
            <Group gap="xs" wrap="nowrap">
              <Text size="sm" c="dimmed" className="intx-header-user">
                {displayName}
              </Text>
              <form method="post" action="/auth/logout">
                <Button
                  type="submit"
                  variant="subtle"
                  color="gray"
                  size="compact-sm"
                  aria-label="Sign out"
                  leftSection={<IconLogout size={16} stroke={1.5} />}
                >
                  Sign out
                </Button>
              </form>
            </Group>
          )}
        </Group>
      </AppShell.Header>

      {agentsProps ? (
      <AppShell.Navbar className="intx-navbar" p={8}>
        <Stack gap={4} h="100%">
          {agentsProps.editing ? (
            <NavLink
              className="intx-navlink"
              label="New agent"
              leftSection={<IconPlus size={18} stroke={1.5} />}
              onClick={() => {
                closeNavIfMobile();
                agentsProps.onNewAgent();
              }}
            />
          ) : null}
          <NameFilter value={nameQuery} onChange={setNameQuery} />

          <ScrollArea flex={1} type="auto" offsetScrollbars>
            {agentsProps.loadingAgents ? (
              <Center py="md">
                <Loader size="sm" />
              </Center>
            ) : null}
            {agentNote ? (
              <Text c="dimmed" size="sm" px="sm">
                {agentNote}
              </Text>
            ) : null}
            {agentItems.map((agent) => (
              <NavLink
                key={agent.id}
                className="intx-navlink"
                label={agent.name}
                description={agent.role === "member" ? "Shared" : undefined}
                aria-busy={agent.running || undefined}
                leftSection={
                  agent.running ? <Loader size={18} aria-label={`${agent.name} is running`} /> : undefined
                }
                active={agent.id === agentsProps.selectedAgentId}
                onClick={() => {
                  closeNavIfMobile();
                  agentsProps.onSelectAgent(agent.id);
                }}
              />
            ))}
          </ScrollArea>
        </Stack>
      </AppShell.Navbar>
      ) : null}

      {appsProps ? (
        <AppShell.Navbar className="intx-navbar" p={8}>
          <Stack gap={4} h="100%">
            {appsProps.editing ? (
              <NavLink
                className="intx-navlink"
                label="New app"
                leftSection={<IconPlus size={18} stroke={1.5} />}
                onClick={() => {
                  closeNavIfMobile();
                  appsProps.onNewInterface();
                }}
              />
            ) : null}
            <NameFilter value={nameQuery} onChange={setNameQuery} />
            <ScrollArea flex={1} type="auto" offsetScrollbars>
              {appsProps.loadingInterfaces ? (
                <Center py="md">
                  <Loader size="sm" />
                </Center>
              ) : null}
              {interfaceNote ? (
                <Text c="dimmed" size="sm" px="sm">
                  {interfaceNote}
                </Text>
              ) : null}
              {interfaceItems.map((item) => (
                <NavLink
                  key={item.id}
                  className="intx-navlink"
                  label={item.name}
                  description={item.kind === "code" ? "Built in" : item.role === "member" ? "Shared" : undefined}
                  aria-busy={item.running || undefined}
                  leftSection={
                    item.running ? (
                      <Loader size={18} aria-label={`${item.name} is running`} />
                    ) : (
                      <IconLayout size={18} stroke={1.5} />
                    )
                  }
                  active={item.id === appsProps.selectedAppId}
                  onClick={() => {
                    closeNavIfMobile();
                    appsProps.onSelectInterface(item.id);
                  }}
                />
              ))}
            </ScrollArea>
          </Stack>
        </AppShell.Navbar>
      ) : null}

      {toolsProps ? (
        <AppShell.Navbar className="intx-navbar" p={8}>
          <Stack gap={4} h="100%">
            {toolsProps.editing ? (
              <Menu position="bottom-start" width={260}>
                <Menu.Target>
                  <NavLink className="intx-navlink" label="New tool" leftSection={<IconPlus size={18} stroke={1.5} />} />
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Item
                    leftSection={<IconCode size={16} stroke={1.5} />}
                    onClick={() => {
                      closeNavIfMobile();
                      toolsProps.onNewTool();
                    }}
                  >
                    Code
                  </Menu.Item>
                  <Menu.Item
                    leftSection={<IconApi size={16} stroke={1.5} />}
                    onClick={() => {
                      closeNavIfMobile();
                      toolsProps.onNewInstance("http_request");
                    }}
                  >
                    API Request
                  </Menu.Item>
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
                    leftSection={<IconBrandGoogleDrive size={16} stroke={1.5} />}
                    onClick={() => {
                      closeNavIfMobile();
                      toolsProps.onNewInstance("drive");
                    }}
                  >
                    Google Drive Connection
                  </Menu.Item>
                </Menu.Dropdown>
              </Menu>
            ) : null}
            <NameFilter value={nameQuery} onChange={setNameQuery} />
            <ScrollArea flex={1} type="auto" offsetScrollbars>
              {toolsProps.loadingTools ? (
                <Center py="md">
                  <Loader size="sm" />
                </Center>
              ) : null}
              {toolNote ? (
                <Text c="dimmed" size="sm" px="sm">
                  {toolNote}
                </Text>
              ) : null}
              {toolItems.map((tool) => {
                const ToolIcon = tool.kind ? TOOL_KIND_ICON[tool.kind] : IconTool;
                return (
                  <NavLink
                    key={tool.key}
                    className="intx-navlink"
                    label={tool.name}
                    description={tool.enabled ? "Enabled" : "Off"}
                    aria-busy={tool.running || undefined}
                    leftSection={
                      tool.running ? (
                        <Loader size={18} aria-label={`${tool.name} is running`} />
                      ) : (
                        <ToolIcon size={18} stroke={1.5} />
                      )
                    }
                    active={tool.key === toolsProps.selectedToolKey}
                    onClick={() => {
                      closeNavIfMobile();
                      toolsProps.onSelectTool(tool.key);
                    }}
                  />
                );
              })}
            </ScrollArea>
          </Stack>
        </AppShell.Navbar>
      ) : null}

      {skillsProps ? (
        <AppShell.Navbar className="intx-navbar" p={8}>
          <Stack gap={4} h="100%">
            {skillsProps.editing ? (
              <Menu position="bottom-start" width={220}>
                <Menu.Target>
                  <NavLink className="intx-navlink" label="New skill" leftSection={<IconPlus size={18} stroke={1.5} />} />
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Item
                    leftSection={<IconFile size={16} stroke={1.5} />}
                    onClick={() => {
                      closeNavIfMobile();
                      skillsProps.onNewSkill();
                    }}
                  >
                    New empty
                  </Menu.Item>
                  <Menu.Item
                    leftSection={<IconUpload size={16} stroke={1.5} />}
                    onClick={() => {
                      closeNavIfMobile();
                      skillsProps.onImportSkill();
                    }}
                  >
                    Import
                  </Menu.Item>
                </Menu.Dropdown>
              </Menu>
            ) : null}
            <NameFilter value={nameQuery} onChange={setNameQuery} />
            <ScrollArea flex={1} type="auto" offsetScrollbars>
              {skillsProps.loadingSkills ? (
                <Center py="md">
                  <Loader size="sm" />
                </Center>
              ) : null}
              {skillNote ? (
                <Text c="dimmed" size="sm" px="sm">
                  {skillNote}
                </Text>
              ) : null}
              {skillItems.map((skill) => (
                <NavLink
                  key={skill.id}
                  className="intx-navlink"
                  label={skill.name}
                  description={skillListNote(skill)}
                  leftSection={<IconBook size={18} stroke={1.5} />}
                  active={skill.id === skillsProps.selectedSkillId}
                  onClick={() => {
                    closeNavIfMobile();
                    skillsProps.onSelectSkill(skill.id);
                  }}
                />
              ))}
            </ScrollArea>
          </Stack>
        </AppShell.Navbar>
      ) : null}

      {tablesProps ? (
        <AppShell.Navbar className="intx-navbar" p={8}>
          <Stack gap={4} h="100%">
            <NameFilter value={nameQuery} onChange={setNameQuery} />
            <ScrollArea flex={1} type="auto" offsetScrollbars>
              {tablesProps.loadingRecords ? (
                <Center py="md">
                  <Loader size="sm" />
                </Center>
              ) : null}
              {tableNote ? (
                <Text c="dimmed" size="sm" px="sm">
                  {tableNote}
                </Text>
              ) : null}
              {tableItems.map((record) => (
                <NavLink
                  key={`${record.kind}:${record.id}`}
                  className="intx-navlink"
                  label={record.name}
                  description={tableRecordNote(record)}
                  leftSection={<IconTable size={18} stroke={1.5} />}
                  active={`${record.kind}:${record.id}` === tablesProps.selectedAppId}
                  onClick={() => {
                    closeNavIfMobile();
                    tablesProps.onSelectRecord(`${record.kind}:${record.id}`);
                  }}
                  rightSection={
                    tablesProps.editing ? (
                    <ActionIcon
                      variant="subtle"
                      color="gray"
                      size="sm"
                      aria-label={`Delete ${record.name}`}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        setPendingDelete({
                          id: record.id,
                          name: record.name,
                          recordKind: record.kind,
                        });
                      }}
                    >
                      <IconTrash size={15} stroke={1.5} />
                    </ActionIcon>
                    ) : null
                  }
                />
              ))}
            </ScrollArea>
          </Stack>
        </AppShell.Navbar>
      ) : null}

      {activitiesProps ? (
        <AppShell.Navbar className="intx-navbar" p={8}>
          <Stack gap="xs" h="100%">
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
            <ScrollArea flex={1} type="auto" offsetScrollbars>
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
          </Stack>
        </AppShell.Navbar>
      ) : null}

      {settingsProps ? (
        <AppShell.Navbar className="intx-navbar" p={8}>
          <Stack gap={4} h="100%">
            <ScrollArea flex={1} type="auto" offsetScrollbars>
              {SETTINGS_NAV.map((item) => {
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
                    defaultOpened
                    onClick={() => {
                      closeNavIfMobile();
                      settingsProps.onSelectSettingsNav("groups");
                    }}
                  >
                    {settingsProps.editing ? (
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
                        rightSection={
                          settingsProps.editing ? (
                          <ActionIcon
                            variant="subtle"
                            color="gray"
                            size="sm"
                            aria-label={`Delete ${group.name}`}
                            onClick={(event) => settingsProps.onDeleteGroup(group.id, event)}
                          >
                            <IconTrash size={15} stroke={1.5} />
                          </ActionIcon>
                          ) : null
                        }
                      />
                    ))}
                  </NavLink>
                );
              })}
            </ScrollArea>
          </Stack>
        </AppShell.Navbar>
      ) : null}

      <AppShell.Main className="intx-main">{children}</AppShell.Main>

      <Modal opened={pendingDelete !== null} onClose={closeDelete} title="Delete record">
        <Stack>
          <Text size="sm">
            {pendingDelete?.recordKind === "agent"
              ? `Delete the stored JSON for ${pendingDelete.name}? The agent stays.`
              : `Delete the stored JSON for ${pendingDelete?.name ?? "this record"}? The app page stays.`}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={closeDelete} disabled={deleting}>
              Cancel
            </Button>
            <Button color="red" loading={deleting} onClick={() => void confirmDelete()}>
              Delete
            </Button>
          </Group>
        </Stack>
      </Modal>
    </AppShell>
  );
}
