import { ScrollArea, Stack, Tabs, Text } from "@mantine/core";
import { useEffect, useState, type ReactNode } from "react";

export function TriggerSections({
  resetKey,
  hint,
  schedule,
  api,
  webhook,
  mcp,
  footer,
}: {
  resetKey: string;
  hint?: string;
  schedule: ReactNode;
  api: ReactNode;
  webhook: ReactNode;
  mcp: ReactNode;
  footer?: ReactNode;
}) {
  const [tab, setTab] = useState<string | null>("schedule");
  useEffect(() => {
    setTab("schedule");
  }, [resetKey]);
  return (
    <Stack gap={0} className="intx-aside-settings">
      <Tabs
        value={tab}
        onChange={setTab}
        keepMounted
        keepMountedMode="display-none"
        className="intx-interface-subtabs"
      >
        {hint ? (
          <Text size="sm" c="dimmed" px="sm">
            {hint}
          </Text>
        ) : null}
        <Tabs.List>
          <Tabs.Tab value="schedule">Schedule</Tabs.Tab>
          <Tabs.Tab value="api">API</Tabs.Tab>
          <Tabs.Tab value="webhook">Webhook</Tabs.Tab>
          <Tabs.Tab value="mcp">MCP</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="schedule" className="intx-interface-tab">
          <ScrollArea className="intx-interface-picks" type="auto" offsetScrollbars>
            <Stack gap="sm" p="sm">
              {schedule}
            </Stack>
          </ScrollArea>
        </Tabs.Panel>
        <Tabs.Panel value="api" className="intx-interface-tab">
          <ScrollArea className="intx-interface-picks" type="auto" offsetScrollbars>
            <Stack gap="sm" p="sm">
              {api}
            </Stack>
          </ScrollArea>
        </Tabs.Panel>
        <Tabs.Panel value="webhook" className="intx-interface-tab">
          <ScrollArea className="intx-interface-picks" type="auto" offsetScrollbars>
            <Stack gap="sm" p="sm">
              {webhook}
            </Stack>
          </ScrollArea>
        </Tabs.Panel>
        <Tabs.Panel value="mcp" className="intx-interface-tab">
          <ScrollArea className="intx-interface-picks" type="auto" offsetScrollbars>
            <Stack gap="sm" p="sm">
              {mcp}
            </Stack>
          </ScrollArea>
        </Tabs.Panel>
      </Tabs>
      {footer ? <Stack gap="xs" className="intx-aside-footer">{footer}</Stack> : null}
    </Stack>
  );
}
