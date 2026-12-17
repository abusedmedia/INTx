import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CHAT_PAGE_MAX,
  CHAT_PAGE_SIZE,
  chatTailChanged,
  mergeChatHasMore,
  mergeChatTail,
  olderChatPageSize,
  prependChatPage,
} from "./chat-page.ts";
import type { ChatMessage } from "./ChatPanel.tsx";

function msg(id: string, createdAt: string, content = id): ChatMessage {
  return { id, role: "user", content, createdAt, steps: [], thought: "" };
}

describe("older chat page size", () => {
  it("starts at the landing size and grows by five each click", () => {
    assert.equal(olderChatPageSize(0), CHAT_PAGE_SIZE);
    assert.equal(olderChatPageSize(1), 15);
    assert.equal(olderChatPageSize(2), 20);
    assert.equal(olderChatPageSize(3), 25);
  });

  it("caps at the page max", () => {
    assert.equal(olderChatPageSize(1000), CHAT_PAGE_MAX);
  });
});

describe("chat page merge", () => {
  it("replaces an overlapping tail and keeps older loaded messages", () => {
    const existing = [
      msg("1", "2026-01-01T00:00:00.000Z"),
      msg("2", "2026-01-01T00:00:01.000Z"),
      msg("3", "2026-01-01T00:00:02.000Z"),
    ];
    const page = [msg("2", "2026-01-01T00:00:01.000Z", "updated"), msg("3", "2026-01-01T00:00:02.000Z"), msg("4", "2026-01-01T00:00:03.000Z")];
    assert.deepEqual(
      mergeChatTail(existing, page).map((message) => message.id),
      ["1", "2", "3", "4"],
    );
    assert.equal(mergeChatTail(existing, page)[1]?.content, "updated");
    assert.equal(mergeChatHasMore(existing, page, true, false), false);
  });

  it("clears when the page is empty", () => {
    assert.deepEqual(mergeChatTail([msg("1", "2026-01-01T00:00:00.000Z")], []), []);
    assert.equal(mergeChatHasMore([msg("1", "2026-01-01T00:00:00.000Z")], [], false, true), false);
  });

  it("drops pending optimistic rows when merging the real page", () => {
    const existing = [
      msg("1", "2026-01-01T00:00:00.000Z"),
      { ...msg("pending-1", "2026-01-01T00:00:01.000Z"), content: "draft" },
    ];
    const page = [msg("1", "2026-01-01T00:00:00.000Z"), msg("2", "2026-01-01T00:00:01.000Z")];
    assert.deepEqual(
      mergeChatTail(existing, page).map((message) => message.id),
      ["1", "2"],
    );
  });

  it("drops a lone pending row when the first real message arrives", () => {
    const existing = [{ ...msg("pending-1", "2026-01-01T00:00:00.000Z"), content: "Hello" }];
    const page = [msg("2", "2026-01-01T00:00:00.100Z", "Hello")];
    assert.deepEqual(
      mergeChatTail(existing, page).map((message) => message.id),
      ["2"],
    );
  });

  it("prepends older messages once", () => {
    const existing = [msg("3", "2026-01-01T00:00:02.000Z"), msg("4", "2026-01-01T00:00:03.000Z")];
    const older = [msg("1", "2026-01-01T00:00:00.000Z"), msg("2", "2026-01-01T00:00:01.000Z"), msg("3", "2026-01-01T00:00:02.000Z")];
    assert.deepEqual(
      prependChatPage(existing, older).map((message) => message.id),
      ["1", "2", "3", "4"],
    );
  });

  it("detects a changed tail", () => {
    const previous = [msg("1", "2026-01-01T00:00:00.000Z")];
    assert.equal(chatTailChanged(previous, [msg("1", "2026-01-01T00:00:00.000Z")]), false);
    assert.equal(chatTailChanged(previous, [msg("1", "2026-01-01T00:00:00.000Z", "changed")]), true);
    assert.equal(chatTailChanged(previous, []), true);
  });
});
