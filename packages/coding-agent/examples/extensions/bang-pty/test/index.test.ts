import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { registerBangPtyExtension } from "../src/index.js";
import type { PtySession } from "../src/pty-session.js";

type Handler = (event: any, ctx: any) => unknown | Promise<unknown>;

function createFakePi() {
	const handlers = new Map<string, Handler>();
	const sendMessage = vi.fn();
	const pi = {
		on: vi.fn((name: string, handler: Handler) => {
			handlers.set(name, handler);
		}),
		sendMessage,
	} as unknown as ExtensionAPI;
	return { pi, handlers, sendMessage };
}

function createFakeContext() {
	return {
		cwd: "/tmp/project",
		hasUI: true,
		ui: {
			notify: vi.fn(),
			custom: vi.fn(async () => 0),
			setStatus: vi.fn(),
			theme: {
				fg: (_name: string, text: string) => text,
			},
		},
	};
}

function createFakeSession(): PtySession & { killed: boolean } {
	return {
		killed: false,
		write: vi.fn(),
		resize: vi.fn(),
		kill() {
			this.killed = true;
		},
		dispose: vi.fn(),
	};
}

describe("registerBangPtyExtension", () => {
	it("registers input and shutdown handlers", () => {
		const { pi } = createFakePi();

		registerBangPtyExtension(pi, { rows: 4 });

		expect(pi.on).toHaveBeenCalledWith("input", expect.any(Function));
		expect(pi.on).toHaveBeenCalledWith("user_bash", expect.any(Function));
		expect(pi.on).toHaveBeenCalledWith("session_shutdown", expect.any(Function));
	});

	it("continues normal Pi processing for non-exact trigger text", async () => {
		const { pi, handlers } = createFakePi();
		const ctx = createFakeContext();
		registerBangPtyExtension(pi, { rows: 4 });

		const result = await handlers.get("input")?.({ text: "!!! ls", source: "interactive" }, ctx);

		expect(result).toEqual({ action: "continue" });
		expect(ctx.ui.custom).not.toHaveBeenCalled();
	});

	it("handles exact trigger text and opens custom UI", async () => {
		const { pi, handlers } = createFakePi();
		const ctx = createFakeContext();
		const openTerminal = vi.fn(async () => 0);
		registerBangPtyExtension(pi, { rows: 4, openTerminal });

		const result = await handlers.get("input")?.({ text: "!!!", source: "interactive" }, ctx);

		expect(result).toEqual({ action: "handled" });
		expect(openTerminal).toHaveBeenCalledWith(ctx, expect.objectContaining({ rows: 4 }));
	});

	it("handles exact trigger without UI by showing a notification", async () => {
		const { pi, handlers } = createFakePi();
		const ctx = createFakeContext();
		ctx.hasUI = false;
		registerBangPtyExtension(pi, { rows: 4 });

		const result = await handlers.get("input")?.({ text: "!!!", source: "interactive" }, ctx);

		expect(result).toEqual({ action: "handled" });
		expect(ctx.ui.notify).toHaveBeenCalledWith("PTY shell requires interactive Pi TUI mode.", "warning");
	});

	it("handles Pi's parsed interactive !!! user_bash event and opens custom UI", async () => {
		const { pi, handlers } = createFakePi();
		const ctx = createFakeContext();
		const openTerminal = vi.fn(async () => 0);
		registerBangPtyExtension(pi, { rows: 4, openTerminal });

		const result = await handlers.get("user_bash")?.(
			{ type: "user_bash", command: "!", excludeFromContext: true, cwd: "/tmp/project" },
			ctx,
		);

		expect(result).toEqual({
			result: {
				output: "",
				exitCode: 0,
				cancelled: false,
				truncated: false,
			},
		});
		expect(openTerminal).toHaveBeenCalledWith(ctx, expect.objectContaining({ rows: 4 }));
	});

	it("does not intercept unrelated user_bash events", async () => {
		const { pi, handlers } = createFakePi();
		const ctx = createFakeContext();
		const openTerminal = vi.fn(async () => 0);
		registerBangPtyExtension(pi, { rows: 4, openTerminal });

		const visibleBangResult = await handlers.get("user_bash")?.(
			{ type: "user_bash", command: "!", excludeFromContext: false, cwd: "/tmp/project" },
			ctx,
		);
		const hiddenLsResult = await handlers.get("user_bash")?.(
			{ type: "user_bash", command: "ls", excludeFromContext: true, cwd: "/tmp/project" },
			ctx,
		);

		expect(visibleBangResult).toBeUndefined();
		expect(hiddenLsResult).toBeUndefined();
		expect(openTerminal).not.toHaveBeenCalled();
	});

	it("returns captured PTY output in the user_bash card and hides the context copy", async () => {
		const { pi, handlers, sendMessage } = createFakePi();
		const ctx = createFakeContext();
		const output = '$ echo "hello world"\nhello world\n$ exit';
		const openTerminal = vi.fn(async () => ({ exitCode: 0, output }));
		registerBangPtyExtension(pi, { rows: 4, openTerminal });

		const result = await handlers.get("user_bash")?.(
			{ type: "user_bash", command: "!", excludeFromContext: true, cwd: "/tmp/project" },
			ctx,
		);

		expect(result).toEqual({
			result: {
				output,
				exitCode: 0,
				cancelled: false,
				truncated: false,
			},
		});
		expect(sendMessage).toHaveBeenCalledWith({
			customType: "bang-pty-output",
			content: output,
			display: false,
			details: {
				truncated: false,
				originalBytes: 39,
				originalLines: 3,
			},
		});
	});

	it("does not send an empty PTY output message", async () => {
		const { pi, handlers, sendMessage } = createFakePi();
		const ctx = createFakeContext();
		const openTerminal = vi.fn(async () => ({ exitCode: 0, output: "\n\n" }));
		registerBangPtyExtension(pi, { rows: 4, openTerminal });

		await handlers.get("user_bash")?.(
			{ type: "user_bash", command: "!", excludeFromContext: true, cwd: "/tmp/project" },
			ctx,
		);

		expect(sendMessage).not.toHaveBeenCalled();
	});

	it("returns an error bash result when PTY launch fails so Pi does not fall through to $ !", async () => {
		const { pi, handlers } = createFakePi();
		const ctx = createFakeContext();
		const openTerminal = vi.fn(async () => {
			throw new Error("posix_spawnp failed.");
		});
		registerBangPtyExtension(pi, { rows: 4, openTerminal });

		const result = await handlers.get("user_bash")?.(
			{ type: "user_bash", command: "!", excludeFromContext: true, cwd: "/tmp/project" },
			ctx,
		);

		expect(result).toEqual({
			result: {
				output: "PTY shell failed to start: posix_spawnp failed.",
				exitCode: 1,
				cancelled: false,
				truncated: false,
			},
		});
		expect(ctx.ui.notify).toHaveBeenCalledWith("PTY shell failed to start: posix_spawnp failed.", "error");
	});

	it("kills the active PTY session during session shutdown", async () => {
		const { pi, handlers } = createFakePi();
		const ctx = createFakeContext();
		const session = createFakeSession();
		const openTerminal = vi.fn(async (_ctx, options) => {
			options.setActiveSession(session);
			return 0;
		});
		registerBangPtyExtension(pi, { rows: 4, openTerminal });

		await handlers.get("input")?.({ text: "!!!", source: "interactive" }, ctx);
		await handlers.get("session_shutdown")?.({ reason: "quit" }, ctx);

		expect(session.killed).toBe(false);
	});

	it("kills an active PTY session if shutdown happens before terminal closes", async () => {
		const { pi, handlers } = createFakePi();
		const ctx = createFakeContext();
		const session = createFakeSession();
		let resolveOpenTerminal: ((value: number) => void) | undefined;
		const openTerminal = vi.fn(
			(_ctx, options) =>
				new Promise<number>((resolve) => {
					resolveOpenTerminal = resolve;
					options.setActiveSession(session);
				}),
		);
		registerBangPtyExtension(pi, { rows: 4, openTerminal });

		const inputPromise = handlers.get("input")?.({ text: "!!!", source: "interactive" }, ctx);
		await handlers.get("session_shutdown")?.({ reason: "quit" }, ctx);
		resolveOpenTerminal?.(0);
		await inputPromise;

		expect(session.killed).toBe(true);
	});
});
