import { ScrollView, View } from "react-native";
import { contentPreview, formatTimestamp } from "@/core/messaging/preview";
import type { ChatMessage } from "@/core/messaging/types";
import { Button, controlHeight, Divider, Icon, Pressable, Sheet, Text, useThemeColors } from "@/design";

export function PinnedMessages({
  messages,
  visible,
  onOpen,
  onClose,
  onUnpin,
}: {
  messages: readonly ChatMessage[];
  visible: boolean;
  onOpen(): void;
  onClose(): void;
  onUnpin?: (message: ChatMessage) => void;
}) {
  const colors = useThemeColors();
  const newest = messages[0];
  if (!newest) return null;
  const preview = contentPreview(newest.content);

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`View ${messages.length} pinned messages. Newest: ${preview}`}
        onPress={onOpen}
        className="flex-row items-center gap-2 px-4 py-2"
        style={{
          minHeight: controlHeight(),
          backgroundColor: colors.side,
          borderBottomWidth: 1,
          borderColor: colors.line,
        }}
      >
        <Icon name="pin" size={16} tone="muted" />
        <Text variant="label">{messages.length === 1 ? "Pinned" : `${messages.length} pinned`}</Text>
        <Text size="sm" numberOfLines={1} style={{ flex: 1 }}>
          {preview}
        </Text>
        <Icon name="chevron-right" size={16} tone="muted" />
      </Pressable>
      <Sheet visible={visible} onClose={onClose} title="Pinned messages">
        <ScrollView style={{ maxHeight: 480 }}>
          {messages.map((message, index) => (
            <View key={message.id}>
              {index > 0 ? <Divider /> : null}
              <View className="gap-1 py-3">
                <Text variant="meta">{formatTimestamp(message.sentAt)}</Text>
                <Text selectable>
                  {message.content.kind === "text" ? message.content.text : contentPreview(message.content)}
                </Text>
                {onUnpin ? <Button label="Unpin" variant="ghost" size="sm" onPress={() => onUnpin(message)} /> : null}
              </View>
            </View>
          ))}
        </ScrollView>
      </Sheet>
    </>
  );
}
