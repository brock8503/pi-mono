import { describe, expect, it, vi } from "vitest";
import type { PtySession } from "../src/pty-session.js";
import { PtyTerminalComponent } from "../src/pty-terminal-component.js";
import { HeadlessTerminalBuffer } from "../src/terminal-buffer.js";

function createFakeSession(): PtySession & {
	writes: string[];
	resizes: Array<{ cols: number; rows: number }>;
	killed: boolean;
	disposed: boolean;
} {
	return {
		writes: [],
		resizes: [],
		killed: false,
		disposed: false,
		write(data: string) {
			this.writes.push(data);
		},
		resize(cols: number, rows: number) {
			this.resizes.push({ cols, rows });
		},
		kill() {
			this.killed = true;
		},
		dispose() {
			this.disposed = true;
		},
	};
}

describe("PtyTerminalComponent", () => {
	it("forwards raw input to the pty session", () => {
		const session = createFakeSession();
		const buffer = new HeadlessTerminalBuffer({ cols: 20, rows: 4 });
		const component = new PtyTerminalComponent({ session, buffer, rows: 4, requestRender: vi.fn() });

		component.handleInput("abc");
		component.handleInput("\r");
		component.handleInput("\x03");

		expect(session.writes).toEqual(["abc", "\r", "\x03"]);
	});

	it("renders terminal buffer output", async () => {
		const session = createFakeSession();
		const buffer = new HeadlessTerminalBuffer({ cols: 20, rows: 4 });
		const component = new PtyTerminalComponent({ session, buffer, rows: 4, requestRender: vi.fn() });

		await buffer.write("hello from pty");

		expect(component.render(20)[0]).toBe("hello from pty");
	});

	it("resizes both buffer and pty session when render width changes", () => {
		const session = createFakeSession();
		const buffer = new HeadlessTerminalBuffer({ cols: 20, rows: 4 });
		const component = new PtyTerminalComponent({ session, buffer, rows: 4, requestRender: vi.fn() });

		component.render(30);

		expect(buffer.getSize()).toEqual({ cols: 30, rows: 4 });
		expect(session.resizes).toEqual([{ cols: 30, rows: 4 }]);
	});

	it("disposes the pty session", () => {
		const session = createFakeSession();
		const buffer = new HeadlessTerminalBuffer({ cols: 20, rows: 4 });
		const component = new PtyTerminalComponent({ session, buffer, rows: 4, requestRender: vi.fn() });

		component.dispose();

		expect(session.disposed).toBe(true);
	});
});
