import { ItemView, MarkdownView, WorkspaceLeaf, Editor, Notice } from "obsidian";
import {
	FindOptions,
	findAllMatches,
	buildSearchRegex,
	computeReplacement,
	MatchResult,
} from "./replaceEngine";
import { setHighlightCriteria } from "./highlightExtension";

export const VIEW_TYPE_FIND_REPLACE = "find-replace-preserve-case-view";

export interface PersistedState {
	matchCase: boolean;
	wholeWord: boolean;
	useRegex: boolean;
	preserveCase: boolean;
	showAll: boolean;
	lastFind: string;
	lastReplace: string;
}

const CONTEXT_RADIUS = 30; // characters of context shown around each match in the list

export class FindReplaceView extends ItemView {
	private state: PersistedState;
	private onStateChanged: (state: PersistedState) => void;

	private findInput!: HTMLInputElement;
	private replaceInput!: HTMLInputElement;
	private statusEl!: HTMLElement;
	private resultsEl!: HTMLElement;
	private countEl!: HTMLElement;

	private currentMatches: MatchResult[] = [];
	private activeIndex = -1;
	private debounceHandle: number | null = null;

	/**
	 * The most recently focused markdown leaf this panel should operate on.
	 * We track this ourselves instead of relying on
	 * workspace.getActiveViewOfType(MarkdownView) at click-time, because
	 * that call tracks *focus*, not "last edited note" — once focus moves
	 * into this sidebar's inputs, getActiveViewOfType(MarkdownView) returns
	 * null, which silently broke every button in the previous version.
	 */
	private targetLeaf: WorkspaceLeaf | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		initialState: PersistedState,
		onStateChanged: (state: PersistedState) => void
	) {
		super(leaf);
		this.state = initialState;
		this.onStateChanged = onStateChanged;
	}

	getViewType(): string {
		return VIEW_TYPE_FIND_REPLACE;
	}

	getDisplayText(): string {
		return "Find and replace";
	}

	getIcon(): string {
		return "search";
	}

	private getOptions(): FindOptions {
		return {
			matchCase: this.state.matchCase,
			wholeWord: this.state.wholeWord,
			useRegex: this.state.useRegex,
			preserveCase: this.state.preserveCase,
		};
	}

	/** Resolve the markdown view we should be operating on: prefer the
	 * tracked target leaf (survives focus moving into this sidebar), fall
	 * back to whatever's currently active, fall back to the most recent
	 * markdown leaf in the main workspace area. */
	private getTargetView(): MarkdownView | null {
		if (this.targetLeaf && this.targetLeaf.view instanceof MarkdownView) {
			return this.targetLeaf.view;
		}

		const active = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (active) {
			this.targetLeaf = active.leaf;
			return active;
		}

		const recent = this.app.workspace.getMostRecentLeaf(this.app.workspace.rootSplit);
		if (recent && recent.view instanceof MarkdownView) {
			this.targetLeaf = recent;
			return recent.view;
		}

		return null;
	}

	private getActiveEditor(): Editor | null {
		const view = this.getTargetView();
		return view ? view.editor : null;
	}

	async onOpen() {
		const container = this.contentEl;
		container.empty();
		container.addClass("frpc-view");

		container.createEl("h4", { text: "Find and replace" });

		const findRow = container.createDiv({ cls: "frpc-row" });
		findRow.createEl("label", { text: "Find" });
		this.findInput = findRow.createEl("input", { type: "text" });
		this.findInput.value = this.state.lastFind;

		const replaceRow = container.createDiv({ cls: "frpc-row" });
		replaceRow.createEl("label", { text: "Replace" });
		this.replaceInput = replaceRow.createEl("input", { type: "text" });
		this.replaceInput.value = this.state.lastReplace;

		const toggleRow = container.createDiv({ cls: "frpc-toggle-row" });
		this.createToggle(toggleRow, "Match case", "matchCase");
		this.createToggle(toggleRow, "Whole word", "wholeWord");
		this.createToggle(toggleRow, "Regex", "useRegex");
		this.createToggle(toggleRow, "Preserve case", "preserveCase");

		const displayRow = container.createDiv({ cls: "frpc-toggle-row" });
		this.createDisplayToggle(displayRow, "Show all matches", "showAll");

		const navRow = container.createDiv({ cls: "frpc-button-row" });
		const prevBtn = navRow.createEl("button", { text: "↑ Prev" });
		const nextBtn = navRow.createEl("button", { text: "↓ Next" });

		const actionRow = container.createDiv({ cls: "frpc-button-row" });
		const replaceBtn = actionRow.createEl("button", { text: "Replace" });
		replaceBtn.addClass("mod-cta");
		const replaceAllBtn = actionRow.createEl("button", { text: "Replace all" });

		prevBtn.addEventListener("click", () => this.stepActive(-1));
		nextBtn.addEventListener("click", () => this.stepActive(1));
		replaceBtn.addEventListener("click", () => this.replaceActive());
		replaceAllBtn.addEventListener("click", () => this.replaceAllMatches());

		this.countEl = container.createDiv({ cls: "frpc-count" });
		this.statusEl = container.createDiv({ cls: "frpc-status" });
		this.resultsEl = container.createDiv({ cls: "frpc-results" });

		this.findInput.addEventListener("input", () => this.scheduleRescan());
		this.replaceInput.addEventListener("input", () => this.persist());

		this.findInput.addEventListener("keydown", (evt) => {
			if (evt.key === "Enter") {
				evt.preventDefault();
				if (evt.shiftKey) this.stepActive(-1);
				else this.stepActive(1);
			}
		});

		// Track the last-focused markdown leaf so button clicks still work
		// after focus moves into this panel's inputs.
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", (leaf) => {
				if (leaf && leaf.view instanceof MarkdownView) {
					this.targetLeaf = leaf;
				}
				this.scheduleRescan();
			})
		);
		this.registerEvent(
			this.app.workspace.on("editor-change", () => this.scheduleRescan())
		);

		// In case a markdown view is already open and active when this
		// panel is first opened, capture it immediately rather than
		// waiting for the next active-leaf-change event.
		const initialView = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (initialView) this.targetLeaf = initialView.leaf;

		this.rescan();
	}

	async onClose() {
		this.clearHighlights();
	}

	private createToggle(
		parent: HTMLElement,
		label: string,
		key: "matchCase" | "wholeWord" | "useRegex" | "preserveCase"
	) {
		const wrapper = parent.createDiv({ cls: "frpc-toggle" });
		const cb = wrapper.createEl("input", { type: "checkbox" });
		cb.checked = this.state[key];
		const lbl = wrapper.createEl("label", { text: label });
		cb.addEventListener("change", () => {
			this.state[key] = cb.checked;
			this.persist();
			this.rescan();
		});
		lbl.addEventListener("click", () => cb.click());
	}

	private createDisplayToggle(parent: HTMLElement, label: string, key: "showAll") {
		const wrapper = parent.createDiv({ cls: "frpc-toggle" });
		const cb = wrapper.createEl("input", { type: "checkbox" });
		cb.checked = this.state[key];
		const lbl = wrapper.createEl("label", { text: label });
		cb.addEventListener("change", () => {
			this.state[key] = cb.checked;
			this.persist();
			this.pushHighlights();
		});
		lbl.addEventListener("click", () => cb.click());
	}

	private persist() {
		this.state.lastFind = this.findInput.value;
		this.state.lastReplace = this.replaceInput.value;
		this.onStateChanged(this.state);
	}

	private scheduleRescan() {
		this.persist();
		if (this.debounceHandle !== null) {
			window.clearTimeout(this.debounceHandle);
		}
		this.debounceHandle = window.setTimeout(() => this.rescan(), 150);
	}

	private setStatus(message: string, isError = false) {
		this.statusEl.setText(message);
		this.statusEl.toggleClass("frpc-error", isError);
	}

	/** Recompute matches against the target note and refresh both the
	 * editor highlights and the sidebar results list. */
	private rescan() {
		const editor = this.getActiveEditor();
		const findTerm = this.findInput.value;

		if (!editor) {
			this.currentMatches = [];
			this.activeIndex = -1;
			this.renderResults();
			this.setStatus("No note is open.");
			return;
		}

		if (findTerm.length === 0) {
			this.currentMatches = [];
			this.activeIndex = -1;
			this.clearHighlights();
			this.renderResults();
			this.setStatus("");
			return;
		}

		const text = editor.getValue();
		let regex;
		try {
			regex = buildSearchRegex(findTerm, this.getOptions());
		} catch (e) {
			this.currentMatches = [];
			this.activeIndex = -1;
			this.clearHighlights();
			this.renderResults();
			this.setStatus(`Regex error: ${(e as Error).message}`, true);
			return;
		}

		this.currentMatches = findAllMatches(text, regex);

		if (this.currentMatches.length === 0) {
			this.activeIndex = -1;
		} else if (this.activeIndex >= this.currentMatches.length) {
			this.activeIndex = 0;
		} else if (this.activeIndex === -1) {
			this.activeIndex = 0;
		}

		this.pushHighlights();
		this.renderResults();
		this.setStatus("");
	}

	private pushHighlights() {
		const view = this.getTargetView();
		// @ts-expect-error - editor.cm is the underlying CM6 EditorView,
		// available on MarkdownView's editor but not in the public Editor
		// type declarations.
		const cm = view?.editor?.cm;
		if (!cm) return;

		cm.dispatch({
			effects: setHighlightCriteria.of({
				findTerm: this.findInput.value,
				options: this.getOptions(),
				activeIndex: this.activeIndex,
				showAll: this.state.showAll,
			}),
		});
	}

	private clearHighlights() {
		const view = this.getTargetView();
		// @ts-expect-error - see pushHighlights
		const cm = view?.editor?.cm;
		if (!cm) return;

		cm.dispatch({
			effects: setHighlightCriteria.of({
				findTerm: "",
				options: this.getOptions(),
				activeIndex: -1,
				showAll: this.state.showAll,
			}),
		});
	}

	private renderResults() {
		this.resultsEl.empty();

		if (this.currentMatches.length === 0) {
			this.countEl.setText(this.findInput.value ? "No matches" : "");
			return;
		}

		this.countEl.setText(
			`${this.currentMatches.length} match${this.currentMatches.length === 1 ? "" : "es"}` +
				(this.activeIndex >= 0 ? ` (${this.activeIndex + 1} of ${this.currentMatches.length} selected)` : "")
		);

		const editor = this.getActiveEditor();
		if (!editor) return;
		const text = editor.getValue();

		this.currentMatches.forEach((match, idx) => {
			const item = this.resultsEl.createDiv({ cls: "frpc-result-item" });
			if (idx === this.activeIndex) item.addClass("frpc-result-active");

			const ctxStart = Math.max(0, match.start - CONTEXT_RADIUS);
			const ctxEnd = Math.min(text.length, match.end + CONTEXT_RADIUS);

			const before = text.slice(ctxStart, match.start);
			const matched = text.slice(match.start, match.end);
			const after = text.slice(match.end, ctxEnd);

			item.createSpan({ text: (ctxStart > 0 ? "…" : "") + before });
			item.createSpan({ text: matched, cls: "frpc-result-match" });
			item.createSpan({ text: after + (ctxEnd < text.length ? "…" : "") });

			item.addEventListener("click", () => {
				this.activeIndex = idx;
				this.jumpToActive();
				this.pushHighlights();
				this.renderResults();
			});
		});
	}

	private jumpToActive() {
		const editor = this.getActiveEditor();
		if (!editor || this.activeIndex === -1) return;
		const match = this.currentMatches[this.activeIndex];
		const from = editor.offsetToPos(match.start);
		const to = editor.offsetToPos(match.end);
		editor.setSelection(from, to);
		editor.scrollIntoView({ from, to }, true);
	}

	private stepActive(direction: 1 | -1) {
		if (this.currentMatches.length === 0) return;
		if (this.activeIndex === -1) {
			this.activeIndex = 0;
		} else {
			this.activeIndex =
				(this.activeIndex + direction + this.currentMatches.length) %
				this.currentMatches.length;
		}
		this.jumpToActive();
		this.pushHighlights();
		this.renderResults();
	}

	private replaceActive() {
		const editor = this.getActiveEditor();
		if (!editor) {
			this.setStatus("No note is open.", true);
			return;
		}
		if (this.activeIndex === -1 || this.currentMatches.length === 0) {
			this.setStatus("No match selected.", true);
			return;
		}

		const match = this.currentMatches[this.activeIndex];
		const replacement = computeReplacement(
			match,
			this.replaceInput.value,
			this.getOptions()
		);

		const from = editor.offsetToPos(match.start);
		const to = editor.offsetToPos(match.end);
		editor.replaceRange(replacement, from, to);

		this.setStatus("Replaced 1 match.");
		// rescan() runs automatically via the editor-change event, which
		// will recompute matches/positions against the now-modified text.
	}

	private replaceAllMatches() {
		const editor = this.getActiveEditor();
		if (!editor) {
			this.setStatus("No note is open.", true);
			return;
		}
		if (this.currentMatches.length === 0) {
			this.setStatus("No matches found.", true);
			return;
		}

		const text = editor.getValue();
		const replaceTerm = this.replaceInput.value;
		const options = this.getOptions();

		let result = "";
		let cursor = 0;
		for (const match of this.currentMatches) {
			result += text.slice(cursor, match.start);
			result += computeReplacement(match, replaceTerm, options);
			cursor = match.end;
		}
		result += text.slice(cursor);

		const count = this.currentMatches.length;
		editor.setValue(result);

		new Notice(`Replaced ${count} match${count === 1 ? "" : "es"}.`);
		this.setStatus(`Replaced ${count} match${count === 1 ? "" : "es"}.`);
		// rescan() runs automatically via editor-change.
	}
}
