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
import { isBangPtyTrigger, isBangPtyUserBashTrigger } from "./trigger.js";

export type OpenTerminalOptions = {
	rows: number;
	shell?: string;
	shellArgs?: string[];
	factory?: PtyFactory;
	setActiveSession?: (session: PtySession | undefined) => void;
};

export type OpenTerminalResult = number | null | { exitCode: number | null; output?: string };

export type RegisterBangPtyOptions = OpenTerminalOptions & {
	openTerminal?: (ctx: ExtensionContext, options: OpenTerminalOptions) => Promise<OpenTerminalResult>;
};

const STATUS_ID = "bang-pty";
const OUTPUT_CUSTOM_TYPE = "bang-pty-output";
const MAX_CAPTURE_LINES = 2000;
const MAX_CAPTURE_BYTES = 50 * 1024;

export default function (pi: ExtensionAPI): void {
	registerBangPtyExtension(pi);
}

export function registerBangPtyExtension(pi: ExtensionAPI, options: Partial<RegisterBangPtyOptions> = {}): void {
	let activeSession: PtySession | undefined;
	let launching = false;
	const rows = options.rows ?? getDefaultRows();
	const openTerminal = options.openTerminal ?? openBangPtyTerminal;

	async function launchTerminal(
		ctx: ExtensionContext,
		launchOptions: { displayCapturedOutput: boolean },
	): Promise<{ output: string; exitCode: number }> {
		if (!ctx.hasUI) {
			const output = "PTY shell requires interactive Pi TUI mode.";
			ctx.ui.notify(output, "warning");
			return { output, exitCode: 1 };
		}

		if (launching || activeSession) {
			const output = "PTY shell is already active.";
			ctx.ui.notify(output, "warning");
			return { output, exitCode: 1 };
		}

		launching = true;
		ctx.ui.setStatus(STATUS_ID, ctx.ui.theme.fg("accent", "pty"));

		try {
			const terminalResult = normalizeOpenTerminalResult(
				await openTerminal(ctx, {
					rows,
					shell: options.shell,
					shellArgs: options.shellArgs,
					factory: options.factory,
					setActiveSession: (session) => {
						activeSession = session;
					},
				}),
			);
			const captured = prepareCapturedOutput(terminalResult.output);
			sendCapturedOutput(pi, captured, launchOptions.displayCapturedOutput);
			return {
				output: captured?.text ?? "",
				exitCode: terminalResult.exitCode,
			};
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			const output = `PTY shell failed to start: ${message}`;
			ctx.ui.notify(output, "error");
			return { output, exitCode: 1 };
		} finally {
			launching = false;
			activeSession = undefined;
			ctx.ui.setStatus(STATUS_ID, undefined);
		}
	}

	pi.on("input", async (event, ctx) => {
		if (!isBangPtyTrigger(event.text)) {
			return { action: "continue" };
		}

		await launchTerminal(ctx, { displayCapturedOutput: true });
		return { action: "handled" };
	});

	pi.on("user_bash", async (event, ctx) => {
		if (!isBangPtyUserBashTrigger(event.command, event.excludeFromContext)) {
			return;
		}

		const result = await launchTerminal(ctx, { displayCapturedOutput: false });
		return {
			result: {
				output: result.output,
				exitCode: result.exitCode,
				cancelled: false,
				truncated: false,
			},
		};
	});

	pi.on("session_shutdown", async () => {
		activeSession?.kill();
		activeSession = undefined;
	});
}

export async function openBangPtyTerminal(
	ctx: ExtensionContext,
	options: OpenTerminalOptions,
): Promise<OpenTerminalResult> {
	const shell = options.shell ?? getDefaultShell();
	const rows = Math.max(1, Math.floor(options.rows));
	const cols = Math.max(1, Math.floor(process.stdout.columns ?? 80));
	const env = getDefaultPtyEnv();

	return ctx.ui.custom<{ exitCode: number | null; output: string }>((tui, _theme, _keybindings, done) => {
		const buffer = new HeadlessTerminalBuffer({ cols, rows });
		let completed = false;
		let writeChain = Promise.resolve();

		const session = createPtySession({
			cwd: ctx.cwd,
			shell,
			shellArgs: options.shellArgs,
			cols,
			rows,
			env,
			factory: options.factory,
			onData: (data) => {
				writeChain = writeChain.then(() => buffer.write(data)).then(() => tui.requestRender());
			},
			onExit: (event) => {
				if (completed) return;
				completed = true;
				options.setActiveSession?.(undefined);
				void writeChain.finally(() => {
					done({ exitCode: event.exitCode, output: buffer.getNormalBufferText() });
				});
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

function normalizeOpenTerminalResult(result: OpenTerminalResult): { exitCode: number; output: string } {
	if (typeof result === "number" || result === null) {
		return { exitCode: result ?? 0, output: "" };
	}

	return { exitCode: result.exitCode ?? 0, output: result.output ?? "" };
}

type CapturedOutput = {
	text: string;
	truncated: boolean;
	originalBytes: number;
	originalLines: number;
};

function prepareCapturedOutput(output: string): CapturedOutput | undefined {
	if (output.trim().length === 0) return undefined;
	return truncateCapturedOutput(output);
}

function sendCapturedOutput(pi: ExtensionAPI, captured: CapturedOutput | undefined, display: boolean): void {
	if (!captured) return;

	pi.sendMessage({
		customType: OUTPUT_CUSTOM_TYPE,
		content: captured.text,
		display,
		details: {
			truncated: captured.truncated,
			originalBytes: captured.originalBytes,
			originalLines: captured.originalLines,
		},
	});
}

function truncateCapturedOutput(output: string): CapturedOutput {
	const lines = output.split("\n");
	const originalLines = lines.length;
	const originalBytes = Buffer.byteLength(output, "utf8");
	let selected = lines.slice(-MAX_CAPTURE_LINES);
	let text = selected.join("\n");

	while (selected.length > 1 && Buffer.byteLength(text, "utf8") > MAX_CAPTURE_BYTES) {
		selected = selected.slice(1);
		text = selected.join("\n");
	}

	if (Buffer.byteLength(text, "utf8") > MAX_CAPTURE_BYTES) {
		text = text.slice(Math.max(0, text.length - MAX_CAPTURE_BYTES));
	}

	const truncated = selected.length < lines.length || originalBytes > Buffer.byteLength(text, "utf8");
	if (!truncated) return { text, truncated, originalBytes, originalLines };

	return {
		text: `[truncated to last ${selected.length} lines / ${Buffer.byteLength(text, "utf8")} bytes]\n${text}`,
		truncated,
		originalBytes,
		originalLines,
	};
}

function getDefaultRows(): number {
	const fromEnv = Number.parseInt(process.env.PI_BANG_PTY_ROWS ?? "", 10);
	if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv;
	return Math.max(10, Math.min(40, (process.stdout.rows ?? 30) - 6));
}
