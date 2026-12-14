import { App, getAllTags } from "obsidian";
import type { BookcaseSettings } from "./settings";

/** What "Create a bookcase" worked out about this vault's book notes. */
export interface BookcasePlan {
	/** The Bases filter that finds the books. */
	filter: string;
	/** Properties to show beside a book when it's pulled out. */
	order: string[];
	/** A property worth a shelf per value (a rating or a status), if the notes have one. */
	groupBy: string | null;
	/** How many notes the filter matches today. */
	found: number;
}

const COVER = /^(local[ _-]?cover([ _-]?image)?|cover|cover[ _-]?(url|image|img))$/i;
const BOOK_TAG = /^#(books?|book[-_]?notes?|reading[-_]?list|library)$/i;
const AUTHOR = /^authors?$/i;
/** Worth showing beside a book, in this order. */
const FACTS = [/^(my[ _-]?)?rating$/i, /^status$/i, /^(year|published|publish[ _-]?date|date[ _-]?published)$/i, /^(genres?|category|categories)$/i, /^(pages|total[ _-]?pages?|page[ _-]?count)$/i];
/** Worth a shelf each, as long as there are only a handful of different values. */
const GROUPS = [/^(my[ _-]?)?rating$/i, /^status$/i];
/** A name that can go into a .base file as it is. */
const PLAIN = /^[A-Za-z0-9_-]+$/;

/**
 * Looks through the vault for notes that are books, so a new bookcase has books on it straight away:
 * notes with a cover property if there are any, otherwise notes tagged as books.
 */
export function planBookcase(app: App, settings?: BookcaseSettings): BookcasePlan {
	const files = app.vault.getMarkdownFiles();
	const front = (path: string) => app.metadataCache.getCache(path)?.frontmatter ?? null;
	const tagsOf = (path: string) => (getAllTags(app.metadataCache.getCache(path) ?? {}) ?? []).map((t) => t.toLowerCase());
	// Inside a Bases filter a name sits in double quotes.
	const quoted = (v: string) => `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

	const coverCount = new Map<string, number>();
	const tagCount = new Map<string, number>();
	for (const f of files) {
		const cache = app.metadataCache.getFileCache(f);
		if (!cache) continue;
		for (const k of Object.keys(cache.frontmatter ?? {})) {
			if (COVER.test(k) && PLAIN.test(k) && cache.frontmatter?.[k]) coverCount.set(k, (coverCount.get(k) ?? 0) + 1);
		}
		for (const t of new Set(getAllTags(cache) ?? [])) if (BOOK_TAG.test(t)) tagCount.set(t.toLowerCase(), (tagCount.get(t.toLowerCase()) ?? 0) + 1);
	}
	const top = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0];

	let filter = 'file.hasProperty("cover")';
	let matched: string[] = [];
	const cover = top(coverCount);
	const tag = top(tagCount);
	const chosen = settings?.sourceValue ? settings.source : "auto";
	const value = settings?.sourceValue ?? "";
	if (chosen === "folder") {
		// The person has said where their books are, so take their word for it.
		const folder = value.replace(/\/+$/, "");
		filter = `file.inFolder(${quoted(folder)})`;
		matched = files.filter((f) => f.path.startsWith(folder + "/")).map((f) => f.path);
	} else if (chosen === "tag") {
		const tag = "#" + value.replace(/^#/, "").toLowerCase();
		filter = `file.hasTag(${quoted(tag.slice(1))})`;
		matched = files.filter((f) => tagsOf(f.path).some((t) => t === tag || t.startsWith(tag + "/"))).map((f) => f.path);
	} else if (chosen === "property") {
		filter = `file.hasProperty(${quoted(value)})`;
		matched = files.filter((f) => front(f.path)?.[value] !== undefined).map((f) => f.path);
	} else if (cover) {
		filter = `file.hasProperty("${cover[0]}")`;
		matched = files.filter((f) => front(f.path)?.[cover[0]] !== undefined).map((f) => f.path);
	} else if (tag) {
		filter = `file.hasTag("${tag[0].slice(1)}")`;
		matched = files.filter((f) => (getAllTags(app.metadataCache.getFileCache(f) ?? {}) ?? []).some((t) => t.toLowerCase() === tag[0])).map((f) => f.path);
	}

	// Which properties do these notes actually have?
	const keyCount = new Map<string, number>();
	const values = new Map<string, Set<string>>();
	for (const path of matched) {
		const fm = front(path);
		if (!fm) continue;
		for (const [k, v] of Object.entries(fm)) {
			if (v === null || v === undefined || v === "" || !PLAIN.test(k)) continue;
			keyCount.set(k, (keyCount.get(k) ?? 0) + 1);
			if (!values.has(k)) values.set(k, new Set());
			values.get(k)!.add(String(v));
		}
	}
	const common = [...keyCount.entries()].filter(([, n]) => n >= Math.max(1, matched.length * 0.2)).map(([k]) => k);
	const order = ["file.name"];
	const author = settings?.author || common.find((k) => AUTHOR.test(k));
	if (author) order.push(author);
	if (settings?.details.length) {
		// The properties picked in Settings → Bookcase, as they are.
		for (const k of settings.details) if (!order.includes(k)) order.push(k);
	} else {
		for (const want of FACTS) {
			const k = common.find((c) => want.test(c));
			if (k && !order.includes(k)) order.push(k);
		}
	}
	let groupBy: string | null = null;
	for (const want of GROUPS) {
		const k = common.find((c) => want.test(c));
		const kinds = k ? (values.get(k)?.size ?? 0) : 0;
		if (k && kinds >= 2 && kinds <= 10) {
			groupBy = k;
			break;
		}
	}
	return { filter, order, groupBy, found: matched.length };
}

export function baseText(plan: BookcasePlan, viewType: string): string {
	const lines = [
		"# Change the filter to pick which notes are books, and use Group by in the toolbar",
		"# to give each group its own shelf. Books are shelved by author's last name until",
		"# you choose a Sort.",
		"filters:",
		"  and:",
		`    - '${plan.filter.replace(/'/g, "''")}'`,
		"views:",
		`  - type: ${viewType}`,
		"    name: Bookcase",
	];
	if (plan.groupBy) lines.push("    groupBy:", `      property: ${plan.groupBy}`, "      direction: DESC");
	// No sort is written on purpose: an unsorted bookcase shelves by author's last name, and any Sort chosen in the toolbar takes over.
	// A property name with a space or punctuation in it has to be quoted to survive the trip through YAML.
	const item = (p: string) => (/^[A-Za-z0-9_.-]+$/.test(p) ? p : JSON.stringify(p));
	lines.push("    order:", ...plan.order.map((p) => `      - ${item(p)}`), "");
	return lines.join("\n");
}
