import { describe, expect, it } from "vitest";
import { TUI } from "@mariozechner/pi-tui";
import { VirtualTerminal } from "../../tui/test/virtual-terminal.js";
import { defaultEditorTheme } from "../../tui/test/test-themes.js";
import { KeybindingsManager } from "../src/core/keybindings.js";

import vimExtension from "../examples/extensions/vim-editor.js";

function createTestTUI(cols = 80, rows = 24): TUI {
	return new TUI(new VirtualTerminal(cols, rows));
}

function createEditor() {
	const tui = createTestTUI();
	const kb = new KeybindingsManager();
	// Use the extension API to register the editor, then extract it
	// Actually, we need to instantiate VimEditor directly. Since it's not exported,
	// we'll use a trick: capture it from the factory.
	let editor: any;
	const fakeCtx = {
		ui: {
			setEditorComponent: (factory: any) => {
				editor = factory(tui, defaultEditorTheme, kb);
			},
		},
	};
	const fakeApi = {
		on: (_event: string, handler: any) => {
			handler({}, fakeCtx);
		},
	};
	vimExtension(fakeApi as any);
	return editor;
}

// Helper: type a string character by character
function typeString(editor: any, text: string) {
	for (const ch of text) {
		editor.handleInput(ch);
	}
}

// Helper: send escape
const ESC = "\x1b";

describe("VimEditor", () => {
	describe("Mode switching", () => {
		it("starts in insert mode", () => {
			const editor = createEditor();
			expect(editor.getText()).toBe("");
			// Typing should insert text
			typeString(editor, "hello");
			expect(editor.getText()).toBe("hello");
		});

		it("Escape switches to normal mode (stops inserting)", () => {
			const editor = createEditor();
			typeString(editor, "hello");
			editor.handleInput(ESC);
			// In normal mode, 'w' = motion, 'o' = open line below (enters insert!),
			// so we test with keys that are NOT vim commands
			editor.handleInput("z"); // not a vim command, should be ignored
			expect(editor.getText()).toBe("hello");
		});

		it("i returns to insert mode", () => {
			const editor = createEditor();
			typeString(editor, "hello");
			editor.handleInput(ESC);
			editor.handleInput("i");
			typeString(editor, " world");
			expect(editor.getText()).toBe("hell world" + "o");
			// Cursor was on 'o' (moved left on escape), 'i' inserts before it
		});

		it("Escape from insert moves cursor left one", () => {
			const editor = createEditor();
			typeString(editor, "abcd");
			editor.handleInput(ESC);
			const cursor = editor.getCursor();
			// Cursor was at col 4 (end), escape moves to col 3
			expect(cursor.col).toBe(3);
		});

		it("a enters insert mode after cursor", () => {
			const editor = createEditor();
			typeString(editor, "abcd");
			editor.handleInput(ESC); // cursor on 'd' (col 3)
			editor.handleInput("a"); // insert after 'd'
			typeString(editor, "X");
			expect(editor.getText()).toBe("abcdX");
		});

		it("A enters insert at end of line", () => {
			const editor = createEditor();
			typeString(editor, "abcd");
			editor.handleInput(ESC);
			// Move cursor to beginning
			editor.handleInput("0");
			editor.handleInput("A"); // go to end, insert
			typeString(editor, "X");
			expect(editor.getText()).toBe("abcdX");
		});

		it("I enters insert at first non-whitespace", () => {
			const editor = createEditor();
			typeString(editor, "   hello");
			editor.handleInput(ESC);
			editor.handleInput("I"); // go to 'h', insert
			typeString(editor, "X");
			expect(editor.getText()).toBe("   Xhello");
		});
	});

	describe("Basic motions (h/j/k/l)", () => {
		it("h moves cursor left", () => {
			const editor = createEditor();
			typeString(editor, "abcde");
			editor.handleInput(ESC); // cursor at col 4
			editor.handleInput("h");
			expect(editor.getCursor().col).toBe(3);
		});

		it("l moves cursor right", () => {
			const editor = createEditor();
			typeString(editor, "abcde");
			editor.handleInput(ESC); // cursor at col 4
			editor.handleInput("0"); // go to col 0
			editor.handleInput("l");
			expect(editor.getCursor().col).toBe(1);
		});

		it("j moves cursor down", () => {
			const editor = createEditor();
			typeString(editor, "line1");
			editor.handleInput("\n"); // newline
			typeString(editor, "line2");
			editor.handleInput(ESC);
			editor.handleInput("k"); // up to line1
			expect(editor.getCursor().line).toBe(0);
			editor.handleInput("j"); // back down to line2
			expect(editor.getCursor().line).toBe(1);
		});

		it("count prefix multiplies motion", () => {
			const editor = createEditor();
			typeString(editor, "abcdefghij");
			editor.handleInput(ESC); // cursor at col 9
			editor.handleInput("0"); // col 0
			typeString(editor, "3l"); // move right 3
			expect(editor.getCursor().col).toBe(3);
		});
	});

	describe("Line motions (0, $, ^)", () => {
		it("0 moves to line start", () => {
			const editor = createEditor();
			typeString(editor, "hello");
			editor.handleInput(ESC);
			editor.handleInput("0");
			expect(editor.getCursor().col).toBe(0);
		});

		it("$ moves to line end", () => {
			const editor = createEditor();
			typeString(editor, "hello");
			editor.handleInput(ESC);
			editor.handleInput("0");
			editor.handleInput("$");
			expect(editor.getCursor().col).toBe(4); // on 'o'
		});

		it("^ moves to first non-whitespace", () => {
			const editor = createEditor();
			typeString(editor, "   hello");
			editor.handleInput(ESC);
			editor.handleInput("^");
			expect(editor.getCursor().col).toBe(3); // on 'h'
		});
	});

	describe("Word motions (w, b, e)", () => {
		it("w moves to next word start (delegated)", () => {
			const editor = createEditor();
			typeString(editor, "hello world");
			editor.handleInput(ESC);
			editor.handleInput("0"); // col 0
			editor.handleInput("w"); // to 'w' of 'world'
			// Alt+F word motion — might land on 'w' or nearby
			const cursor = editor.getCursor();
			expect(cursor.col).toBeGreaterThan(0);
		});

		it("b moves to previous word start (delegated)", () => {
			const editor = createEditor();
			typeString(editor, "hello world");
			editor.handleInput(ESC); // end of 'world'
			editor.handleInput("b"); // back to start of 'world'
			const cursor = editor.getCursor();
			expect(cursor.col).toBeLessThan(10); // somewhere before end
		});

		it("e moves to end of word", () => {
			const editor = createEditor();
			typeString(editor, "hello world");
			editor.handleInput(ESC);
			editor.handleInput("0"); // col 0
			editor.handleInput("e"); // to end of 'hello'
			const cursor = editor.getCursor();
			expect(cursor.col).toBe(4); // 'o' of 'hello'
		});
	});

	describe("gg and G motions", () => {
		it("G goes to last line", () => {
			const editor = createEditor();
			typeString(editor, "line1");
			editor.handleInput("\n");
			typeString(editor, "line2");
			editor.handleInput("\n");
			typeString(editor, "line3");
			editor.handleInput(ESC);
			editor.handleInput("k"); // up
			editor.handleInput("k"); // up to line 0
			editor.handleInput("G"); // should go to last line
			expect(editor.getCursor().line).toBe(2);
		});

		it("gg goes to first line", () => {
			const editor = createEditor();
			typeString(editor, "line1");
			editor.handleInput("\n");
			typeString(editor, "line2");
			editor.handleInput("\n");
			typeString(editor, "line3");
			editor.handleInput(ESC);
			typeString(editor, "gg"); // two key presses: g then g
			expect(editor.getCursor().line).toBe(0);
		});
	});

	describe("f/F/t/T motions", () => {
		it("f finds character forward", () => {
			const editor = createEditor();
			typeString(editor, "abcdefg");
			editor.handleInput(ESC);
			editor.handleInput("0"); // col 0
			typeString(editor, "fe"); // find 'e'
			expect(editor.getCursor().col).toBe(4);
		});

		it("F finds character backward", () => {
			const editor = createEditor();
			typeString(editor, "abcdefg");
			editor.handleInput(ESC); // col 6
			typeString(editor, "Fc"); // find 'c' backward
			expect(editor.getCursor().col).toBe(2);
		});

		it("t moves to one before character", () => {
			const editor = createEditor();
			typeString(editor, "abcdefg");
			editor.handleInput(ESC);
			editor.handleInput("0");
			typeString(editor, "te"); // one before 'e'
			expect(editor.getCursor().col).toBe(3);
		});

		it("T moves to one after character backward", () => {
			const editor = createEditor();
			typeString(editor, "abcdefg");
			editor.handleInput(ESC); // col 6
			typeString(editor, "Tc"); // one after 'c' backward
			expect(editor.getCursor().col).toBe(3);
		});
	});

	describe("Delete (x, X)", () => {
		it("x deletes character under cursor", () => {
			const editor = createEditor();
			typeString(editor, "abcde");
			editor.handleInput(ESC);
			editor.handleInput("0"); // col 0
			editor.handleInput("x"); // delete 'a'
			expect(editor.getText()).toBe("bcde");
		});

		it("3x deletes 3 characters", () => {
			const editor = createEditor();
			typeString(editor, "abcde");
			editor.handleInput(ESC);
			editor.handleInput("0");
			typeString(editor, "3x");
			expect(editor.getText()).toBe("de");
		});

		it("X deletes character before cursor", () => {
			const editor = createEditor();
			typeString(editor, "abcde");
			editor.handleInput(ESC); // col 4
			editor.handleInput("X"); // delete 'd'
			expect(editor.getText()).toBe("abce");
		});
	});

	describe("Replace (r)", () => {
		it("r replaces character under cursor", () => {
			const editor = createEditor();
			typeString(editor, "abcde");
			editor.handleInput(ESC);
			editor.handleInput("0"); // col 0
			typeString(editor, "rX"); // replace 'a' with 'X'
			expect(editor.getText()).toBe("Xbcde");
			expect(editor.getCursor().col).toBe(0); // cursor stays
		});
	});

	describe("Undo (u)", () => {
		it("u undoes last change", () => {
			const editor = createEditor();
			typeString(editor, "hello");
			editor.handleInput(ESC);
			editor.handleInput("0");
			editor.handleInput("x"); // delete 'h'
			expect(editor.getText()).toBe("ello");
			editor.handleInput("u"); // undo
			expect(editor.getText()).toBe("hello");
		});
	});

	describe("Delete operator (d)", () => {
		it("dd deletes current line", () => {
			const editor = createEditor();
			typeString(editor, "line1");
			editor.handleInput("\n");
			typeString(editor, "line2");
			editor.handleInput("\n");
			typeString(editor, "line3");
			editor.handleInput(ESC);
			editor.handleInput("k"); // up to line2
			typeString(editor, "dd"); // delete line2
			expect(editor.getLines()).toEqual(["line1", "line3"]);
		});

		it("2dd deletes 2 lines", () => {
			const editor = createEditor();
			typeString(editor, "line1");
			editor.handleInput("\n");
			typeString(editor, "line2");
			editor.handleInput("\n");
			typeString(editor, "line3");
			editor.handleInput(ESC);
			typeString(editor, "gg"); // go to first line
			typeString(editor, "2dd");
			expect(editor.getLines()).toEqual(["line3"]);
		});

		it("D deletes to end of line", () => {
			const editor = createEditor();
			typeString(editor, "hello world");
			editor.handleInput(ESC);
			editor.handleInput("0");
			typeString(editor, "3l"); // col 3, on second 'l'
			// Actually col 3 is 'l' in 'hello'
			editor.handleInput("D");
			expect(editor.getText()).toBe("hel");
		});

		it("de deletes to end of word", () => {
			const editor = createEditor();
			typeString(editor, "hello world");
			editor.handleInput(ESC);
			editor.handleInput("0"); // col 0
			typeString(editor, "de"); // delete 'hello'
			expect(editor.getText()).toBe(" world");
		});
	});

	describe("Yank and paste", () => {
		it("yy + p pastes line below", () => {
			const editor = createEditor();
			typeString(editor, "line1");
			editor.handleInput("\n");
			typeString(editor, "line2");
			editor.handleInput(ESC);
			editor.handleInput("k"); // go to line1
			typeString(editor, "yy"); // yank line1
			editor.handleInput("p"); // paste below
			expect(editor.getLines()).toEqual(["line1", "line1", "line2"]);
		});

		it("yy + P pastes line above", () => {
			const editor = createEditor();
			typeString(editor, "line1");
			editor.handleInput("\n");
			typeString(editor, "line2");
			editor.handleInput(ESC);
			// cursor on line2
			typeString(editor, "yy"); // yank line2
			editor.handleInput("P"); // paste above
			expect(editor.getLines()).toEqual(["line1", "line2", "line2"]);
		});

		it("dd + p restores deleted line below cursor", () => {
			const editor = createEditor();
			typeString(editor, "line1");
			editor.handleInput("\n");
			typeString(editor, "line2");
			editor.handleInput("\n");
			typeString(editor, "line3");
			editor.handleInput(ESC);
			editor.handleInput("k"); // line2
			typeString(editor, "dd"); // delete line2, cursor moves to line3 (now at index 1)
			expect(editor.getLines()).toEqual(["line1", "line3"]);
			// After dd, cursor is on "line3" (vim moves to next line)
			// p pastes below current line
			editor.handleInput("k"); // go to line1
			editor.handleInput("p"); // paste below line1
			expect(editor.getLines()).toEqual(["line1", "line2", "line3"]);
		});
	});

	describe("Change operator (c)", () => {
		it("cc changes entire line", () => {
			const editor = createEditor();
			typeString(editor, "hello world");
			editor.handleInput(ESC);
			typeString(editor, "cc"); // delete line content, enter insert
			typeString(editor, "new text");
			expect(editor.getText()).toBe("new text");
		});

		it("C changes to end of line", () => {
			const editor = createEditor();
			typeString(editor, "hello world");
			editor.handleInput(ESC);
			editor.handleInput("0");
			typeString(editor, "3l"); // col 3
			editor.handleInput("C"); // change to end of line, enter insert
			typeString(editor, "p");
			expect(editor.getText()).toBe("help");
		});
	});

	describe("Open line (o, O)", () => {
		it("o opens line below and enters insert mode", () => {
			const editor = createEditor();
			typeString(editor, "line1");
			editor.handleInput(ESC);
			editor.handleInput("o"); // open below
			typeString(editor, "line2");
			expect(editor.getLines()).toEqual(["line1", "line2"]);
			expect(editor.getCursor().line).toBe(1);
		});

		it("O opens line above and enters insert mode", () => {
			const editor = createEditor();
			typeString(editor, "line2");
			editor.handleInput(ESC);
			editor.handleInput("O"); // open above
			typeString(editor, "line1");
			expect(editor.getLines()).toEqual(["line1", "line2"]);
			expect(editor.getCursor().line).toBe(0);
		});
	});

	describe("Join lines (J)", () => {
		it("J joins current line with next", () => {
			const editor = createEditor();
			typeString(editor, "hello");
			editor.handleInput("\n");
			typeString(editor, "world");
			editor.handleInput(ESC);
			typeString(editor, "gg"); // go to line 0
			editor.handleInput("J"); // join
			expect(editor.getText()).toBe("hello world");
		});

		it("J joins with leading whitespace trimmed", () => {
			const editor = createEditor();
			typeString(editor, "hello");
			editor.handleInput("\n");
			typeString(editor, "   world");
			editor.handleInput(ESC);
			typeString(editor, "gg");
			editor.handleInput("J");
			expect(editor.getText()).toBe("hello world");
		});
	});

	describe("Visual mode (charwise)", () => {
		it("v enters visual mode, d deletes selection", () => {
			const editor = createEditor();
			typeString(editor, "abcdefg");
			editor.handleInput(ESC);
			editor.handleInput("0"); // col 0
			editor.handleInput("v"); // enter visual mode
			typeString(editor, "2l"); // select abc (0,1,2)
			editor.handleInput("d"); // delete
			expect(editor.getText()).toBe("defg");
		});

		it("v + y yanks selection without deleting", () => {
			const editor = createEditor();
			typeString(editor, "abcdefg");
			editor.handleInput(ESC);
			editor.handleInput("0");
			editor.handleInput("v");
			typeString(editor, "2l");
			editor.handleInput("y"); // yank
			expect(editor.getText()).toBe("abcdefg"); // text preserved
		});
	});

	describe("Visual line mode", () => {
		it("V enters visual line mode, d deletes lines", () => {
			const editor = createEditor();
			typeString(editor, "line1");
			editor.handleInput("\n");
			typeString(editor, "line2");
			editor.handleInput("\n");
			typeString(editor, "line3");
			editor.handleInput(ESC);
			typeString(editor, "gg"); // go to line 0
			editor.handleInput("V"); // visual line mode
			editor.handleInput("j"); // extend to line 1
			editor.handleInput("d"); // delete lines 0-1
			expect(editor.getLines()).toEqual(["line3"]);
		});
	});

	describe("Dot repeat (.)", () => {
		it(". repeats x command", () => {
			const editor = createEditor();
			typeString(editor, "abcde");
			editor.handleInput(ESC);
			editor.handleInput("0");
			editor.handleInput("x"); // delete 'a'
			expect(editor.getText()).toBe("bcde");
			editor.handleInput("."); // repeat: delete 'b'
			expect(editor.getText()).toBe("cde");
		});

		it(". repeats dd command", () => {
			const editor = createEditor();
			typeString(editor, "line1");
			editor.handleInput("\n");
			typeString(editor, "line2");
			editor.handleInput("\n");
			typeString(editor, "line3");
			editor.handleInput(ESC);
			typeString(editor, "gg");
			typeString(editor, "dd"); // delete line1
			expect(editor.getLines()).toEqual(["line2", "line3"]);
			editor.handleInput("."); // repeat: delete line2
			expect(editor.getLines()).toEqual(["line3"]);
		});

		it(". repeats r{char}", () => {
			const editor = createEditor();
			typeString(editor, "aaa");
			editor.handleInput(ESC);
			editor.handleInput("0");
			typeString(editor, "rX"); // replace 'a' with 'X'
			expect(editor.getText()).toBe("Xaa");
			editor.handleInput("l"); // move right
			editor.handleInput("."); // repeat: replace with 'X'
			expect(editor.getText()).toBe("XXa");
		});
	});

	describe("Y (yank line)", () => {
		it("Y yanks current line, p pastes below", () => {
			const editor = createEditor();
			typeString(editor, "only line");
			editor.handleInput(ESC);
			editor.handleInput("Y");
			editor.handleInput("p");
			expect(editor.getLines()).toEqual(["only line", "only line"]);
		});
	});

	describe("Escape in normal mode passes through", () => {
		it("Escape in normal mode calls super.handleInput (not consumed)", () => {
			const editor = createEditor();
			typeString(editor, "hello");
			editor.handleInput(ESC); // insert → normal
			// Second escape in normal mode should pass to super
			// (In real app, this triggers abort. In test, it just passes through.)
			// We just verify it doesn't crash
			editor.handleInput(ESC);
			expect(editor.getText()).toBe("hello");
		});
	});

	describe("Count prefix with 0", () => {
		it("0 by itself goes to line start (not count)", () => {
			const editor = createEditor();
			typeString(editor, "hello");
			editor.handleInput(ESC);
			editor.handleInput("0");
			expect(editor.getCursor().col).toBe(0);
		});

		it("10l moves right 10 (0 is part of count)", () => {
			const editor = createEditor();
			typeString(editor, "abcdefghijklmnop");
			editor.handleInput(ESC);
			editor.handleInput("0"); // this is line start, not count
			// Actually, 10l: '1' starts count, '0' appends, 'l' is motion
			typeString(editor, "1");  // count = "1"
			typeString(editor, "0"); // count = "10"
			editor.handleInput("l"); // move right 10
			expect(editor.getCursor().col).toBe(10);
		});
	});

	describe("W/B/E (WORD motions)", () => {
		it("W moves to next WORD", () => {
			const editor = createEditor();
			typeString(editor, "hello.world foo");
			editor.handleInput(ESC);
			editor.handleInput("0");
			editor.handleInput("W"); // skip 'hello.world' to 'foo'
			const cursor = editor.getCursor();
			expect(cursor.col).toBe(12); // 'f' of 'foo'
		});

		it("B moves to previous WORD", () => {
			const editor = createEditor();
			typeString(editor, "foo hello.world");
			editor.handleInput(ESC); // col 14
			editor.handleInput("B"); // back to 'hello.world'
			const cursor = editor.getCursor();
			expect(cursor.col).toBe(4); // 'h' of 'hello.world'
		});

		it("E moves to end of WORD", () => {
			const editor = createEditor();
			typeString(editor, "hello.world foo");
			editor.handleInput(ESC);
			editor.handleInput("0");
			editor.handleInput("E"); // end of 'hello.world'
			const cursor = editor.getCursor();
			expect(cursor.col).toBe(10); // 'd' of 'hello.world'
		});
	});

	describe("Operator + motion combos", () => {
		it("dG deletes to end of file", () => {
			const editor = createEditor();
			typeString(editor, "line1");
			editor.handleInput("\n");
			typeString(editor, "line2");
			editor.handleInput("\n");
			typeString(editor, "line3");
			editor.handleInput(ESC);
			typeString(editor, "gg"); // line 0
			typeString(editor, "dG"); // delete to end
			expect(editor.getText()).toBe("");
		});

		it("dgg deletes to start of file", () => {
			const editor = createEditor();
			typeString(editor, "line1");
			editor.handleInput("\n");
			typeString(editor, "line2");
			editor.handleInput("\n");
			typeString(editor, "line3");
			editor.handleInput(ESC);
			// cursor on line3
			typeString(editor, "dgg"); // delete from line3 to line 0
			expect(editor.getText()).toBe("");
		});

		it("df{char} deletes to character", () => {
			const editor = createEditor();
			typeString(editor, "hello world");
			editor.handleInput(ESC);
			editor.handleInput("0");
			typeString(editor, "dfw"); // delete from 'h' to 'w' (inclusive)
			expect(editor.getText()).toBe("orld");
		});
	});

	describe("Edge cases", () => {
		it("works on empty buffer", () => {
			const editor = createEditor();
			editor.handleInput(ESC);
			editor.handleInput("x"); // should not crash
			typeString(editor, "dd");
			editor.handleInput("p");
			expect(editor.getText()).toBe("");
		});

		it("Escape cancels pending operator", () => {
			const editor = createEditor();
			typeString(editor, "hello");
			editor.handleInput(ESC);
			editor.handleInput("d"); // pending operator
			editor.handleInput(ESC); // cancel
			// Now typing 'x' should just delete char (not be a motion for d)
			editor.handleInput("0");
			editor.handleInput("x");
			expect(editor.getText()).toBe("ello");
		});

		it("Escape cancels awaiting char", () => {
			const editor = createEditor();
			typeString(editor, "hello");
			editor.handleInput(ESC);
			editor.handleInput("f"); // awaiting char
			editor.handleInput(ESC); // cancel
			// Verify we're back in normal mode
			editor.handleInput("0");
			expect(editor.getCursor().col).toBe(0);
		});
	});
});
