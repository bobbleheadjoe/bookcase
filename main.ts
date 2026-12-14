import { Notice, Plugin, TFolder, normalizePath } from "obsidian";
import { ColorCache } from "./src/colors";
import { baseText, planBookcase } from "./src/create";
import { BookcaseSettingTab, BookcaseSettings, DEFAULT_SETTINGS, readSettings } from "./src/settings";
import { BookcaseView, VIEW_TYPE, viewOptions } from "./src/view";

/** What Bookcase keeps in its data file: the settings, and the spine colors it has read from covers. */
interface Stored {
	settings?: unknown;
	colors?: Record<string, string>;
}

export default class BookcasePlugin extends Plugin {
	settings: BookcaseSettings = { ...DEFAULT_SETTINGS };
	colors!: ColorCache;
	/** Every bookcase that's open, so a change in Settings shows up on them at once. */
	views = new Set<BookcaseView>();
	/** Resolves once the settings and the remembered spine colors have been read from disk. */
	ready: Promise<void> = Promise.resolve();

	onload() {
		// One read of the data file, shared by the settings and the colors. Nothing here waits for it:
		// the view is registered straight away, so a bookcase that's open when Obsidian starts always finds it.
		const stored: Promise<Stored> = this.loadData().then(
			(d) => (d && typeof d === "object" ? (d as Stored) : {}),
			(e) => {
				console.error("Bookcase: couldn't read its saved data", e);
				return {};
			},
		);
		this.colors = new ColorCache({ read: async () => (await stored).colors, write: () => this.save() });
		this.ready = Promise.all([stored.then((d) => void (this.settings = readSettings(d.settings))), this.colors.load()]).then(() => undefined);

		const ok = this.registerBasesView(VIEW_TYPE, {
			name: "Bookcase",
			icon: "library-big",
			factory: (controller, containerEl) => new BookcaseView(controller, containerEl, this),
			options: viewOptions,
		});
		if (!ok) console.warn("Bookcase: couldn't add the Bookcase view. Is the Bases core plugin turned on?");
		this.addCommand({
			id: "create",
			name: "Create a bookcase",
			callback: () => void this.createBase(),
		});
		this.addSettingTab(new BookcaseSettingTab(this.app, this));
	}

	onunload() {
		void this.colors.flush();
	}

	private async save() {
		await this.ready; // never write over a data file that hasn't been read yet
		await this.saveData({ settings: this.settings, colors: this.colors.all() } satisfies Stored);
	}

	/** Saves a change made in Settings and redraws every open bookcase with it. */
	async saveSettings() {
		await this.save();
		for (const view of this.views) view.refresh();
	}

	/** Makes a Base that finds this vault's book notes and shows them as a bookcase. */
	async createBase() {
		const active = this.app.workspace.getActiveFile();
		const folder = active?.parent instanceof TFolder && !active.parent.isRoot() ? active.parent.path + "/" : "";
		let path = normalizePath(`${folder}Bookcase.base`);
		for (let i = 2; this.app.vault.getAbstractFileByPath(path); i++) path = normalizePath(`${folder}Bookcase ${i}.base`);
		try {
			await this.ready;
			const plan = planBookcase(this.app, this.settings);
			const file = await this.app.vault.create(path, baseText(plan, VIEW_TYPE));
			await this.app.workspace.getLeaf(false).openFile(file);
			if (plan.found) new Notice(`Your bookcase is ready: ${plan.found} ${plan.found === 1 ? "book" : "books"} on the shelves.`);
			else new Notice("Bookcase couldn't find your book notes. Tell it where they are in Settings → Bookcase, or change the filter in the toolbar.", 8000);
		} catch (e) {
			console.error("Bookcase: couldn't create the base", e);
			new Notice("Bookcase couldn't create Bookcase.base. The developer console has the details.");
		}
	}
}
