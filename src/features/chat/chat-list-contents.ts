import { type ChatPrefsMap, orderChats, prefsFor } from "@/core/messaging/chat-prefs";
import {
  type ChatFilter,
  type ChatListRow,
  chatListRows,
  chatRow,
  type Folder,
  inFolder,
  isOwnFolder,
  isUnreadHere,
  matchesFilter,
  networkOf,
  ownFolder,
  splitRequests,
} from "@/core/messaging/folders";
import { isBridgedNetwork, type NetworkId } from "@/core/messaging/networks";
import { messagePreview } from "@/core/messaging/preview";
import type { Chat, ChatId } from "@/core/messaging/types";
import { hasUnreadMentions } from "@/core/messaging/unread";
import { protocolById } from "@/protocols";

export const isFolded = (network: NetworkId) => isBridgedNetwork(network) || (protocolById(network)?.folded ?? true);

export const crossesFolders = (filter: ChatFilter) => filter === "unread" || filter === "mentions";

export const rowKey = (row: ChatListRow) => (row.kind === "chat" ? row.chat.id : row.folder);

/** The labels above the first pinned chat and the first row after the pinned ones, by row key. */
function headings(rows: readonly ChatListRow[], prefs: ChatPrefsMap): ReadonlyMap<string, string> {
  const pinned = rows.map((row) => row.kind === "chat" && Boolean(prefsFor(prefs, row.chat.id).pinned));
  const first = pinned.indexOf(true);
  if (first < 0) return new Map();
  const after = rows[pinned.lastIndexOf(true) + 1];
  const labels = new Map([[rowKey(rows[first]!), "Pinned"]]);
  if (after && !(after.kind === "folder" && isOwnFolder(after.folder))) labels.set(rowKey(after), "Recent");
  return labels;
}

export function chatListContents({
  chats,
  chatPrefs,
  readAt,
  folder,
  filter,
  query,
  held,
  titleOf,
}: {
  chats: Chat[];
  chatPrefs: ChatPrefsMap;
  readAt: Record<ChatId, number>;
  folder: Folder | null;
  filter: ChatFilter;
  query: string;
  held: ReadonlySet<string>;
  titleOf: (c: Chat) => string;
}) {
  const { accepted, requests, blocked } = splitRequests(chats);
  const listed = [...accepted, ...blocked];
  const context = { prefs: chatPrefs, readAt };
  const ordered = orderChats(listed, chatPrefs, { includeArchived: true });
  const everywhere = ordered.filter((c) => !ownFolder(c, chatPrefs));
  const scope = folder ? ordered.filter((c) => inFolder(c, folder, context)) : everywhere;
  const unread = everywhere.filter((c) => isUnreadHere(c, context));

  const q = query.trim().toLowerCase();
  const filtering = !q && !(folder && isOwnFolder(folder));
  const include = (c: Chat) =>
    q
      ? titleOf(c).toLowerCase().includes(q) || messagePreview(c.lastMessage).toLowerCase().includes(q)
      : !filtering || matchesFilter(c, filter, context) || (filter === "unread" && held.has(c.id));
  const rows =
    folder || q || crossesFolders(filter)
      ? scope.filter(include).map(chatRow)
      : chatListRows(ordered, include, isFolded, context);
  const networks = new Set(rows.flatMap((row) => (row.kind === "chat" ? (networkOf(row.chat) ?? []) : [])));

  return {
    listed,
    requests,
    rows,
    headings: q ? new Map<string, string>() : headings(rows, chatPrefs),
    filtering,
    unseen: filter === "unread" ? unread.filter((c) => !held.has(c.id)).map((c) => c.id) : [],
    unreadHere: unread.length,
    mentionsHere: everywhere.filter((c) => hasUnreadMentions(c, readAt)).length,
    showNetwork: !folder && networks.size > 1,
  };
}
