// node cdp.mjs <port> <file.js> : evaluate an async JS body in Obsidian's window, print JSON result
import fs from "node:fs";
const [port, file] = process.argv.slice(2);
const body = fs.readFileSync(file, "utf8");
let targets;
for (let i = 0; i < 60; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (targets.some((t) => t.type === "page")) break; } catch {}
  await new Promise((r) => setTimeout(r, 500));
}
const page = targets.find((t) => t.type === "page" && t.url.includes("index.html")) ?? targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true } }));
const msg = await new Promise((r) => ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id === 1) r(m); }));
const res = msg.result;
console.log(res.exceptionDetails ? "EXCEPTION: " + (res.exceptionDetails.exception?.description ?? res.exceptionDetails.text) : JSON.stringify(res.result.value, null, 1));
ws.close();
