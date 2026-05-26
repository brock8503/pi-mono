/**
 * Vim Editor - vim-like modal editing extension
 *
 * Usage: pi --extension ./examples/extensions/vim-editor.ts
 *
 * Modes: normal, insert, visual (char), visual line
 * Motions: h/j/k/l, w/b/e, W/B/E, 0/$, ^, gg/G, f/F/t/T
 * Operators: d/y/c with motions, dd/yy/cc, D/C/Y
 * Commands: i/a/A/I, o/O, x/X, r, p/P, u, J, .
 * Count prefix: 3w, 2dd, 5j, etc.
 */

import { CustomEditor, type ExtensionAPI } from "@mariozechner/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth } from "@mariozechner/pi-tui";

type Mode = "insert" | "normal" | "visual" | "visual-line";

interface YankRegister {
	text: string;
	type: "char" | "line";
}

interface VisualState {
	anchorLine: number;
	anchorCol: number;
}

const DELEGATED_MOTIONS: Record<string, string> = {
	h: "\x1b[D",
	l: "\x1b[C",
	j: "\x1b[B",
	k: "\x1b[A",
	"0": "\x01",
	w: "\x1bf",
	b: "\x1bb",
};

class VimEditor extends CustomEditor {
	private mode: Mode = "insert";
	private pendingOp: string | null = null;
	private pendingCount: string = "";
	private awaitingChar: string | null = null;
	private yankRegister: YankRegister = { text: "", type: "char" };
	private visualState: VisualState | null = null;
	private lastEdit: string[] | null = null;
	private recording: string[] | null = null;
	private lastInsertText: string[] | null = null;

	handleInput(data: string): void {
		if (this.mode === "insert") {
			if (matchesKey(data, "escape")) {
				this.mode = "normal";
				// Move cursor left (vim behavior)
				super.handleInput("\x1b[D");
				// Finalize dot-repeat recording
				if (this.recording !== null) {
					if (this.lastInsertText) {
						this.recording.push(...this.lastInsertText);
					}
					this.recording.push("\x1b");
					this.lastEdit = this.recording;
					this.recording = null;
				}
				this.lastInsertText = null;
				this.tui.requestRender();
				return;
			}
			// Record for dot-repeat if recording
			if (this.lastInsertText) {
				this.lastInsertText.push(data);
			}
			super.handleInput(data);
			return;
		}

		this.handleNormalInput(data);
	}

	private handleNormalInput(data: string): void {
		// Escape: cancel visual/pending state, or pass to super
		if (matchesKey(data, "escape")) {
			if (this.mode === "visual" || this.mode === "visual-line") {
				this.mode = "normal";
				this.visualState = null;
				this.pendingOp = null;
				this.pendingCount = "";
				this.awaitingChar = null;
				this.tui.requestRender();
				return;
			}
			if (this.pendingOp || this.pendingCount || this.awaitingChar) {
				this.pendingOp = null;
				this.pendingCount = "";
				this.awaitingChar = null;
				this.tui.requestRender();
				return;
			}
			super.handleInput(data);
			return;
		}

		// Ctrl+C always passes through
		if (data === "\x03") {
			super.handleInput(data);
			return;
		}

		// Awaiting char for multi-key commands
		if (this.awaitingChar !== null) {
			this.handleAwaitingChar(data);
			return;
		}

		// Count digits
		if (this.isCountDigit(data)) {
			this.pendingCount += data;
			this.tui.requestRender();
			return;
		}

		// Operator pending
		if (this.pendingOp !== null) {
			this.handleOperatorPending(data);
			return;
		}

		// Visual mode
		if (this.mode === "visual" || this.mode === "visual-line") {
			this.handleVisualInput(data);
			return;
		}

		// Normal mode
		this.handleNormalCommand(data);
	}

	private isCountDigit(data: string): boolean {
		if (data.length !== 1) return false;
		const ch = data.charCodeAt(0);
		if (ch >= 49 && ch <= 57) return true; // 1-9
		if (ch === 48 && this.pendingCount.length > 0) return true; // 0 only if count started
		return false;
	}

	private getCount(): number {
		const c = this.pendingCount;
		this.pendingCount = "";
		if (c.length === 0) return 1;
		const n = parseInt(c, 10);
		return isNaN(n) || n < 1 ? 1 : n;
	}

	private moveCursorTo(targetLine: number, targetCol: number): void {
		const lines = this.getLines();
		const maxLine = Math.max(0, lines.length - 1);
		targetLine = Math.max(0, Math.min(targetLine, maxLine));
		const lineLen = lines[targetLine]?.length ?? 0;
		targetCol = Math.max(0, Math.min(targetCol, lineLen));

		const cursor = this.getCursor();
		const lineDiff = targetLine - cursor.line;

		if (lineDiff > 0) {
			for (let i = 0; i < lineDiff; i++) super.handleInput("\x1b[B");
		} else if (lineDiff < 0) {
			for (let i = 0; i < -lineDiff; i++) super.handleInput("\x1b[A");
		}

		// Go to line start
		super.handleInput("\x01");
		// Move right to target col
		for (let i = 0; i < targetCol; i++) super.handleInput("\x1b[C");
	}

	private handleNormalCommand(data: string): void {
		const count = this.getCount();

		// Delegated motions
		if (data in DELEGATED_MOTIONS) {
			const seq = DELEGATED_MOTIONS[data]!;
			for (let i = 0; i < count; i++) super.handleInput(seq);
			return;
		}

		// Page scroll
		if (data === "\x04") {
			// Ctrl+D = page down
			for (let i = 0; i < count; i++) super.handleInput("\x1b[6~");
			return;
		}
		if (data === "\x15") {
			// Ctrl+U = page up
			for (let i = 0; i < count; i++) super.handleInput("\x1b[5~");
			return;
		}

		// Mode switches
		switch (data) {
			case "i":
				this.startRecordingEdit(["i"]);
				this.enterInsertMode();
				return;
			case "a":
				this.startRecordingEdit(["a"]);
				super.handleInput("\x1b[C");
				this.enterInsertMode();
				return;
			case "A":
				this.startRecordingEdit(["A"]);
				super.handleInput("\x05");
				this.enterInsertMode();
				return;
			case "I":
				this.startRecordingEdit(["I"]);
				this.motionFirstNonWhitespace();
				this.enterInsertMode();
				return;
			case "o":
				this.startRecordingEdit(["o"]);
				super.handleInput("\x05");
				super.handleInput("\n");
				this.enterInsertMode();
				return;
			case "O":
				this.startRecordingEdit(["O"]);
				super.handleInput("\x01");
				super.handleInput("\n");
				super.handleInput("\x1b[A");
				this.enterInsertMode();
				return;
		}

		// Operators — preserve count for the motion that follows
		if (data === "d" || data === "y" || data === "c") {
			this.pendingOp = data;
			if (count > 1) this.pendingCount = String(count);
			this.startRecordingEdit([data]);
			this.tui.requestRender();
			return;
		}

		// Direct motions
		switch (data) {
			case "e": {
				const pos = this.motionEndOfWord(count);
				if (pos) this.moveCursorTo(pos.line, pos.col);
				return;
			}
			case "W": {
				const pos = this.motionBigWordForward(count);
				if (pos) this.moveCursorTo(pos.line, pos.col);
				return;
			}
			case "B": {
				const pos = this.motionBigWordBackward(count);
				if (pos) this.moveCursorTo(pos.line, pos.col);
				return;
			}
			case "E": {
				const pos = this.motionBigWordEnd(count);
				if (pos) this.moveCursorTo(pos.line, pos.col);
				return;
			}
			case "G": {
				const lines = this.getLines();
				this.moveCursorTo(lines.length - 1, 0);
				this.motionFirstNonWhitespace();
				return;
			}
			case "g":
				this.awaitingChar = "g";
				this.pendingCount = count > 1 ? String(count) : "";
				this.tui.requestRender();
				return;
			case "$": {
				const lines = this.getLines();
				const cursor = this.getCursor();
				const lineLen = (lines[cursor.line] ?? "").length;
				this.moveCursorTo(cursor.line, Math.max(0, lineLen - 1));
				return;
			}
			case "^":
				this.motionFirstNonWhitespace();
				return;
			case "f":
			case "F":
			case "t":
			case "T":
				this.awaitingChar = data;
				this.pendingCount = count > 1 ? String(count) : "";
				this.tui.requestRender();
				return;
			case "r":
				this.awaitingChar = "r";
				this.pendingCount = count > 1 ? String(count) : "";
				return;
		}

		// Commands
		switch (data) {
			case "x": {
				this.startRecordingEdit(["x"]);
				for (let i = 0; i < count; i++) super.handleInput("\x1b[3~");
				this.finishRecordingEdit();
				return;
			}
			case "X": {
				this.startRecordingEdit(["X"]);
				for (let i = 0; i < count; i++) super.handleInput("\x7f");
				this.finishRecordingEdit();
				return;
			}
			case "u":
				for (let i = 0; i < count; i++) super.handleInput("\x1f");
				return;
			case "J":
				this.startRecordingEdit(["J"]);
				this.joinLines(count);
				this.finishRecordingEdit();
				return;
			case "p":
				this.startRecordingEdit(["p"]);
				this.pasteFromRegister(false);
				this.finishRecordingEdit();
				return;
			case "P":
				this.startRecordingEdit(["P"]);
				this.pasteFromRegister(true);
				this.finishRecordingEdit();
				return;
			case "D":
				this.startRecordingEdit(["D"]);
				this.deleteToEndOfLine();
				this.finishRecordingEdit();
				return;
			case "C":
				this.startRecordingEdit(["C"]);
				this.deleteToEndOfLine(true);
				this.enterInsertMode();
				return;
			case "Y": {
				const lines = this.getLines();
				const cursor = this.getCursor();
				const endLine = Math.min(cursor.line + count - 1, lines.length - 1);
				const yanked = lines.slice(cursor.line, endLine + 1);
				this.yankRegister = { text: yanked.join("\n"), type: "line" };
				return;
			}
			case "v": {
				const cur = this.getCursor();
				this.mode = "visual";
				this.visualState = { anchorLine: cur.line, anchorCol: cur.col };
				this.tui.requestRender();
				return;
			}
			case "V":
				this.mode = "visual-line";
				this.visualState = { anchorLine: this.getCursor().line, anchorCol: this.getCursor().col };
				this.tui.requestRender();
				return;
			case ".":
				this.replayLastEdit();
				return;
		}

		// Fallthrough: ignore printable chars, pass control sequences
		if (data.length === 1 && data.charCodeAt(0) >= 32) return;
		super.handleInput(data);
	}

	// --- Direct Motion Methods ---

	private motionFirstNonWhitespace(): void {
		const lines = this.getLines();
		const cursor = this.getCursor();
		const line = lines[cursor.line] ?? "";
		const match = line.match(/\S/);
		const col = match ? match.index! : 0;
		this.moveCursorTo(cursor.line, col);
	}

	private motionEndOfWord(count: number): { line: number; col: number } | null {
		const lines = this.getLines();
		let { line, col } = this.getCursor();

		for (let i = 0; i < count; i++) {
			// Move past current char
			col++;
			// Skip whitespace, crossing lines
			while (line < lines.length) {
				const ln = lines[line] ?? "";
				if (col < ln.length && !/\s/.test(ln[col]!)) break;
				if (col >= ln.length) {
					line++;
					col = 0;
					continue;
				}
				col++;
			}
			if (line >= lines.length) {
				line = lines.length - 1;
				col = (lines[line] ?? "").length - 1;
				break;
			}
			// Determine word class at current position
			const ln = lines[line] ?? "";
			const isWord = /\w/.test(ln[col] ?? "");
			// Skip same class
			while (col + 1 < ln.length) {
				const nextIsWord = /\w/.test(ln[col + 1] ?? "");
				const nextIsWhitespace = /\s/.test(ln[col + 1] ?? "");
				if (nextIsWhitespace || nextIsWord !== isWord) break;
				col++;
			}
		}

		return { line, col: Math.max(0, col) };
	}

	private motionBigWordForward(count: number): { line: number; col: number } | null {
		const lines = this.getLines();
		let { line, col } = this.getCursor();

		for (let i = 0; i < count; i++) {
			const ln = lines[line] ?? "";
			// Skip non-whitespace
			while (col < ln.length && !/\s/.test(ln[col]!)) col++;
			// Skip whitespace, crossing lines
			while (line < lines.length) {
				const currentLn = lines[line] ?? "";
				if (col < currentLn.length && !/\s/.test(currentLn[col]!)) break;
				if (col >= currentLn.length) {
					line++;
					col = 0;
					continue;
				}
				col++;
			}
			if (line >= lines.length) {
				line = lines.length - 1;
				col = Math.max(0, (lines[line] ?? "").length - 1);
				break;
			}
		}

		return { line, col };
	}

	private motionBigWordBackward(count: number): { line: number; col: number } | null {
		const lines = this.getLines();
		let { line, col } = this.getCursor();

		for (let i = 0; i < count; i++) {
			// Move back one
			col--;
			// Skip whitespace backward, crossing lines
			while (true) {
				if (col < 0) {
					if (line <= 0) { col = 0; break; }
					line--;
					col = (lines[line] ?? "").length - 1;
					if (col < 0) continue;
				}
				const ln = lines[line] ?? "";
				if (col < ln.length && !/\s/.test(ln[col]!)) break;
				col--;
			}
			// Skip non-whitespace backward to word start
			while (col > 0) {
				const ln = lines[line] ?? "";
				if (/\s/.test(ln[col - 1] ?? " ")) break;
				col--;
			}
		}

		return { line, col: Math.max(0, col) };
	}

	private motionBigWordEnd(count: number): { line: number; col: number } | null {
		const lines = this.getLines();
		let { line, col } = this.getCursor();

		for (let i = 0; i < count; i++) {
			// Move forward one
			col++;
			// Skip whitespace, crossing lines
			while (line < lines.length) {
				const ln = lines[line] ?? "";
				if (col < ln.length && !/\s/.test(ln[col]!)) break;
				if (col >= ln.length) {
					line++;
					col = 0;
					continue;
				}
				col++;
			}
			if (line >= lines.length) {
				line = lines.length - 1;
				col = Math.max(0, (lines[line] ?? "").length - 1);
				break;
			}
			// Skip non-whitespace to end
			const ln = lines[line] ?? "";
			while (col + 1 < ln.length && !/\s/.test(ln[col + 1]!)) {
				col++;
			}
		}

		return { line, col: Math.max(0, col) };
	}

	private motionFindChar(
		char: string,
		direction: "f" | "F" | "t" | "T",
		count: number,
	): { line: number; col: number } | null {
		const lines = this.getLines();
		const cursor = this.getCursor();
		const ln = lines[cursor.line] ?? "";
		let col = cursor.col;

		for (let i = 0; i < count; i++) {
			if (direction === "f" || direction === "t") {
				// Search forward
				const idx = ln.indexOf(char, col + 1);
				if (idx === -1) return null;
				col = idx;
			} else {
				// Search backward
				const idx = ln.lastIndexOf(char, col - 1);
				if (idx === -1) return null;
				col = idx;
			}
		}

		// Adjust for t/T
		if (direction === "t") col--;
		if (direction === "T") col++;

		return { line: cursor.line, col };
	}

	// --- Awaiting Char Handler ---

	private handleAwaitingChar(data: string): void {
		const cmd = this.awaitingChar!;
		this.awaitingChar = null;

		if (cmd === "g") {
			if (data === "g") {
				const count = this.getCount();
				if (this.pendingOp) {
					const op = this.pendingOp;
					this.pendingOp = null;
					const cursor = this.getCursor();
					this.executeOperatorOnRange(op, cursor, { line: 0, col: 0 }, true);
					if (this.recording) this.recording.push("g", "g");
					this.finishRecordingEdit();
				} else if (this.mode === "visual" || this.mode === "visual-line") {
					this.moveCursorTo(0, 0);
				} else {
					// Count means go to line N (1-based)
					if (count > 1) {
						this.moveCursorTo(count - 1, 0);
					} else {
						this.moveCursorTo(0, 0);
					}
				}
			}
			return;
		}

		if (cmd === "f" || cmd === "F" || cmd === "t" || cmd === "T") {
			const count = this.getCount();
			if (this.pendingOp) {
				const op = this.pendingOp;
				this.pendingOp = null;
				const cursor = this.getCursor();
				const target = this.motionFindChar(data, cmd, count);
				if (target) {
					this.executeOperatorOnRange(op, cursor, target, false);
				}
				if (this.recording) this.recording.push(cmd, data);
				this.finishRecordingEdit();
			} else {
				const target = this.motionFindChar(data, cmd, count);
				if (target) this.moveCursorTo(target.line, target.col);
			}
			return;
		}

		if (cmd === "r") {
			const count = this.getCount();
			if (data.length === 1 && data.charCodeAt(0) >= 32) {
				const lines = this.getLines();
				const cursor = this.getCursor();
				const ln = lines[cursor.line] ?? "";
				if (cursor.col < ln.length) {
					const newLine =
						ln.substring(0, cursor.col) +
						data.repeat(Math.min(count, ln.length - cursor.col)) +
						ln.substring(cursor.col + Math.min(count, ln.length - cursor.col));
					lines[cursor.line] = newLine;
					this.setText(lines.join("\n"));
					this.moveCursorTo(cursor.line, cursor.col);
				}
				this.startRecordingEdit(["r", data]);
				this.finishRecordingEdit();
			}
			return;
		}
	}

	// --- Operator Pending ---

	private handleOperatorPending(data: string): void {
		const op = this.pendingOp!;

		// Line op: dd, yy, cc
		if (data === op) {
			const count = this.getCount();
			this.executeLineOp(op, count);
			this.pendingOp = null;
			if (this.recording) this.recording.push(data);
			this.finishRecordingEdit();
			return;
		}

		// Char-awaiting motions
		if (data === "f" || data === "F" || data === "t" || data === "T" || data === "g") {
			this.awaitingChar = data;
			// pendingOp remains set
			return;
		}

		const count = this.getCount();
		const cursor = this.getCursor();
		const target = this.computeMotionTarget(data, count);
		if (target) {
			// Adjust exclusive motions (w/W)
			let adjustedTarget = { line: target.line, col: target.col };
			if ((data === "w" || data === "W") && !target.linewise) {
				if (target.line > cursor.line || target.col > 0) {
					if (target.col === 0 && target.line > cursor.line) {
						// Crossed to new line at col 0: go to end of previous line
						const lines = this.getLines();
						adjustedTarget = {
							line: target.line - 1,
							col: Math.max(0, (lines[target.line - 1] ?? "").length - 1),
						};
					} else {
						adjustedTarget = { line: target.line, col: target.col - 1 };
					}
				}
			}
			this.executeOperatorOnRange(op, cursor, adjustedTarget, target.linewise ?? false);
		}
		this.pendingOp = null;
		if (this.recording) this.recording.push(data);
		this.finishRecordingEdit();
	}

	private computeMotionTarget(
		motionKey: string,
		count: number,
	): { line: number; col: number; linewise?: boolean } | null {
		// Delegated motions: execute and read cursor
		if (motionKey in DELEGATED_MOTIONS) {
			const seq = DELEGATED_MOTIONS[motionKey]!;
			for (let i = 0; i < count; i++) super.handleInput(seq);
			const pos = this.getCursor();
			return { ...pos, linewise: motionKey === "j" || motionKey === "k" };
		}

		// Direct motions
		switch (motionKey) {
			case "e": {
				const pos = this.motionEndOfWord(count);
				return pos ? { ...pos } : null;
			}
			case "W": {
				const pos = this.motionBigWordForward(count);
				return pos ? { ...pos } : null;
			}
			case "B": {
				const pos = this.motionBigWordBackward(count);
				return pos ? { ...pos } : null;
			}
			case "E": {
				const pos = this.motionBigWordEnd(count);
				return pos ? { ...pos } : null;
			}
			case "$": {
				const lines = this.getLines();
				const cursor = this.getCursor();
				const lineLen = (lines[cursor.line] ?? "").length;
				return { line: cursor.line, col: Math.max(0, lineLen - 1) };
			}
			case "G": {
				const lines = this.getLines();
				return { line: lines.length - 1, col: 0, linewise: true };
			}
			case "^": {
				const lines = this.getLines();
				const cursor = this.getCursor();
				const ln = lines[cursor.line] ?? "";
				const match = ln.match(/\S/);
				const col = match ? match.index! : 0;
				return { line: cursor.line, col };
			}
			default:
				return null;
		}
	}

	// --- Operator Execution ---

	private executeOperatorOnRange(
		op: string,
		from: { line: number; col: number },
		to: { line: number; col: number },
		linewise: boolean,
	): void {
		const lines = this.getLines();

		if (linewise) {
			const startLine = Math.min(from.line, to.line);
			const endLine = Math.min(Math.max(from.line, to.line), lines.length - 1);

			// Yank
			const yanked = lines.slice(startLine, endLine + 1);
			this.yankRegister = { text: yanked.join("\n"), type: "line" };

			if (op === "y") {
				this.moveCursorTo(startLine, 0);
				return;
			}

			// Delete lines
			lines.splice(startLine, endLine - startLine + 1);
			if (lines.length === 0) lines.push("");
			this.setText(lines.join("\n"));

			const targetLine = Math.min(startLine, lines.length - 1);
			this.moveCursorTo(targetLine, 0);
			this.motionFirstNonWhitespace();

			if (op === "c") {
				// Insert empty line at position if we deleted all content
				this.enterInsertMode();
			}
		} else {
			// Charwise: order start/end
			let start = from;
			let end = to;
			if (start.line > end.line || (start.line === end.line && start.col > end.col)) {
				[start, end] = [end, start];
			}

			// Extract text (inclusive of end char)
			let yankedText: string;
			if (start.line === end.line) {
				const ln = lines[start.line] ?? "";
				yankedText = ln.substring(start.col, end.col + 1);
			} else {
				const parts: string[] = [];
				parts.push((lines[start.line] ?? "").substring(start.col));
				for (let i = start.line + 1; i < end.line; i++) {
					parts.push(lines[i] ?? "");
				}
				parts.push((lines[end.line] ?? "").substring(0, end.col + 1));
				yankedText = parts.join("\n");
			}
			this.yankRegister = { text: yankedText, type: "char" };

			if (op === "y") {
				this.moveCursorTo(start.line, start.col);
				return;
			}

			// Delete text range
			if (start.line === end.line) {
				const ln = lines[start.line] ?? "";
				lines[start.line] = ln.substring(0, start.col) + ln.substring(end.col + 1);
			} else {
				const startLn = lines[start.line] ?? "";
				const endLn = lines[end.line] ?? "";
				lines[start.line] = startLn.substring(0, start.col) + endLn.substring(end.col + 1);
				lines.splice(start.line + 1, end.line - start.line);
			}
			if (lines.length === 0) lines.push("");
			this.setText(lines.join("\n"));
			this.moveCursorTo(start.line, Math.min(start.col, (lines[start.line] ?? "").length));

			if (op === "c") {
				this.enterInsertMode();
			}
		}
	}

	private executeLineOp(op: string, count: number): void {
		const lines = this.getLines();
		const cursor = this.getCursor();
		const startLine = cursor.line;
		const endLine = Math.min(startLine + count - 1, lines.length - 1);

		// Yank
		const yanked = lines.slice(startLine, endLine + 1);
		this.yankRegister = { text: yanked.join("\n"), type: "line" };

		if (op === "y") return;

		if (op === "c") {
			// Replace lines with empty line
			lines.splice(startLine, endLine - startLine + 1, "");
			this.setText(lines.join("\n"));
			this.moveCursorTo(startLine, 0);
			this.enterInsertMode();
			return;
		}

		// dd: delete lines
		lines.splice(startLine, endLine - startLine + 1);
		if (lines.length === 0) lines.push("");
		this.setText(lines.join("\n"));
		const targetLine = Math.min(startLine, lines.length - 1);
		this.moveCursorTo(targetLine, 0);
		this.motionFirstNonWhitespace();
	}

	// --- Paste ---

	private pasteFromRegister(before: boolean): void {
		if (!this.yankRegister.text) return;

		if (this.yankRegister.type === "line") {
			const lines = this.getLines();
			const cursor = this.getCursor();
			const pasteLines = this.yankRegister.text.split("\n");
			const insertAt = before ? cursor.line : cursor.line + 1;
			lines.splice(insertAt, 0, ...pasteLines);
			this.setText(lines.join("\n"));
			this.moveCursorTo(insertAt, 0);
			this.motionFirstNonWhitespace();
		} else {
			if (before) {
				this.insertTextAtCursor(this.yankRegister.text);
				// Position cursor at end of pasted text - 1
				const cursor = this.getCursor();
				if (cursor.col > 0) {
					this.moveCursorTo(cursor.line, cursor.col - 1);
				}
			} else {
				// Move right one, insert, back up
				super.handleInput("\x1b[C");
				this.insertTextAtCursor(this.yankRegister.text);
				const cursor = this.getCursor();
				if (cursor.col > 0) {
					this.moveCursorTo(cursor.line, cursor.col - 1);
				}
			}
		}
	}

	// --- Helper Commands ---

	private deleteToEndOfLine(stayAtCol: boolean = false): void {
		const lines = this.getLines();
		const cursor = this.getCursor();
		const ln = lines[cursor.line] ?? "";
		const deleted = ln.substring(cursor.col);
		this.yankRegister = { text: deleted, type: "char" };
		lines[cursor.line] = ln.substring(0, cursor.col);
		this.setText(lines.join("\n"));
		const targetCol = stayAtCol ? cursor.col : Math.max(0, cursor.col - 1);
		this.moveCursorTo(cursor.line, targetCol);
	}

	private joinLines(count: number): void {
		const lines = this.getLines();
		const cursor = this.getCursor();
		for (let i = 0; i < count; i++) {
			if (cursor.line >= lines.length - 1) break;
			const currentLine = lines[cursor.line] ?? "";
			const nextLine = (lines[cursor.line + 1] ?? "").trimStart();
			const joinCol = currentLine.length;
			lines[cursor.line] = currentLine + (nextLine ? " " + nextLine : "");
			lines.splice(cursor.line + 1, 1);
			this.setText(lines.join("\n"));
			this.moveCursorTo(cursor.line, joinCol);
		}
	}

	// --- Visual Mode ---

	private handleVisualInput(data: string): void {
		// Toggle modes
		if (data === "v") {
			if (this.mode === "visual") {
				this.mode = "normal";
				this.visualState = null;
				this.tui.requestRender();
				return;
			}
			this.mode = "visual";
			this.tui.requestRender();
			return;
		}
		if (data === "V") {
			if (this.mode === "visual-line") {
				this.mode = "normal";
				this.visualState = null;
				this.tui.requestRender();
				return;
			}
			this.mode = "visual-line";
			this.tui.requestRender();
			return;
		}

		// Operators
		if (data === "d" || data === "y" || data === "c") {
			this.executeVisualOp(data);
			return;
		}

		// Motions (same as normal mode)
		const count = this.getCount();

		// Page scroll
		if (data === "\x04") {
			for (let i = 0; i < count; i++) super.handleInput("\x1b[6~");
			this.tui.requestRender();
			return;
		}
		if (data === "\x15") {
			for (let i = 0; i < count; i++) super.handleInput("\x1b[5~");
			this.tui.requestRender();
			return;
		}

		if (data in DELEGATED_MOTIONS) {
			const seq = DELEGATED_MOTIONS[data]!;
			for (let i = 0; i < count; i++) super.handleInput(seq);
			this.tui.requestRender();
			return;
		}

		switch (data) {
			case "$": {
				const lines = this.getLines();
				const cursor = this.getCursor();
				const lineLen = (lines[cursor.line] ?? "").length;
				this.moveCursorTo(cursor.line, Math.max(0, lineLen - 1));
				break;
			}
			case "e": {
				const pos = this.motionEndOfWord(count);
				if (pos) this.moveCursorTo(pos.line, pos.col);
				break;
			}
			case "W": {
				const pos = this.motionBigWordForward(count);
				if (pos) this.moveCursorTo(pos.line, pos.col);
				break;
			}
			case "B": {
				const pos = this.motionBigWordBackward(count);
				if (pos) this.moveCursorTo(pos.line, pos.col);
				break;
			}
			case "E": {
				const pos = this.motionBigWordEnd(count);
				if (pos) this.moveCursorTo(pos.line, pos.col);
				break;
			}
			case "G": {
				const lines = this.getLines();
				this.moveCursorTo(lines.length - 1, 0);
				break;
			}
			case "g":
				this.awaitingChar = "g";
				this.pendingCount = count > 1 ? String(count) : "";
				break;
			case "^":
				this.motionFirstNonWhitespace();
				break;
			case "f":
			case "F":
			case "t":
			case "T":
				this.awaitingChar = data;
				this.pendingCount = count > 1 ? String(count) : "";
				break;
			default:
				// Pass control sequences, ignore printable
				if (data.length === 1 && data.charCodeAt(0) >= 32) return;
				super.handleInput(data);
				return;
		}
		this.tui.requestRender();
	}

	private executeVisualOp(op: string): void {
		if (!this.visualState) return;
		const cursor = this.getCursor();
		const anchor = this.visualState;
		const linewise = this.mode === "visual-line";

		this.executeOperatorOnRange(
			op,
			{ line: anchor.anchorLine, col: anchor.anchorCol },
			{ line: cursor.line, col: cursor.col },
			linewise,
		);

		this.mode = "normal";
		this.visualState = null;
		this.tui.requestRender();
	}

	// --- Dot-Repeat System ---

	private startRecordingEdit(keys: string[]): void {
		this.recording = [...keys];
	}

	private finishRecordingEdit(): void {
		if (this.recording) {
			this.lastEdit = this.recording;
			this.recording = null;
		}
	}

	private replayLastEdit(): void {
		if (!this.lastEdit) return;
		const keys = [...this.lastEdit];
		for (const key of keys) {
			this.handleInput(key);
		}
	}

	// --- Mode Helpers ---

	private enterInsertMode(): void {
		this.mode = "insert";
		this.lastInsertText = [];
		this.tui.requestRender();
	}

	// --- Render ---

	render(width: number): string[] {
		const lines = super.render(width);
		if (lines.length === 0) return lines;

		const label = this.getModeLabel();
		const last = lines.length - 1;
		if (visibleWidth(lines[last]!) >= label.length) {
			lines[last] = truncateToWidth(lines[last]!, width - label.length, "") + label;
		}
		return lines;
	}

	private getModeLabel(): string {
		const modeNames: Record<Mode, string> = {
			insert: "INSERT",
			normal: "NORMAL",
			visual: "VISUAL",
			"visual-line": "V-LINE",
		};
		const modeStr = modeNames[this.mode];
		const pending = this.pendingCount + (this.pendingOp ?? "") + (this.awaitingChar ?? "");
		if (pending) return ` -- ${modeStr} -- ${pending} `;
		return ` -- ${modeStr} -- `;
	}
}

export default function (pi: ExtensionAPI) {
	pi.on("session_start", (_event, ctx) => {
		ctx.ui.setEditorComponent((tui, theme, kb) => new VimEditor(tui, theme, kb));
	});
}
