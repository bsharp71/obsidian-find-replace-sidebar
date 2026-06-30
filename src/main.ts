import { Plugin, WorkspaceLeaf } from "obsidian";
import { FindReplaceView, VIEW_TYPE_FIND_REPLACE, PersistedState } from "./FindReplaceView";
import { findReplaceHighlightExtension } from "./highlightExtension";

const DEFAULT_STATE: PersistedState = {
	matchCase: false,
	wholeWord: false,
	useRegex: false,
	preserveCase: false,
	showAll: false,
	lastFind: "",
	lastReplace: "",
};

export default class FindReplacePreserveCasePlugin extends Plugin {
	settings: PersistedState = DEFAULT_STATE;

	async onload() {
		await this.loadSettings();

		// CM6 extension that paints match highlights in the editor. The
		// sidebar view dispatches a StateEffect into the active editor to
		// drive what gets highlighted; this just needs to be registered
		// once so it's available on every editor instance.
		this.registerEditorExtension(findReplaceHighlightExtension);

		this.registerView(
			VIEW_TYPE_FIND_REPLACE,
			(leaf) =>
				new FindReplaceView(leaf, this.settings, (state) => {
					this.settings = state;
					this.saveSettings();
				})
		);

		this.addRibbonIcon("search", "Find and replace", () => {
			this.activateView();
		});

		this.addCommand({
			id: "open-find-replace-view",
			name: "Open find and replace panel",
			callback: () => {
				this.activateView();
			},
		});
	}

	onunload() {
		this.app.workspace.detachLeavesOfType(VIEW_TYPE_FIND_REPLACE);
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_STATE, await this.loadData());
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	async activateView() {
		const { workspace } = this.app;

		const existing = workspace.getLeavesOfType(VIEW_TYPE_FIND_REPLACE);
		if (existing.length > 0) {
			workspace.revealLeaf(existing[0]);
			return;
		}

		const leaf: WorkspaceLeaf | null = workspace.getRightLeaf(false);
		if (!leaf) return;

		await leaf.setViewState({ type: VIEW_TYPE_FIND_REPLACE, active: true });
		workspace.revealLeaf(leaf);
	}
}
