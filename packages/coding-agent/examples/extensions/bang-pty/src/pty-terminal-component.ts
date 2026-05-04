import type { Component, Focusable } from "@mariozechner/pi-tui";
import type { PtySession } from "./pty-session.js";
import type { HeadlessTerminalBuffer } from "./terminal-buffer.js";

export type PtyTerminalComponentOptions = {
	session: PtySession;
	buffer: HeadlessTerminalBuffer;
	rows: number;
	requestRender: () => void;
};

export class PtyTerminalComponent implements Component, Focusable {
	focused = false;
	wantsKeyRelease = false;

	private readonly session: PtySession;
	private readonly buffer: HeadlessTerminalBuffer;
	private readonly rows: number;
	private readonly requestRender: () => void;
	private lastWidth?: number;

	constructor(options: PtyTerminalComponentOptions) {
		this.session = options.session;
		this.buffer = options.buffer;
		this.rows = Math.max(1, Math.floor(options.rows));
		this.requestRender = options.requestRender;
	}

	handleInput(data: string): void {
		this.session.write(data);
	}

	render(width: number): string[] {
		const cols = Math.max(1, Math.floor(width));
		if (cols !== this.lastWidth) {
			this.lastWidth = cols;
			this.buffer.resize(cols, this.rows);
			this.session.resize(cols, this.rows);
		}

		return this.buffer.render(cols, { focused: this.focused });
	}

	invalidate(): void {
		this.requestRender();
	}

	dispose(): void {
		this.session.dispose();
	}
}
