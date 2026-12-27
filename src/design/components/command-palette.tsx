import { useMemo, useState } from "react";
import {
  Modal,
  Pressable as RNPressable,
  Text as RNText,
  ScrollView,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { type Span, search } from "@/lib/fuzzy";

import { useThemeColors } from "../hooks/use-theme-colors";
import { Icon, type IconName } from "../icon";
import { useEscapeKey } from "../lib/escape-key";
import { desktop } from "../lib/platform";
import { Control, focusRing, Layout, Radius, Space } from "../tokens";
import { IconButton } from "./button";
import { DialogSurface, scrimColor } from "./dialog";
import { Keys } from "./keycap";
import { Pressable } from "./pressable";
import { Text, textStyle } from "./text";

export interface PaletteEntry {
  id: string;
  label: string;
  /** Actions and places read as interface, in mono; items (chats, records) as content, in sans. */
  kind: "action" | "place" | "item";
  icon?: IconName;
  leading?: React.ReactNode;
  keys?: readonly string[];
  sequence?: boolean;
  run(): void;
}

export interface PaletteGroup {
  label: string;
  entries: readonly PaletteEntry[];
}

interface CommandPaletteProps {
  visible: boolean;
  onClose(): void;
  groups: readonly PaletteGroup[];
  query: string;
  onQuery(query: string): void;
}

export interface PaletteResults {
  groups: PaletteGroup[];
  spans: ReadonlyMap<PaletteEntry, readonly Span[]>;
  /** Nothing matched: `groups` holds at most the closest entry. */
  missed: boolean;
}

/** `>` lists only actions, `#` only items; the rest ranks entries by how well their name matches, best group first. */
export function filterPalette(groups: readonly PaletteGroup[], query: string): PaletteResults {
  const raw = query.trimStart();
  const only = raw.startsWith(">") ? "action" : raw.startsWith("#") ? "item" : null;
  const wanted = (only ? raw.slice(1) : raw).trim();
  const listed = groups
    .map((group) => ({
      label: group.label,
      entries: group.entries.filter(
        (entry) => !only || entry.kind === only || (only === "action" && entry.kind === "place"),
      ),
    }))
    .filter((group) => group.entries.length > 0);
  if (!wanted) return { groups: listed, spans: new Map(), missed: !listed.length };
  const { hits, near } = search(
    listed.flatMap((group) => group.entries.map((entry) => ({ group, entry }))),
    ({ entry }) => entry.label,
    wanted,
  );
  const shown = new Map<PaletteGroup, PaletteEntry[]>();
  for (const { item } of hits) {
    const entries = shown.get(item.group);
    if (entries) entries.push(item.entry);
    else shown.set(item.group, [item.entry]);
  }
  return {
    groups: [...shown].map(([group, entries]) => ({ label: group.label, entries })),
    spans: new Map(hits.map(({ item, spans }) => [item.entry, spans])),
    missed: near || !hits.length,
  };
}

/** ⌘K: every action, every place and recent items by name. */
export function CommandPalette({ visible, onClose, groups, query, onQuery }: CommandPaletteProps) {
  const colors = useThemeColors();
  const window = useWindowDimensions();
  const [index, setIndex] = useState(0);
  const [focused, setFocused] = useState(false);
  useEscapeKey(visible, onClose);

  const { groups: shown, spans, missed } = useMemo(() => filterPalette(groups, query), [groups, query]);
  const flat = shown.flatMap((group) => group.entries);
  const selected = Math.min(index, Math.max(flat.length - 1, 0));

  const run = (entry: PaletteEntry, keepOpen = false) => {
    if (!keepOpen) onClose();
    entry.run();
  };

  const onKeyPress = (event: { nativeEvent: unknown; preventDefault(): void }) => {
    const key = event.nativeEvent as KeyboardEvent;
    if (key.key === "ArrowDown") {
      event.preventDefault();
      setIndex((value) => (flat.length ? (value + 1) % flat.length : 0));
    } else if (key.key === "ArrowUp") {
      event.preventDefault();
      setIndex((value) => (flat.length ? (value - 1 + flat.length) % flat.length : 0));
    } else if (key.key === "Enter") {
      event.preventDefault();
      const entry = flat[selected];
      if (entry) run(entry, key.metaKey || key.ctrlKey);
    }
  };

  if (!visible) return null;

  const input = (
    <View
      style={{
        height: Layout["palette-input"],
        flexDirection: "row",
        alignItems: "center",
        gap: Space[2],
        paddingHorizontal: Space[4],
        borderBottomWidth: 1,
        borderColor: colors.line,
      }}
    >
      <RNText style={[PROMPT, { color: colors.accent }]}>{">"}</RNText>
      <TextInput
        autoFocus
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel="Command"
        placeholder="Type a command or a chat"
        placeholderTextColor={colors.muted}
        selectionColor={colors.accent}
        cursorColor={colors.accent}
        value={query}
        onChangeText={(text) => {
          onQuery(text);
          setIndex(0);
        }}
        onKeyPress={onKeyPress}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        hitSlop={(Layout["palette-input"] - Control.md) / 2}
        style={[
          PROMPT,
          {
            flex: 1,
            height: Control.md,
            paddingHorizontal: Space[2],
            paddingVertical: 0,
            borderRadius: Radius.md,
            color: colors.fg,
          },
          focused && !desktop ? { boxShadow: focusRing(colors) } : null,
        ]}
      />
      {desktop ? null : <IconButton icon="x" label="Close" onPress={onClose} />}
    </View>
  );

  const results = (
    <ScrollView
      keyboardShouldPersistTaps="always"
      style={{ flexShrink: 1 }}
      contentContainerStyle={{ paddingBottom: Space[1] }}
    >
      {missed ? (
        <View style={{ paddingHorizontal: Space[4], paddingVertical: Space[3] }}>
          <Text tone="muted">No command matches “{query.trim()}”.</Text>
        </View>
      ) : null}
      {shown.map((group) => (
        <View key={group.label} accessibilityRole="list">
          <View style={{ paddingTop: Space[3], paddingHorizontal: Space[4], paddingBottom: Space[1] }}>
            <Text variant="label">{group.label}</Text>
          </View>
          {group.entries.map((entry) => {
            const on = flat[selected] === entry;
            return (
              <Pressable
                key={entry.id}
                accessibilityRole="button"
                accessibilityLabel={entry.label}
                accessibilityState={{ selected: on }}
                onPress={() => run(entry)}
                onHoverIn={() => setIndex(flat.indexOf(entry))}
                style={{
                  height: desktop ? Control.lg : Control.touch,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: Space[3],
                  paddingHorizontal: Space[4],
                  backgroundColor: on ? colors["accent-soft"] : "transparent",
                }}
              >
                {on ? (
                  <View
                    style={{
                      position: "absolute",
                      left: 0,
                      top: 0,
                      bottom: 0,
                      width: 2,
                      backgroundColor: colors.accent,
                    }}
                  />
                ) : null}
                {entry.leading ?? (entry.icon ? <Icon name={entry.icon} size={16} tone="muted" /> : null)}
                <Highlighted label={entry.label} spans={spans.get(entry) ?? []} content={entry.kind === "item"} />
                {entry.keys && desktop ? <Keys keys={entry.keys} sequence={entry.sequence} /> : null}
              </Pressable>
            );
          })}
        </View>
      ))}
    </ScrollView>
  );

  if (!desktop) {
    return (
      <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
        <SafeAreaView style={{ flex: 1, backgroundColor: colors.panel }}>
          {input}
          {results}
        </SafeAreaView>
      </Modal>
    );
  }

  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose}>
      <RNPressable
        accessibilityLabel="Close"
        onPress={onClose}
        style={{
          flex: 1,
          alignItems: "center",
          paddingTop: window.height * 0.2,
          paddingHorizontal: Space[4],
          backgroundColor: scrimColor(colors, true),
        }}
      >
        <DialogSurface width="palette">
          <View style={{ maxHeight: 440 }}>
            {input}
            {results}
            <View
              style={{
                height: Control.sm,
                flexDirection: "row",
                alignItems: "center",
                gap: Space[4],
                paddingHorizontal: Space[4],
                backgroundColor: colors.void,
              }}
            >
              {["↵ run", "↑↓ move", "esc close"].map((hint) => (
                <RNText key={hint} style={[FOOTER, { color: colors.muted }]}>
                  {hint}
                </RNText>
              ))}
            </View>
          </View>
        </DialogSurface>
      </RNPressable>
    </Modal>
  );
}

const PROMPT = { ...textStyle("code"), fontSize: 15, lineHeight: 20 };
const FOOTER = { ...textStyle("code"), fontSize: 11, lineHeight: 13 };

/** The entry's name with the matched characters in `accent`. */
function Highlighted({ label, spans, content }: { label: string; spans: readonly Span[]; content: boolean }) {
  const colors = useThemeColors();
  const style = content ? textStyle("body") : textStyle("control");
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const [start, end] of spans) {
    parts.push(
      label.slice(at, start),
      <RNText key={start} style={{ color: colors.accent }}>
        {label.slice(start, end)}
      </RNText>,
    );
    at = end;
  }
  parts.push(label.slice(at));
  return (
    <RNText numberOfLines={1} style={[style, { flex: 1, color: colors.fg }]}>
      {parts}
    </RNText>
  );
}
