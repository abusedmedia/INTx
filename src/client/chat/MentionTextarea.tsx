import { Combobox, Text, Textarea, useCombobox } from "@mantine/core";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  MENTION_LISTS,
  findActiveMention,
  insertMention,
  matchingMentions,
  mentionLists,
  mentionParts,
  type ActiveMention,
  type MentionItem,
} from "./mentions";

type MentionTextareaProps = {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  autoFocus?: boolean;
  skills?: MentionItem[];
  apps?: MentionItem[];
};

function listsFor(skills?: MentionItem[], apps?: MentionItem[]) {
  if (!skills && !apps) return MENTION_LISTS;
  return mentionLists(skills ?? [], apps);
}

function sameMention(left: ActiveMention | null, right: ActiveMention | null): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.trigger === right.trigger &&
    left.query === right.query &&
    left.start === right.start &&
    left.end === right.end
  );
}

export function MentionTextarea({
  value,
  onChange,
  disabled = false,
  placeholder,
  autoFocus = false,
  skills,
  apps,
}: MentionTextareaProps) {
  const lists = useMemo(() => listsFor(skills, apps), [skills, apps]);
  const listsRef = useRef(lists);
  listsRef.current = lists;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const activeRef = useRef<ActiveMention | null>(null);
  const pendingCaret = useRef<number | null>(null);
  const [active, setActive] = useState<ActiveMention | null>(null);
  const combobox = useCombobox({
    onDropdownClose: () => combobox.resetSelectedOption(),
  });
  const comboboxRef = useRef(combobox);
  comboboxRef.current = combobox;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const publish = useCallback((element: HTMLTextAreaElement) => {
    const box = comboboxRef.current;
    const collapsed = element.selectionStart === element.selectionEnd;
    if (disabledRef.current || document.activeElement !== element || !collapsed) {
      if (activeRef.current) {
        activeRef.current = null;
        setActive(null);
      }
      box.closeDropdown();
      return;
    }
    const next = findActiveMention(element.value, element.selectionStart ?? 0);
    if (!sameMention(activeRef.current, next)) {
      activeRef.current = next;
      setActive(next);
    } else {
      activeRef.current = next;
    }
    if (next && matchingMentions(next, listsRef.current).length > 0) box.openDropdown();
    else box.closeDropdown();
  }, []);

  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    if (pendingCaret.current != null) {
      const caret = pendingCaret.current;
      pendingCaret.current = null;
      element.focus();
      element.setSelectionRange(caret, caret);
    }
    publish(element);
  }, [value, disabled, publish, lists]);

  useEffect(() => {
    if (!combobox.dropdownOpened || !active) return;
    comboboxRef.current.selectFirstOption();
  }, [combobox.dropdownOpened, active]);

  const matches = active ? matchingMentions(active, lists) : [];

  function pick(id: string) {
    const element = textareaRef.current;
    const current = element?.value ?? value;
    const caret = element?.selectionStart ?? current.length;
    const mention = (element && findActiveMention(current, caret)) || activeRef.current;
    if (!mention) return;
    const item = listsRef.current[mention.trigger].items.find((entry) => entry.id === id);
    if (!item) return;
    const inserted = insertMention(current, mention, item.label);
    pendingCaret.current = inserted.caret;
    activeRef.current = null;
    setActive(null);
    combobox.closeDropdown();
    onChange(inserted.value);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && event.shiftKey) {
      if (combobox.dropdownOpened) combobox.resetSelectedOption();
      return;
    }
    if (event.key === "Enter" && combobox.dropdownOpened) {
      if (combobox.getSelectedOptionIndex() < 0) combobox.selectFirstOption();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  return (
    <Combobox
      store={combobox}
      position="top-start"
      shadow="md"
      offset={4}
      onOptionSubmit={pick}
    >
      <Combobox.Target withKeyboardNavigation={matches.length > 0}>
        <Textarea
          ref={textareaRef}
          autosize
          minRows={1}
          maxRows={4}
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
          onKeyDown={onKeyDown}
          onKeyUp={(event) => {
            if (event.nativeEvent.isComposing || event.key === "Escape" || event.key === "Enter") return;
            publish(event.currentTarget);
          }}
          onClick={(event) => publish(event.currentTarget)}
          onMouseUp={(event) => publish(event.currentTarget)}
          onBlur={() => {
            activeRef.current = null;
            setActive(null);
            combobox.closeDropdown();
          }}
          placeholder={placeholder}
          autoFocus={autoFocus}
          disabled={disabled}
          styles={{
            input: {
              backgroundColor: "var(--mantine-color-gray-0)",
              overflowY: "auto",
            },
          }}
        />
      </Combobox.Target>
      <Combobox.Dropdown>
        {active && matches.length > 0 ? (
          <>
            <Combobox.Header>
              <Text size="xs" fw={600} c="dimmed">
                {lists[active.trigger].title}
              </Text>
            </Combobox.Header>
            <Combobox.Options style={{ maxHeight: 240, overflowY: "auto" }}>
              {matches.map((item) => (
                <Combobox.Option value={item.id} key={item.id}>
                  {active.trigger}
                  {item.label}
                  {item.note ? (
                    <Text component="span" size="xs" c="dimmed" ml="xs">
                      {item.note}
                    </Text>
                  ) : null}
                </Combobox.Option>
              ))}
            </Combobox.Options>
          </>
        ) : null}
      </Combobox.Dropdown>
    </Combobox>
  );
}

export function ChatMessageText({
  content,
  skills,
  apps,
}: {
  content: string;
  skills?: MentionItem[];
  apps?: MentionItem[];
}) {
  const parts = mentionParts(content, listsFor(skills, apps));
  return (
    <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
      {parts.map((part, index) =>
        part.mention ? (
          <span key={index} className="intx-mention">
            {part.text}
          </span>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </Text>
  );
}
