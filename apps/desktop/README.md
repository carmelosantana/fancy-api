# Fancy for the desktop

A window on the same web app that runs on a server. The [Tauri](https://tauri.app) shell in
`src-tauri/` starts it for one person on `127.0.0.1` and signs in by itself.

```
fancy                      the shell: window, tray, one copy per user
└─ fancy-server            Node.js, unchanged, from nodejs.org
   └─ server/main.cjs      starts the web app and hands a session to the shell
      └─ server/apps/web   the build of apps/web
```

| Question | Answer |
|---|---|
| Where is the data? | `fancy.db` in `~/.local/share/com.carmelosantana.fancy` or `~/Library/Application Support/com.carmelosantana.fancy`, readable by its owner only |
| How does it sign in? | Each start makes a new random password that never leaves the server's process. The server signs in with it once and gives the session to the shell, which puts it in the window. Nobody else is signed in. |
| What can the page do? | Nothing beyond a web page. It has no Tauri commands and cannot leave Fancy. `https` links open in the browser. |
| What can other programs do? | What any anonymous caller can: read public APIs. Anything else needs a token. |
| What if the port is taken? | On the first start it takes the next free one from 32629. Later it asks, because agents are set up with the old one. |
| When does the server end? | With the shell, however that ends: closing its input stops it. |

## Build

You need Rust, and on Linux the
[packages that Tauri lists](https://tauri.app/start/prerequisites/). Then, from the repository's root:

```bash
pnpm install
pnpm desktop        # finished apps in apps/desktop/dist
pnpm desktop:e2e    # drives the real window
```

`scripts/downloads.json` lists everything a build downloads, with checksums. For a new Node.js, take
the checksums from its signed `SHASUMS256.txt.asc`.

## Release

1. Set the version in the root `package.json` and merge it.
2. Tag it: `git tag v1.2.3 && git push origin v1.2.3`. The Desktop workflow drafts a release with the Linux
   downloads.
3. On a Mac: `pnpm desktop`, then `apps/desktop/mac/archive.sh`. The Mac user with the Apple account then runs
   `/Users/Shared/fancy/sign.sh`, which signs the app and has Apple check it.
4. `apps/desktop/mac/image.sh <signed Fancy.zip> 1.2.3` makes `dist/Fancy-mac-arm64.dmg`. Add it to the draft:
   `gh release upload v1.2.3 dist/Fancy-mac-arm64.dmg`.
5. Publish the draft. The website and the README link to the latest release.
