import { App, PluginSettingTab, TFolder } from "obsidian";
import type { Setting, SettingDefinition, SettingDefinitionItem } from "obsidian";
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
		// The rows are first described before the saved settings have loaded, so describe them again once they have.
		void plugin.ready.then(() => this.update());
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		// Always read the settings through the plugin: this method first runs before they have loaded from disk.
		const plugin = this.plugin;
		// The vault's property names are only worked out when a row that lists them is drawn, once per drawing.
		let found: string[] | null = null;
		const props = () => (found ??= vaultProperties(this.app));
		const save = async (redraw = false) => {
			await this.plugin.saveSettings();
			if (redraw) this.update();
		};

		const property = (key: PropertyKey, name: string, desc: string): SettingDefinition => ({
			name,
			desc,
			render: (setting: Setting) => {
				setting.addDropdown((d) => {
					d.addOption("", "Automatic");
					for (const p of props()) d.addOption(p, p);
					// A property picked earlier that no note has any more still shows as picked.
					if (plugin.settings[key] && !props().includes(plugin.settings[key])) d.addOption(plugin.settings[key], plugin.settings[key]);
					d.setValue(plugin.settings[key]).onChange(async (v) => {
						plugin.settings[key] = v;
						await save();
					});
				});
			},
		});

		const details: SettingDefinition[] = plugin.settings.details.map((name, i) => ({
			name,
			id: `detail-${name}`,
			searchable: false,
			render: (row: Setting) => {
				if (i > 0)
					row.addExtraButton((b) =>
						b
							.setIcon("arrow-up")
							.setTooltip("Move up")
							.onClick(async () => {
								[plugin.settings.details[i - 1], plugin.settings.details[i]] = [plugin.settings.details[i], plugin.settings.details[i - 1]];
								await save(true);
							}),
					);
				if (i < plugin.settings.details.length - 1)
					row.addExtraButton((b) =>
						b
							.setIcon("arrow-down")
							.setTooltip("Move down")
							.onClick(async () => {
								[plugin.settings.details[i + 1], plugin.settings.details[i]] = [plugin.settings.details[i], plugin.settings.details[i + 1]];
								await save(true);
							}),
					);
				row.addExtraButton((b) =>
					b
						.setIcon("x")
						.setTooltip("Remove")
						.onClick(async () => {
							plugin.settings.details.splice(i, 1);
							await save(true);
						}),
				);
			},
		}));

		return [
			{
				name: " ",
				id: "about",
				searchable: false,
				desc: "These apply to every bookcase in this vault. Bookcase works most of it out on its own, so you only need to change something here if your book notes are set up differently. Each bookcase also has options of its own, such as book size: click the bookcase's name at its top left, then the arrow beside it.",
			},
			{
				type: "group",
				heading: "Your book notes",
				items: [
					property("cover", "Cover image", "The property that holds each book's cover: a link to an image in your vault, or a web address. Automatic looks for cover, coverUrl, localCoverImage, image, thumbnail and poster."),
					property("title", "Title", "Automatic uses a note's title property if it has one, and its file name if it doesn't."),
					property("author", "Author", "Shown beside the book and on its spine, and used to shelve books by last name. Automatic looks for author and authors."),
					property("pages", "Page count", "Sets how thick each book is. Automatic looks for pages, totalPage, pageCount and the like."),
				],
			},
			{
				type: "group",
				heading: "On the shelf",
				items: [
					{
						name: "Author's last name on the spine",
						desc: "Turn this off for spines with the title alone.",
						render: (setting: Setting) => {
							setting.addToggle((t) =>
								t.setValue(plugin.settings.spineAuthor).onChange(async (v) => {
									plugin.settings.spineAuthor = v;
									await save();
								}),
							);
						},
					},
				],
			},
			{
				type: "group",
				heading: "Beside an open book",
				items: [
					{
						name: " ",
						id: "details-about",
						searchable: false,
						desc: plugin.settings.details.length
							? "These properties show beside a book when you pull it out, in this order, on every bookcase in the vault. A book that doesn't have one of them just leaves it out."
							: "Pick the properties to show beside a book when you pull it out. With none picked, each bookcase shows the ones chosen under Properties in its own toolbar.",
					},
					...details,
					{
						name: "Add a property",
						render: (setting: Setting) => {
							const left = props().filter((p) => !plugin.settings.details.includes(p));
							setting.addDropdown((d) => {
								d.addOption("", left.length ? "Choose…" : "No more properties");
								for (const p of left) d.addOption(p, p);
								d.setValue("").onChange(async (v) => {
									if (!v) return;
									plugin.settings.details.push(v);
									await save(true);
								});
							});
						},
					},
				],
			},
			{
				type: "group",
				heading: "Finding your books",
				items: [
					{
						name: "Which notes are books",
						desc: "Used by the Create a bookcase command. Automatic takes the notes that have a cover, or failing that the notes tagged #book or #books.",
						render: (setting: Setting) => {
							setting.addDropdown((d) =>
								d
									.addOptions({ auto: "Automatic", folder: "Notes in a folder", tag: "Notes with a tag", property: "Notes with a property" })
									.setValue(plugin.settings.source)
									.onChange(async (v) => {
										plugin.settings.source = v as BookSource;
										plugin.settings.sourceValue = "";
										await save(true);
									}),
							);
						},
					},
					{
						name: "Folder",
						desc: "Notes in its subfolders count too.",
						visible: () => plugin.settings.source === "folder",
						render: (setting: Setting) => {
							const folders = this.app.vault
								.getAllLoadedFiles()
								.filter((f): f is TFolder => f instanceof TFolder && !f.isRoot())
								.map((f) => f.path)
								.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
							setting.addDropdown((d) => {
								d.addOption("", "Choose…");
								for (const f of folders) d.addOption(f, f);
								if (plugin.settings.sourceValue && !folders.includes(plugin.settings.sourceValue)) d.addOption(plugin.settings.sourceValue, plugin.settings.sourceValue);
								d.setValue(plugin.settings.sourceValue).onChange(async (v) => {
									plugin.settings.sourceValue = v;
									await save();
								});
							});
						},
					},
					{
						name: "Tag",
						desc: "Tags nested under it count too.",
						visible: () => plugin.settings.source === "tag",
						render: (setting: Setting) => {
							setting.addText((t) =>
								t
									.setPlaceholder("book")
									.setValue(plugin.settings.sourceValue)
									.onChange(async (v) => {
										plugin.settings.sourceValue = v.trim().replace(/^#/, "");
										await save();
									}),
							);
						},
					},
					{
						name: "Property",
						desc: "Every note that has this property is a book.",
						visible: () => plugin.settings.source === "property",
						render: (setting: Setting) => {
							setting.addDropdown((d) => {
								d.addOption("", "Choose…");
								for (const p of props()) d.addOption(p, p);
								if (plugin.settings.sourceValue && !props().includes(plugin.settings.sourceValue)) d.addOption(plugin.settings.sourceValue, plugin.settings.sourceValue);
								d.setValue(plugin.settings.sourceValue).onChange(async (v) => {
									plugin.settings.sourceValue = v;
									await save();
								});
							});
						},
					},
				],
			},
		];
	}
}
