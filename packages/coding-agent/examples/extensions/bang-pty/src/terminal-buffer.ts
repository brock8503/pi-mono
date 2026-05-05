import { CURSOR_MARKER, truncateToWidth } from "@mariozechner/pi-tui";
import type { IBufferCell, IBufferLine, Terminal as XtermTerminal } from "@xterm/headless";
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
			const cursorX = options.focused && row === active.cursorY ? active.cursorX : undefined;
			const text = line ? renderLineWithAnsi(line, cursorX) : renderMissingLine(cursorX);

			lines.push(truncateToWidth(text, renderWidth, ""));
		}

		while (lines.length < this.rows) {
			lines.push("");
		}

		return lines;
	}
}

type CellStyle = {
	fgMode: number;
	fgColor: number;
	bgMode: number;
	bgColor: number;
	bold: boolean;
	dim: boolean;
	italic: boolean;
	underline: boolean;
	blink: boolean;
	inverse: boolean;
	invisible: boolean;
	strikethrough: boolean;
	overline: boolean;
	fgDefault: boolean;
	bgDefault: boolean;
	fgPalette: boolean;
	bgPalette: boolean;
	fgRgb: boolean;
	bgRgb: boolean;
};

const DEFAULT_STYLE_KEY = "default";

function renderLineWithAnsi(line: IBufferLine, cursorX?: number): string {
	const lastColumn = getLastVisibleColumn(line);
	let output = "";
	let currentStyleKey = DEFAULT_STYLE_KEY;

	for (let column = 0; column <= lastColumn; column++) {
		const cell = line.getCell(column);
		if (!cell || cell.getWidth() === 0) continue;

		const style = getCellStyle(cell);
		const nextStyleKey = getStyleKey(style);
		if (nextStyleKey !== currentStyleKey) {
			output += getSgrTransition(style, currentStyleKey);
			currentStyleKey = nextStyleKey;
		}

		const chars = cell.getChars() || " ";
		output += column === cursorX ? `${CURSOR_MARKER}\x1b[7m${chars}\x1b[27m` : chars;
	}

	if (currentStyleKey !== DEFAULT_STYLE_KEY) {
		output += "\x1b[0m";
	}

	if (cursorX !== undefined && cursorX > lastColumn) {
		output += `${" ".repeat(Math.max(0, cursorX - lastColumn - 1))}${CURSOR_MARKER}\x1b[7m \x1b[27m`;
	}

	return output;
}

function renderMissingLine(cursorX?: number): string {
	if (cursorX === undefined) return "";
	return `${" ".repeat(Math.max(0, cursorX))}${CURSOR_MARKER}\x1b[7m \x1b[27m`;
}

function getLastVisibleColumn(line: IBufferLine): number {
	for (let column = line.length - 1; column >= 0; column--) {
		const cell = line.getCell(column);
		if (!cell || cell.getWidth() === 0) continue;
		const chars = cell.getChars();
		if (chars !== "" && chars !== " ") return column;
	}
	return -1;
}

function getCellStyle(cell: IBufferCell): CellStyle {
	return {
		fgMode: cell.getFgColorMode(),
		fgColor: cell.getFgColor(),
		bgMode: cell.getBgColorMode(),
		bgColor: cell.getBgColor(),
		bold: Boolean(cell.isBold()),
		dim: Boolean(cell.isDim()),
		italic: Boolean(cell.isItalic()),
		underline: Boolean(cell.isUnderline()),
		blink: Boolean(cell.isBlink()),
		inverse: Boolean(cell.isInverse()),
		invisible: Boolean(cell.isInvisible()),
		strikethrough: Boolean(cell.isStrikethrough()),
		overline: Boolean(cell.isOverline()),
		fgDefault: cell.isFgDefault(),
		bgDefault: cell.isBgDefault(),
		fgPalette: cell.isFgPalette(),
		bgPalette: cell.isBgPalette(),
		fgRgb: cell.isFgRGB(),
		bgRgb: cell.isBgRGB(),
	};
}

function getStyleKey(style: CellStyle): string {
	if (
		style.fgDefault &&
		style.bgDefault &&
		!style.bold &&
		!style.dim &&
		!style.italic &&
		!style.underline &&
		!style.blink &&
		!style.inverse &&
		!style.invisible &&
		!style.strikethrough &&
		!style.overline
	) {
		return DEFAULT_STYLE_KEY;
	}

	return JSON.stringify(style);
}

function getSgrTransition(style: CellStyle, currentStyleKey: string): string {
	if (getStyleKey(style) === DEFAULT_STYLE_KEY) return "\x1b[0m";

	const codes = getSgrCodes(style);
	if (currentStyleKey === DEFAULT_STYLE_KEY) return `\x1b[${codes.join(";")}m`;
	return `\x1b[0;${codes.join(";")}m`;
}

function getSgrCodes(style: CellStyle): string[] {
	const codes: string[] = [];
	if (style.bold) codes.push("1");
	if (style.dim) codes.push("2");
	if (style.italic) codes.push("3");
	if (style.underline) codes.push("4");
	if (style.blink) codes.push("5");
	if (style.inverse) codes.push("7");
	if (style.invisible) codes.push("8");
	if (style.strikethrough) codes.push("9");
	if (style.overline) codes.push("53");

	const foreground = getForegroundSgrCode(style);
	if (foreground) codes.push(foreground);

	const background = getBackgroundSgrCode(style);
	if (background) codes.push(background);

	return codes;
}

function getForegroundSgrCode(style: CellStyle): string | undefined {
	if (style.fgDefault) return undefined;
	if (style.fgRgb) return getRgbSgrCode("38", style.fgColor);
	if (!style.fgPalette) return undefined;
	return getPaletteSgrCode(style.fgColor, 30, 90, "38");
}

function getBackgroundSgrCode(style: CellStyle): string | undefined {
	if (style.bgDefault) return undefined;
	if (style.bgRgb) return getRgbSgrCode("48", style.bgColor);
	if (!style.bgPalette) return undefined;
	return getPaletteSgrCode(style.bgColor, 40, 100, "48");
}

function getPaletteSgrCode(color: number, base: number, brightBase: number, extendedPrefix: "38" | "48"): string {
	if (color >= 0 && color <= 7) return String(base + color);
	if (color >= 8 && color <= 15) return String(brightBase + color - 8);
	return `${extendedPrefix};5;${color}`;
}

function getRgbSgrCode(prefix: "38" | "48", color: number): string {
	const red = (color >> 16) & 0xff;
	const green = (color >> 8) & 0xff;
	const blue = color & 0xff;
	return `${prefix};2;${red};${green};${blue}`;
}
