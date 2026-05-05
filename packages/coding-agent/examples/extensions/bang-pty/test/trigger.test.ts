import { describe, expect, it } from "vitest";
import { isBangPtyTrigger, isBangPtyUserBashTrigger } from "../src/trigger.js";

describe("isBangPtyTrigger", () => {
	it("activates for exactly three bangs", () => {
		expect(isBangPtyTrigger("!!!")).toBe(true);
	});

	it("allows surrounding whitespace around the sentinel", () => {
		expect(isBangPtyTrigger("  !!!  ")).toBe(true);
		expect(isBangPtyTrigger("\n!!!\t")).toBe(true);
	});

	it("does not activate for commands with arguments", () => {
		expect(isBangPtyTrigger("!!! ls")).toBe(false);
		expect(isBangPtyTrigger("!!!\nls")).toBe(false);
	});

	it("does not activate for non-sentinel prompts", () => {
		expect(isBangPtyTrigger("hello !!!")).toBe(false);
		expect(isBangPtyTrigger("!!!!")).toBe(false);
		expect(isBangPtyTrigger("!!")).toBe(false);
		expect(isBangPtyTrigger("")).toBe(false);
	});
});

describe("isBangPtyUserBashTrigger", () => {
	it("activates for Pi's parsed interactive !!! bash event", () => {
		expect(isBangPtyUserBashTrigger("!", true)).toBe(true);
	});

	it("does not activate for visible ! commands", () => {
		expect(isBangPtyUserBashTrigger("!", false)).toBe(false);
	});

	it("does not activate for other hidden bash commands", () => {
		expect(isBangPtyUserBashTrigger("ls", true)).toBe(false);
		expect(isBangPtyUserBashTrigger("! ls", true)).toBe(false);
		expect(isBangPtyUserBashTrigger("", true)).toBe(false);
	});
});
