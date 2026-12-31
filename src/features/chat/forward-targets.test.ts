import { testChat } from "@/core/messaging/testing/chats";
import type { Chat } from "@/core/messaging/types";

import { chatsMatching } from "./forward-targets";

const ADA = testChat({ id: "xmtp-a", title: "Ada Lovelace" });
const CLIMBING = testChat({ id: "matrix-b", title: "Climbing" });
const ADAM = testChat({ id: "nostr-c", title: "Adam" });
const CHATS = [ADA, CLIMBING, ADAM];

const titleOf = (chat: Chat) => chat.title;

it("keeps every chat in order for a blank query", () => {
  expect(chatsMatching(CHATS, titleOf, "")).toEqual(CHATS);
  expect(chatsMatching(CHATS, titleOf, "  ")).toEqual(CHATS);
});

it("finds part of a title whatever its case and the spaces around it", () => {
  expect(chatsMatching(CHATS, titleOf, " aDA ")).toEqual([ADA, ADAM]);
  expect(chatsMatching(CHATS, titleOf, "LOVE")).toEqual([ADA]);
});

it("matches the title that is shown, not the stored one", () => {
  expect(chatsMatching(CHATS, (chat) => (chat === CLIMBING ? "Wall crew" : chat.title), "crew")).toEqual([CLIMBING]);
});

it("gives none when no title matches", () => {
  expect(chatsMatching(CHATS, titleOf, "zoe")).toEqual([]);
});
