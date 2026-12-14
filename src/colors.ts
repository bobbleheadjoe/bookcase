import { requestUrl } from "obsidian";

/** Muted cloth colors for books whose cover can't be read. Chosen by a hash of the title, so a book keeps its color. */
export const FALLBACK = ["#7a2e2e", "#2f4f6f", "#3f6b4f", "#8a6d2f", "#5b3f6b", "#2e5e63", "#9a4f2a", "#44475a", "#6b2f4f", "#355c7d", "#5d6b2f", "#7d4e57"];

const INK = "#1d1b19";
const PAPER = "#f7f3ea";

function luminance(hex: string): number {
	const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Dark or light lettering for a spine, whichever stands out more against its color. */
export function textFor(hex: string): string {
	const bg = luminance(hex);
	const onInk = (bg + 0.05) / (luminance(INK) + 0.05);
	const onPaper = (luminance(PAPER) + 0.05) / (bg + 0.05);
	return onInk >= onPaper ? INK : PAPER;
}

/**
 * The color a spine is actually drawn in. A pure black book is lifted to charcoal: a real one still catches
 * a little light, and without that it disappears completely on a black page.
 */
export function spineShade(hex: string): string {
	if (luminance(hex) >= 0.012) return hex;
	return "#" + [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).map((c) => toHex(c + (255 - c) * 0.1)).join("");
}

const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");

/**
 * The color to give a book's spine: the most common strong color on its cover.
 * Paper white is left out and black type counts for little, so a white cover with a red title gets a red spine.
 * That isn't always the color of the real spine, but a shelf of white spines is hard to tell apart, and this way
 * each book is recognisable from across the room. A cover that is white and nothing else still comes out white.
 */
export function dominantColor(img: HTMLImageElement): string | null {
	const w = 36;
	const h = 54;
	const canvas = document.createElement("canvas");
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	if (!ctx) return null;
	let data: Uint8ClampedArray;
	try {
		ctx.drawImage(img, 0, 0, w, h);
		data = ctx.getImageData(0, 0, w, h).data;
	} catch {
		return null; // an image the browser won't let us read
	}
	const buckets = new Map<number, { n: number; r: number; g: number; b: number; score: number }>();
	const all = { n: 0, r: 0, g: 0, b: 0 };
	for (let i = 0; i < data.length; i += 4) {
		if (data[i + 3] < 200) continue;
		const r = data[i];
		const g = data[i + 1];
		const b = data[i + 2];
		all.n++;
		all.r += r;
		all.g += g;
		all.b += b;
		const max = Math.max(r, g, b);
		const min = Math.min(r, g, b);
		const sat = max === 0 ? 0 : (max - min) / max;
		const light = (max + min) / 510;
		const weight = 0.25 + sat * 1.5 - (light > 0.9 ? 0.6 : 0) - (light < 0.08 ? 0.15 : 0);
		if (weight <= 0) continue;
		const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
		const bk = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0, score: 0 };
		bk.n++;
		bk.r += r;
		bk.g += g;
		bk.b += b;
		bk.score += weight;
		buckets.set(key, bk);
	}
	let best: { n: number; r: number; g: number; b: number; score: number } | null = null;
	for (const bk of buckets.values()) if (!best || bk.score > best.score) best = bk;
	// Nothing but paper white: use the cover's average.
	const from = best ?? all;
	if (!from.n) return null;
	return `#${toHex(from.r / from.n)}${toHex(from.g / from.n)}${toHex(from.b / from.n)}`;
}

type Done = (c: string | null) => void;
interface Job {
	key: string;
	src: string;
	remote: boolean;
}

/** Spine colors read from covers, remembered between sessions so each cover is only read once. */
export class ColorCache {
	private colors: Record<string, string> = {};
	private saveTimer: number | null = null;
	private dirty = false;
	/** Covers on screen right now. */
	private urgent: Job[] = [];
	/** Covers further along the shelves, read when nothing on screen is waiting. */
	private idle: Job[] = [];
	private running = 0;
	private pending = new Map<string, Done[]>();
	/** Covers that couldn't be read this session (a dead web address, a broken file), so they aren't tried over and over. */
	private failed = new Set<string>();
	/** Resolves once the remembered colors have been read from disk. */
	ready: Promise<void> = Promise.resolve();

	/** `read` and `write` are the plugin's: the colors share its data file with the settings. */
	constructor(private store: { read: () => Promise<Record<string, string> | undefined>; write: () => Promise<void> }) {}

	load(): Promise<void> {
		this.ready = (async () => {
			try {
				const saved = await this.store.read();
				this.colors = saved && typeof saved === "object" ? saved : {};
			} catch (e) {
				console.error("Bookcase: couldn't read the saved spine colors", e);
				this.colors = {};
			}
		})();
		return this.ready;
	}

	get(key: string): string | undefined {
		return this.colors[key];
	}

	/**
	 * Reads a cover's color in the background, a few at a time, and calls back with it (or null).
	 * `urgent` covers (the ones on screen) go ahead of the rest.
	 */
	sample(key: string, src: string, remote: boolean, urgent: boolean, done: Done) {
		const known = this.colors[key];
		if (known) return done(known);
		if (this.failed.has(key)) return done(null);
		const waiting = this.pending.get(key);
		if (waiting) {
			waiting.push(done);
			if (urgent) {
				const i = this.idle.findIndex((j) => j.key === key);
				if (i >= 0) this.urgent.push(...this.idle.splice(i, 1));
			}
			return;
		}
		this.pending.set(key, [done]);
		(urgent ? this.urgent : this.idle).push({ key, src, remote });
		this.pump();
	}

	private pump() {
		while (this.running < 4 && (this.urgent.length || this.idle.length)) {
			const job = (this.urgent.shift() ?? this.idle.shift())!;
			this.running++;
			void this.read(job).then((c) => {
				this.running--;
				// Everyone waiting on this cover (the same book can be on screen in two bases at once).
				const waiting = this.pending.get(job.key) ?? [];
				this.pending.delete(job.key);
				if (c) {
					this.colors[job.key] = c;
					this.scheduleSave();
				} else this.failed.add(job.key);
				for (const f of waiting) {
					try {
						f(c);
					} catch (e) {
						console.error("Bookcase: couldn't color a spine", e);
					}
				}
				this.pump();
			});
		}
	}

	private async read(job: Job): Promise<string | null> {
		let src = job.src;
		let made: string | null = null;
		try {
			if (job.remote) {
				// A web page isn't allowed to read the pixels of an image from another site, so fetch the file itself.
				const res = await requestUrl({ url: job.src, throw: false });
				if (res.status >= 400) return null;
				made = URL.createObjectURL(new Blob([res.arrayBuffer], { type: res.headers["content-type"] ?? res.headers["Content-Type"] ?? "image/jpeg" }));
				src = made;
			}
			return await new Promise<string | null>((resolve) => {
				const img = new Image();
				img.decoding = "async";
				img.onload = () => resolve(dominantColor(img));
				img.onerror = () => resolve(null);
				img.src = src;
			});
		} catch {
			return null;
		} finally {
			if (made) URL.revokeObjectURL(made);
		}
	}

	private scheduleSave() {
		this.dirty = true;
		if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
		this.saveTimer = window.setTimeout(() => void this.flush(), 2000);
	}

	/** Writes the colors to disk now. Called when the plugin is turned off, so the last few covers read aren't lost. */
	async flush() {
		if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
		this.saveTimer = null;
		if (!this.dirty) return;
		this.dirty = false;
		try {
			await this.store.write();
		} catch (e) {
			console.error("Bookcase: couldn't save the spine colors", e);
		}
	}

	/** Every remembered color, for saving. */
	all(): Record<string, string> {
		// Keep the list from growing forever: drop the oldest entries past a few thousand covers.
		const keys = Object.keys(this.colors);
		if (keys.length > 5000) for (const k of keys.slice(0, keys.length - 5000)) delete this.colors[k];
		return this.colors;
	}
}
