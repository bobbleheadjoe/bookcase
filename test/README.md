# Testing Bookcase

`node test/unit.test.mjs` checks the parts that don't need Obsidian: the author and link helpers, the spine lettering contrast, and what **Create a bookcase** decides for different vaults.

The rest is checked in a hidden copy of Obsidian:

1. Build: `npm run build`.
2. Make a test vault in a scratch folder: copy a set of book notes (each with `cover`, `author`, `pages`, `rating`) and the cover images they link to, copy `main.js`, `manifest.json` and `styles.css` into `.obsidian/plugins/bookcase/`, write `["bookcase"]` to `.obsidian/community-plugins.json` and `{"bases":true}` to `.obsidian/core-plugins.json`, and add a `Bookcase.base` with `type: bookcase` and a `groupBy`.
3. Make `<scratch>/userdata/`, copy the newest `~/Library/Application Support/obsidian/obsidian-*.asar` into it, and write `userdata/obsidian.json` as `{"vaults":{"b1b2c3d4e5f60719":{"path":"<vault>","ts":0,"open":true}}}`.
4. Launch hidden: `open -n -g -j -a /Applications/Obsidian.app --args --user-data-dir=<scratch>/userdata --remote-debugging-port=9393`, then `node test/cdp.mjs 9393 test/js/hide.js` and `node test/cdp.mjs 9393 test/js/enable.js`.
5. `node test/cdp.mjs 9393 test/js/open.js` opens the base at 1204 x 642 and reports the shelves, book count and how many spine colors were read.
6. `node test/shots.mjs 9393 <outdir>` (set `THEME=moonstone` for light, `BOOK=<title>` for which book to pull out) takes the shelves, a mid-turn frame, the open book and the lower shelves. Look at them at half their pixel size.
7. Quit: `node test/cdp.mjs 9393 test/js/quit.js`.

Things worth re-checking after a change, all of which have broken before: a cover file with a percent sign in its name (`100% Focus.jpg`) must not blank the bookcase; no spine title may be cut short (`scrollHeight > clientHeight` on `.bkc-title`) at Book size 0.8, 1 and 1.4; pulling a book out must not move any other shelf; and the test vault needs `"nativeMenus": false` in `.obsidian/app.json` before right-clicking a book, or a real macOS menu opens on screen.
