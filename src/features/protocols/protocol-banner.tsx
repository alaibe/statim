import { useChatStore } from "@/core/messaging/chat-store";
import { Notice } from "@/design";
import { openTab } from "@/features/navigation/open";

import { protocolTrouble } from "./presentation";

export function ProtocolBanner() {
  const protocols = useChatStore((s) => s.protocols);
  const trouble = protocolTrouble(protocols);
  if (!trouble) return null;
  const { page } = trouble;
  return (
    <Notice
      banner
      testID="protocol-banner"
      tone={trouble.tone}
      message={trouble.message}
      action={{
        label: trouble.action,
        trailingIcon: "arrow-right",
        onPress: () => openTab(page ? `/settings/protocol/${page}` : "/settings"),
      }}
    />
  );
}
