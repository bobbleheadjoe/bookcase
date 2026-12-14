// Opens Bookcase.base at 1204 x 642 and reports what the bookcase drew.
const w = window.require('@electron/remote').getCurrentWindow();
w.setSize(1204, 642);
const f = app.vault.getAbstractFileByPath('Bookcase.base');
const leaves = []; app.workspace.iterateRootLeaves((l) => leaves.push(l)); for (const l of leaves.slice(1)) l.detach();
app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse();
const t0 = performance.now();
await leaves[0].openFile(f);
let root = null;
for (let i = 0; i < 60 && !(root = document.querySelector('.bkc')); i++) await new Promise((r) => setTimeout(r, 100));
for (let i = 0; i < 60 && !document.querySelector('.bkc-book'); i++) await new Promise((r) => setTimeout(r, 100));
const firstPaint = Math.round(performance.now() - t0);
await new Promise((r) => setTimeout(r, 2500));
const sections = [...document.querySelectorAll('.bkc-section')].map((s) => ({ label: s.querySelector('.bkc-label')?.textContent ?? '', count: s.querySelector('.bkc-count')?.textContent, books: s.querySelectorAll('.bkc-book').length }));
const books = document.querySelectorAll('.bkc-book');
const sampled = [...books].filter((b) => !b.classList.contains('is-sampling')).length;
const errs = [...document.querySelectorAll('.bases-error, .callout[data-callout="error"]')].map((e) => e.textContent.slice(0, 120));
return { firstPaint, sections, total: books.length, sampled, errs, viewType: app.workspace.activeLeaf?.view?.getViewType?.() };
