import { FlashList } from "@shopify/flash-list";
import { useEffect, useRef, useState } from "react";
import { type TextInput, View } from "react-native";
import { errorMessage } from "@/core/errors";
import { sessionFor, useChatStore } from "@/core/messaging/chat-store";
import { chatPermissions } from "@/core/messaging/permissions";
import { contentPreview } from "@/core/messaging/preview";
import type { ChatId, ChatMessage } from "@/core/messaging/types";
import { desktop, Row, SearchField, Sheet, Space, Text, toast } from "@/design";
import { ChatAvatar } from "./chat-avatar";
import { chatsMatching } from "./forward-targets";
import { useChatTitles } from "./use-display-names";

/** A phone's sheet takes its height from its contents, and a list has none of its own. */
const LIST_HEIGHT = 420;

/** On the desktop, a click that reaches the dialog's backdrop closes it, even one that began in the field. */
const KEEPS_CLICKS = desktop ? { onClick: (event: { stopPropagation(): void }) => event.stopPropagation() } : {};

export function ForwardSheet({ message, from, onClose }: { message: ChatMessage; from: ChatId; onClose: () => void }) {
  return (
    <Sheet visible onClose={onClose} title="Forward to" subtitle={contentPreview(message.content)}>
      <ForwardTargets message={message} from={from} onClose={onClose} />
    </Sheet>
  );
}

/** Holds the query itself: one held outside the sheet reaches the field late, and fast typing loses letters. */
function ForwardTargets({ message, from, onClose }: { message: ChatMessage; from: ChatId; onClose: () => void }) {
  const chats = useChatStore((s) => s.chats);
  const sessions = useChatStore((s) => s.sessions);
  const sendMessage = useChatStore((s) => s.sendMessage);
  const targets = chats.filter((c) => c.id !== from && chatPermissions(c, sessionFor({ sessions }, c.id)).send);
  const { titleOf, selfIdOf } = useChatTitles(targets);
  const [query, setQuery] = useState("");
  const trimmed = query.trim();
  const shown = chatsMatching(targets, titleOf, query);
  const field = useRef<TextInput>(null);

  // Not autoFocus: the message's menu, closing as this opens, takes the focus back.
  useEffect(() => {
    if (!desktop) return;
    const timer = setTimeout(() => field.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, []);

  return (
    <View style={{ gap: Space[3] }} {...KEEPS_CLICKS}>
      <SearchField
        ref={field}
        placeholder="Search chats"
        value={query}
        onChangeText={setQuery}
        onClear={() => setQuery("")}
        blurOnSubmit={!desktop}
        testID="forward-search"
      />
      <View style={{ height: LIST_HEIGHT }}>
        {trimmed && shown.length === 0 ? (
          <View style={{ paddingVertical: Space[4] }}>
            <Text size="sm" tone="muted" align="center">
              No chats match “{trimmed}”.
            </Text>
          </View>
        ) : (
          <FlashList
            data={shown}
            keyExtractor={(c) => c.id}
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets
            // Else clearing a query leaves the list scrolled to its match.
            maintainVisibleContentPosition={{ disabled: true }}
            renderItem={({ item }) => (
              <Row
                testID={`forward-to-${item.id}`}
                title={titleOf(item)}
                leading={<ChatAvatar chat={item} selfId={selfIdOf(item)} size={28} />}
                onPress={() => {
                  onClose();
                  sendMessage(item.id, message.content)
                    .then(() => toast.success(`Forwarded to ${titleOf(item)}`))
                    .catch((e) => toast.error(errorMessage(e, "Could not forward")));
                }}
              />
            )}
          />
        )}
      </View>
    </View>
  );
}
