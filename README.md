# Bookcase

Turn a Base into a bookcase. Each note becomes a book spine on a shelf, colored to match its cover, and each group in the Base gets its own shelf. Click a spine to pull the book out: it turns to show its cover, and its title, author and the properties you've chosen stand beside it. Click the cover to open the note.

![Bookcase](screenshots/1-shelves-dark.png)

## Use it

1. Run **Bookcase: Create a bookcase** from the command palette. It looks for your book notes (notes with a `cover` property, or failing that, notes tagged `#book` or `#books`) and makes `Bookcase.base` with them already on the shelves. If your notes have a rating or a status, each one gets its own shelf.
2. Or add a **Bookcase** view to any Base you already have: open the view menu, add a view, and pick Bookcase.
3. Use **Group by** in the Base toolbar to split your books into shelves: by rating, by year, by genre, by anything.
4. Use **Properties** to choose what shows beside a book when you pull it out.

Books start out shelved by **author's last name**, the way a bookshop does it, with each author's books in title order. Bookcase reads the last name from your author property, so you don't need a separate one. Choose a **Sort** in the toolbar to shelve them any other way. Sorting by author there goes by last name too.

## Settings

Bookcase works out most things on its own. If your book notes are set up differently, **Settings → Bookcase** is where you tell it, once, for every bookcase in the vault:

- **Your book notes:** which property holds the cover, the title, the author and the page count. Each one is a list of your vault's own properties, and each can stay on Automatic. A book that has nothing in the property you pick falls back to the automatic choice.
- **Author's last name on the spine:** turn it off for spines with the title alone.
- **Beside an open book:** pick the properties to show when a book is pulled out, and put them in order. With none picked, each bookcase shows the properties chosen under Properties in its own toolbar.
- **Which notes are books:** how the Create a bookcase command finds them. Automatic, or the notes in a folder, with a tag, or with a property that you name.

A change here shows on every open bookcase straight away.

## Options for one bookcase

Each bookcase can also override the vault-wide choices: click the bookcase's name at its top left, then the arrow beside it.

- **Cover image:** the property with each book's cover. It can be a link to an image in your vault (`[[Atomic Habits.jpg]]`), a path, or a web address. Left on Automatic, Bookcase looks for `cover`, `coverUrl`, `localCoverImage`, `image`, `thumbnail` or `poster`. Books without a cover still get a spine and a plain cloth cover with the title on it.
- **Title:** left on Automatic, a note's `title` property if it has one, otherwise its file name.
- **Author:** shown beside the book and as a surname at the foot of the spine (`author` or `authors`).
- **Page count:** sets how thick each book is (`pages`, `totalPage`, `pageCount` and the like). Twice the pages, twice as thick. A book without a page count gets an ordinary thickness.
- **Book size:** makes every book bigger or smaller.

Notes made by the Book Search plugin work as they are.

Spine colors are read from the covers and remembered, so each cover is only read once. A long title is never shrunk or cut short: the book stands a little taller, or the title runs to a second line.

## Mouse and keyboard

- Click a spine to pull the book out. Click its cover, or **Open note**, to open the note. Hold Cmd/Ctrl (or middle-click) to open it in a new tab.
- Right-click a book for the usual file menu.
- Hold Cmd/Ctrl over a spine to preview the note.
- Tab to the bookcase, then use the arrow keys to walk along a shelf or step to the shelf above or below. Home and End jump to the ends of a shelf. Enter pulls a book out, Enter again opens the note, and Escape puts it back.

## Privacy

Everything stays in your vault. If your covers are web addresses, Bookcase loads those images from wherever they point, to show them and to read their colors. It contacts nothing else.

## Install

1. Download `bookcase-<version>.zip` from the latest release.
2. Unzip it into your vault's `.obsidian/plugins/` folder, so you end up with `.obsidian/plugins/bookcase/`.
3. Turn on **Bookcase** in Settings → Community plugins. Bases (a core plugin) needs to be on too.

## About

Bookcase is a gift from [Practical PKM](https://practicalpkm.com). MIT License.
