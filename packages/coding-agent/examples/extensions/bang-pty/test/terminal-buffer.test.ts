import { CURSOR_MARKER } from "@mariozechner/pi-tui";
import { describe, expect, it } from "vitest";
import { HeadlessTerminalBuffer } from "../src/terminal-buffer.js";

describe("HeadlessTerminalBuffer", () => {
	it("renders simple PTY output", async () => {
		const buffer = new HeadlessTerminalBuffer({ cols: 20, rows: 4 });

		await buffer.write("hello\r\nworld");

		expect(buffer.render(20)).toEqual(["hello", "world", "", ""]);
	});

	it("honors clear-screen and cursor-home escape sequences", async () => {
		const buffer = new HeadlessTerminalBuffer({ cols: 20, rows: 3 });

		await buffer.write("first\r\nsecond");
		await buffer.write("\x1b[2J\x1b[Hreplacement");

		expect(buffer.render(20)).toEqual(["replacement", "", ""]);
	});

	it("resizes the terminal dimensions", async () => {
		const buffer = new HeadlessTerminalBuffer({ cols: 20, rows: 2 });

		buffer.resize(10, 3);
		await buffer.write("1234567890abcdef");

		const lines = buffer.render(10);
		expect(lines).toHaveLength(3);
		expect(lines[0]).toHaveLength(10);
	});

	it("renders a cursor marker when focused", async () => {
		const buffer = new HeadlessTerminalBuffer({ cols: 10, rows: 2 });

		await buffer.write("abc");

		const lines = buffer.render(10, { focused: true });
		expect(lines[0]).toContain(CURSOR_MARKER);
	});

	it("preserves terminal foreground colors when rendering", async () => {
		const buffer = new HeadlessTerminalBuffer({ cols: 30, rows: 2 });

		await buffer.write("plain \x1b[31mred\x1b[0m done");

		const rendered = buffer.render(30)[0]!;
		expect(rendered).toContain("plain ");
		expect(rendered).toContain("\x1b[31mred");
		expect(rendered).toContain("\x1b[0m done");
	});

	it("captures the final normal buffer without alternate-screen contents", async () => {
		const buffer = new HeadlessTerminalBuffer({ cols: 40, rows: 4 });

		await buffer.write("$ echo normal\r\nnormal output\r\n");
		await buffer.write("\x1b[?1049halt-screen output");
		await buffer.write("\x1b[?1049l$ exit\r\n");

		const output = buffer.getNormalBufferText();
		expect(output).toContain("$ echo normal");
		expect(output).toContain("normal output");
		expect(output).toContain("$ exit");
		expect(output).not.toContain("alt-screen output");
	});
});
