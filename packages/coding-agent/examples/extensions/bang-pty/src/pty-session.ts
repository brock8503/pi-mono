import { chmodSync, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import * as nodePty from "node-pty";

const require = createRequire(import.meta.url);

export type Disposable = {
	dispose(): void;
};

export type PtyExitEvent = {
	exitCode: number;
	signal?: number;
};

export type PtyProcess = {
	write(data: string): void;
	resize(cols: number, rows: number): void;
	kill(signal?: string): void;
	onData(handler: (data: string) => void): Disposable;
	onExit(handler: (event: PtyExitEvent) => void): Disposable;
};

export type PtyFactory = (
	file: string,
	args: string[],
	options: {
		name: string;
		cols: number;
		rows: number;
		cwd: string;
		env: Record<string, string>;
	},
) => PtyProcess;

export type CreatePtySessionOptions = {
	cwd: string;
	shell: string;
	shellArgs?: string[];
	cols: number;
	rows: number;
	env: Record<string, string>;
	factory?: PtyFactory;
	onData?: (data: string) => void;
	onExit?: (event: PtyExitEvent) => void;
};

export type PtySession = {
	write(data: string): void;
	resize(cols: number, rows: number): void;
	kill(): void;
	dispose(): void;
};

export function createPtySession(options: CreatePtySessionOptions): PtySession {
	const factory = options.factory ?? defaultPtyFactory;
	const proc = factory(options.shell, options.shellArgs ?? getDefaultShellArgs(options.shell, options.env), {
		name: "xterm-256color",
		cols: Math.max(1, Math.floor(options.cols)),
		rows: Math.max(1, Math.floor(options.rows)),
		cwd: options.cwd,
		env: options.env,
	});

	const disposables: Disposable[] = [];
	disposables.push(proc.onData((data) => options.onData?.(data)));
	disposables.push(proc.onExit((event) => options.onExit?.(event)));

	return {
		write(data: string) {
			proc.write(data);
		},
		resize(cols: number, rows: number) {
			proc.resize(Math.max(1, Math.floor(cols)), Math.max(1, Math.floor(rows)));
		},
		kill() {
			proc.kill();
		},
		dispose() {
			for (const disposable of disposables.splice(0)) {
				disposable.dispose();
			}
		},
	};
}

function defaultPtyFactory(
	file: string,
	args: string[],
	options: {
		name: string;
		cols: number;
		rows: number;
		cwd: string;
		env: Record<string, string>;
	},
): PtyProcess {
	ensureNodePtySpawnHelperExecutable();
	return nodePty.spawn(file, args, options);
}

export function ensureNodePtySpawnHelperExecutable(): void {
	if (process.platform !== "darwin") return;

	const packageRoot = dirname(require.resolve("node-pty/package.json"));
	const helperPath = join(packageRoot, "prebuilds", `darwin-${process.arch}`, "spawn-helper");
	if (!existsSync(helperPath)) return;

	ensureExecutable(helperPath);
}

export function ensureExecutable(path: string): void {
	const stats = statSync(path);
	if ((stats.mode & 0o111) !== 0) return;
	chmodSync(path, stats.mode | 0o755);
}

export function getDefaultShell(): string {
	return process.env.PI_BANG_PTY_SHELL || process.env.SHELL || "/bin/sh";
}

export function getDefaultShellArgs(shell: string, env: Record<string, string | undefined> = process.env): string[] {
	const explicit = env.PI_BANG_PTY_SHELL_ARGS;
	if (explicit?.trim()) return splitShellArgs(explicit);

	const name = basename(shell).toLowerCase();
	if (name === "fish") return ["--login", "--interactive"];
	return ["-l", "-i"];
}

function splitShellArgs(value: string): string[] {
	return value.trim().split(/\s+/).filter(Boolean);
}

export function getDefaultPtyEnv(): Record<string, string> {
	const env: Record<string, string> = {};
	for (const [key, value] of Object.entries(process.env)) {
		if (typeof value === "string") env[key] = value;
	}
	env.TERM = env.TERM || "xterm-256color";
	return env;
}
