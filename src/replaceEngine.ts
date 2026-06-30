export interface FindOptions {
	matchCase: boolean;
	wholeWord: boolean;
	useRegex: boolean;
	preserveCase: boolean;
}

export interface MatchResult {
	start: number;
	end: number;
	text: string;
	groups: string[];
}

/**
 * Escape a literal string for safe use inside a RegExp.
 */
function escapeRegExp(str: string): string {
	return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Build the RegExp used for matching, based on the find term and options.
 * Throws if the user-supplied regex is invalid, so callers can surface
 * a friendly error instead of a silent no-op.
 */
export function buildSearchRegex(findTerm: string, options: FindOptions): RegExp {
	let pattern: string;

	if (options.useRegex) {
		pattern = findTerm;
	} else {
		pattern = escapeRegExp(findTerm);
	}

	if (options.wholeWord) {
		// \b doesn't work well for terms starting/ending with non-word chars,
		// but it's the standard, expected "whole word" behavior editors use.
		pattern = `\\b(?:${pattern})\\b`;
	}

	let flags = "g";
	if (!options.matchCase) {
		flags += "i";
	}

	// Validate by attempting construction; let it throw naturally with the
	// native SyntaxError message, which is more useful than a generic one.
	return new RegExp(pattern, flags);
}

/**
 * Find all matches of the regex in the given text.
 * Guards against zero-length matches (e.g. a regex like `a*`) which would
 * otherwise cause an infinite loop.
 */
export function findAllMatches(text: string, regex: RegExp): MatchResult[] {
	const matches: MatchResult[] = [];
	let m: RegExpExecArray | null;

	// Defensive copy with guaranteed global flag, since callers might pass
	// a regex without "g" by mistake.
	const flags = regex.flags.includes("g") ? regex.flags : regex.flags + "g";
	const re = new RegExp(regex.source, flags);

	while ((m = re.exec(text)) !== null) {
		matches.push({
			start: m.index,
			end: m.index + m[0].length,
			text: m[0],
			groups: m.slice(1),
		});

		if (m[0].length === 0) {
			re.lastIndex++;
		}
	}

	return matches;
}

type CasePattern = "upper" | "lower" | "title" | "mixed";

/**
 * Classify the case pattern of a matched string so we know how to re-case
 * the replacement text.
 *
 * - "upper": all letters uppercase (e.g. "BRAD", "API")
 * - "lower": all letters lowercase (e.g. "brad")
 * - "title": first letter uppercase, rest lowercase (e.g. "Brad")
 * - "mixed": anything else (e.g. "BrAd", "iPhone) — left untouched
 */
function detectCasePattern(matched: string): CasePattern {
	const letters = matched.replace(/[^a-zA-Z]/g, "");
	if (letters.length === 0) return "mixed"; // no letters, nothing to do

	if (letters === letters.toUpperCase() && letters !== letters.toLowerCase()) {
		return "upper";
	}
	if (letters === letters.toLowerCase()) {
		return "lower";
	}
	if (
		letters[0] === letters[0].toUpperCase() &&
		letters.slice(1) === letters.slice(1).toLowerCase() &&
		letters.length > 0
	) {
		return "title";
	}
	return "mixed";
}

/**
 * Apply a detected case pattern to a replacement string.
 * Non-letter characters in the replacement are left as-is.
 */
function applyCasePattern(replacement: string, pattern: CasePattern): string {
	switch (pattern) {
		case "upper":
			return replacement.toUpperCase();
		case "lower":
			return replacement.toLowerCase();
		case "title":
			if (replacement.length === 0) return replacement;
			// Title-case just the first letter found; leave the rest of the
			// replacement's own casing for everything after that letter,
			// but lowercase it first so "BRAD" -> "Brad" not "BRAd".
			return (
				replacement.charAt(0).toUpperCase() +
				replacement.slice(1).toLowerCase()
			);
		case "mixed":
		default:
			return replacement;
	}
}

/**
 * Expand $1, $2, ... $&, $$ capture-group references in a replacement
 * template, mirroring standard regex replace semantics.
 */
function expandCaptureGroups(
	template: string,
	matched: string,
	groups: string[]
): string {
	return template.replace(/\$(\$|&|\d{1,2})/g, (_full, token: string) => {
		if (token === "$") return "$";
		if (token === "&") return matched;
		const idx = parseInt(token, 10) - 1;
		return groups[idx] ?? "";
	});
}

/**
 * Compute the final replacement text for a single match, accounting for
 * capture-group expansion and (optionally) preserve-case behavior.
 */
export function computeReplacement(
	match: MatchResult,
	replaceTerm: string,
	options: FindOptions
): string {
	const expanded = options.useRegex
		? expandCaptureGroups(replaceTerm, match.text, match.groups)
		: replaceTerm;

	if (!options.preserveCase) {
		return expanded;
	}

	const pattern = detectCasePattern(match.text);
	return applyCasePattern(expanded, pattern);
}

/**
 * Replace all matches in the text and return the new text plus a count.
 */
export function replaceAll(
	text: string,
	findTerm: string,
	replaceTerm: string,
	options: FindOptions
): { result: string; count: number } {
	if (findTerm.length === 0) {
		return { result: text, count: 0 };
	}

	const regex = buildSearchRegex(findTerm, options);
	const matches = findAllMatches(text, regex);

	if (matches.length === 0) {
		return { result: text, count: 0 };
	}

	let result = "";
	let cursor = 0;

	for (const match of matches) {
		result += text.slice(cursor, match.start);
		result += computeReplacement(match, replaceTerm, options);
		cursor = match.end;
	}
	result += text.slice(cursor);

	return { result, count: matches.length };
}

/**
 * Replace a single match (the first match found at or after `fromIndex`,
 * wrapping around to the start if nothing is found after it).
 * Returns null if there are no matches at all.
 */
export function replaceNext(
	text: string,
	findTerm: string,
	replaceTerm: string,
	options: FindOptions,
	fromIndex: number
): { result: string; matchStart: number; matchEnd: number } | null {
	if (findTerm.length === 0) return null;

	const regex = buildSearchRegex(findTerm, options);
	const matches = findAllMatches(text, regex);
	if (matches.length === 0) return null;

	let target = matches.find((m) => m.start >= fromIndex);
	if (!target) {
		target = matches[0]; // wrap around
	}

	const replacement = computeReplacement(target, replaceTerm, options);
	const result =
		text.slice(0, target.start) + replacement + text.slice(target.end);

	return {
		result,
		matchStart: target.start,
		matchEnd: target.start + replacement.length,
	};
}
