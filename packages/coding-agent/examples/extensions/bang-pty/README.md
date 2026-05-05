# Bang PTY Shell Proxy

Type exactly `!!!` in Pi to open a PTY-backed terminal session inside Pi. The terminal session receives raw key input through a Pi custom UI component and renders output through `@xterm/headless`, including ANSI foreground/background colors and common text styles. When the shell exits, the extension captures the final normal terminal buffer, excluding alternate-screen contents from programs like Vim, and appends it as a custom message for future model calls.

## Install dependencies

```bash
cd packages/coding-agent/examples/extensions/bang-pty
npm install
```

`node-pty` is a native module. If installation fails, install your platform's normal Node native build tooling, then run `npm install` again.

The local package depends on `@mariozechner/pi-coding-agent` through a relative `file:../../..` dependency for TypeScript extension types. Build the coding-agent package once before standalone typechecking if `dist/index.d.ts` is missing:

```bash
cd packages/coding-agent
npm run build
```

## Run

From the Pi monorepo root:

```bash
pi --extension packages/coding-agent/examples/extensions/bang-pty/src/index.ts
```

Then type exactly:

```text
!!!
```

Non-exact prompts such as `!!! ls` and `hello !!!` are not intercepted.

## Manual checks

Inside the PTY session:

```bash
printf 'hello from pty\n'
```

Expected: the text appears in the terminal component. After the shell exits, the final normal-buffer contents are appended to the conversation as `bang-pty-output` so future model calls can use them. The custom message content is the captured terminal text itself, without an explanatory prefix.

```bash
printf '\033[2J\033[Htop-left'
```

Expected: the terminal component clears and shows `top-left` at the first row.

```bash
vim /tmp/pi-bang-pty-check.txt
```

Expected: Vim opens in the PTY component. Insert text, save, quit, and confirm Pi returns to normal after `:wq`.

```bash
exit
```

Expected: the PTY component closes and normal Pi input returns.

## Environment variables

- `PI_BANG_PTY_SHELL` — shell executable. Defaults to `$SHELL`, then `/bin/sh`.
- `PI_BANG_PTY_ROWS` — number of rows to allocate for the terminal component. Defaults to terminal height minus Pi chrome, clamped to 10–40 rows.
