-- Group switch: expose App Builder tools on the external MCP server.
ALTER TABLE groups ADD COLUMN app_builder_mcp INTEGER NOT NULL DEFAULT 0;
