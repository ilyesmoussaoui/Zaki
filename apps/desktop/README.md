# Desktop application

Tauri 2 around `apps/web`. It is the browser of exactly one server, and adds what a browser cannot do: printing without a dialog on A4 and ticket printers, USB scanners that do not type, trust in the server's own certificate, and an encrypted copy of the last lists. It holds no business rule and never validates a document.

## How it works

The window does not load the server's address. It loads `zaki://localhost`, answered by `src-tauri/src/proxy.rs`, which forwards to the server. Four things follow:

- **One version.** The screens always come from the server, so they match it. The application itself rarely needs an update.
- **Certificate.** A customer's server signs its own certificate. At the first start the application shows its 20-character code, a person compares it with the one `zaki.sh certificate` shows, and only that authority is trusted from then on. Nothing is installed in Windows.
- **Session.** The cookie stays in the Rust part, encrypted. No script can read it.
- **Offline.** Answers to a short list of read calls (`READABLE_OFFLINE`: products, prices, clients, stock) are kept for three days. When the server is away they come back with `x-zaki-copy-of`, and the page says from when they are. Everything else answers `server.unavailable`. Payroll, users and reports are never kept.

The key of the copy is in the keychain of the Windows or Mac user. Without a keychain nothing is kept after closing. Signing out deletes the copy.

## Printers and scanners

Each computer chooses its own in Settings, This computer. Screens call `printDocument` in `apps/web/src/desk/print.ts`, which also works in a browser.

- **Tickets** are ESC/POS made by the server, with Arabic as an image. They go untouched to an installed printer or to a network printer on port 9100.
- **Pages** are PDF. Windows draws them with its own PDF reader; Mac and Linux hand them to CUPS.
- **Scanners** that type like a keyboard need nothing. Those in "HID POS" mode are found by themselves, and serial ones are chosen by port. Both work with any keyboard language.

## Commands

    pnpm --filter @zaki/desktop tauri dev      # the first page needs a running server
    pnpm --filter @zaki/desktop tauri build    # installer for this system
    cd apps/desktop/src-tauri && cargo test

Building needs Rust and the [system packages of Tauri](https://tauri.app/start/prerequisites/). CI builds the Windows and Mac installers. They are not signed until a certificate is bought, so Windows shows a warning at the first start.

What a page may call is listed in `src-tauri/capabilities/`. A new command needs a line there, in `build.rs` and in `lib.rs`.
