export const MENTION_TRIGGERS = ["@", "#", "/"] as const;

export type MentionTrigger = (typeof MENTION_TRIGGERS)[number];

export type MentionItem = { id: string; label: string; note?: string };

export type MentionList = { title: string; items: MentionItem[] };

/** Placeholder catalogs. A chat passes real skills for `/` and, in an agent chat, real apps for `@`. */
export const MENTION_LISTS: Record<MentionTrigger, MentionList> = {
  "@": {
    title: "People",
    items: [
      { id: "alex", label: "Alex Kim" },
      { id: "jordan", label: "Jordan Lee" },
      { id: "sam", label: "Sam Patel" },
      { id: "riley", label: "Riley Chen" },
    ],
  },
  "#": {
    title: "Topics",
    items: [
      { id: "roadmap", label: "roadmap" },
      { id: "release", label: "release" },
      { id: "notes", label: "notes" },
      { id: "follow-up", label: "follow-up" },
    ],
  },
  "/": {
    title: "Commands",
    items: [
      { id: "summarize", label: "summarize" },
      { id: "search", label: "search" },
      { id: "draft", label: "draft" },
      { id: "explain", label: "explain" },
    ],
  },
};

export type ActiveMention = {
  trigger: MentionTrigger;
  query: string;
  start: number;
  end: number;
};

export function mentionLists(skills: MentionItem[], interfaces?: MentionItem[]): Record<MentionTrigger, MentionList> {
  return {
    ...MENTION_LISTS,
    ...(interfaces ? { "@": { title: "Apps", items: interfaces } } : {}),
    "/": { title: "Skills", items: skills },
  };
}

function tokensFor(lists: Record<MentionTrigger, MentionList>) {
  return MENTION_TRIGGERS.flatMap((trigger) =>
    lists[trigger].items.map((item) => ({
      text: `${trigger}${item.label}`,
      trigger,
    })),
  ).sort((a, b) => b.text.length - a.text.length);
}

export function findActiveMention(value: string, caret: number): ActiveMention | null {
  if (caret < 0 || caret > value.length) return null;
  const match = value.slice(0, caret).match(/(?:^|\s)([@#/])([^\s@#/]*)$/);
  if (!match) return null;
  const trigger = match[1] as MentionTrigger;
  const query = match[2] ?? "";
  return { trigger, query, start: caret - query.length - 1, end: caret };
}

export function matchingMentions(
  mention: ActiveMention,
  lists: Record<MentionTrigger, MentionList> = MENTION_LISTS,
): MentionItem[] {
  const needle = mention.query.toLowerCase();
  return lists[mention.trigger].items.filter((item) => item.label.toLowerCase().includes(needle));
}

export function insertMention(
  value: string,
  mention: ActiveMention,
  label: string,
): { value: string; caret: number } {
  const before = value.slice(0, mention.start);
  const after = value.slice(mention.end);
  const token = `${mention.trigger}${label}`;
  const trailing = after.length === 0 || !/^\s/.test(after) ? " " : "";
  const next = `${before}${token}${trailing}${after}`;
  return { value: next, caret: before.length + token.length + trailing.length };
}

export type MentionPart =
  | { mention: false; text: string }
  | { mention: true; text: string; trigger: MentionTrigger };

function boundary(value: string, index: number): boolean {
  return index <= 0 || index >= value.length || /\s/.test(value[index] ?? "");
}

export function mentionParts(
  value: string,
  lists: Record<MentionTrigger, MentionList> = MENTION_LISTS,
): MentionPart[] {
  const tokens = tokensFor(lists);
  const parts: MentionPart[] = [];
  let index = 0;
  let plainStart = 0;
  while (index < value.length) {
    const token = boundary(value, index - 1)
      ? tokens.find(
          (entry) => value.startsWith(entry.text, index) && boundary(value, index + entry.text.length),
        )
      : undefined;
    if (!token) {
      index += 1;
      continue;
    }
    if (index > plainStart) parts.push({ mention: false, text: value.slice(plainStart, index) });
    parts.push({ mention: true, text: token.text, trigger: token.trigger });
    index += token.text.length;
    plainStart = index;
  }
  if (plainStart < value.length) parts.push({ mention: false, text: value.slice(plainStart) });
  return parts.length > 0 ? parts : [{ mention: false, text: value }];
}
