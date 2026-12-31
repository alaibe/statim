import type { Chat } from "@/core/messaging/types";

export function chatsMatching(chats: Chat[], titleOf: (chat: Chat) => string, query: string): Chat[] {
  const wanted = query.trim().toLowerCase();
  return wanted ? chats.filter((chat) => titleOf(chat).toLowerCase().includes(wanted)) : chats;
}
