import { Box, Stack, Title } from "@mantine/core";
import { IconActivity, IconCpu, IconLayout, IconRobot, IconRoute, IconSettings, IconTool } from "@tabler/icons-react";
import { useExtension } from "../extension";
import { followSectionLink } from "../navigation";
import type { AppSection } from "../sections";
import { HOME_SECTION, homeSections, type HomeSection } from "./home-widgets";

function welcomeName(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? "";
  if (!first || first.includes("@")) return "";
  return first;
}

const SECTION_ICON = {
  apps: IconLayout,
  agents: IconRobot,
  tools: IconTool,
  workflows: IconRoute,
  models: IconCpu,
  activities: IconActivity,
  settings: IconSettings,
} as const;

export function WelcomePage({ name, sections }: { name: string; sections: AppSection[] }) {
  const extension = useExtension();
  const who = welcomeName(name);
  const open = homeSections(sections);

  return (
    <Box className={open.length === 0 ? "intx-welcome intx-welcome--solo" : "intx-welcome"}>
      <Stack align="center" gap="lg" className="intx-welcome-stack">
        {extension.active ? null : <WelcomeArt />}
        <Title order={1} ta="center" fw={700}>
          {who ? `Welcome, ${who}` : "Welcome"}
        </Title>
        {open.length > 0 ? (
          <Box className="intx-home-widgets">
            {open.map((section) => (
              <SectionWidget key={section} section={section} />
            ))}
          </Box>
        ) : null}
      </Stack>
    </Box>
  );
}

function SectionWidget({ section }: { section: HomeSection }) {
  const meta = HOME_SECTION[section];
  const Icon = SECTION_ICON[section];
  return (
    <a className="intx-home-widget" href={meta.href} onClick={followSectionLink}>
      <Icon size={28} stroke={1.5} />
      <span>{meta.label}</span>
    </a>
  );
}

function WelcomeArt() {
  return (
    <svg className="intx-welcome-art" viewBox="0 0 480 320" aria-hidden="true">
      <ellipse cx="240" cy="162" rx="188" ry="132" fill="var(--mantine-primary-color-0)" />
      <ellipse cx="128" cy="86" rx="26" ry="12" fill="var(--mantine-color-white)" opacity="0.9" />
      <ellipse cx="148" cy="80" rx="16" ry="9" fill="var(--mantine-color-white)" opacity="0.9" />
      <ellipse cx="352" cy="96" rx="20" ry="9" fill="var(--mantine-color-white)" opacity="0.75" />
      <circle cx="338" cy="72" r="26" fill="var(--mantine-primary-color-4)" />
      <circle cx="348" cy="62" r="7" fill="var(--mantine-primary-color-2)" />
      <ellipse cx="240" cy="248" rx="156" ry="34" fill="var(--mantine-primary-color-2)" />
      <ellipse cx="240" cy="240" rx="156" ry="26" fill="var(--mantine-primary-color-1)" />

      <g transform="rotate(-9 132 168)">
        <rect
          x="86"
          y="112"
          width="92"
          height="112"
          rx="16"
          fill="var(--mantine-color-white)"
          stroke="var(--mantine-color-gray-3)"
        />
        <rect x="102" y="132" width="52" height="8" rx="4" fill="var(--mantine-primary-color-4)" />
        <rect x="102" y="150" width="60" height="6" rx="3" fill="var(--mantine-color-gray-4)" />
        <rect x="102" y="164" width="44" height="6" rx="3" fill="var(--mantine-color-gray-3)" />
        <rect x="102" y="186" width="40" height="20" rx="10" fill="var(--mantine-primary-color-filled)" />
      </g>

      <ellipse cx="268" cy="232" rx="78" ry="8" fill="var(--mantine-primary-color-3)" opacity="0.45" />
      <rect
        x="164"
        y="70"
        width="188"
        height="158"
        rx="22"
        fill="var(--mantine-color-white)"
        stroke="var(--mantine-color-gray-3)"
      />
      <rect x="165" y="71" width="186" height="40" rx="21" fill="var(--mantine-primary-color-filled)" />
      <rect x="165" y="92" width="186" height="20" fill="var(--mantine-primary-color-filled)" />
      <circle cx="188" cy="90" r="3.5" fill="var(--mantine-color-white)" />
      <circle cx="202" cy="90" r="3.5" fill="var(--mantine-color-white)" opacity="0.72" />
      <circle cx="216" cy="90" r="3.5" fill="var(--mantine-color-white)" opacity="0.45" />

      <circle cx="198" cy="142" r="16" fill="var(--mantine-primary-color-1)" />
      <circle cx="198" cy="142" r="7" fill="var(--mantine-primary-color-filled)" />
      <rect x="224" y="128" width="104" height="30" rx="15" fill="var(--mantine-primary-color-0)" />
      <rect x="238" y="140" width="64" height="6" rx="3" fill="var(--mantine-primary-color-6)" />
      <rect x="186" y="170" width="112" height="28" rx="14" fill="var(--mantine-color-gray-1)" />
      <rect x="200" y="181" width="72" height="6" rx="3" fill="var(--mantine-color-gray-5)" />

      <rect x="360" y="196" width="26" height="22" rx="4" fill="var(--mantine-primary-color-7)" />
      <ellipse cx="366" cy="184" rx="12" ry="20" fill="var(--mantine-primary-color-5)" />
      <ellipse cx="380" cy="178" rx="11" ry="18" fill="var(--mantine-primary-color-4)" />
      <ellipse cx="373" cy="168" rx="7" ry="14" fill="var(--mantine-primary-color-6)" />
    </svg>
  );
}
