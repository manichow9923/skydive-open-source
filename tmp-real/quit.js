const { spawn, execFileSync } = require("node:child_process"), fs = require("node:fs"), path = require("node:path"), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = path.join(process.env.LOCALAPPDATA, "Programs", fs.readdirSync(path.join(process.env.LOCALAPPDATA, "Programs")).find((n) => /opensky/i.test(n)));
const exe = path.join(dir, "Opensky.exe"), data = path.join(process.env.APPDATA, "Opensky");
const running = () => execFileSync("tasklist", ["/FI", "IMAGENAME eq Opensky.exe", "/FO", "CSV", "/NH"]).toString().split("\n").filter((l) => /Opensky/.test(l)).length;
(async () => {
  for (const [name, debug, how] of [["plain", false, "quit"], ["with devtools port", true, "quit"], ["updates off", false, "quit", false]]) {
    fs.rmSync(data, { recursive: true, force: true }); fs.mkdirSync(data, { recursive: true });
    fs.writeFileSync(path.join(data, "preferences.json"), JSON.stringify({ onboarded: true, automaticUpdates: name !== "updates off", provider: "custom", customBaseUrl: "http://127.0.0.1:8765/v1", models: { custom: "made-up" }, reviewMode: "matters", asksLess: true, voice: false }));
    let out = ""; const app = spawn(exe, ["--inspect=9229", ...(debug ? ["--remote-debugging-port=9333"] : [])], { stdio: ["ignore", "pipe", "pipe"] });
    let exit = null; app.on("exit", (c) => (exit = c)); for (const s of [app.stdout, app.stderr]) s.on("data", (d) => (out += d));
    await wait(9000);
    const l = await fetch("http://127.0.0.1:9229/json/list").then((r) => r.json()); const ws = new WebSocket(l[0].webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r)); let id = 0;
    const run = (expression) => new Promise((resolve) => { const n = ++id; const t = setTimeout(() => resolve("no answer"), 6000); const f = (e) => { const m = JSON.parse(e.data); if (m.id === n) { clearTimeout(t); resolve(JSON.stringify(m.result?.result?.value ?? m.result?.exceptionDetails?.exception?.description ?? m.result)); } }; ws.addEventListener("message", f); ws.send(JSON.stringify({ id: n, method: "Runtime.evaluate", params: { includeCommandLineAPI: true, expression } })); });
    console.log("==", name, "running", running());
    console.log(await run(`{const e=process.mainModule.require("electron");globalThis.E=e;globalThis.L=[];const t=Date.now();const say=(x)=>{L.push((Date.now()-t)+" "+x);console.log("STEP",x)};globalThis.say=say;for(const n of ["before-quit","will-quit","quit","window-all-closed"])e.app.on(n,()=>say(n));for(const w of e.BrowserWindow.getAllWindows()){const u=w.webContents.getURL().split("/").pop();w.on("close",()=>say("close "+u));w.on("closed",()=>say("closed "+u))}e.BrowserWindow.getAllWindows().length}`));
    console.log("quit", await run('say("calling quit"); setTimeout(() => { try { E.app.quit(); say("returned"); } catch (x) { say("threw " + x.message); } }, 50); 1'));
    for (const s of [1, 3, 8]) { await wait(s * 1000); if (exit !== null) break; console.log("after", s, await run('JSON.stringify([L, E.BrowserWindow.getAllWindows().map(w=>w.isDestroyed()?"gone":w.webContents.getURL().split("/").pop())])')); }
    console.log("RESULT", name, exit === null ? "STILL RUNNING" : "closed with " + exit, out.split("\n").filter((x) => /STEP/.test(x)).join(" | "));
    ws.close(); try { execFileSync("taskkill", ["/F", "/T", "/IM", "Opensky.exe"], { stdio: "ignore" }); } catch {} await wait(2000);
  }
  process.exit(0);
})().catch((e) => { console.log("FAIL", e.stack); process.exit(1); });
