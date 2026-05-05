export function isBangPtyTrigger(text: string): boolean {
	return text.trim() === "!!!";
}

export function isBangPtyUserBashTrigger(command: string, excludeFromContext: boolean): boolean {
	return excludeFromContext && command === "!";
}
