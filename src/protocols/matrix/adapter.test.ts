import type { LoginState } from "@/core/messaging/protocol";
import type { ProtocolChat, ProtocolMessage } from "@/core/messaging/types";
import { MatrixSession } from "./adapter";
import type { MxSession } from "./api";
import { chatIdOf, parseRoomReference, parseUserId, roomIdOf } from "./ids";
import {
  BOB,
  CAROL,
  FakeMatrix,
  flush,
  imageEvent,
  ME,
  PARAMETERS,
  room,
  SESSION,
  textEvent,
} from "./testing/fake-matrix";

const realFetch = global.fetch;
beforeEach(() => {
  global.fetch = jest.fn(async () => ({
    ok: true,
    text: async () => "{}",
  })) as unknown as typeof fetch;
});
afterEach(() => {
  jest.useRealTimers();
  global.fetch = realFetch;
});

async function connect(session: MxSession | null = SESSION, prepare?: (api: FakeMatrix) => void) {
  const api = new FakeMatrix();
  prepare?.(api);
  const persisted: (MxSession | null)[] = [];
  const chat = await MatrixSession.connect({
    createApi: async () => api,
    parameters: { ...PARAMETERS, session },
    persistSession: async (next) => {
      persisted.push(next);
    },
  });
  await flush();
  return { chat, api, persisted };
}

function trackLogin(chat: MatrixSession) {
  const states: (LoginState | null)[] = [];
  chat.subscribeLogin((login) => states.push(login));
  return states;
}

const DM = room("!dm:example.org", { isDm: true, name: "Bob Builder", heroes: [BOB] });
const GROUP = room("!group:example.org", {
  name: "Builders",
  heroes: [BOB, CAROL],
  selfRole: "admin",
});
const DM_ID = chatIdOf(DM.id);
const GROUP_ID = chatIdOf(GROUP.id);

describe("MatrixSession sign-in", () => {
  it("starts the SDK with the caller’s directory, passphrase and saved session", async () => {
    const { api, chat } = await connect();
    expect(api.startParams).toMatchObject({
      dataDirectory: "/tmp/matrix",
      storeKey: "pass",
      session: SESSION,
    });
    expect(chat.self).toEqual({ participantId: ME, address: ME });
  });

  it("asks for the password when nothing is saved, then keeps the session", async () => {
    const { chat, api, persisted } = await connect(null);
    const states = trackLogin(chat);
    expect(states.at(-1)).toMatchObject({
      step: "password",
      hint: expect.stringContaining("@me:example.org on example.org"),
    });
    expect(chat.self).toEqual({ participantId: "", address: "" });

    await chat.submitLogin("hunter2");
    expect(api.named("login")).toEqual([["hunter2"]]);
    expect(persisted).toEqual([SESSION]);
    expect(states.at(-1)).toBeNull();
    expect(chat.self.participantId).toBe(ME);
  });

  it("translates the homeserver’s errors and keeps the step", async () => {
    const { chat, api } = await connect(null);
    const states = trackLogin(chat);
    api.loginResult = new Error("M_FORBIDDEN: Invalid username/password");
    await expect(chat.submitLogin("nope")).rejects.toThrow("Wrong password.");
    expect(states.at(-1)).toMatchObject({ step: "password", error: "Wrong password." });
  });

  it("signs out on the homeserver, then starts over without a session", async () => {
    const { chat, api, persisted } = await connect();
    const states = trackLogin(chat);
    await chat.signOut();
    expect(api.named("logout")).toHaveLength(1);
    expect(api.closed).toBe(true);
    expect(api.startParams?.session).toBeNull();
    expect(persisted.at(-1)).toBeNull();
    expect(states.at(-1)).toMatchObject({ step: "password" });
    expect(chat.self.participantId).toBe("");
  });

  it("signs out for an erase without asking for a new sign-in", async () => {
    const { chat, api } = await connect();
    const states = trackLogin(chat);
    await chat.signOutForErase();
    api.emit({ type: "signedOut" });
    await flush();
    expect(api.named("logout")).toHaveLength(1);
    expect(states.at(-1)).toBeNull();

    const signedOut = await connect(null);
    await signedOut.chat.signOutForErase();
    expect(signedOut.api.named("logout")).toHaveLength(0);
  });

  it("starts over when the homeserver ends the session, and says so", async () => {
    const { chat, api, persisted } = await connect();
    const states = trackLogin(chat);
    api.emit({ type: "signedOut" });
    await flush();
    await flush();
    expect(api.startParams?.session).toBeNull();
    expect(persisted.at(-1)).toBeNull();
    expect(states.at(-1)).toMatchObject({
      step: "password",
      error: expect.stringContaining("ended this session"),
    });
  });
});

describe("MatrixSession connection", () => {
  it("lists every chat only once the SDK says its rooms are all announced", async () => {
    const api = new FakeMatrix();
    api.start = async (params) => params.session;
    const chat = await MatrixSession.connect({
      createApi: async () => api,
      parameters: { ...PARAMETERS, session: SESSION },
      persistSession: async () => {},
    });
    let everything: ProtocolChat[] | null = null;
    void chat.whenListed().then((chats) => {
      everything = chats;
    });

    api.emit({ type: "rooms", rooms: [DM] });
    await flush();
    expect(everything).toBeNull();

    api.emit({ type: "rooms", rooms: [GROUP] });
    api.emit({ type: "listed" });
    await flush();
    expect(everything!.map((c) => roomIdOf(c.id)).sort()).toEqual([DM.id, GROUP.id].sort());
  });

  it("reports the sync as reconnecting while offline and as lost once it stops", async () => {
    const { chat, api } = await connect();
    const links: string[] = [];
    chat.subscribeLink((link) => links.push(link));
    api.emit({ type: "link", state: "offline" });
    api.emit({ type: "link", state: "online" });
    api.emit({ type: "link", state: "error" });
    expect(links).toEqual(["online", "reconnecting", "online", "lost"]);
  });

  it("restarts the sync when resumed, once signed in", async () => {
    const { chat, api } = await connect();
    await chat.resume();
    expect(api.calls.map((call) => call.name)).toContain("resume");

    const signedOut = await connect(null);
    await signedOut.chat.resume();
    expect(signedOut.api.calls.map((call) => call.name)).not.toContain("resume");
  });
});

describe("MatrixSession chats", () => {
  it("lists joined rooms and invitations, not rooms that were left", async () => {
    const { chat, api } = await connect(SESSION, (api) => {
      api.roomsById.set(DM.id, DM);
      api.roomsById.set(GROUP.id, { ...GROUP, unreadCount: 4, mentionCount: 2 });
      api.roomsById.set("!old:example.org", room("!old:example.org", { membership: "left" }));
      api.roomsById.set(
        "!invite:example.org",
        room("!invite:example.org", { membership: "invited", name: "Later", inviter: BOB }),
      );
    });
    const chats = await chat.listChats();
    expect(chats.map((c) => roomIdOf(c.id)).sort()).toEqual([DM.id, GROUP.id, "!invite:example.org"].sort());

    const dm = chats.find((c) => c.id === DM_ID)!;
    expect(dm).toMatchObject({
      kind: "dm",
      title: "Bob Builder",
      memberIds: [BOB, ME],
      consent: "accepted",
    });
    expect(dm.selfRole).toBeUndefined();

    const group = chats.find((c) => c.id === GROUP_ID)!;
    expect(group).toMatchObject({
      kind: "group",
      title: "Builders",
      selfRole: "admin",
      unreadCount: 4,
      mentionCount: 2,
      consent: "accepted",
    });
    expect(group.memberIds).toEqual([BOB, CAROL, ME]);

    expect(chats.find((c) => c.id === chatIdOf("!invite:example.org"))).toMatchObject({
      consent: "request",
      title: "Later",
    });
    const invitedDm = chatIdOf("!dm-invite:example.org");
    api.emit({
      type: "rooms",
      rooms: [room("!dm-invite:example.org", { membership: "invited", isDm: true, inviter: BOB, name: "Bob" })],
    });
    expect((await chat.listChats()).find((c) => c.id === invitedDm)).toMatchObject({
      memberIds: [BOB, ME],
      title: "Bob",
    });
  });

  it("knows a bridged room by its bot and treats a one-to-one portal as a DM", async () => {
    const bot = "@slackbot:example.org";
    const puppet = "@slack_t1-u2:example.org";
    const channel = room("!channel:example.org", {
      name: "#general",
      elevated: [ME, bot],
      memberCount: 3,
    });
    const portal = room("!portal:example.org", {
      name: "Dana",
      heroes: [bot, puppet],
      elevated: [bot],
      memberCount: 3,
    });
    const { chat } = await connect(SESSION, (api) => {
      api.roomsById.set(channel.id, channel);
      api.roomsById.set(portal.id, portal);
    });
    const chats = await chat.listChats();

    expect(chats.find((c) => c.id === chatIdOf(channel.id))).toMatchObject({
      kind: "group",
      network: "slack",
    });
    expect(chats.find((c) => c.id === chatIdOf(portal.id))).toMatchObject({
      kind: "dm",
      network: "slack",
      memberIds: [puppet, ME],
    });
  });

  it("finds the bridge of a room first seen before its bridge bot shows", async () => {
    const bot = "@slackbot:example.org";
    const early = room("!early:example.org", { name: "#team_ops", memberCount: 3 });
    const { chat, api } = await connect(SESSION, (api) => {
      api.roomsById.set(early.id, early);
    });
    const chats: ProtocolChat[] = [];
    await chat.streamChats((c) => chats.push(c));
    expect((await chat.listChats()).find((c) => c.id === chatIdOf(early.id))?.network).toBeUndefined();

    api.emit({ type: "rooms", rooms: [{ ...early, elevated: [ME, bot] }] });
    await flush();

    expect(chats.findLast((c) => c.id === chatIdOf(early.id))).toMatchObject({ network: "slack" });
  });

  it("withholds what a bridged room’s network lacks, once its bridge has said", async () => {
    const bot = "@instagrambot:example.org";
    const portal = room("!ig:example.org", {
      name: "Dana",
      heroes: [bot, "@instagram_1:example.org"],
      elevated: [bot],
      memberCount: 3,
    });
    const fetchMock = jest.fn(async (_url: string, _init: { body: string }) => ({
      ok: true,
      text: async () =>
        JSON.stringify({
          rooms: {
            [portal.id]: {
              required_state: [
                {
                  type: "com.beeper.room_features",
                  state_key: "meta",
                  content: { edit: 2, delete: 2, reply: 2, reaction: 2, file: { "m.image": {} } },
                },
              ],
            },
          },
        }),
    }));
    global.fetch = fetchMock as unknown as typeof fetch;
    const { chat } = await connect(SESSION, (api) => api.roomsById.set(portal.id, portal));
    const chats: ProtocolChat[] = [];
    await chat.streamChats((c) => chats.push(c));
    expect(chats.at(-1)?.lacks).toBeUndefined();

    await flush();
    await flush();

    expect(chats.at(-1)).toMatchObject({ lacks: ["poll", "thread", "pin", "video"] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("/org.matrix.simplified_msc3575/sync");
    expect(JSON.parse(init.body).room_subscriptions).toEqual({
      [portal.id]: { required_state: [["com.beeper.room_features", "*"]], timeline_limit: 0 },
    });
  });

  it("reads the roster of a portal whose bridge bot has no power, and finds a DM", async () => {
    const bot = "@discordbot:example.org";
    const puppet = "@discord_1022:example.org";
    const portal = room("!discord-dm:example.org", {
      name: "dlipicar",
      elevated: [puppet],
      memberCount: 3,
    });
    const invited = room("!discord-invite:example.org", {
      name: "Noelia",
      membership: "invited",
      elevated: [puppet],
      memberCount: 3,
    });
    const { chat, api } = await connect(SESSION, (api) => {
      api.roomsById.set(portal.id, portal);
      api.roomsById.set(invited.id, invited);
      api.roomMembers.set(portal.id, [
        { userId: puppet, role: "admin" },
        { userId: ME, role: "member" },
        { userId: bot, role: "member" },
      ]);
    });
    const chats: ProtocolChat[] = [];
    await chat.streamChats((c) => chats.push(c));
    await flush();

    expect(api.named("members")).toEqual([[portal.id]]);
    expect(chats.findLast((c) => c.id === chatIdOf(portal.id))).toMatchObject({
      kind: "dm",
      network: "discord",
      memberIds: [puppet, ME],
    });
  });

  it("finds a Slack DM that Slackbot has posted in", async () => {
    const bot = "@slackbot:example.org";
    const slackbot = "@slack_t1-uslackbot:example.org";
    const puppet = "@slack_t1-u2:example.org";
    const portal = room("!slack-dm", { name: "Anouar", elevated: [ME, bot], memberCount: 4 });
    const { chat, api } = await connect(SESSION, (api) => {
      api.roomsById.set(portal.id, portal);
      api.roomMembers.set(portal.id, [
        { userId: bot, role: "owner" },
        { userId: ME, role: "admin" },
        { userId: slackbot, role: "member" },
        { userId: puppet, role: "member" },
      ]);
    });
    const chats: ProtocolChat[] = [];
    await chat.streamChats((c) => chats.push(c));
    await flush();

    expect(api.named("members")).toEqual([[portal.id]]);
    expect(chats.findLast((c) => c.id === chatIdOf(portal.id))).toMatchObject({
      kind: "dm",
      network: "slack",
      memberIds: [puppet, ME],
    });
  });

  it("announces room updates with their preview and streams events as messages", async () => {
    const { content: _, ...rest } = textEvent("$x", DM.id, BOB, "hello");
    const latest = {
      sender: rest.sender,
      timestamp: rest.timestamp,
      isOwn: false,
      content: { kind: "text" as const, body: "hello" },
    };
    const { chat, api } = await connect();
    const chats: ProtocolChat[] = [];
    const messages: ProtocolMessage[] = [];
    await chat.streamChats((c) => chats.push(c));
    await chat.streamMessages((m) => messages.push(m));

    api.emit({ type: "rooms", rooms: [{ ...DM, latest }] });
    api.emit({ type: "event", event: textEvent("$1", DM.id, BOB, "hello") });
    api.emit({ type: "rooms", rooms: [room("!gone:example.org", { membership: "left", latest })] });
    api.emit({ type: "event", event: textEvent("$2", "!gone:example.org", BOB, "bye") });
    await flush();

    expect(chats).toHaveLength(1);
    expect(chats[0].lastMessage).toMatchObject({
      id: expect.stringMatching(/^preview:/),
      content: { kind: "text", text: "hello" },
    });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      id: "$1",
      chatId: DM_ID,
      senderId: BOB,
      fromMe: false,
    });
  });

  it("shows live Matrix typing updates for an open room", async () => {
    const { chat, api } = await connect(SESSION, (api) => {
      api.roomsById.set(GROUP.id, GROUP);
    });
    const chats: ProtocolChat[] = [];
    await chat.streamChats((c) => chats.push(c));
    api.emit({ type: "typing", roomId: GROUP.id, userIds: [BOB] });
    expect(chats.at(-1)).toMatchObject({ id: GROUP_ID, typing: true });
    api.emit({ type: "typing", roomId: GROUP.id, userIds: [] });
    expect(chats.at(-1)).toMatchObject({ id: GROUP_ID, typing: false });
    api.emit({ type: "typing", roomId: GROUP.id, userIds: [ME] });
    expect(chats.at(-1)).toMatchObject({ id: GROUP_ID, typing: false });
    await chat.setTyping(GROUP_ID, true);
    await chat.setTyping(GROUP_ID, false);
    expect(api.named("setTyping")).toEqual([
      [GROUP.id, true],
      [GROUP.id, false],
    ]);
  });

  it("marks your messages read up to the newest event someone else has read", async () => {
    const { chat, api } = await connect(SESSION, (api) => {
      api.roomsById.set(GROUP.id, GROUP);
    });
    const chats: ProtocolChat[] = [];
    await chat.streamChats((c) => chats.push(c));
    api.emit({
      type: "receipts",
      roomId: GROUP.id,
      receipts: [
        { userId: BOB, at: 2_000 },
        { userId: CAROL, at: 3_000 },
        { userId: ME, at: 5_000 },
        { userId: "@whatsappbot:example.org", at: 6_000 },
      ],
    });
    expect(chats.at(-1)).toMatchObject({ id: GROUP_ID, readUpTo: 3_000 });

    api.emit({ type: "receipts", roomId: GROUP.id, receipts: [{ userId: BOB, at: 1_000 }] });
    const [listed] = await chat.listChats();
    expect(listed.readUpTo).toBe(3_000);
  });

  it("searches the homeserver’s history for text messages in rooms it shows", async () => {
    const hit = (id: string, roomId: string, content: object) => ({
      result: {
        event_id: id,
        room_id: roomId,
        sender: BOB,
        origin_server_ts: 5,
        type: "m.room.message",
        content,
      },
    });
    const fetchMock = jest.fn(async () => ({
      ok: true,
      text: async () =>
        JSON.stringify({
          search_categories: {
            room_events: {
              results: [
                hit("$1", GROUP.id, { msgtype: "m.text", body: "lunch at noon" }),
                hit("$2", GROUP.id, {
                  msgtype: "m.text",
                  body: "* lunch at one",
                  "m.relates_to": { rel_type: "m.replace" },
                }),
                hit("$3", "!space:example.org", { msgtype: "m.text", body: "lunch" }),
              ],
            },
          },
        }),
    }));
    global.fetch = fetchMock as unknown as typeof fetch;
    const { chat } = await connect(SESSION, (api) => api.roomsById.set(GROUP.id, GROUP));
    await chat.listChats();

    const found = await chat.searchMessages("lunch", GROUP_ID);
    expect(found.map((message) => [message.id, message.content])).toEqual([
      ["$1", { kind: "text", text: "lunch at noon" }],
    ]);
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body)).toMatchObject({
      search_categories: { room_events: { search_term: "lunch", filter: { rooms: [GROUP.id] } } },
    });
  });

  it("lists knocks as join requests and answers them with an invite or a kick", async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      text: async () =>
        JSON.stringify({
          chunk: [
            {
              state_key: CAROL,
              origin_server_ts: 42,
              content: { membership: "knock", displayname: "Carol", reason: "Friend of Bob" },
            },
          ],
        }),
    })) as unknown as typeof fetch;
    const { chat, api } = await connect(SESSION, (api) => api.roomsById.set(GROUP.id, GROUP));
    expect(await chat.getJoinRequests(GROUP_ID)).toEqual([
      { participantId: CAROL, name: "Carol", bio: "Friend of Bob", requestedAt: 42 },
    ]);
    await chat.processJoinRequest(GROUP_ID, CAROL, true);
    await chat.processJoinRequest(GROUP_ID, BOB, false);
    expect(api.named("invite")).toEqual([[GROUP.id, CAROL]]);
    expect(api.named("kick")).toEqual([[GROUP.id, BOB]]);
  });

  it("makes a link that needs approval by letting people knock", async () => {
    const requests: [string, { method: string; body?: string }][] = [];
    global.fetch = jest.fn(async (url: string, init: { method: string; body?: string }) => {
      requests.push([url, init]);
      return { ok: true, text: async () => JSON.stringify({ join_rule: "invite" }) };
    }) as unknown as typeof fetch;
    const { chat } = await connect(SESSION, (api) =>
      api.roomsById.set(GROUP.id, { ...GROUP, canonicalAlias: "#builders:example.org" }),
    );
    await expect(chat.createInviteLink(GROUP_ID, false)).rejects.toThrow("Only invited people");
    expect(await chat.createInviteLink(GROUP_ID, true)).toBe(
      "https://matrix.to/#/%23builders%3Aexample.org?via=example.org",
    );
    expect(requests.at(-1)).toEqual([
      expect.stringContaining("/state/m.room.join_rules"),
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ join_rule: "knock" }) }),
    ]);
  });

  it("passes on what power levels allow with messages", async () => {
    const { chat } = await connect(SESSION, (api) =>
      api.roomsById.set(GROUP.id, { ...GROUP, canPin: false, canDeleteOthers: true }),
    );
    expect((await chat.listChats())[0]).toMatchObject({
      canPin: false,
      canDeleteOthers: true,
    });
  });

  it("shows a room’s picture once it is downloaded", async () => {
    const { chat, api } = await connect(SESSION, (api) =>
      api.roomsById.set(GROUP.id, { ...GROUP, avatarUrl: "mxc://example.org/pic" }),
    );
    const chats: ProtocolChat[] = [];
    await chat.streamChats((c) => chats.push(c));
    expect((await chat.listChats())[0].avatarUri).toBeUndefined();
    await flush();
    expect(api.named("media")).toHaveLength(1);
    expect(chats.at(-1)?.avatarUri).toBe("file:///matrix/media/avatar");
    await chat.listChats();
    expect(api.named("media")).toHaveLength(1);
  });

  it("shows a DM without a picture of its own with the other person’s", async () => {
    const { chat, api } = await connect(SESSION, (api) =>
      api.roomsById.set(DM.id, { ...DM, heroAvatars: { [BOB]: "mxc://example.org/bob" } }),
    );
    const chats: ProtocolChat[] = [];
    await chat.streamChats((c) => chats.push(c));
    await flush();
    expect(api.named("media")[0]).toMatchObject([{ source: JSON.stringify({ url: "mxc://example.org/bob" }) }]);
    expect(chats.at(-1)?.avatarUri).toBe("file:///matrix/media/avatar");
  });

  it("marks rooms unread through the SDK and shows the flag", async () => {
    const { chat, api } = await connect(SESSION, (api) =>
      api.roomsById.set(GROUP.id, { ...GROUP, markedUnread: true }),
    );
    expect((await chat.listChats())[0]).toMatchObject({ markedUnread: true });
    await chat.setMarkedUnread(GROUP_ID, false);
    expect(api.named("setMarkedUnread")).toEqual([[GROUP.id, false]]);
  });

  it("asks the homeserver who is online while a DM is watched", async () => {
    jest.useFakeTimers({
      now: 1_000_000,
      doNotFake: ["setTimeout", "setImmediate", "nextTick", "queueMicrotask"],
    });
    const fetchMock = jest.fn(async () => ({
      ok: true,
      text: async () => JSON.stringify({ presence: "offline", last_active_ago: 120_000 }),
    }));
    global.fetch = fetchMock as unknown as typeof fetch;
    const { chat } = await connect(SESSION, (api) => api.roomsById.set(DM.id, DM));
    await chat.listChats();
    const chats: ProtocolChat[] = [];
    await chat.streamChats((c) => chats.push(c));

    const stop = chat.watchPresence(DM_ID);
    await flush();
    expect(fetchMock).toHaveBeenCalledWith(
      `https://example.org/_matrix/client/v3/presence/${encodeURIComponent(BOB)}/status`,
      expect.objectContaining({ method: "GET" }),
    );
    expect(chats.at(-1)).toMatchObject({ id: DM_ID, lastSeenAt: 900_000 });

    stop();
    jest.advanceTimersByTime(120_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(chat.watchPresence(GROUP_ID)).toBeInstanceOf(Function);
  });

  it("creates and votes in native Matrix polls with their actual answer IDs", async () => {
    const { chat, api } = await connect(SESSION, (api) => api.roomsById.set(GROUP.id, GROUP));
    const messages: ProtocolMessage[] = [];
    await chat.streamMessages((message) => messages.push(message));
    api.emit({
      type: "event",
      event: textEvent("$poll", GROUP.id, BOB, "", {
        content: {
          kind: "poll",
          question: "Lunch?",
          answers: [
            { id: "pizza", text: "Pizza" },
            { id: "soup", text: "Soup" },
          ],
          votes: { pizza: [BOB], soup: [CAROL] },
          maxSelections: 1,
          closed: false,
        },
      }),
    });
    expect(messages.at(-1)?.content).toMatchObject({
      kind: "poll",
      question: "Lunch?",
      options: [
        { text: "Pizza", percentage: 50, chosen: false },
        { text: "Soup", percentage: 50, chosen: false },
      ],
      totalVoters: 2,
    });
    await chat.votePoll(GROUP_ID, "$poll", [1]);
    await chat.createPoll(GROUP_ID, "Dinner?", ["Pasta", "Rice"]);
    expect(api.named("votePoll")).toEqual([[GROUP.id, "$poll", ["soup"]]]);
    expect(api.named("createPoll")).toEqual([[GROUP.id, "Dinner?", ["Pasta", "Rice"]]]);
  });

  it("names DM participants from the room and members from the roster", async () => {
    const { chat } = await connect(SESSION, (api) => {
      api.roomsById.set(DM.id, DM);
      api.roomMembers.set(GROUP.id, [
        { userId: ME, role: "admin" },
        { userId: BOB, role: "member", displayName: "Bob" },
        { userId: CAROL, role: "owner", displayName: "Carol" },
      ]);
      api.profiles.set("@dan:example.org", { userId: "@dan:example.org", displayName: "Dan" });
    });
    expect(await chat.resolveNames([BOB])).toEqual({ [BOB]: "Bob Builder" });

    expect(await chat.getMembers(GROUP_ID)).toEqual([
      { id: ME, role: "admin" },
      { id: BOB, role: "member" },
      { id: CAROL, role: "owner" },
    ]);
    expect(await chat.resolveNames([CAROL, "@dan:example.org", "garbage"])).toEqual({
      [CAROL]: "Carol",
      "@dan:example.org": "Dan",
    });
    expect(await chat.resolveAddresses([BOB, "garbage"])).toEqual({ [BOB]: BOB });
  });

  it("fills a group’s roster once the room is opened", async () => {
    const { chat, api } = await connect(SESSION, (api) => {
      api.roomsById.set(GROUP.id, GROUP);
      api.roomMembers.set(GROUP.id, [
        { userId: ME, role: "member" },
        { userId: BOB, role: "member" },
        { userId: CAROL, role: "member" },
        { userId: "@dan:example.org", role: "member" },
      ]);
    });
    const chats: ProtocolChat[] = [];
    await chat.streamChats((c) => chats.push(c));
    await chat.getMessages(GROUP_ID);
    await chat.getMessages(GROUP_ID);
    await flush();
    expect(api.named("members")).toEqual([[GROUP.id]]);
    expect(chats.at(-1)?.memberIds).toEqual([ME, BOB, CAROL, "@dan:example.org"]);
  });

  it("sees who has joined a DM once the room changes", async () => {
    const { chat, api } = await connect(SESSION, (api) => {
      api.roomsById.set(DM.id, DM);
      api.roomMembers.set(DM.id, [{ userId: ME, role: "admin" }]);
    });
    expect((await chat.getMembers(DM_ID)).map((m) => m.id)).toEqual([ME]);

    api.roomMembers.set(DM.id, [
      { userId: ME, role: "admin" },
      { userId: BOB, role: "admin" },
    ]);
    api.emit({ type: "rooms", rooms: [DM] });
    await flush();
    expect((await chat.getMembers(DM_ID)).map((m) => m.id)).toEqual([ME, BOB]);
  });

  it("resolves Matrix IDs, matrix.to links and matrix: URIs against the profile API", async () => {
    const { chat, api } = await connect(SESSION, (api) => {
      api.profiles.set(BOB, { userId: BOB, displayName: "Bob" });
    });
    expect(await chat.resolveParticipant(" @bob:example.org ")).toBe(BOB);
    expect(await chat.resolveParticipant("https://matrix.to/#/@bob:example.org")).toBe(BOB);
    expect(await chat.resolveParticipant("matrix:u/bob:example.org")).toBe(BOB);
    expect(await chat.resolveParticipant("bob:example.org")).toBe(BOB);
    expect(await chat.resolveParticipant("@nobody:example.org")).toBeNull();
    expect(await chat.resolveParticipant(ME)).toBeNull();
    expect(await chat.resolveParticipant("bob")).toBeNull();
    expect(api.named("profile")).toHaveLength(5);
  });

  it("reuses an existing DM and otherwise creates one", async () => {
    const { chat, api } = await connect(SESSION, (api) => {
      api.roomsById.set(DM.id, DM);
    });
    expect((await chat.createDm(BOB)).id).toBe(DM_ID);
    expect(api.named("createDm")).toHaveLength(0);

    const created = await chat.createDm(CAROL);
    expect(created).toMatchObject({
      id: chatIdOf(`!dm-${CAROL}`),
      kind: "dm",
      memberIds: [CAROL, ME],
    });

    const group = await chat.createGroup([BOB, CAROL], "Crew");
    expect(group).toMatchObject({
      id: chatIdOf("!room-Crew"),
      kind: "group",
      title: "Crew",
    });
    expect(api.named("createRoom")).toEqual([[[BOB, CAROL], "Crew"]]);
  });

  it("answers invitations without leaving an already joined chat", async () => {
    const invite = room("!invite:example.org", {
      membership: "invited",
      isDm: true,
      heroes: [BOB],
    });
    const { chat, api } = await connect(SESSION, (api) => {
      api.roomsById.set(invite.id, invite);
      api.roomsById.set(DM.id, DM);
      api.roomsById.set(GROUP.id, GROUP);
    });

    const inviteId = chatIdOf(invite.id);
    await chat.setConsent(inviteId, "accepted");
    expect(api.named("join")).toEqual([[invite.id]]);
    await chat.setConsent(inviteId, "declined");
    expect(api.named("leave")).toEqual([[invite.id]]);

    await expect(chat.setConsent(DM_ID, "declined")).rejects.toThrow("not a request");
    await expect(chat.setConsent(GROUP_ID, "accepted")).rejects.toThrow("not a request");
    expect(api.named("leave")).toEqual([[invite.id]]);
    expect(api.named("join")).toEqual([[invite.id]]);
  });

  it("blocks the other side of a DM by ignoring them, and reads who is ignored", async () => {
    const { chat, api } = await connect(SESSION, (api) => {
      api.roomsById.set(DM.id, DM);
      api.roomsById.set(GROUP.id, GROUP);
      api.ignored.add(CAROL);
    });
    const dm = async () => (await chat.listChats()).find((c) => c.id === DM_ID);
    expect((await dm())?.blocked).toBeUndefined();

    await chat.setBlocked(DM_ID, true);
    expect(api.named("setIgnored")).toEqual([[BOB, true]]);
    expect((await dm())?.blocked).toBe(true);
    expect((await chat.listChats()).find((c) => c.id === GROUP_ID)?.blocked).toBeUndefined();
    await expect(chat.setBlocked(GROUP_ID, true)).rejects.toThrow("only a DM");

    api.ignored.clear();
    await chat.sync();
    expect((await dm())?.blocked).toBeUndefined();
  });

  it("forwards roster and room management calls", async () => {
    const { chat, api } = await connect();
    await chat.addMembers(GROUP_ID, [BOB, CAROL]);
    await chat.removeMembers(GROUP_ID, [CAROL]);
    await chat.renameGroup(GROUP_ID, "New");
    await chat.leaveGroup(GROUP_ID);
    await chat.sendReadReceipt(GROUP_ID);
    expect(api.named("invite")).toEqual([
      [GROUP.id, BOB],
      [GROUP.id, CAROL],
    ]);
    expect(api.named("kick")).toEqual([[GROUP.id, CAROL]]);
    expect(api.named("setName")).toEqual([[GROUP.id, "New"]]);
    expect(api.named("leave")).toEqual([[GROUP.id]]);
    expect(api.named("markRead")).toEqual([[GROUP.id]]);
  });

  it("bans and mutes through the SDK, muting below the level sending needs", async () => {
    const { chat, api } = await connect(SESSION, (api) => {
      api.roomsById.set(GROUP.id, { ...GROUP, sendLevel: 0, defaultLevel: 0 });
      api.roomMembers.set(GROUP.id, [
        { userId: BOB, role: "member", powerLevel: 0 },
        { userId: CAROL, role: "member", powerLevel: -1 },
      ]);
    });
    await chat.listChats();
    expect(await chat.getMembers(GROUP_ID)).toEqual([
      { id: BOB, role: "member" },
      { id: CAROL, role: "member", muted: true },
    ]);

    await chat.setMemberMuted(GROUP_ID, BOB, true);
    await chat.setMemberMuted(GROUP_ID, CAROL, false);
    await chat.banMember(GROUP_ID, BOB);
    expect(api.named("setPowerLevel")).toEqual([
      [GROUP.id, BOB, -1],
      [GROUP.id, CAROL, 0],
    ]);
    expect(api.named("ban")).toEqual([[GROUP.id, BOB]]);
  });

  it("suggests room members and sends native mention metadata", async () => {
    const { chat, api } = await connect(SESSION, (api) => {
      api.roomsById.set(GROUP.id, GROUP);
      api.roomMembers.set(GROUP.id, [
        { userId: ME, role: "member" },
        { userId: BOB, displayName: "Bob Builder", role: "member" },
        { userId: CAROL, displayName: "Carol", role: "member" },
      ]);
    });
    expect(await chat.mentionCandidates(GROUP_ID, "builder")).toEqual([{ id: BOB, name: "Bob Builder" }]);
    await chat.send(GROUP_ID, { kind: "text", text: `Hi ${BOB}.` });
    await chat.send(GROUP_ID, {
      kind: "text",
      text: `Hi [Carol](mention:${encodeURIComponent(CAROL)})`,
    });
    expect(api.named("send")).toEqual([
      [GROUP.id, { kind: "text", body: `Hi ${BOB}.`, mentions: [BOB] }, undefined],
      [
        GROUP.id,
        {
          kind: "text",
          body: "Hi Carol",
          html: `<p>Hi <a href="https://matrix.to/#/${encodeURIComponent(CAROL)}">Carol</a></p>`,
          mentions: [CAROL],
        },
        undefined,
      ],
    ]);
  });

  it("redacts a message through the homeserver", async () => {
    const { chat, api } = await connect();
    await chat.deleteMessage(GROUP_ID, "$message");
    expect(api.named("redact")).toEqual([[GROUP.id, "$message"]]);
  });

  it("pins a room event and lists its native pinned messages", async () => {
    const { chat, api } = await connect(SESSION, (api) => {
      api.timelines.set(GROUP.id, [textEvent("$pinned", GROUP.id, BOB, "Keep this")]);
    });
    await chat.setMessagePinned(GROUP_ID, "$pinned", true);
    expect(api.named("setPinned")).toEqual([[GROUP.id, "$pinned", true]]);
    expect(await chat.listPinnedMessages(GROUP_ID)).toMatchObject([
      { id: "$pinned", isPinned: true, content: { kind: "text", text: "Keep this" } },
    ]);
    await chat.setMessagePinned(GROUP_ID, "$pinned", false);
    expect(await chat.listPinnedMessages(GROUP_ID)).toEqual([]);
  });

  it("edits a text message through native Matrix replacement content", async () => {
    const { chat, api } = await connect();
    await chat.editMessage(GROUP_ID, "$message", `Hello ${BOB}`);
    expect(api.named("edit")).toEqual([
      [GROUP.id, "$message", { kind: "text", body: `Hello ${BOB}`, mentions: [BOB] }],
    ]);
  });

  it("says when a message was edited", async () => {
    const { chat, api } = await connect(SESSION, (api) => api.roomsById.set(GROUP.id, GROUP));
    const messages: ProtocolMessage[] = [];
    await chat.streamMessages((message) => messages.push(message));
    api.emit({
      type: "event",
      event: { ...textEvent("$e", GROUP.id, BOB, "fixed"), edited: true },
    });
    await flush();
    expect(messages.at(-1)).toMatchObject({ id: "$e", edited: true });
  });

  it("shows room metadata and a shareable Matrix link", async () => {
    const { chat, api } = await connect(SESSION, (api) => {
      api.roomsById.set(GROUP.id, {
        ...GROUP,
        topic: "A place to build",
        avatarUrl: "mxc://example.org/avatar",
        canonicalAlias: "#builders:example.org",
        memberCount: 12,
      });
    });
    expect(await chat.getGroupInfo(GROUP_ID)).toEqual({
      description: "A place to build",
      avatarUri: "file:///matrix/media/avatar",
      memberCount: 12,
      link: "https://matrix.to/#/%23builders%3Aexample.org",
    });
    expect(api.named("media")).toEqual([[{ source: '{"url":"mxc://example.org/avatar"}', name: "avatar" }]]);
  });

  it("shows rooms restricted by power levels as read only channels", async () => {
    const { chat } = await connect(SESSION, (api) => {
      api.roomsById.set(GROUP.id, { ...GROUP, broadcast: true, canSend: false });
    });
    expect(await chat.listChats()).toMatchObject([{ id: GROUP_ID, kind: "channel", canSend: false }]);
  });

  it("previews and joins a public room through a matrix.to link", async () => {
    const publicRoom = room("!public:example.org", {
      name: "Public room",
      topic: "Welcome",
      memberCount: 42,
      membership: "left",
    });
    const { chat, api } = await connect(SESSION, (api) => {
      api.roomsById.set(publicRoom.id, publicRoom);
    });
    const link = "https://matrix.to/#/%21public%3Aexample.org?via=example.org";
    expect(parseRoomReference(link)).toEqual({
      idOrAlias: publicRoom.id,
      via: ["example.org"],
    });
    expect(await chat.previewPublicChat(link)).toMatchObject({
      id: link,
      title: "Public room",
      kind: "group",
      description: "Welcome",
      memberCount: 42,
      joined: false,
    });
    const joined = await chat.joinPublicChat(link);
    expect(joined).toMatchObject({ id: chatIdOf(publicRoom.id), title: "Public room" });
    expect(api.named("joinPublicRoom")).toEqual([[publicRoom.id, ["example.org"]]]);
    api.roomsById.set(publicRoom.id, { ...publicRoom, membership: "joined", broadcast: true });
    expect(await chat.previewPublicChat(link)).toMatchObject({ kind: "channel", joined: true });
  });

  it("requests access to a knock room and leaves invite-only rooms unavailable", async () => {
    const target = room("!private:example.org", { membership: "left" });
    const { chat, api } = await connect(SESSION, (api) => api.roomsById.set(target.id, target));
    const preview = jest.spyOn(api, "previewPublicRoom");
    preview.mockResolvedValueOnce({
      id: target.id,
      name: "Private room",
      memberCount: 5,
      joined: false,
      canJoin: false,
      canRequestJoin: true,
    });
    expect(await chat.previewPublicChat(target.id)).toMatchObject({
      requiresApproval: true,
      joinUnavailableReason: undefined,
    });
    preview.mockResolvedValueOnce({
      id: target.id,
      name: "Private room",
      memberCount: 5,
      joined: false,
      canJoin: false,
      canRequestJoin: true,
    });
    expect(await chat.joinPublicChat(target.id)).toBeNull();
    expect(api.named("knockPublicRoom")).toEqual([[target.id, []]]);

    preview.mockResolvedValueOnce({
      id: target.id,
      name: "Invite only",
      memberCount: 5,
      joined: false,
      canJoin: false,
      canRequestJoin: false,
    });
    expect(await chat.previewPublicChat(target.id)).toMatchObject({
      joinUnavailableReason: "This chat requires an invitation.",
    });
  });
});

describe("MatrixSession messages", () => {
  it("pages history oldest first and maps replies, reactions and senders", async () => {
    const { chat } = await connect(SESSION, (api) => {
      api.roomsById.set(GROUP.id, GROUP);
      api.timelines.set(GROUP.id, [
        textEvent("$1", GROUP.id, BOB, "first", { senderName: "Bob" }),
        textEvent("$2", GROUP.id, ME, "second", {
          replyTo: "$1",
          reactions: [
            { key: "👍", senders: [BOB] },
            { key: "❤️", senders: [] },
          ],
        }),
        textEvent("$3", GROUP.id, CAROL, "third", { status: "failed" }),
      ]);
    });
    const page = await chat.getMessages(GROUP_ID, { limit: 2, before: { sentAt: 0, id: "$3" } });
    expect(page.map((m) => m.id)).toEqual(["$1", "$2"]);
    expect(page[0]).toMatchObject({
      senderId: BOB,
      fromMe: false,
      content: { kind: "text", text: "first" },
    });
    expect(page[1]).toMatchObject({
      fromMe: true,
      replyTo: "$1",
      reactions: { "👍": [BOB] },
      status: "sent",
    });
    expect(page[1].reactions).not.toHaveProperty("❤️");

    const all = await chat.getMessages(GROUP_ID);
    expect(all[2]).toMatchObject({ id: "$3", status: "failed" });
    expect(await chat.resolveNames([BOB])).toEqual({ [BOB]: "Bob" });
  });

  it("keeps the thread a reply belongs to, and posts into it", async () => {
    const { chat, api } = await connect(SESSION, (api) => {
      api.roomsById.set(GROUP.id, GROUP);
      api.timelines.set(GROUP.id, [
        textEvent("$root", GROUP.id, BOB, "plan?"),
        textEvent("$in", GROUP.id, CAROL, "yes", { replyTo: "$root", threadRoot: "$root" }),
      ]);
    });
    const [root, reply] = await chat.getMessages(GROUP_ID);
    expect(root.threadRoot).toBeUndefined();
    expect(reply).toMatchObject({ threadRoot: "$root" });

    await chat.send(GROUP_ID, { kind: "text", text: "me too" }, undefined, "$root");
    expect(api.named("send")).toEqual([[GROUP.id, { kind: "text", body: "me too" }, undefined, "$root"]]);
    expect(chat.threads).toBe(true);
  });

  it("drops the brackets around Markdown autolinks", async () => {
    const { chat } = await connect(SESSION, (api) => {
      api.roomsById.set(DM.id, DM);
      api.timelines.set(DM.id, [
        textEvent("$1", DM.id, BOB, "Login URL: <https://www.messenger.com/?no_redirect=true>"),
      ]);
    });
    const [message] = await chat.getMessages(DM_ID);
    expect(message.content).toEqual({
      kind: "text",
      text: "Login URL: https://www.messenger.com/?no_redirect=true",
    });
  });

  it("renders membership and state changes as system lines", async () => {
    const { chat } = await connect(SESSION, (api) => {
      api.timelines.set(GROUP.id, [
        textEvent("$1", GROUP.id, BOB, "", {
          content: { kind: "membership", change: "invited", user: CAROL, userName: "Carol" },
          senderName: "Bob",
        }),
        textEvent("$2", GROUP.id, CAROL, "", {
          content: { kind: "membership", change: "joined", user: CAROL },
        }),
        textEvent("$3", GROUP.id, BOB, "", {
          content: { kind: "membership", change: "kicked", user: CAROL },
        }),
        textEvent("$4", GROUP.id, BOB, "", {
          content: { kind: "state", change: "name", value: "Crew" },
        }),
        textEvent("$7", GROUP.id, BOB, "", {
          content: { kind: "text", body: "waves", msgtype: "emote" },
        }),
        textEvent("$8", GROUP.id, BOB, "", { content: { kind: "undecryptable" } }),
        textEvent("$9", GROUP.id, BOB, "", { content: { kind: "redacted" } }),
        textEvent("$10", GROUP.id, BOB, "", {
          content: {
            kind: "poll",
            question: "Lunch?",
            answers: [{ id: "yes", text: "Yes" }],
            votes: {},
            maxSelections: 1,
            closed: false,
          },
        }),
      ]);
    });
    const messages = await chat.getMessages(GROUP_ID);
    expect(messages.map((m) => m.content)).toEqual([
      { kind: "system", text: "Bob invited Carol" },
      { kind: "system", text: "Carol joined" },
      { kind: "system", text: "Bob removed Carol" },
      { kind: "system", text: 'Renamed to "Crew"' },
      { kind: "text", text: "\\* waves" },
      {
        kind: "unsupported",
        typeId: "undecryptable",
        fallback: "🔒 Waiting for the keys to this message",
      },
      { kind: "unsupported", typeId: "redacted", fallback: "Message deleted" },
      {
        kind: "poll",
        question: "Lunch?",
        options: [{ text: "Yes", percentage: 0, chosen: false }],
        totalVoters: 0,
        multiple: false,
        closed: false,
      },
    ]);
  });

  it("shows media as a placeholder until the download lands, then re-emits it", async () => {
    const { chat, api } = await connect(SESSION, (api) => {
      api.roomsById.set(DM.id, DM);
      api.timelines.set(DM.id, [imageEvent("$1", DM.id, BOB, "cat.png")]);
    });
    const streamed: ProtocolMessage[] = [];
    await chat.streamMessages((m) => streamed.push(m));

    const [first] = await chat.getMessages(DM_ID);
    expect(first.content).toEqual({ kind: "unsupported", typeId: "image", fallback: "📷 Photo" });
    await flush();
    expect(api.named("media")).toHaveLength(0);

    await chat.fetchMedia(DM_ID, first.id);
    await flush();
    expect(api.named("media")).toHaveLength(1);
    expect(streamed).toHaveLength(1);
    expect(streamed[0].content).toMatchObject({
      kind: "image",
      uri: "file:///matrix/media/cat.png",
      width: 10,
      height: 20,
    });

    const [again] = await chat.getMessages(DM_ID);
    expect(again.content).toMatchObject({ kind: "image", uri: "file:///matrix/media/cat.png" });
    expect(api.named("media")).toHaveLength(1);
  });

  it("re-emits every message that waits on the same file after one download", async () => {
    const { chat, api } = await connect(SESSION, (api) => {
      api.roomsById.set(DM.id, DM);
      api.timelines.set(DM.id, [imageEvent("$1", DM.id, BOB, "wave.webp"), imageEvent("$2", DM.id, BOB, "wave.webp")]);
    });
    const streamed: ProtocolMessage[] = [];
    await chat.streamMessages((m) => streamed.push(m));

    const waiting = await chat.getMessages(DM_ID);
    await Promise.all(waiting.map((m) => chat.fetchMedia(DM_ID, m.id)));
    await flush();

    expect(api.named("media")).toHaveLength(1);
    expect(streamed.map((m) => [m.id, m.content.kind])).toEqual(waiting.map((m) => [m.id, "image"]));
  });

  it("downloads Matrix video messages for playback", async () => {
    const { chat } = await connect(SESSION, (api) => {
      api.roomsById.set(DM.id, DM);
      api.timelines.set(DM.id, [
        textEvent("$video", DM.id, BOB, "", {
          content: {
            kind: "video",
            source: '"mxc://example.org/clip"',
            name: "clip.mp4",
            mimeType: "video/mp4",
            width: 640,
            height: 360,
            durationMs: 2000,
          },
        }),
      ]);
    });
    const first = await chat.getMessages(DM_ID);
    expect(first[0].content).toMatchObject({ kind: "unsupported", typeId: "video" });
    await chat.fetchMedia(DM_ID, first[0].id);
    await flush();
    const again = await chat.getMessages(DM_ID);
    expect(again[0].content).toMatchObject({
      kind: "video",
      uri: "file:///matrix/media/clip.mp4",
      width: 640,
      height: 360,
      durationMs: 2000,
    });
  });

  it("gives a stand-in id when the SDK sends without saying which event it made", async () => {
    const { chat, api } = await connect();
    jest.spyOn(api, "send").mockResolvedValue(undefined);
    expect(await chat.send(DM_ID, { kind: "text", text: "hi" })).toMatch(/^local:/);
  });

  it("sends text, replies, attachments and reactions", async () => {
    const { chat, api } = await connect();
    expect(await chat.send(DM_ID, { kind: "text", text: "hi" }, "$1")).toBe("$sent-1");
    await chat.send(DM_ID, {
      kind: "image",
      uri: "file:///tmp/a%20b.png",
      width: 1,
      height: 2,
      mimeType: "image/png",
    });
    await chat.send(DM_ID, { kind: "voice", uri: "file:///tmp/v.m4a", durationMs: 1500 });
    await chat.send(DM_ID, {
      kind: "video",
      uri: "file:///tmp/clip.mp4",
      mimeType: "video/mp4",
      width: 640,
      height: 360,
    });
    await chat.send(DM_ID, {
      kind: "sticker",
      uri: "file:///tmp/wave.webp",
      mimeType: "image/webp",
      width: 512,
      height: 512,
      emoji: "👋",
    });
    await chat.send(DM_ID, { kind: "reaction", targetId: "$1", emoji: "👍", action: "added" });
    expect(api.named("send")).toEqual([
      [DM.id, { kind: "text", body: "hi" }, "$1"],
      [DM.id, { kind: "image", path: "/tmp/a b.png", width: 1, height: 2, mimeType: "image/png" }, undefined],
      [DM.id, { kind: "voice", path: "/tmp/v.m4a", durationMs: 1500 }, undefined],
      [DM.id, { kind: "video", path: "/tmp/clip.mp4", mimeType: "video/mp4", width: 640, height: 360 }, undefined],
      [
        DM.id,
        {
          kind: "sticker",
          path: "/tmp/wave.webp",
          body: "👋",
          mimeType: "image/webp",
          width: 512,
          height: 512,
        },
        undefined,
      ],
    ]);
    expect(api.named("toggleReaction")).toEqual([[DM.id, "$1", "👍"]]);
    await expect(chat.send(DM_ID, { kind: "system", text: "x" })).rejects.toThrow("cannot send");
  });

  it("closes on disconnect without signing out", async () => {
    const { chat, api } = await connect();
    await chat.disconnect();
    expect(api.closed).toBe(true);
    expect(api.named("logout")).toHaveLength(0);
  });
});

describe("ids", () => {
  it("round-trips room ids through URL-safe chat ids", () => {
    for (const id of ["!MompgmDILaFjHCeSqy:localhost", "!a:b", "!x_y-z:example.org:8448"]) {
      expect(chatIdOf(id)).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(roomIdOf(chatIdOf(id))).toBe(id);
    }
  });
});

describe("parseUserId", () => {
  it("accepts the forms people paste and rejects the rest", () => {
    expect(parseUserId("@a:b.org")).toBe("@a:b.org");
    expect(parseUserId("https://matrix.to/#/%40a%3Ab.org?via=b.org")).toBe("@a:b.org");
    expect(parseUserId("matrix:u/a:b.org?action=chat")).toBe("@a:b.org");
    expect(parseUserId("a:b.org")).toBe("@a:b.org");
    expect(parseUserId("!room:b.org")).toBeNull();
    expect(parseUserId("@a")).toBeNull();
    expect(parseUserId("")).toBeNull();
  });
});
