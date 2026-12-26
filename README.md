# Statim

An encrypted messenger for people who want their chats in one app, without signing up. Your account is twelve words made
on your device: no phone number, no server of ours between you and your chats.

- **One list** of XMTP, Nostr, Status, Telegram and Matrix chats.
- **A wallet** for Ethereum, Bitcoin and Solana, from the same words.
- **Apps** for iOS, Android, macOS, Windows and Linux.

Released builds send the developer anonymous usage statistics and error reports, never anything you write or read.
Settings → Privacy turns each off. The [privacy policy](https://statim.laibe.cc/privacy) lists it all.

[User guide](https://statim.laibe.cc/) · [Security](SECURITY.md) · [Disclaimer](https://statim.laibe.cc/disclaimer)

## Install

iPhone: [TestFlight](https://testflight.apple.com/join/kQGUUDUv). Android:
[Google Play](https://play.google.com/apps/testing/im.statim.app). Mac:
`brew install --cask alaibe/tap/statim`.

## Development

One Expo codebase; the desktop app is its web export in a Tauri window. You need:

- Node.js 24 (`.node-version`)
- Desktop: Rust (`rust-toolchain.toml`), and on Linux
  [Tauri's system libraries](https://v2.tauri.app/start/prerequisites/#linux)
- iOS: Xcode 27.2 with an iPhone simulator, and CocoaPods
- Android: its SDK and a JDK from 17 to 21

Expo Go can't run it.

```bash
npm install
./scripts/tdlib.sh ios
npx expo run:ios     # or: npm run desktop, which fetches TDLib itself
```

npm runs a dependency's install script only when `allowScripts` in `package.json` approves it. After a new one,
`npm install-scripts ls` lists it for `approve` or `deny`.

`AGENTS.md` lists the checks CI runs.

## Code signing policy

Release builds come only from `.forgejo/workflows/release.yml` at the tagged commit, with every file's SHA-256 in
`SHA256SUMS`. Committers, reviewers and approvers: [Anthony Laibe](https://github.com/alaibe).

## License

[MIT](LICENSE).
