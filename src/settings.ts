import { App, PluginSettingTab, Setting, TFolder } from "obsidian";
import type BookcasePlugin from "../main";

export type BookSource = "auto" | "folder" | "tag" | "property";

/** Vault-wide choices, for vaults whose book notes aren't set up the way Bookcase guesses. Every one of them can be left alone. */
export interface BookcaseSettings {
	/** The property each of these lives in. Empty means Bookcase works it out. */
	cover: string;
	title: string;
	author: string;
	pages: string;
	/** Properties shown beside a pulled-out book, in order. Empty means whatever each Base's own Properties menu shows. */
	details: string[];
	/** The author's last name at the foot of each spine. */
	spineAuthor: boolean;
	/** How "Create a bookcase" finds the book notes, and the folder, tag or property that goes with it. */
	source: BookSource;
	sourceValue: string;
}

export const DEFAULT_SETTINGS: BookcaseSettings = { cover: "", title: "", author: "", pages: "", details: [], spineAuthor: true, source: "auto", sourceValue: "" };

/** Settings as saved on disk, with anything missing or of the wrong kind put back to its default. */
export function readSettings(saved: unknown): BookcaseSettings {
	const s = (saved && typeof saved === "object" ? saved : {}) as Record<string, unknown>;
	const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
	const source = text(s.source);
	return {
		cover: text(s.cover),
		title: text(s.title),
		author: text(s.author),
		pages: text(s.pages),
		details: Array.isArray(s.details) ? [...new Set(s.details.map(text).filter(Boolean))] : [],
		spineAuthor: s.spineAuthor !== false,
		source: source === "folder" || source === "tag" || source === "property" ? source : "auto",
		sourceValue: text(s.sourceValue),
	};
}

/** A property name as Bases knows it: "author" → "note.author". A name that already says where it comes from is left alone. */
export function propertyId(name: string): string {
	return /^(note|file|formula)\./.test(name) ? name : `note.${name}`;
}

/** Every property name used in this vault's notes, A to Z. */
export function vaultProperties(app: App): string[] {
	const names = new Set<string>();
	for (const f of app.vault.getMarkdownFiles()) {
		const fm = app.metadataCache.getFileCache(f)?.frontmatter;
		if (fm) for (const k of Object.keys(fm)) if (k !== "position") names.add(k);
	}
	return [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

type PropertyKey = "cover" | "title" | "author" | "pages";

export class BookcaseSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private plugin: BookcasePlugin,
	) {
		super(app, plugin);
	}

	display() {
		const el = this.containerEl;
		el.empty();
		const s = this.plugin.settings;
		const props = vaultProperties(this.app);
		const save = async (redraw = false) => {
			await this.plugin.saveSettings();
			if (redraw) this.display();
		};

		el.createEl("p", {
			cls: "setting-item-description",
			text: "These apply to every bookcase in this vault. Bookcase works most of it out on its own, so you only need to change something here if your book notes are set up differently. Each bookcase also has options of its own, such as book size: click the bookcase's name at its top left, then the arrow beside it.",
		});

		// ---------- which property is which ----------
		new Setting(el).setName("Your book notes").setHeading();
		const property = (key: PropertyKey, name: string, desc: string) =>
			new Setting(el)
				.setName(name)
				.setDesc(desc)
				.addDropdown((d) => {
					d.addOption("", "Automatic");
					for (const p of props) d.addOption(p, p);
					// A property picked earlier that no note has any more still shows as picked.
					if (s[key] && !props.includes(s[key])) d.addOption(s[key], s[key]);
					d.setValue(s[key]).onChange(async (v) => {
						s[key] = v;
						await save();
					});
				});
		property("cover", "Cover image", "The property that holds each book's cover: a link to an image in your vault, or a web address. Automatic looks for cover, coverUrl, localCoverImage, image, thumbnail and poster.");
		property("title", "Title", "Automatic uses a note's title property if it has one, and its file name if it doesn't.");
		property("author", "Author", "Shown beside the book and on its spine, and used to shelve books by last name. Automatic looks for author and authors.");
		property("pages", "Page count", "Sets how thick each book is. Automatic looks for pages, totalPage, pageCount and the like.");

		// ---------- the spine ----------
		new Setting(el).setName("On the shelf").setHeading();
		new Setting(el)
			.setName("Author's last name on the spine")
			.setDesc("Turn this off for spines with the title alone.")
			.addToggle((t) =>
				t.setValue(s.spineAuthor).onChange(async (v) => {
					s.spineAuthor = v;
					await save();
				}),
			);

		// ---------- beside an open book ----------
		new Setting(el).setName("Beside an open book").setHeading();
		el.createEl("p", {
			cls: "setting-item-description",
			text: s.details.length
				? "These properties show beside a book when you pull it out, in this order, on every bookcase in the vault. A book that doesn't have one of them just leaves it out."
				: "Pick the properties to show beside a book when you pull it out. With none picked, each bookcase shows the ones chosen under Properties in its own toolbar.",
		});
		s.details.forEach((name, i) => {
			const row = new Setting(el).setName(name);
			if (i > 0)
				row.addExtraButton((b) =>
					b
						.setIcon("arrow-up")
						.setTooltip("Move up")
						.onClick(async () => {
							[s.details[i - 1], s.details[i]] = [s.details[i], s.details[i - 1]];
							await save(true);
						}),
				);
			if (i < s.details.length - 1)
				row.addExtraButton((b) =>
					b
						.setIcon("arrow-down")
						.setTooltip("Move down")
						.onClick(async () => {
							[s.details[i + 1], s.details[i]] = [s.details[i], s.details[i + 1]];
							await save(true);
						}),
				);
			row.addExtraButton((b) =>
				b
					.setIcon("x")
					.setTooltip("Remove")
					.onClick(async () => {
						s.details.splice(i, 1);
						await save(true);
					}),
			);
		});
		const left = props.filter((p) => !s.details.includes(p));
		new Setting(el).setName("Add a property").addDropdown((d) => {
			d.addOption("", left.length ? "Choose…" : "No more properties");
			for (const p of left) d.addOption(p, p);
			d.setValue("").onChange(async (v) => {
				if (!v) return;
				s.details.push(v);
				await save(true);
			});
		});

		// ---------- create a bookcase ----------
		new Setting(el).setName("Finding your books").setHeading();
		new Setting(el)
			.setName("Which notes are books")
			.setDesc("Used by the Create a bookcase command. Automatic takes the notes that have a cover, or failing that the notes tagged #book or #books.")
			.addDropdown((d) =>
				d
					.addOptions({ auto: "Automatic", folder: "Notes in a folder", tag: "Notes with a tag", property: "Notes with a property" })
					.setValue(s.source)
					.onChange(async (v) => {
						s.source = v as BookSource;
						s.sourceValue = "";
						await save(true);
					}),
			);
		if (s.source === "folder") {
			const folders = this.app.vault
				.getAllLoadedFiles()
				.filter((f): f is TFolder => f instanceof TFolder && !f.isRoot())
				.map((f) => f.path)
				.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
			new Setting(el)
				.setName("Folder")
				.setDesc("Notes in its subfolders count too.")
				.addDropdown((d) => {
					d.addOption("", "Choose…");
					for (const f of folders) d.addOption(f, f);
					if (s.sourceValue && !folders.includes(s.sourceValue)) d.addOption(s.sourceValue, s.sourceValue);
					d.setValue(s.sourceValue).onChange(async (v) => {
						s.sourceValue = v;
						await save();
					});
				});
		} else if (s.source === "tag") {
			new Setting(el)
				.setName("Tag")
				.setDesc("Tags nested under it count too.")
				.addText((t) =>
					t
						.setPlaceholder("book")
						.setValue(s.sourceValue)
						.onChange(async (v) => {
							s.sourceValue = v.trim().replace(/^#/, "");
							await save();
						}),
				);
		} else if (s.source === "property") {
			new Setting(el)
				.setName("Property")
				.setDesc("Every note that has this property is a book.")
				.addDropdown((d) => {
					d.addOption("", "Choose…");
					for (const p of props) d.addOption(p, p);
					if (s.sourceValue && !props.includes(s.sourceValue)) d.addOption(s.sourceValue, s.sourceValue);
					d.setValue(s.sourceValue).onChange(async (v) => {
						s.sourceValue = v;
						await save();
					});
				});
		}
	}
}
