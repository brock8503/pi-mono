import { describe, expect, it, vi } from "vitest";
import { createPtySession, type PtyFactory, type PtyProcess } from "../src/pty-session.js";

function createFakePtyProcess(): PtyProcess & {
	dataHandler?: (data: string) => void;
	exitHandler?: (event: { exitCode: number; signal?: number }) => void;
	writes: string[];
	resizes: Array<{ cols: number; rows: number }>;
	killed: boolean;
} {
	return {
		writes: [],
		resizes: [],
		killed: false,
		write(data: string) {
			this.writes.push(data);
		},
		resize(cols: number, rows: number) {
			this.resizes.push({ cols, rows });
		},
		kill() {
			this.killed = true;
		},
		onData(handler: (data: string) => void) {
			this.dataHandler = handler;
			return { dispose: vi.fn() };
		},
		onExit(handler: (event: { exitCode: number; signal?: number }) => void) {
			this.exitHandler = handler;
			return { dispose: vi.fn() };
		},
	};
}

describe("createPtySession", () => {
	it("spawns the configured shell in the requested cwd", () => {
		const fakeProcess = createFakePtyProcess();
		const factory: PtyFactory = vi.fn(() => fakeProcess);

		createPtySession({
			cwd: "/tmp/project",
			shell: "/bin/zsh",
			cols: 80,
			rows: 24,
			env: { TERM: "xterm-256color" },
			factory,
		});

		expect(factory).toHaveBeenCalledWith("/bin/zsh", [], {
			name: "xterm-256color",
			cols: 80,
			rows: 24,
			cwd: "/tmp/project",
			env: { TERM: "xterm-256color" },
		});
	});

	it("forwards writes, resizes, output, exit, and kill", () => {
		const fakeProcess = createFakePtyProcess();
		const outputs: string[] = [];
		const exits: Array<{ exitCode: number; signal?: number }> = [];

		const session = createPtySession({
			cwd: "/tmp/project",
			shell: "/bin/bash",
			cols: 80,
			rows: 24,
			env: {},
			factory: () => fakeProcess,
			onData: (data) => outputs.push(data),
			onExit: (event) => exits.push(event),
		});

		session.write("ls\r");
		session.resize(100, 30);
		fakeProcess.dataHandler?.("output");
		fakeProcess.exitHandler?.({ exitCode: 0 });
		session.kill();

		expect(fakeProcess.writes).toEqual(["ls\r"]);
		expect(fakeProcess.resizes).toEqual([{ cols: 100, rows: 30 }]);
		expect(outputs).toEqual(["output"]);
		expect(exits).toEqual([{ exitCode: 0 }]);
		expect(fakeProcess.killed).toBe(true);
	});
});
