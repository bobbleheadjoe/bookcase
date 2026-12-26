import { BasesAllOptions, BasesEntry, BasesEntryGroup, BasesPropertyId, BasesView, HoverParent, HoverPopover, Keymap, Menu, PaneType, QueryController, setIcon, setTooltip } from "obsidian";
import type BookcasePlugin from "../main";
import { FALLBACK, spineShade, textFor } from "./colors";
import { propertyId } from "./settings";
import { Cover, byAuthorLastName, entryText, firstNumber, hash, prettyDate, resolveCover, spineWidth, surname, valueText } from "./values";

export const VIEW_TYPE = "bookcase";

export function viewOptions(): BasesAllOptions[] {
	return [
		{ type: "property", key: "cover", displayName: "Cover image", placeholder: "Automatic" },
		{ type: "property", key: "title", displayName: "Title", placeholder: "Automatic" },
		{ type: "property", key: "author", displayName: "Author", placeholder: "Automatic" },
		{ type: "property", key: "pages", displayName: "Page count (spine thickness)", placeholder: "Automatic" },
		{ type: "slider", key: "size", displayName: "Book size", default: 1, min: 0.8, max: 1.4, step: 0.05 },
	];
}

type PropKey = "cover" | "title" | "author" | "pages";

/**
 * The property names to look for when an option is left on Automatic, most wanted first.
 * These cover what people's book notes usually call things, including the names the Book Search plugin writes.
 */
const AUTO: Record<PropKey, RegExp[]> = {
	// A cover saved in the vault beats a web address.
	cover: [/^note\.local[ _-]?cover([ _-]?image)?$/i, /^note\.cover$/i, /^note\.cover[ _-]?(url|image|img)$/i, /^note\.(image|thumbnail|poster)$/i],
	title: [/^note\.title$/i],
	author: [/^note\.authors?$/i, /^note\.(by|writer)$/i],
	pages: [/^note\.(pages|total[ _-]?pages?|page[ _-]?count|num(ber)?[ _-]?(of[ _-]?)?pages)$/i],
};

type Props = Record<PropKey, BasesPropertyId[]>;

interface Book {
	entry: BasesEntry;
	path: string;
	title: string;
	author: string;
	cover: Cover | null;
	height: number;
	el: HTMLElement;
	face: HTMLElement;
	section: Section;
}

interface Section {
	label: string;
	row: HTMLElement;
	nav: HTMLElement;
	prev: HTMLButtonElement;
	next: HTMLButtonElement;
	/** Where to put the shelf back to once it has a size (a shelf drawn in a hidden tab can't be scrolled yet). */
	pendingScroll: number | null;
}

// Spine measurements that the stylesheet also uses: top and bottom padding, the gap between title and author, and the width two lines of title need.
const SPINE_PAD = 24;
const SPINE_GAP = 10;
const TWO_LINES = 35;
const AUTHOR_MAX = 110;
const INFO_WIDTH = 232;

/** A property name as a label: "publishDate" → "Publish date", "date_read" → "Date read". Names that already read as words are only capitalised. */
function label(name: string): string {
	const words = /^[a-z0-9]+([A-Z][a-z0-9]+)+$/.test(name) || /^[A-Za-z0-9]+([_-][A-Za-z0-9]+)+$/.test(name) ? name.replace(/[_-]/g, " ").replace(/([a-z0-9])([A-Z])/g, (_m, a: string, b: string) => `${a} ${b.toLowerCase()}`) : name;
	return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A Bases view that shows each note as a book spine on a shelf. Each group in the Base gets its own shelf. */
export class BookcaseView extends BasesView implements HoverParent {
	type = VIEW_TYPE;
	hoverPopover: HoverPopover | null = null;
	private root: HTMLElement;
	private alive = true;
	private books: Book[] = [];
	private byEl = new WeakMap<Element, Book>();
	private sections: Section[] = [];
	private byRow = new WeakMap<Element, Section>();
	/** The book that's pulled out, and the panel beside it. */
	private openBook: Book | null = null;
	private info: HTMLElement | null = null;
	/** The one book Tab lands on; the arrow keys move from there. */
	private current: Book | null = null;
	private io: IntersectionObserver | null = null;
	private ro: ResizeObserver | null = null;
	private signature = "";
	private scrollBySection = new Map<string, number>();
	private p: Props = { cover: [], title: [], author: [], pages: [] };
	private size = 1;
	/** How to order each shelf by author's last name, or null to leave the books in the Base's own order. */
	private authorOrder: { descending: boolean; thenTitle: boolean } | null = null;
	private openToken = 0;
	private idleTimer: number | null = null;
	private pen: CanvasRenderingContext2D | null = null;
	private fonts: { title: string; author: string } | null = null;

	constructor(
		controller: QueryController,
		containerEl: HTMLElement,
		private plugin: BookcasePlugin,
	) {
		super(controller);
		this.root = containerEl.createDiv("bkc");
	}

	onload() {
		this.plugin.views.add(this);
		this.registerDomEvent(this.root, "click", (e) => this.onClick(e));
		this.registerDomEvent(this.root, "auxclick", (e) => {
			const book = this.bookAt(e.target);
			if (book && e.button === 1) {
				e.preventDefault();
				void this.openNote(book, "tab");
			}
		});
		this.registerDomEvent(this.root, "contextmenu", (e) => this.onMenu(e));
		this.registerDomEvent(this.root, "keydown", (e) => this.onKey(e));
		this.registerDomEvent(this.root, "mouseover", (e) => {
			const book = this.bookAt(e.target);
			// Only when the pointer first lands on a book, not as it moves across the book's own parts.
			// (What the pointer came from is always an element, or nothing.)
			if (!book || book.el.contains(e.relatedTarget as Node | null)) return;
			// Start loading the cover right away, so it's ready when the book turns.
			this.coverImage(book);
			// Lets Page preview show the note when you hold Cmd/Ctrl over a book, the same as a link in a Base.
			this.app.workspace.trigger("hover-link", { event: e, source: "bases", hoverParent: this, targetEl: book.el, linktext: book.path, sourcePath: "" });
		});
		this.registerDomEvent(this.root, "focusin", (e) => {
			const book = this.bookAt(e.target);
			if (!book) return;
			this.coverImage(book);
			this.setCurrent(book);
		});
	}

	onunload() {
		this.alive = false;
		this.plugin.views.delete(this);
		this.openToken++;
		this.io?.disconnect();
		this.ro?.disconnect();
		if (this.idleTimer !== null) window.clearTimeout(this.idleTimer);
		this.root.empty();
	}

	/** Draws the shelves again from scratch. Called when one of Bookcase's own settings changes. */
	refresh() {
		this.signature = "";
		if (this.data) this.onDataUpdated();
	}

	onDataUpdated() {
		// The settings and the remembered spine colors come off disk when the plugin starts; wait for them so the shelves are drawn right the first time.
		void this.plugin.ready.then(() => {
			if (!this.alive) return;
			try {
				const p = this.props();
				const size = this.scale();
				const authorOrder = this.shelfOrder(p);
				const sig = `${JSON.stringify(authorOrder)}\u0001${JSON.stringify(this.plugin.settings)}\u0001${this.makeSignature(p, size)}`;
				if (sig === this.signature) return; // nothing a shelf shows has changed
				this.signature = sig;
				this.p = p;
				this.size = size;
				this.authorOrder = authorOrder;
				this.render();
			} catch (e) {
				console.error("Bookcase: couldn't draw the shelves", e);
			}
		});
	}

	// ---------- options ----------

	private props(): Props {
		const all = this.allProperties ?? [];
		// Three places can say which property is which, most specific first: this bookcase's own options,
		// then Settings → Bookcase, then the usual names. A book that has nothing in the first falls through to the next.
		const pick = (key: PropKey): BasesPropertyId[] => {
			const chosen = this.config.getAsPropertyId(key);
			if (chosen) return [chosen];
			const found: BasesPropertyId[] = [];
			const named = this.plugin.settings[key];
			if (named) found.push(this.idOf(named));
			for (const want of AUTO[key]) for (const id of all) if (want.test(id) && !found.includes(id)) found.push(id);
			return found;
		};
		return { cover: pick("cover"), title: pick("title"), author: pick("author"), pages: pick("pages") };
	}

	/** A property named in Settings, as this Base spells it (property names aren't case-sensitive). */
	private idOf(name: string): BasesPropertyId {
		const id = propertyId(name);
		return ((this.allProperties ?? []).find((p) => p.toLowerCase() === id.toLowerCase()) ?? id) as BasesPropertyId;
	}

	/** The properties to show beside an open book: the ones picked in Settings → Bookcase, or failing that this Base's own Properties. */
	private detailIds(): BasesPropertyId[] {
		const picked = this.plugin.settings.details;
		return picked.length ? picked.map((n) => this.idOf(n)) : this.config.getOrder();
	}

	private scale(): number {
		const v = Number(this.config.get("size"));
		return Number.isFinite(v) && v >= 0.5 && v <= 2 ? v : 1;
	}

	private makeSignature(p: Props, size: number): string {
		const watched = [...p.cover, ...p.title, ...p.author, ...p.pages, ...this.detailIds()];
		const parts: string[] = [String(size), watched.join("|")];
		for (const g of this.data.groupedData) {
			parts.push("#" + (g.hasKey() ? valueText(g.key) : ""));
			for (const e of g.entries) {
				parts.push(e.file.path);
				for (const id of watched) parts.push(entryText(e, id));
			}
		}
		return parts.join("\u0001");
	}

	private first(entry: BasesEntry, ids: BasesPropertyId[]): string {
		for (const id of ids) {
			const t = entryText(entry, id);
			if (t) return t;
		}
		return "";
	}

	// ---------- drawing ----------

	private render() {
		const doc = this.root.doc;
		// Keep where each shelf was scrolled to, which book was pulled out and where the keyboard was, so an edit elsewhere in the vault doesn't lose your place.
		for (const s of this.sections) this.scrollBySection.set(s.label, s.pendingScroll ?? s.row.scrollLeft);
		const focused = doc.activeElement && this.root.contains(doc.activeElement) ? (this.bookAt(doc.activeElement) ?? this.openBook)?.path : null;
		const openPath = this.openBook?.path ?? null;
		const currentPath = this.current?.path ?? null;

		this.openToken++;
		this.io?.disconnect();
		this.ro?.disconnect();
		const W = this.root.win as Window & typeof globalThis;
		this.io = new W.IntersectionObserver((items) => this.onVisible(items), { rootMargin: "300px" });
		this.ro = new W.ResizeObserver((items) => {
			for (const it of items) {
				const s = this.byRow.get(it.target);
				if (s) this.updateArrows(s);
			}
		});
		this.books = [];
		this.sections = [];
		this.openBook = null;
		this.info = null;
		this.current = null;
		this.fonts = null;
		this.root.empty();

		const groups = this.data.groupedData.filter((g) => g.entries.length);
		if (!groups.length) {
			const empty = this.root.createDiv("bkc-empty");
			empty.createDiv({ cls: "bkc-empty-title", text: "No books on these shelves yet" });
			empty.createDiv({
				text: "Every note this Base finds becomes a book. Change the filter in the toolbar to pick which notes those are. If your book notes keep their cover, author or page count in differently named properties, say which in Settings → Bookcase.",
			});
			return;
		}
		const grouped = groups.length > 1 || groups[0].hasKey();
		for (const g of groups) this.renderSection(g, grouped);

		const find = (path: string | null) => (path ? this.books.find((b) => b.path === path) : undefined);
		const current = find(currentPath) ?? this.books[0];
		if (current) this.setCurrent(current);
		const reopen = find(openPath);
		if (reopen) this.open(reopen, false);
		find(focused ?? null)?.el.focus({ preventScroll: true });

		// Once the books on screen have their colors, quietly read the rest so they're ready before you scroll to them.
		if (this.idleTimer !== null) window.clearTimeout(this.idleTimer);
		this.idleTimer = window.setTimeout(() => {
			this.idleTimer = null;
			for (const b of this.books) if (b.cover && !b.cover.remote && b.el.hasClass("is-sampling")) this.readColor(b, false);
		}, 1200);
	}

	private renderSection(group: BasesEntryGroup, grouped: boolean) {
		const label = grouped ? (group.hasKey() ? valueText(group.key) || "—" : this.noValueLabel()) : "";
		const el = this.root.createDiv("bkc-section");
		const head = el.createDiv("bkc-head");
		if (label) head.createDiv({ cls: "bkc-label", text: label });
		const n = group.entries.length;
		head.createDiv({ cls: "bkc-count", text: `${n} ${n === 1 ? "book" : "books"}` });
		// The arrows are for the mouse. From the keyboard, the arrow keys walk along the shelf instead.
		const nav = head.createDiv("bkc-nav is-hidden");
		const prev = nav.createEl("button", { cls: "bkc-arrow clickable-icon", attr: { "aria-label": "Earlier books on this shelf", tabindex: "-1" } });
		setIcon(prev, "arrow-left");
		const next = nav.createEl("button", { cls: "bkc-arrow clickable-icon", attr: { "aria-label": "More books on this shelf", tabindex: "-1" } });
		setIcon(next, "arrow-right");

		const row = el.createDiv("bkc-row");
		el.createDiv("bkc-board");
		const section: Section = { label, row, nav, prev, next, pendingScroll: this.scrollBySection.get(label) || null };
		this.sections.push(section);
		this.byRow.set(row, section);

		const page = (dir: number) => row.scrollBy({ left: dir * row.clientWidth * 0.8, behavior: this.calm() ? "auto" : "smooth" });
		prev.addEventListener("click", () => page(-1));
		next.addEventListener("click", () => page(1));
		row.addEventListener("scroll", () => this.updateArrows(section), { passive: true });

		for (const entry of this.inShelfOrder(group.entries)) {
			try {
				this.renderBook(entry, section);
			} catch (e) {
				// One odd note should never take the whole bookcase down with it.
				console.error(`Bookcase: couldn't draw "${entry.file.path}"`, e);
			}
		}
		// Fires as soon as the shelf has a size, and again whenever the pane is resized.
		this.ro?.observe(row);
	}

	/**
	 * How the books on a shelf are ordered. A bookcase starts out by author's last name, the way a bookshop shelves.
	 * Choosing a Sort in the Base's toolbar takes over. Sorting by the author property there also means by LAST name
	 * (Bases on its own would go by first name), so nobody has to keep a separate last-name property.
	 */
	private shelfOrder(p: Props): { descending: boolean; thenTitle: boolean } | null {
		const sort = this.config.getSort();
		if (!sort.length) return { descending: false, thenTitle: true };
		if (p.author.includes(sort[0].property)) return { descending: sort[0].direction === "DESC", thenTitle: sort.length === 1 };
		return null;
	}

	/** A shelf's books in the order they stand. */
	private inShelfOrder(entries: BasesEntry[]): BasesEntry[] {
		if (!this.authorOrder) return entries;
		const compare = byAuthorLastName(this.authorOrder.descending, this.authorOrder.thenTitle);
		return entries
			.map((entry) => ({ entry, author: this.first(entry, this.p.author), title: this.first(entry, this.p.title) || entry.file.basename }))
			.sort(compare)
			.map((k) => k.entry);
	}

	/** What to call the shelf of books that have nothing in the property the Base is grouped by: "No rating". */
	private noValueLabel(): string {
		try {
			const by = (this.config as unknown as { groupBy?: { property?: string } }).groupBy?.property;
			const name = by ? this.config.getDisplayName(by as BasesPropertyId) : "";
			if (name) return `No ${label(name).toLowerCase()}`;
		} catch {
			// fall through to the plain label
		}
		return "No value";
	}

	private updateArrows(s: Section) {
		const row = s.row;
		if (!row.clientWidth) return; // not on screen yet
		if (s.pendingScroll !== null) {
			row.scrollLeft = s.pendingScroll;
			s.pendingScroll = null;
		}
		s.prev.disabled = row.scrollLeft <= 2;
		s.next.disabled = row.scrollLeft + row.clientWidth >= row.scrollWidth - 2;
		s.nav.toggleClass("is-hidden", row.scrollWidth <= row.clientWidth + 2);
	}

	private renderBook(entry: BasesEntry, section: Section) {
		const path = entry.file.path;
		const title = this.first(entry, this.p.title) || entry.file.basename;
		const author = this.first(entry, this.p.author);
		const pages = firstNumber(this.first(entry, this.p.pages));
		let cover: Cover | null = null;
		for (const id of this.p.cover) if ((cover = resolveCover(this.app, entry, id))) break;
		const sur = this.plugin.settings.spineAuthor ? surname(author) : "";
		const look = this.spineLook(title, sur, pages);

		const el = section.row.createEl("button", { cls: "bkc-book", attr: { "data-path": path, tabindex: "-1", "aria-expanded": "false" } });
		if (look.lines === 2) el.addClass("is-two-line");
		el.style.setProperty("--bkc-w", `${look.width}px`);
		el.style.setProperty("--bkc-h", `${look.height}px`);
		el.style.setProperty("--bkc-cw", `${Math.round(look.height * 0.66)}px`);
		el.style.setProperty("--bkc-th", `${look.titleRoom}px`);
		setTooltip(el, author ? `${title} · ${author}` : title, { placement: "top" });

		const spine = el.createDiv("bkc-spine");
		spine.createSpan({ cls: "bkc-title", text: title });
		if (sur && look.showAuthor) spine.createSpan({ cls: "bkc-author", text: sur });
		const face = el.createDiv("bkc-cover");

		const book: Book = { entry, path, title, author, cover, height: look.height, el, face, section };
		if (!cover) this.blankFace(book);
		this.books.push(book);
		this.byEl.set(el, book);

		const fallback = FALLBACK[hash(title) % FALLBACK.length];
		const known = cover ? this.plugin.colors.get(cover.key) : undefined;
		this.paint(el, known ?? fallback);
		if (cover && !known) {
			el.addClass("is-sampling");
			this.io?.observe(el);
		}
	}

	/**
	 * How big a book's spine is and how its title sits on it.
	 * Thickness is the page count (see `spineWidth`); height varies a little from book to book, like a real shelf.
	 * A title is never shrunk or cut to fit: a long one gets a slightly taller book, then a second line if the spine is
	 * thick enough for two, then pushes the author off the spine. Only when none of that is enough (a thin book with a very
	 * long title) is the book drawn thicker than its page count, just wide enough for two lines.
	 */
	private spineLook(title: string, sur: string, pages: number | null) {
		const s = this.size;
		const h0 = hash(title);
		// Most books stand between 204 and 247 tall. One with a long title may stand a little taller, the way an oversized book does.
		const tallest = 266 * s;
		let height = (204 + (h0 % 44)) * s;
		let width = spineWidth(pages, h0, s);
		const tw = this.textWidth(title, "title") + 4;
		const aw = sur ? Math.min(AUTHOR_MAX, this.textWidth(sur.toUpperCase(), "author") + sur.length * 0.66 + 3) : 0;
		const room = (h: number, withAuthor: boolean) => h - SPINE_PAD - (withAuthor && aw ? aw + SPINE_GAP : 0);
		let lines = 1;
		let showAuthor = aw > 0;
		if (tw > room(height, true)) {
			if (tw <= room(tallest, true)) {
				height = tw + SPINE_PAD + (aw ? aw + SPINE_GAP : 0);
			} else {
				height = tallest;
				// Two balanced lines each need about half the title, plus some slack for where the words happen to break.
				const twoFit = (withAuthor: boolean) => tw / 2 + 30 <= room(tallest, withAuthor);
				if (width >= TWO_LINES && twoFit(true)) lines = 2;
				else if (tw <= room(tallest, false)) showAuthor = false;
				else {
					// The one case where thickness isn't the page count: the title has to go somewhere.
					lines = 2;
					width = Math.max(width, TWO_LINES);
					showAuthor = showAuthor && twoFit(true);
				}
			}
		}
		height = Math.round(height);
		return { width: Math.round(width), height, lines, showAuthor, titleRoom: Math.floor(room(height, showAuthor)) };
	}

	/** How many pixels a piece of spine text takes, measured without touching the page layout. */
	private textWidth(text: string, kind: "title" | "author"): number {
		this.pen ??= createEl("canvas").getContext("2d");
		if (!this.pen) return text.length * 7.4;
		this.fonts ??= this.readFonts();
		this.pen.font = this.fonts[kind];
		return this.pen.measureText(text).width;
	}

	private readFonts() {
		const probe = this.root.createDiv({ cls: ["bkc-spine", "bkc-probe"] });
		const fontOf = (cls: string) => {
			const cs = getComputedStyle(probe.createSpan({ cls, text: "x" }));
			return cs.fontFamily && cs.fontSize ? `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}` : "";
		};
		const fonts = { title: fontOf("bkc-title") || '14px "Iowan Old Style", Palatino, Georgia, serif', author: fontOf("bkc-author") || "11px sans-serif" };
		probe.remove();
		return fonts;
	}

	/** The plain cloth cover, with the title and author on it, for a book with no cover image (or one that won't load). */
	private blankFace(book: Book) {
		book.face.empty();
		book.face.addClass("is-blank");
		book.face.createDiv({ cls: "bkc-cover-title", text: book.title });
		if (book.author) book.face.createDiv({ cls: "bkc-cover-author", text: book.author });
	}

	private paint(el: HTMLElement, bg: string) {
		const shown = spineShade(bg);
		el.style.setProperty("--bkc-c", shown);
		el.style.setProperty("--bkc-t", textFor(shown));
	}

	private onVisible(items: IntersectionObserverEntry[]) {
		for (const it of items) {
			if (!it.isIntersecting) continue;
			this.io?.unobserve(it.target);
			const book = this.byEl.get(it.target);
			if (book) this.readColor(book, true);
		}
	}

	private readColor(book: Book, urgent: boolean) {
		if (!book.cover) return;
		this.plugin.colors.sample(book.cover.key, book.cover.src, book.cover.remote, urgent, (c) => {
			book.el.removeClass("is-sampling");
			if (c && book.el.isConnected) this.paint(book.el, c);
		});
	}

	// ---------- mouse and keyboard ----------

	private bookAt(target: EventTarget | null): Book | null {
		const el = target instanceof Element ? target.closest(".bkc-book") : null;
		return el ? (this.byEl.get(el) ?? null) : null;
	}

	private onClick(e: MouseEvent) {
		const node = e.targetNode;
		const target = node?.nodeType === Node.ELEMENT_NODE ? (node as Element) : null;
		if (!target) return;
		const book = this.bookAt(target);
		if (book) {
			// The first click pulls the book out; a click on the cover opens the note.
			if (this.openBook === book) void this.openNote(book, Keymap.isModEvent(e));
			else void this.openWhenReady(book);
			return;
		}
		if (target.closest(".bkc-info-open")) {
			if (this.openBook) void this.openNote(this.openBook, Keymap.isModEvent(e));
			return;
		}
		// Paging along a shelf or clicking the panel leaves the book out. A click anywhere else puts it back.
		if (target.closest(".bkc-info, .bkc-arrow")) return;
		this.close();
	}

	private onMenu(e: MouseEvent) {
		const book = this.bookAt(e.target);
		if (!book) return;
		e.preventDefault();
		const menu = new Menu();
		menu.addItem((i) => i.setSection("open").setTitle("Open note").setIcon("lucide-file").onClick(() => void this.openNote(book, false)));
		menu.addItem((i) => i.setSection("open").setTitle("Open in new tab").setIcon("lucide-file-plus").onClick(() => void this.openNote(book, "tab")));
		menu.addItem((i) => i.setSection("open").setTitle("Open to the right").setIcon("lucide-separator-vertical").onClick(() => void this.openNote(book, "split")));
		// Lets other plugins add what they add to any file's menu.
		this.app.workspace.trigger("file-menu", menu, book.entry.file, "bookcase");
		menu.showAtMouseEvent(e);
	}

	private onKey(e: KeyboardEvent) {
		if (e.key === "Escape") {
			this.openToken++; // calls off a book that's still waiting on its cover
			const book = this.openBook;
			if (!book) return;
			e.preventDefault();
			this.close();
			book.el.focus({ preventScroll: true });
			return;
		}
		if (e.altKey || e.ctrlKey || e.metaKey) return;
		const book = this.bookAt(e.target);
		if (!book) return;
		// Every book on a shelf is a button.
		const row = Array.from(book.section.row.querySelectorAll<HTMLElement>(".bkc-book"));
		const i = row.indexOf(book.el);
		let to: HTMLElement | undefined;
		if (e.key === "ArrowRight") to = row[i + 1];
		else if (e.key === "ArrowLeft") to = row[i - 1];
		else if (e.key === "Home") to = row[0];
		else if (e.key === "End") to = row[row.length - 1];
		else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
			// The book straight above or below on the next shelf.
			const next = this.sections[this.sections.indexOf(book.section) + (e.key === "ArrowDown" ? 1 : -1)];
			if (next) {
				const r = book.el.getBoundingClientRect();
				const x = r.left + r.width / 2;
				let best = Infinity;
				for (const el of Array.from(next.row.querySelectorAll<HTMLElement>(".bkc-book"))) {
					const b = el.getBoundingClientRect();
					const d = Math.abs(b.left + b.width / 2 - x);
					if (d < best) {
						best = d;
						to = el;
					}
				}
			}
		} else return;
		e.preventDefault();
		if (to) {
			to.focus({ preventScroll: true });
			to.scrollIntoView({ block: "nearest", inline: "nearest" });
		}
	}

	private setCurrent(book: Book) {
		if (this.current === book) return;
		this.current?.el.setAttr("tabindex", "-1");
		this.current = book;
		book.el.setAttr("tabindex", "0");
	}

	private calm(): boolean {
		return this.root.win.matchMedia("(prefers-reduced-motion: reduce)").matches;
	}

	// ---------- pulling a book out ----------

	/** The cover <img> for a book, created the first time it's needed. */
	private coverImage(book: Book): HTMLImageElement | null {
		if (!book.cover || book.face.hasClass("is-blank")) return null;
		const have = book.face.querySelector("img");
		if (have) return have;
		const img = book.face.createEl("img", { attr: { alt: `Cover of ${book.title}`, draggable: "false" } });
		img.decoding = "async";
		// Some sites refuse to serve an image when they can see which app is asking.
		if (book.cover.remote) img.referrerPolicy = "no-referrer";
		img.onload = () => {
			// Show the cover in its own shape (an audiobook's is square) instead of cropping it to a paperback's.
			if (!img.naturalWidth || !img.naturalHeight) return;
			const shape = Math.max(0.5, Math.min(1.05, img.naturalWidth / img.naturalHeight));
			book.el.style.setProperty("--bkc-cw", `${Math.round(book.height * shape)}px`);
		};
		img.onerror = () => this.blankFace(book);
		img.src = book.cover.src;
		return img;
	}

	/** Pulls a book out once its cover has loaded (or after a short wait), so it never turns to a blank face. */
	private async openWhenReady(book: Book) {
		const token = ++this.openToken;
		const img = this.coverImage(book);
		if (img && !img.complete) {
			await Promise.race([
				new Promise<void>((r) => img.addEventListener("load", () => r(), { once: true })),
				new Promise<void>((r) => img.addEventListener("error", () => r(), { once: true })),
				new Promise<void>((r) => window.setTimeout(r, 350)),
			]);
		}
		// Escape, another click or a redraw while waiting calls this one off.
		if (token !== this.openToken || !book.el.isConnected) return;
		this.open(book, true);
	}

	private open(book: Book, animate: boolean) {
		if (this.openBook === book) return;
		if (this.openBook) this.close();
		this.openBook = book;
		this.coverImage(book);
		book.el.addClass("is-open");
		book.el.setAttr("aria-expanded", "true");

		const info = this.buildInfo(book);
		book.el.after(info);
		this.info = info;
		// The panel is only as wide as its text needs, so the rest of the shelf moves aside as little as possible.
		// On a narrow pane (a phone) it gives up width so the cover and the panel still fit side by side.
		const room = book.section.row.clientWidth - Math.round(book.height * 0.66) - 44;
		const most = Math.max(150, Math.min(INFO_WIDTH, room > 0 ? room : INFO_WIDTH));
		const inner = info.firstElementChild as HTMLElement;
		inner.style.setProperty("--bkc-mw", `${most}px`);
		inner.addClass("is-measuring");
		const natural = Math.ceil(inner.getBoundingClientRect().width);
		inner.removeClass("is-measuring");
		inner.style.removeProperty("--bkc-mw");
		info.style.setProperty("--bkc-iw", `${Math.max(150, Math.min(most, natural || most))}px`);
		if (animate) void info.offsetWidth; // so it opens from nothing instead of just appearing
		info.addClass("is-shown");
		this.follow(book, animate);
	}

	private close() {
		this.openToken++;
		const book = this.openBook;
		const info = this.info;
		this.openBook = null;
		this.info = null;
		if (!book) return;
		book.el.removeClass("is-open");
		book.el.setAttr("aria-expanded", "false");
		if (info) {
			info.removeClass("is-shown");
			window.setTimeout(() => info.remove(), this.calm() ? 0 : 600);
		}
		window.setTimeout(() => this.updateArrows(book.section), 650);
	}

	/** Keeps the open book and its panel on screen while they widen, by nudging the shelf along with them. */
	private follow(book: Book, animate: boolean) {
		const win = this.root.win;
		const settle = () => {
			if (this.openBook !== book) return false;
			const row = book.section.row;
			if (!row.clientWidth) return false;
			const edge = 16;
			const r = row.getBoundingClientRect();
			const b = book.el.getBoundingClientRect();
			const right = Math.max(b.right, this.info?.getBoundingClientRect().right ?? 0);
			let dx = 0;
			if (right > r.right - edge) dx = right - (r.right - edge);
			if (b.left - dx < r.left + edge) dx = b.left - (r.left + edge);
			if (Math.abs(dx) > 0.5) row.scrollLeft += dx;
			return true;
		};
		const done = () => {
			settle();
			this.updateArrows(book.section);
		};
		if (!animate || this.calm()) return void win.setTimeout(done, 0);
		const until = performance.now() + 650;
		const tick = () => {
			if (settle() && performance.now() < until) win.requestAnimationFrame(tick);
		};
		win.requestAnimationFrame(tick);
		win.setTimeout(done, 700); // in case the window wasn't drawing frames
	}

	private buildInfo(book: Book): HTMLElement {
		const info = createDiv("bkc-info");
		info.style.setProperty("--bkc-h", `${book.height}px`);
		const inner = info.createDiv("bkc-info-inner");
		inner.createDiv({ cls: "bkc-info-title", text: book.title });
		if (book.author) inner.createDiv({ cls: "bkc-info-author", text: book.author });
		// A shorter book has room for fewer lines beside it.
		const facts = this.facts(book).slice(0, book.height >= 235 ? 4 : book.height >= 200 ? 3 : 2);
		if (facts.length) {
			const list = inner.createDiv("bkc-info-facts");
			for (const f of facts) list.createDiv({ text: f });
		}
		inner.createEl("button", { cls: "bkc-info-open", text: "Open note" });
		return info;
	}

	/** The properties chosen under Properties in the toolbar, as short lines of text. */
	private facts(book: Book): string[] {
		const skip = new Set<string>(["file.name", "file.basename", "file.file", "file.fullname", ...this.p.cover, ...this.p.title, ...this.p.author]);
		const facts: string[] = [];
		for (const id of this.detailIds()) {
			if (skip.has(id)) continue;
			const v = entryText(book.entry, id);
			if (!v) continue;
			if (this.p.pages.includes(id)) {
				const n = firstNumber(v);
				facts.push(n === null ? v : `${n.toLocaleString()} ${n === 1 ? "page" : "pages"}`);
			} else if (/^[⭐★☆✩✰\s]+$/u.test(v)) {
				facts.push(v);
			} else {
				facts.push(`${label(this.config.getDisplayName(id))}: ${prettyDate(v)}`);
			}
		}
		return facts;
	}

	private async openNote(book: Book, where: PaneType | boolean) {
		await this.app.workspace.getLeaf(where).openFile(book.entry.file);
	}
}
