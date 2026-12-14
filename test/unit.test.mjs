// node test/unit.test.mjs : checks the parts of Bookcase that don't need Obsidian running.
import { build } from "esbuild";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "bookcase-test-")), "bundle.mjs");
fs.writeFileSync(path.join(path.dirname(out), "entry.ts"), `export * from "${path.resolve("src/values.ts")}"; export * from "${path.resolve("src/colors.ts")}"; export * from "${path.resolve("src/create.ts")}"; export * from "${path.resolve("src/settings.ts")}";`);
await build({ entryPoints: [path.join(path.dirname(out), "entry.ts")], bundle: true, format: "esm", platform: "node", outfile: out, alias: { obsidian: path.resolve("test/obsidian-stub.mjs") }, logLevel: "silent" });
const m = await import(pathToFileURL(out).href);
let n = 0;
const test = (name, fn) => { fn(); n++; console.log("ok  " + name); };

test("surname", () => {
	assert.equal(m.surname("James Clear"), "Clear");
	assert.equal(m.surname("Clear, James"), "Clear");
	assert.equal(m.surname("Martin Luther King Jr."), "King");
	assert.equal(m.surname("Chip Heath and Dan Heath"), "Heath");
	assert.equal(m.surname("David Thomas, Andrew Hunt"), "Thomas");
	assert.equal(m.surname("Plato"), "Plato");
	assert.equal(m.surname(""), "");
});
test("cleanLink", () => {
	assert.equal(m.cleanLink("[[Mark Miller]]"), "Mark Miller");
	assert.equal(m.cleanLink("[[People/Mark Miller|Mark]]"), "Mark");
	assert.equal(m.cleanLink("[[People/Mark Miller.md]]"), "Mark Miller");
	assert.equal(m.cleanLink('"quoted"'), "quoted");
});
test("firstNumber and hash", () => {
	assert.equal(m.firstNumber("1,024 pages"), 1024);
	assert.equal(m.firstNumber("about 300"), 300);
	assert.equal(m.firstNumber("n/a"), null);
	// Every hash is a non-negative whole number, so nothing sized from one can come out negative.
	for (const s of ["$100M Offers", "Atomic Habits", "", "日本語", "a".repeat(500)]) assert.ok(m.hash(s) >= 0 && Number.isInteger(m.hash(s)) && (m.hash(s) >>> 8) % 16 >= 0);
});
test("prettyDate leaves anything that isn't a date alone", () => {
	assert.equal(m.prettyDate("2021"), "2021");
	assert.equal(m.prettyDate("Computers"), "Computers");
	assert.equal(m.prettyDate("2019-09-13"), "Sep 13, 2019");
});
test("textFor picks the lettering that stands out more", () => {
	const lum = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
	const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
	let worst = 99;
	for (let r = 0; r < 256; r += 15) for (let g = 0; g < 256; g += 15) for (let b = 0; b < 256; b += 15) {
		const bg = "#" + [r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("");
		worst = Math.min(worst, ratio(bg, m.textFor(bg)));
	}
	assert.ok(worst >= 3.8, `worst contrast ${worst.toFixed(2)}`);
	assert.equal(m.textFor("#000000"), "#f7f3ea");
	assert.equal(m.textFor("#ffffff"), "#1d1b19");
});

test("spine thickness is the page count", () => {
	const w = (pages, size = 1) => m.spineWidth(pages, 12345, size);
	// Twice the pages, twice as thick (give or take the rounding to whole pixels).
	assert.ok(Math.abs(w(400) - 2 * w(200)) <= 1, `${w(200)} vs ${w(400)}`);
	assert.ok(Math.abs(w(600) - 3 * w(200)) <= 1);
	// More pages is never thinner.
	for (let p = 1; p < 1500; p++) assert.ok(w(p + 1) >= w(p));
	assert.equal(w(300), Math.round(300 * m.PX_PER_PAGE));
	// Very thin and very thick books stop at the limits.
	assert.equal(w(40), m.THINNEST);
	assert.equal(w(5000), m.THICKEST);
	// Book size scales the thickness, but the floor never drops below what the lettering needs.
	assert.equal(w(600, 1.4), Math.round(600 * m.PX_PER_PAGE * 1.4));
	assert.equal(w(40, 0.8), 19);
	// No page count (or a 0): an ordinary thickness that depends only on the title.
	for (const h of [0, 255, 256, 4095, 2 ** 31, 2 ** 32 - 1]) for (const p of [null, 0]) { const x = m.spineWidth(p, h, 1); assert.ok(x >= 24 && x <= 39, String(x)); }
	assert.equal(m.spineWidth(null, 777, 1), m.spineWidth(null, 777, 1));
});

test("shelf order by author's last name", () => {
	const books = () => [
		{ author: "Ryan Holiday", title: "Stillness is the Key" },
		{ author: "James Clear", title: "Atomic Habits" },
		{ author: "", title: "No Author" },
		{ author: "Ryan Holiday", title: "Courage is Calling" },
		{ author: "Steven Johnson", title: "Where Good Ideas Come From" },
		{ author: "Spencer Johnson", title: "Who Moved My Cheese?" },
		{ author: "brené brown", title: "Atlas of the Heart" },
		{ author: "Chip Heath and Dan Heath", title: "Made to Stick" },
		{ author: "Martin Luther King Jr.", title: "Strength to Love" },
	];
	const titles = (list) => list.map((b) => b.title);
	// A to Z by last name, one author's books by title, no author last.
	assert.deepEqual(titles(books().sort(m.byAuthorLastName())), ["Atlas of the Heart", "Atomic Habits", "Made to Stick", "Courage is Calling", "Stillness is the Key", "Who Moved My Cheese?", "Where Good Ideas Come From", "Strength to Love", "No Author"]);
	// Z to A: the no-author book still goes last.
	assert.deepEqual(titles(books().sort(m.byAuthorLastName(true))), ["Strength to Love", "Where Good Ideas Come From", "Who Moved My Cheese?", "Courage is Calling", "Stillness is the Key", "Made to Stick", "Atomic Habits", "Atlas of the Heart", "No Author"]);
	// Without the title tie-break, one author's books keep the order they came in (the Base's second sort).
	const kept = titles(books().sort(m.byAuthorLastName(false, false)));
	assert.ok(kept.indexOf("Stillness is the Key") < kept.indexOf("Courage is Calling"));
});
test("a black spine is lifted so it shows on a black page", () => {
	assert.notEqual(m.spineShade("#000000"), "#000000");
	assert.equal(m.spineShade("#000000"), "#1a1a1a");
	assert.equal(m.spineShade("#bd263a"), "#bd263a");
	assert.equal(m.spineShade("#2f4f6f"), "#2f4f6f");
});

// A pretend vault for "Create a bookcase".
const vault = (notes) => {
	const files = Object.keys(notes).map((p) => ({ path: p }));
	return { vault: { getMarkdownFiles: () => files }, metadataCache: { getFileCache: (f) => notes[f.path], getCache: (p) => notes[p] } };
};
test("create: notes with a cover property, shelved by rating", () => {
	const notes = { "Home.md": { frontmatter: { tags: ["home"] } } };
	for (let i = 0; i < 10; i++) notes[`Books/B${i}.md`] = { frontmatter: { cover: "[[c.jpg]]", author: "A", rating: i % 3 ? "⭐⭐⭐⭐" : "⭐⭐⭐⭐⭐", year: 2000 + i, pages: 200 } };
	const plan = m.planBookcase(vault(notes));
	assert.equal(plan.filter, 'file.hasProperty("cover")');
	assert.equal(plan.found, 10);
	assert.equal(plan.groupBy, "rating");
	assert.deepEqual(plan.order, ["file.name", "author", "rating", "year", "pages"]);
	const text = m.baseText(plan, "bookcase");
	assert.match(text, /type: bookcase/);
	assert.match(text, /groupBy:\n      property: rating/);
	assert.doesNotMatch(text, /sort:/); // unsorted on purpose: that's what shelves by author's last name
});
test("create: Book Search notes (coverUrl, totalPage), nothing worth a shelf each", () => {
	const notes = {};
	for (let i = 0; i < 6; i++) notes[`B${i}.md`] = { frontmatter: { coverUrl: "https://example.com/c.jpg", author: "A", category: "C" + i, publishDate: "2020-01-01", totalPage: 300 } };
	const plan = m.planBookcase(vault(notes));
	assert.equal(plan.filter, 'file.hasProperty("coverUrl")');
	assert.equal(plan.groupBy, null);
	assert.deepEqual(plan.order, ["file.name", "author", "publishDate", "category", "totalPage"]);
	assert.doesNotMatch(m.baseText(plan, "bookcase"), /groupBy/);
});
test("create: no covers anywhere, so notes tagged as books", () => {
	const notes = { "a.md": { frontmatter: { tags: ["book"], status: "read" } }, "b.md": { tags: [{ tag: "#book" }], frontmatter: { status: "reading" } }, "c.md": { frontmatter: { tags: ["recipe"] } } };
	const plan = m.planBookcase(vault(notes));
	assert.equal(plan.filter, 'file.hasTag("book")');
	assert.equal(plan.found, 2);
	assert.equal(plan.groupBy, "status");
});
test("create: an empty vault still gets a sensible base", () => {
	const plan = m.planBookcase(vault({ "a.md": {} }));
	assert.equal(plan.filter, 'file.hasProperty("cover")');
	assert.equal(plan.found, 0);
	assert.deepEqual(plan.order, ["file.name"]);
});
test("settings: anything missing or odd falls back to its default", () => {
	assert.deepEqual(m.readSettings(null), m.DEFAULT_SETTINGS);
	assert.deepEqual(m.readSettings({ cover: 5, details: "x", source: "nonsense", spineAuthor: "yes" }), m.DEFAULT_SETTINGS);
	const s = m.readSettings({ cover: " Poster ", details: ["genre", "", "genre", "status"], spineAuthor: false, source: "folder", sourceValue: "Books" });
	assert.equal(s.cover, "Poster");
	assert.deepEqual(s.details, ["genre", "status"]);
	assert.equal(s.spineAuthor, false);
	assert.equal(s.source, "folder");
	assert.equal(m.propertyId("author"), "note.author");
	assert.equal(m.propertyId("file.mtime"), "file.mtime");
	assert.equal(m.propertyId("formula.decade"), "formula.decade");
});
const differentVault = () => {
	// A vault set up nothing like Mike's: no covers, no tags, its own property names.
	const notes = { "Journal/2026-01-01.md": { frontmatter: { mood: "ok" } } };
	for (let i = 0; i < 5; i++) notes[`Reading/Finished/B${i}.md`] = { frontmatter: { writer: "A B", genre: "G" + (i % 2), "date read": "2026-01-0" + (i + 1), length: 200 } };
	notes["Reading/Wishlist.md"] = { frontmatter: { tags: ["list"] } };
	return notes;
};
test("create: a folder named in Settings", () => {
	const plan = m.planBookcase(vault(differentVault()), { ...m.DEFAULT_SETTINGS, source: "folder", sourceValue: "Reading/Finished", author: "writer", details: ["genre", "date read"] });
	assert.equal(plan.filter, 'file.inFolder("Reading/Finished")');
	assert.equal(plan.found, 5);
	assert.deepEqual(plan.order, ["file.name", "writer", "genre", "date read"]);
	const text = m.baseText(plan, "bookcase");
	assert.match(text, /- 'file\.inFolder\("Reading\/Finished"\)'/);
	assert.match(text, /      - "date read"/); // a name with a space is quoted
});
test("create: a tag or a property named in Settings", () => {
	const notes = { "a.md": { frontmatter: { tags: ["reading/done"] } }, "b.md": { frontmatter: { tags: ["reading"] } }, "c.md": { frontmatter: { tags: ["readingroom"], isbn: "1" } } };
	const byTag = m.planBookcase(vault(notes), { ...m.DEFAULT_SETTINGS, source: "tag", sourceValue: "reading" });
	assert.equal(byTag.filter, 'file.hasTag("reading")');
	assert.equal(byTag.found, 2); // the nested tag counts, the look-alike doesn't
	const byProp = m.planBookcase(vault(notes), { ...m.DEFAULT_SETTINGS, source: "property", sourceValue: "isbn" });
	assert.equal(byProp.filter, 'file.hasProperty("isbn")');
	assert.equal(byProp.found, 1);
	// "Notes in a folder" with no folder chosen yet behaves like Automatic.
	assert.equal(m.planBookcase(vault(notes), { ...m.DEFAULT_SETTINGS, source: "folder", sourceValue: "" }).filter, 'file.hasProperty("cover")');
	// A folder name with an apostrophe or a quote in it still makes a valid base.
	const odd = m.baseText(m.planBookcase(vault(notes), { ...m.DEFAULT_SETTINGS, source: "folder", sourceValue: `Mike's "Books"` }), "bookcase");
	assert.match(odd, /- 'file\.inFolder\("Mike''s \\"Books\\""\)'/);
});
console.log(`\n${n} tests passed`);
