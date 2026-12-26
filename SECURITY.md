# Security

## Reporting a vulnerability

Use GitHub's private vulnerability reporting on
[alaibe/statim](https://github.com/alaibe/statim/security/advisories/new).
Do not open a public issue, and do not post a proof of concept anywhere public
until there is a fix.

Include:

- what an attacker gains
- the steps to reproduce it
- the build you saw it on

Expect a first reply within a week. One person maintains Statim, with no bug
bounty. Your report is taken seriously, and credited in the advisory unless you
would rather it were not.

## What is in scope

Anything in this repository, and the way it uses its dependencies:

- key generation, storage and use: `src/core/account`, `src/storage/vault.ts`
- the local databases and the account erase path: `src/storage`
- protocol adapters and anything that crosses the wire: `src/protocols`
- the plugin sandbox, its permission model and the command dispatcher:
  `src/core/plugins`, `src/core/commands`
- transaction and signature review, and what gets signed:
  `src/plugins/wallet`, `src/plugins/browser`
- the Rust side of the desktop app, including the command line socket:
  `src-tauri/src`, `src/features/cli`

## What is not

**The networks themselves.** These have their own reporting channels:

- XMTP, Nostr, Status, Telegram, Matrix and LI.FI
- the blockchain endpoints
- any bridge a homeserver runs

In scope is this app trusting one of them more than it should, or describing its
guarantees wrongly in the interface.

**A bot, a dapp or a homeserver behaving badly.** Nobody vets bots, and one sees
everything you send it. A bot's button runs its command as if you had typed it,
so a button labelled "send 10 ETH" still opens the ordinary confirmation. A
button that skips that confirmation is a real finding.

## The design, in short

**The account is the phrase.** It is twelve BIP-39 words, generated on the device
by viem. Every key follows from it: the messaging keys on XMTP, Nostr and
Status, and the Ethereum, Bitcoin and Solana addresses. There is no account on a
server, so there is nothing to reset or take over. A lost phrase cannot be
recovered.

Secrets never leave the keychain. Recovery phrases, database keys,
credentials and protocol session tokens go to `expo-secure-store` as
`WHEN_UNLOCKED_THIS_DEVICE_ONLY`: not synced, not in a backup, and not readable
while the device is locked. Key protection moves the phrase into a second
keychain service with `requireAuthentication`, so Face ID or the passcode is
needed before the phrase or a signature is used.

One key is an exception, and exists only if you turn on notifications from your
computer. It opens the notes the computer leaves in iCloud for those. The phone
may be locked when one arrives, so the key is readable from the first unlock
after a restart.

**Keys are separated by purpose.** These are distinct entries, derived and stored
per account:

- the phrase
- the app's database key
- XMTP's database key
- TDLib's database key
- matrix-rust-sdk's store passphrase

Compromising one does not hand over the others.

Messages are stored encrypted, but downloaded pictures and files are not: they
rely on the device's own disk encryption. One SQLCipher database per account for
conversations and messages; XMTP, TDLib and matrix-rust-sdk keep their own
encrypted stores beside it. Erasing an account deletes the databases, the media
directories and the protocol stores before the keys.

It first signs out of Telegram and Matrix, which needs the account to be open and
online. Otherwise that session stays open on their side until you end it from
another Telegram or Matrix app.

**Signing is explicit.** A review screen shows what will be signed, and nothing
is signed before you confirm. It covers sends, swaps, approvals and
WalletConnect requests. Hardware accounts confirm on the device, and the key
never reaches the phone.

Plugins are capability-scoped. A plugin declares its permissions in its
manifest, the person sees that list before enabling it, and the host revokes its
context on disable.

Two plugins are on from the start: the assistant, and names and addresses.
Neither uses the network until you run one of its commands. All others ship off.

**On the desktop**, secrets live in a single AES-256-GCM file whose key is in
the OS credential store. Debug builds keep that key in a user-only file instead,
so unsigned rebuilds do not prompt on every launch. Do not keep a real account
in a debug build.

**The desktop command line** (`statim`) talks to the running app over a socket in
the app's data directory, readable and writable by your user only. On Windows it
is a named pipe per user. It is off by default, and refuses every command until
you turn it on under Settings › Command line.

While it is on, whatever runs as your user can read and send messages through it
without a prompt. These bring the app forward and wait for approval there:

- signing
- erasing an account
- turning on a plugin
- signing out of a network
- revoking installations

The recovery phrase is not reachable from it at all.

**Mobile applies JavaScript updates** without a store review. A build looks for a
new bundle at each launch and runs it from the next one. Native code cannot
arrive that way. `runtimeVersion` fingerprints the native project, so an update
only reaches builds it matches.

So whoever holds the EAS account can put code in front of the wallet and the
recovery phrase. That makes the account as sensitive as a signing certificate.

Plain web is not a supported target. The web export exists to run inside the
Tauri window, which stores its secrets. Opened in a browser, it can't store any.

## Known limitations

These come from the design and are not bugs. The app states each one where it
matters:

- **Telegram is not end-to-end encrypted.** Telegram holds and can read those
  chats, as with the official client. Secret Chats are not implemented.
- **Matrix metadata is visible to the homeserver.** A bridge decrypts whatever it
  relays, on the machine where it runs.
- **Status messages you send have no forward secrecy.** Each one is encrypted
  to the recipient's chat key with a one-off key, as status-go does for a device
  it has no bundle for. Messages Status users send back use their Double
  Ratchet.
- **Relays see routing metadata:**
  - Nostr relays learn who receives a sealed message and when, never the sender.
  - Status's nodes, or an nwaku node you run, see which topics a device reads and
    writes. They can also withhold messages.
  - XMTP relays see that two inboxes are talking.
- **Link previews are fetched by your device**, so the linked site learns your
  network address as soon as the message arrives. They are on by default.
- **Usage statistics go to the developer**: which screens are opened, with the app
  version and the system. A screen is named by its route, never by chat or
  address. Their id changes every month. Release builds send them by default.
- **Error reports go to the developer** at errors.laibe.cc: an error's class
  and its place in the code, with the app version and the system. They never
  hold its message or an id. Release builds send them by default.
- **Blockchain reads go to an endpoint** that then knows which addresses you
  look at. `/rpc` points a chain at one you run instead.
- **Android has not been security-reviewed.** The key storage, database and erase
  paths there use the same code, but only iOS and macOS have been gone over.

Settings → Privacy turns off link previews, usage statistics and error reports.

The [privacy policy](https://statim.laibe.cc/privacy) lists everything that leaves the device, and to whom.
