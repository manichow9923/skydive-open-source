// The real app in the real Windows Settings, on a throwaway machine.
// A pretend AI chooses entries by their shared name, or by a point.
const { spawn, exec, execFileSync } = require("node:child_process");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  http = require("node:http");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const exe = process.env.EXE || "";
const dir = path.resolve(process.argv[2]);
let failed = 0;
const say = (ok, name, more = "") => {
  if (!ok) failed++;
  console.log((ok ? "PASS " : "FAIL ") + name, more);
};
let want = null,
  seen = null;
http
  .createServer((req, res) => {
    let b = "";
    req.on("data", (d) => (b += d));
    req.on("end", () => {
      let steps;
      if (want) {
        const texts = [];
        JSON.stringify(JSON.parse(b), (k, v) => {
          if (typeof v === "string" && v.includes("Controls as [")) texts.push(v);
          return v;
        });
        const last = texts.at(-1) ?? "";
        let rows = [];
        try {
          rows = JSON.parse(last.slice(last.indexOf("[["), last.lastIndexOf("]]") + 2));
        } catch {}
        seen = rows.length;
        if (want.point) steps = [{ action: "click", ...want.point }];
        else {
          const row = rows.find(([role, name]) => name === want.name && role === "listitem");
          if (row) steps = [{ action: "click_control", ref: row[4] }];
        }
        want = null;
      }
      steps = steps?.map((s) => ({ effect: "none", ...s }));
      const message = steps
        ? {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "c" + Date.now(),
                type: "function",
                function: { name: "desktop", arguments: JSON.stringify({ steps }) },
              },
            ],
          }
        : { role: "assistant", content: "All finished." };
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          choices: [{ index: 0, finish_reason: steps ? "tool_calls" : "stop", message }],
        }),
      );
    });
  })
  .listen(8765, "127.0.0.1");

async function page(port, match) {
  for (let i = 0; i < 80; i++) {
    await wait(500);
    const p = await fetch(`http://127.0.0.1:${port}/json`)
      .then((r) => r.json())
      .then((l) => l.find((p) => p.url.includes(match)))
      .catch(() => null);
    if (!p) continue;
    const ws = new WebSocket(p.webSocketDebuggerUrl);
    await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
    let id = 0;
    return (expression) =>
      new Promise((resolve) => {
        const mine = ++id;
        const f = (e) => {
          const m = JSON.parse(e.data);
          if (m.id !== mine) return;
          ws.removeEventListener("message", f);
          resolve(m.result?.result?.value ?? m.result?.exceptionDetails?.exception?.description);
        };
        ws.addEventListener("message", f);
        ws.send(
          JSON.stringify({
            id: mine,
            method: "Runtime.evaluate",
            params: { expression, awaitPromise: true, returnByValue: true, userGesture: true },
          }),
        );
      });
  }
  throw Error("No page " + match);
}

// One PowerShell that stays open, so that pressing a key doesn't take a second.
const ps = spawn("powershell", ["-NoProfile", "-Command", "-"], { stdio: ["pipe", "ignore", "inherit"] });
ps.stdin.write("Add-Type -AssemblyName System.Windows.Forms\n");
const shortcut = () => ps.stdin.write('[System.Windows.Forms.SendKeys]::SendWait("^ ")\n');

const list = `
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -Name W -Namespace N -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
[void][N.W]::SetProcessDPIAware()
$A=[System.Windows.Automation.AutomationElement]
$S=$A::RootElement.FindFirst('Children',(New-Object System.Windows.Automation.PropertyCondition($A::NameProperty,'Settings')))
$T=New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty,[System.Windows.Automation.ControlType]::ListItem)
$S.FindAll('Descendants',$T) | ForEach-Object {
  $b=$_.Current.BoundingRectangle
  $_.Current.Name+'|'+$_.GetCurrentPropertyValue([System.Windows.Automation.SelectionItemPattern]::IsSelectedProperty)+'|'+[int]($b.X+$b.Width/2)+'|'+[int]($b.Y+$b.Height/2)
}
Add-Type -AssemblyName System.Windows.Forms
$b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds
"SCREEN|$($b.Width)|$($b.Height)"
`;
fs.writeFileSync("entries.ps1", list);
function entries() {
  try {
    return execFileSync(
      "powershell",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "entries.ps1"],
      { timeout: 60000 },
    )
      .toString()
      .trim()
      .split(/\r?\n/)
      .map((l) => {
        const [name, on, x, y] = l.split("|");
        return { name, on: on === "True", raw: on, x: +x, y: +y };
      });
  } catch (e) {
    console.log("entries failed", String(e.stderr || e.message).slice(0, 300));
    return [];
  }
}
fs.writeFileSync(
  "front.ps1",
  `Add-Type -Name W -Namespace N -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();[DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr w, out int p);[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr w, System.Text.StringBuilder s, int n);[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
[void][N.W]::SetProcessDPIAware()
$w=[N.W]::GetForegroundWindow(); $p=0; [void][N.W]::GetWindowThreadProcessId($w,[ref]$p); $s=New-Object System.Text.StringBuilder 200; [void][N.W]::GetWindowText($w,$s,200)
"$((Get-Process -Id $p).ProcessName) | $s | settings running: $([bool](Get-Process SystemSettings -ErrorAction SilentlyContinue))"
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($i); $g.CopyFromScreen(0,0,0,0,$i.Size); $i.Save($args[0])`,
);
fs.mkdirSync("shots", { recursive: true });
const front = (name) => {
  try {
    const file = path.resolve("shots", name.replace(/\W+/g, "-") + ".png");
    return execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "front.ps1", file], { timeout: 60000 }).toString().trim();
  } catch (e) {
    return String(e.stderr || e.message).slice(0, 300);
  }
};
const pages = [
  "Bluetooth & devices",
  "Personalization",
  "Apps",
  "Accounts",
  "Accessibility",
  "System",
  "Sound",
  // Not "Storage": the Settings of Server 2022 crash when it opens a second time.
  "Power & sleep",
  "Multitasking",
  "Display",
];

(async () => {
  const electron = exe ? "" : require("electron");
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "osky-"));
  fs.writeFileSync(
    path.join(data, "preferences.json"),
    JSON.stringify({
      onboarded: true,
      automaticUpdates: false,
      provider: "custom",
      customBaseUrl: "http://127.0.0.1:8765/v1",
      models: { custom: "made-up" },
      reviewMode: process.env.REVIEW || "never",
      asksLess: true,
      voice: false,
      shortcut: "Control+Space",
      shareControls: true,
    }),
  );
  exec("start ms-settings:display");
  await wait(12000);
  const app = spawn(
    exe || electron,
    [...(exe ? [] : [dir]), "--user-data-dir=" + data, "--remote-debugging-port=9333"],
    { stdio: "ignore", cwd: exe ? path.dirname(exe) : dir },
  );
  const bar = await page(9333, "bar.html");
  await wait(4000);
  const first = entries();
  const size = first.find((e) => e.name === "SCREEN");
  const [w, h] = [+size.raw, size.x];
  console.log("app", exe || "source", await bar("prefs.version"), "screen", w, h, "shares", await bar("prefs.shareControls"));
  console.log("entries", JSON.stringify(first.map((e) => e.name + (e.on ? "*" : ""))));
  // The selected one last, so that every click has something to change.
  const names = first
    .filter((e) => pages.includes(e.name) && ["True", "False"].includes(e.raw))
    .sort((a, b) => a.on - b.on);
  const one = async (entry, how) => {
    await bar("sky.send('hide')");
    await wait(400);
    ps.stdin.write('(New-Object -ComObject WScript.Shell).AppActivate("Settings")\n');
    await wait(900);
    shortcut();
    for (let i = 0; i < 200 && !(await bar("document.hasFocus()")); i++) await wait(50);
    seen = null;
    want = how === "point" ? { point: { x: (entry.x * 1000) / w, y: (entry.y * 1000) / h } } : { name: entry.name };
    const text = JSON.stringify(`Please open the ${entry.name} page`);
    await bar(`closeSheet?.();show("idle");input.focus();input.value=${text};$("command").requestSubmit();1`);
    let last = "";
    const t1 = Date.now();
    while (Date.now() - t1 < 20000) {
      await wait(150);
      last = await bar(`JSON.stringify([mode,$("sheet").hidden?"":$("sheet").innerText.slice(0,160)])`);
      if (Date.now() - t1 > 1500 && /^\["(done|idle|paused|reply|note|error)/.test(last)) break;
    }
    const took = Date.now() - t1;
    await wait(800);
    const now = entries().find((e) => e.name === entry.name);
    if (!now?.on) console.log("NOTE in front:", front(how + "-" + entry.name), JSON.stringify(entries().map((e) => e.name + (e.on ? "*" : "") + " " + e.x + "," + e.y)), "aimed at", entry.x, entry.y);
    say(!!now?.on, how + " " + entry.name, JSON.stringify({ names: seen, took, last: last.slice(0, 200) }));
  };
  for (const how of (process.env.HOW || "name,point").split(",")) for (const entry of names) await one(entry, how);
  if (!names.length) say(false, "no entries found");
  console.log(failed ? failed + " FAILED" : "ALL PASSED");
  app.kill();
  ps.kill();
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.log("FAIL", e.message);
  process.exit(1);
});
