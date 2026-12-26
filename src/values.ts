import { App, BasesEntry, BasesPropertyId, ListValue, NullValue, TFile, Value } from "obsidian";
import { moment } from "./moment";

/** A property value as plain text: link brackets and aliases removed, lists joined with commas. */
export function valueText(value: Value | null | undefined): string {
	if (!value || value instanceof NullValue) return "";
	if (value instanceof ListValue) {
		const parts: string[] = [];
		for (let i = 0; i < value.length(); i++) {
			const t = valueText(value.get(i));
			if (t) parts.push(t);
		}
		return parts.join(", ");
	}
	return cleanLink(value.toString());
}

/** "[[Mark Miller]]" → "Mark Miller", "[[Books/Mark Miller|Mark]]" → "Mark". */
export function cleanLink(s: string): string {
	return s
		.trim()
		.replace(/^!?\[\[([^\]|]+)\|([^\]]+)\]\]$/, "$2")
		.replace(/^!?\[\[([^\]]+)\]\]$/, (_m, target: string) => target.split("/").pop()!.replace(/\.md$/, ""))
		.replace(/^"(.*)"$/, "$1");
}

export function entryText(entry: BasesEntry, prop: BasesPropertyId | null): string {
	if (!prop) return "";
	try {
		return valueText(entry.getValue(prop));
	} catch {
		return "";
	}
}

/** A date or date-and-time the way Bases prints it ("2021-03-05", "2021-03-05T14:30:00") as "Mar 5, 2021". Anything else is returned as it is. */
export function prettyDate(s: string): string {
	if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/.test(s)) return s;
	const m = moment(s);
	return m.isValid() ? m.format("ll") : s;
}

export interface Cover {
	/** Something an <img> can load. */
	src: string;
	/** A stable key for remembering the spine color. */
	key: string;
	/** Where the image lives. Covers on the web are fetched a different way when their color is read. */
	remote: boolean;
}

/** `decodeURI` throws on a stray percent sign ("100% Focus.jpg"), which is a perfectly good file name. */
function safeDecode(s: string): string {
	try {
		return decodeURI(s);
	} catch {
		return s;
	}
}

/** Finds the cover image a property points to: a vault file (wikilink, embed, path or bare name) or a web address. */
export function resolveCover(app: App, entry: BasesEntry, prop: BasesPropertyId | null): Cover | null {
	if (!prop) return null;
	let value: Value | null;
	try {
		value = entry.getValue(prop);
	} catch {
		return null;
	}
	if (!value || value instanceof NullValue) return null;
	if (value instanceof ListValue) value = value.length() ? value.get(0) : null;
	if (!value || value instanceof NullValue) return null;
	let raw = value.toString().trim().replace(/^"(.*)"$/, "$1");
	if (!raw) return null;
	// ![alt](url) or ![](path)
	const md = /^!?\[[^\]]*\]\(([^)]+)\)$/.exec(raw);
	if (md) raw = md[1].trim();
	if (/^https?:/i.test(raw)) return { src: raw, key: raw.slice(0, 400), remote: true };
	if (/^data:image\//i.test(raw)) return { src: raw, key: `data:${hash(raw)}:${raw.length}`, remote: false };
	const link = /^!?\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]$/.exec(raw);
	const target = (link ? link[1] : raw).trim();
	const file = findFile(app, target, entry.file.path) ?? findFile(app, safeDecode(target), entry.file.path);
	if (!file) return null;
	// Path and size, not the modified time: the same cover then has the same key on every device the vault syncs to.
	return { src: app.vault.getResourcePath(file), key: `${file.path}|${file.stat.size}`, remote: false };
}

function findFile(app: App, target: string, from: string): TFile | null {
	const linked = app.metadataCache.getFirstLinkpathDest(target, from);
	if (linked) return linked;
	const direct = app.vault.getAbstractFileByPath(target);
	return direct instanceof TFile ? direct : null;
}

/** A small, stable number from a string, for the bits of a book's look that don't come from its data. */
export function hash(s: string): number {
	let h = 2166136261;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return h >>> 0;
}

export function firstNumber(s: string): number | null {
	const m = /\d[\d,]*/.exec(s);
	if (!m) return null;
	const n = Number(m[0].replace(/,/g, ""));
	return Number.isFinite(n) ? n : null;
}

const SUFFIX = /^(jr|sr|ii|iii|iv|phd|md|dds|esq)\.?$/i;

/** The name that goes at the foot of a spine: "James Clear" → "Clear", "Clear, James" → "Clear", "Martin Luther King Jr." → "King". */
export function surname(author: string): string {
	const first = author.split(/,|&| and /)[0].trim();
	const words = first.split(/\s+/).filter(Boolean);
	while (words.length > 1 && SUFFIX.test(words[words.length - 1])) words.pop();
	return words.pop() ?? "";
}

/** How thick a spine is drawn for each page of the book, at Book size 1. A 300-page book comes out about 35 wide. */
export const PX_PER_PAGE = 0.115;
/** A spine can't get thinner than this and still carry a line of title. */
export const THINNEST = 20;
export const THICKEST = 96;

/**
 * How thick to draw a book. With a page count, thickness is the page count and nothing else:
 * twice the pages, twice as thick, between the thinnest spine that can carry a title (under about 175 pages)
 * and the thickest that still looks like one book (over about 830). Without a page count, the book gets
 * an ordinary thickness that varies a little from title to title, so a shelf of them doesn't look like a fence.
 */
export function spineWidth(pages: number | null, titleHash: number, size: number): number {
	const raw = pages && pages > 0 ? pages * PX_PER_PAGE : 24 + ((titleHash >>> 8) % 16);
	// The lettering stays the same size at every Book size, so the floor never drops below what one line of it needs.
	const floor = Math.max(19, THINNEST * size);
	return Math.round(Math.max(floor, Math.min(THICKEST * size, raw * size)));
}

/**
 * Shelf order the way a bookshop does it: by the author's last name, then the rest of the name
 * (so two Johnsons don't mix). It reads the last name out of the author property itself, so notes
 * don't need a separate last-name property. Books with no author go to the end of the shelf either way.
 * `descending` runs Z to A. With `thenTitle`, one author's books are put in title order; without it they
 * keep the order they arrived in (so a second sort chosen in the Base still decides it).
 */
export function byAuthorLastName(descending = false, thenTitle = true) {
	const dir = descending ? -1 : 1;
	return (a: { author: string; title: string }, b: { author: string; title: string }): number => {
		const sa = surname(a.author);
		const sb = surname(b.author);
		if (!sa !== !sb) return sa ? -1 : 1;
		return dir * (ALPHA.compare(sa, sb) || ALPHA.compare(a.author, b.author)) || (thenTitle ? ALPHA.compare(a.title, b.title) : 0);
	};
}

const ALPHA = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
