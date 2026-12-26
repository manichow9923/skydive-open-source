// A new computer: the real app with an empty profile. Adds the ChatGPT
// connector until it waits for a sign-in, downloads the private AI in setup,
// starts again with it and times a question and two small tasks.
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const exe = process.env.EXE, win = process.platform === "win32", linux = process.platform === "linux";
const out = path.resolve("shots"); fs.mkdirSync(out, { recursive: true });
let failed = 0; const say = (ok, name, more = "") => { if (!ok) failed++; console.log((ok ? "PASS " : "FAIL ") + name, more); };
async function page(port, match) {
  for (let i = 0; i < 90; i++) { await wait(500);
    const p = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).then((l) => l.find((p) => p.url.includes(match))).catch(() => null);
    if (!p) continue;
    const ws = new WebSocket(p.webSocketDebuggerUrl); await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
    let id = 0; const send = (method, params) => new Promise((resolve) => { const mine = ++id; const f = (e) => { const m = JSON.parse(e.data); if (m.id !== mine) return; ws.removeEventListener("message", f); resolve(m.result); }; ws.addEventListener("message", f); ws.send(JSON.stringify({ id: mine, method, params })); });
    const run = async (expression) => { const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true }); return r?.result?.value ?? r?.exceptionDetails?.exception?.description; };
    run.shot = async (name) => { const r = await send("Page.captureScreenshot", {}); if (r?.data) fs.writeFileSync(path.join(out, name + ".png"), Buffer.from(r.data, "base64")); };
    return run;
  }
  throw Error("No page " + match);
}
const data = fs.mkdtempSync(path.join(os.tmpdir(), "first-"));
let errors = "";
const start = (port = 9333) => { const app = spawn(exe, ["--user-data-dir=" + data, "--remote-debugging-port=" + port], { stdio: ["ignore", "pipe", "pipe"], cwd: path.dirname(exe), env: { ...process.env, ELECTRON_ENABLE_LOGGING: "1" } }); for (const s of [app.stdout, app.stderr]) s.on("data", (d) => (errors += d)); return app; };
const stop = async (app) => { app.kill(); await wait(1500); try { win ? execFileSync("taskkill", ["/F", "/T", "/IM", "Opensky.exe"], { stdio: "ignore" }) : execFileSync("pkill", ["-9", "-f", linux ? "/opensky.*--user-data-dir=" : "Opensky.app/Contents"]); } catch {} await wait(1500); };
const until = async (f, ms) => { for (const end = Date.now() + ms; Date.now() < end; ) { const v = await f(); if (v) return v; await wait(300); } return false; };
const text = (p) => p(`[...document.querySelectorAll("h1, #sub, .line, .card, footer, .foot, button")].map((e) => e.innerText).join(" | ").replace(/\\s+/g, " ").slice(0, 600)`);
const press = (p, label) => p(`(() => { const b = [...document.querySelectorAll("button")].find((b) => b.innerText.includes(${JSON.stringify(label)}) && !b.disabled && b.offsetParent); b?.click(); return !!b })()`);
(async () => {
  console.log("system", os.release(), os.cpus()[0]?.model, os.cpus().length, "cores", Math.round(os.totalmem() / 1e9) + " GB");
  let app = start(); let setup = await page(9333, "setup.html"); await wait(2500);
  console.log("first screen", await text(setup)); await setup.shot("1-first");
  // ChatGPT, on a computer without its connector.
  await setup('go("ai");1'); await wait(1200); await setup.shot("2-ai");
  let at = Date.now();
  say(await press(setup, "Use ChatGPT"), "chooses ChatGPT");
  const seen = []; let shot = 0;
  const end = await until(async () => { const t = await text(setup); if (seen.at(-1) !== t) { seen.push(t); if (/of \d+ MB/.test(t) && !shot++) await setup.shot("3-connector"); } return /Waiting for you|isn’t connected|Signed in/.test(t) && t; }, 240000);
  console.log("connector", Date.now() - at, "ms", seen.length, "changes, last:", seen.at(-1)); await setup.shot("4-sign-in");
  say(/Waiting for you/.test(end || ""), "the connector arrives, starts and waits for the sign-in");
  await wait(4000); const later = await text(setup); say(/Waiting for you/.test(later), "still waits after a few seconds", later.slice(0, 300));
  // The private AI.
  await setup('go("ai");1'); await wait(1500); console.log("back on", (await text(setup)).slice(0, 80));
  if (!linux) {
    say(await press(setup, "Keep it on"), "chooses the private AI"); await wait(1500); await setup.shot("5-local"); at = Date.now();
    say(await press(setup, "Download"), "starts the download", (await text(setup)).slice(0, 300));
    const ready = await until(async () => { const t = await text(setup); return /Ready|stopped/.test(t) && t; }, 900000);
    console.log("model", Math.round((Date.now() - at) / 1000), "s", (ready || (await text(setup))).slice(0, 300)); await setup.shot("6-ready");
    say(/Ready/.test(ready || ""), "the private AI arrives");
    say(await press(setup, "Continue"), "continues"); await wait(2500); console.log("next", (await text(setup)).slice(0, 200)); await setup.shot("7-next");
  }
  await stop(app);
  if (!linux) {
    const file = path.join(data, "preferences.json"); const prefs = JSON.parse(fs.readFileSync(file, "utf8")); console.log("saved provider", prefs.provider);
    fs.writeFileSync(file, JSON.stringify({ ...prefs, onboarded: true, automaticUpdates: false, reviewMode: "never", asksLess: true, voice: false }));
    const target = spawn(require("electron"), [path.resolve("tmp-real/target.js"), "--remote-debugging-port=9444", "--user-data-dir=" + fs.mkdtempSync(path.join(os.tmpdir(), "tgt-"))], { stdio: "ignore" });
    const t = await page(9444, "data:text/html"); await wait(1500);
    app = start(9555); const bar = await page(9555, "bar.html"); await wait(4000);
    const ask = async (words, ms = 400000) => {
      await bar("closeSheet();closeSettings?.();show('idle');1"); const began = Date.now(); let did = 0; const said = [];
      await bar(`input.focus();input.value=${JSON.stringify(words)};$("command").requestSubmit();1`);
      const last = await until(async () => { const v = await bar(`JSON.stringify([mode, said, $("sheet").hidden ? "" : $("sheet").innerText.slice(0,200)])`); if (said.at(-1) !== v) said.push(v); if (!did && (await t("log.length || (document.getElementById('t').value ? 1 : 0)"))) did = Date.now() - began; const [mode] = JSON.parse(v); return said.length > 1 && ["idle", "done", "paused"].includes(mode) && v; }, ms);
      return { ms: Date.now() - began, did, last: last || said.at(-1), changes: said.length };
    };
    for (const [words, good] of [
      ["What does the blue button say?", async (r) => /press me/i.test(r.last)],
      ["What does the blue button say?", async (r) => /press me/i.test(r.last)],
      ["Press the blue button", async () => (await t("log.length")) === 1],
      ["Click into the text box and write hello", async () => /hello/i.test(await t("document.getElementById('t').value"))],
    ]) { await t("log=[];document.getElementById('t').value='';1"); const r = await ask(words); console.log((await good(r)) ? "DID " : "MISSED ", words, JSON.stringify(r), await t("JSON.stringify([log, document.getElementById('t').value])")); }
    target.kill(); await stop(app);
  }
  const odd = errors.split("\n").filter((l) => /TypeError|Uncaught|Unhandled|Error:/.test(l)); if (odd.length) console.log("ERRORS", [...new Set(odd)].slice(0, 8).join("\n"));
  console.log(failed ? failed + " FAILED" : "ALL PASSED"); process.exit(failed ? 1 : 0);
})().catch((e) => { console.log("FAIL", e.message, errors.slice(-800)); process.exit(1); });
