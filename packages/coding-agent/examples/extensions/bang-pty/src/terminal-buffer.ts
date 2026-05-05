import { CURSOR_MARKER, truncateToWidth } from "@mariozechner/pi-tui";
import type { Terminal as XtermTerminal } from "@xterm/headless";
import headless from "@xterm/headless";

const { Terminal } = headless;

export type TerminalBufferSize = {
	cols: number;
	rows: number;
};

export type RenderOptions = {
	focused?: boolean;
};

export class HeadlessTerminalBuffer {
	private readonly terminal: XtermTerminal;
	private cols: number;
	private rows: number;

	constructor(size: TerminalBufferSize) {
		this.cols = Math.max(1, size.cols);
		this.rows = Math.max(1, size.rows);
		this.terminal = new Terminal({
			cols: this.cols,
			rows: this.rows,
			allowProposedApi: true,
			convertEol: true,
			scrollback: 1000,
		});
	}

	write(data: string): Promise<void> {
		return new Promise((resolve) => {
			this.terminal.write(data, resolve);
		});
	}

	resize(cols: number, rows: number): void {
		const nextCols = Math.max(1, Math.floor(cols));
		const nextRows = Math.max(1, Math.floor(rows));
		if (nextCols === this.cols && nextRows === this.rows) return;

		this.cols = nextCols;
		this.rows = nextRows;
		this.terminal.resize(nextCols, nextRows);
	}

	getSize(): TerminalBufferSize {
		return { cols: this.cols, rows: this.rows };
	}

	getNormalBufferText(): string {
		const normal = this.terminal.buffer.normal;
		const lines: string[] = [];

		for (let row = 0; row < normal.length; row++) {
			lines.push(normal.getLine(row)?.translateToString(true) ?? "");
		}

		while (lines.length > 0 && lines[lines.length - 1] === "") {
			lines.pop();
		}

		return lines.join("\n");
	}

	render(width: number, options: RenderOptions = {}): string[] {
		const renderWidth = Math.max(1, Math.floor(width));
		if (renderWidth !== this.cols) {
			this.resize(renderWidth, this.rows);
		}

		const active = this.terminal.buffer.active;
		const lines: string[] = [];

		for (let row = 0; row < this.rows; row++) {
			const line = active.getLine(active.viewportY + row);
			let text = line?.translateToString(true) ?? "";

			if (options.focused && row === active.cursorY) {
				text = insertCursorMarker(text, active.cursorX);
			}

			lines.push(truncateToWidth(text, renderWidth, ""));
		}

		while (lines.length < this.rows) {
			lines.push("");
		}

		return lines;
	}
}

function insertCursorMarker(text: string, cursorX: number): string {
	const column = Math.max(0, cursorX);
	if (column >= text.length) {
		return `${text}${" ".repeat(column - text.length)}${CURSOR_MARKER}\x1b[7m \x1b[27m`;
	}

	const before = text.slice(0, column);
	const cursorChar = text[column] ?? " ";
	const after = text.slice(column + 1);
	return `${before}${CURSOR_MARKER}\x1b[7m${cursorChar}\x1b[27m${after}`;
}
