import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";
import {
	createPtySession,
	getDefaultPtyEnv,
	getDefaultShell,
	type PtyFactory,
	type PtySession,
} from "./pty-session.js";
import { PtyTerminalComponent } from "./pty-terminal-component.js";
import { HeadlessTerminalBuffer } from "./terminal-buffer.js";
import { isBangPtyTrigger } from "./trigger.js";

export type OpenTerminalOptions = {
	rows: number;
	shell?: string;
	factory?: PtyFactory;
	setActiveSession?: (session: PtySession | undefined) => void;
};

export type RegisterBangPtyOptions = OpenTerminalOptions & {
	openTerminal?: (ctx: ExtensionContext, options: OpenTerminalOptions) => Promise<number | null>;
};

const STATUS_ID = "bang-pty";

export default function (pi: ExtensionAPI): void {
	registerBangPtyExtension(pi);
}

export function registerBangPtyExtension(pi: ExtensionAPI, options: Partial<RegisterBangPtyOptions> = {}): void {
	let activeSession: PtySession | undefined;
	let launching = false;
	const rows = options.rows ?? getDefaultRows();
	const openTerminal = options.openTerminal ?? openBangPtyTerminal;

	pi.on("input", async (event, ctx) => {
		if (!isBangPtyTrigger(event.text)) {
			return { action: "continue" };
		}

		if (!ctx.hasUI) {
			ctx.ui.notify("PTY shell requires interactive Pi TUI mode.", "warning");
			return { action: "handled" };
		}

		if (launching || activeSession) {
			ctx.ui.notify("PTY shell is already active.", "warning");
			return { action: "handled" };
		}

		launching = true;
		ctx.ui.setStatus(STATUS_ID, ctx.ui.theme.fg("accent", "pty"));

		try {
			await openTerminal(ctx, {
				rows,
				shell: options.shell,
				factory: options.factory,
				setActiveSession: (session) => {
					activeSession = session;
				},
			});
		} finally {
			launching = false;
			activeSession = undefined;
			ctx.ui.setStatus(STATUS_ID, undefined);
		}

		return { action: "handled" };
	});

	pi.on("session_shutdown", async () => {
		activeSession?.kill();
		activeSession = undefined;
	});
}

export async function openBangPtyTerminal(ctx: ExtensionContext, options: OpenTerminalOptions): Promise<number | null> {
	const shell = options.shell ?? getDefaultShell();
	const rows = Math.max(1, Math.floor(options.rows));
	const cols = Math.max(1, Math.floor(process.stdout.columns ?? 80));

	return ctx.ui.custom<number | null>((tui, _theme, _keybindings, done) => {
		const buffer = new HeadlessTerminalBuffer({ cols, rows });
		let completed = false;

		const session = createPtySession({
			cwd: ctx.cwd,
			shell,
			cols,
			rows,
			env: getDefaultPtyEnv(),
			factory: options.factory,
			onData: (data) => {
				void buffer.write(data).then(() => tui.requestRender());
			},
			onExit: (event) => {
				if (completed) return;
				completed = true;
				options.setActiveSession?.(undefined);
				done(event.exitCode);
			},
		});

		options.setActiveSession?.(session);

		return new PtyTerminalComponent({
			session,
			buffer,
			rows,
			requestRender: () => tui.requestRender(),
		});
	});
}

function getDefaultRows(): number {
	const fromEnv = Number.parseInt(process.env.PI_BANG_PTY_ROWS ?? "", 10);
	if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv;
	return Math.max(10, Math.min(40, (process.stdout.rows ?? 30) - 6));
}
