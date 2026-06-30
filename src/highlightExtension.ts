import { StateEffect, StateField, Extension } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView } from "@codemirror/view";
import { FindOptions, buildSearchRegex } from "./replaceEngine";

export interface HighlightCriteria {
	findTerm: string;
	options: FindOptions;
	/** Index into the match list (in document order) that should get the
	 * "active" highlight style, distinguishing it from ordinary matches. */
	activeIndex: number;
	/** When false, only the active match is highlighted at all. When true,
	 * every match is highlighted, with the active one styled distinctly. */
	showAll: boolean;
}

const EMPTY_CRITERIA: HighlightCriteria = {
	findTerm: "",
	options: { matchCase: false, wholeWord: false, useRegex: false, preserveCase: false },
	activeIndex: -1,
	showAll: false,
};

export const setHighlightCriteria = StateEffect.define<HighlightCriteria>();

const matchMark = Decoration.mark({ class: "frpc-match-highlight" });
const activeMatchMark = Decoration.mark({ class: "frpc-match-highlight frpc-match-active" });

/**
 * Recompute decorations for the full document given the current criteria.
 * Returns null (rather than throwing) if the regex is invalid, so a bad
 * in-progress regex typed by the user doesn't crash the editor — it just
 * temporarily shows no highlights.
 */
function buildDecorations(
	doc: { toString(): string; length: number },
	criteria: HighlightCriteria
): DecorationSet {
	if (!criteria.findTerm) return Decoration.none;

	let regex: RegExp;
	try {
		regex = buildSearchRegex(criteria.findTerm, criteria.options);
	} catch {
		return Decoration.none;
	}

	const text = doc.toString();
	const ranges: ReturnType<typeof matchMark.range>[] = [];

	const flags = regex.flags.includes("g") ? regex.flags : regex.flags + "g";
	const re = new RegExp(regex.source, flags);

	let m: RegExpExecArray | null;
	let i = 0;
	while ((m = re.exec(text)) !== null) {
		const from = m.index;
		const to = m.index + m[0].length;
		const isActive = i === criteria.activeIndex;

		if (to > from && (criteria.showAll || isActive)) {
			const mark = isActive ? activeMatchMark : matchMark;
			ranges.push(mark.range(from, to));
		}
		if (m[0].length === 0) re.lastIndex++;
		i++;
	}

	return Decoration.set(ranges, true);
}

export const highlightField = StateField.define<{
	decorations: DecorationSet;
	criteria: HighlightCriteria;
}>({
	create(state) {
		return {
			decorations: Decoration.none,
			criteria: EMPTY_CRITERIA,
		};
	},
	update(value, tr) {
		let criteria = value.criteria;
		let criteriaChanged = false;

		for (const effect of tr.effects) {
			if (effect.is(setHighlightCriteria)) {
				criteria = effect.value;
				criteriaChanged = true;
			}
		}

		if (tr.docChanged || criteriaChanged) {
			return {
				decorations: buildDecorations(tr.state.doc, criteria),
				criteria,
			};
		}

		return value;
	},
	provide: (field) =>
		EditorView.decorations.from(field, (value) => value.decorations),
});

const highlightTheme = EditorView.baseTheme({
	".frpc-match-highlight": {
		backgroundColor: "rgba(255, 200, 0, 0.35)",
		borderRadius: "2px",
	},
	".frpc-match-active": {
		backgroundColor: "rgba(255, 140, 0, 0.6)",
		outline: "1px solid rgba(255, 140, 0, 0.9)",
	},
});

export const findReplaceHighlightExtension: Extension = [
	highlightField,
	highlightTheme,
];
