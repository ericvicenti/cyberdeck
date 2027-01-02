import { afterAll, beforeAll, beforeEach, expect, test as bunTest } from "bun:test";
import { chromium, type Browser, type Page } from "playwright";
import { join } from "node:path";
import { VIEW_NAMES } from "../ui/lib/navigation";

// Real production React bundle, deterministic read-only API. No fleet, process,
// media, authentication service, or user data is changed by these tests.
const test = (name: string, fn: () => Promise<void>) => bunTest(name, fn, 30000);
const silence = new Uint8Array(44 + 16000 * 2);
const wav = new DataView(silence.buffer);
for (const [offset, text] of [[0,"RIFF"],[8,"WAVE"],[12,"fmt "],[36,"data"]] as const) for (let i=0;i<text.length;i++) silence[offset+i]=text.charCodeAt(i);
wav.setUint32(4,silence.length-8,true);wav.setUint32(16,16,true);wav.setUint16(20,1,true);wav.setUint16(22,1,true);wav.setUint32(24,8000,true);wav.setUint32(28,16000,true);wav.setUint16(32,2,true);wav.setUint16(34,16,true);wav.setUint32(40,silence.length-44,true);
const requests: string[] = [], mutations: string[] = [], errors: string[] = [];
const browserSockets = new Set<any>();
const browserMessages: any[] = [];
let holdSessionIndex = false;
let locked = false;
let browserUnavailable = false;
let missingLog = false, holdLog = false;
let holdTerm=false, termUnavailable=false;
const termWaiters=new Set<()=>void>();
const browserConnections: string[] = [];
const deferred = new Map<string, () => void>();
const decisionItems = ["alpha", "beta"].map(id => ({
  id, title: `Decision ${id}`, kind: "question", created: "2026-12-01", source: "deck",
  detail: `Context for ${id}. `.repeat(35),
}));
const projects = ["alpha", "beta"].map(slug => ({ slug, name: slug === "alpha" ? "Alpha project" : "Beta project", status: "active", depth: 0, parent: null, repos: [], hosts: ["Test"], links: [], body: `# ${slug}`, file: `projects/${slug}/index.md` }));
const runs = ["run-a", "run-b"].map(id => ({ id, task: id === "run-a" ? "T-1" : "T-2", title: id, host: "Test", startedAt: "2026-10-12T00:00:00Z", finishedAt: "2026-10-12T00:01:00Z", status: "done", step: "done", verdict: "pass", dir: `/runs/${id}` }));
const overview = { fleetDir: "/home/test/Code/Deck", status: { host: "Test", time: "", hosts: [{name:"Test",roles:[],kind:"laptop",os:"macos",online:true,cyberdeck:null}], repo: { branch: "test", dirty: 0 }, handoffOpen: 0, sessionsIndexed: 0 }, projects, todo: { sections: [] }, handoff: [{file:"handoff/test-cx.md",host:"Test",agent:"cx",text:"test notes"}], collab: { tasks: [], runs, auto: false }, services: { probedAt: "2026-12-10T09:00:00Z", rows: [] } };
const entry = (name: string, size = 1) => ({ name, size, type: "file", mtime: size, mode: 0o644, uid: 1, gid: 1, nlink: 1, ino: size, hidden: name.startsWith("."), target: null, targetType: null });
const session = (id: string) => ({ id, title: `Shell ${id}`, cwd: "/home/test", cmd: null, tool: "shell", prompt: null, runner: "pty", state: "running", createdAt: 1, exitedAt: null, exitCode: null, clients: 0, lastOutputAt: null, bells: 0, busy: false });
const server = Bun.serve<{legacy:boolean;terminal?:boolean}>({port:0,hostname:"127.0.0.1",async fetch(req, server) {
  const u = new URL(req.url), original = u.pathname;
  // The primary-title matrix represents a reachable screen. The dedicated
  // screen suite exercises disconnects, refusal and retry.
  if (original === "/api/kiosk/stream" && server.upgrade(req,{data:{legacy:false,terminal:true}})) return;
  if (original.endsWith("/sessions/one/attach") || original.endsWith("/sessions/two/attach") || original.endsWith("/sessions/remote/attach")) {
    if (server.upgrade(req,{data:{legacy:false,terminal:true}})) return;
  }
  if (/^\/api\/browser\/[^/]+\/stream$/.test(original) && server.upgrade(req,{data:{legacy:original.includes("/claude/")}})) { browserConnections.push(original); return; }
  if (original.startsWith("/api/")) {
    requests.push(original + u.search);
    if (req.method !== "GET") { mutations.push(req.method + " " + original); return Response.json({error:"Test forbids mutations"},{status:405}); }
    if (locked && original !== "/api/auth/whoami" && !req.headers.get("authorization")?.includes("fixture-token")) return Response.json({error:"Locked"},{status:401});
    if (original === "/api/auth/whoami") return Response.json({method:"none"});
    const path = original.replace(/^\/api\/nodes\/[^/]+\/proxy\//, "/api/");
    if (path === "/api/fleet/nodes") return Response.json({self:{nodeId:"local",name:"Test",urls:[]},nodes:[{id:"peer-a",name:"Peer A",online:true,status:null,url:"http://peer-a.test",last_seen:null},{id:"peer-b",name:"Peer B",online:true,status:null,url:"http://peer-b.test",last_seen:null}]});
    if (path === "/api/control/overview") return Response.json(overview);
    if (path === "/api/control/collab") return Response.json(overview.collab);
    if (path.startsWith("/api/control/collab/runs/")) {
      if (missingLog && u.searchParams.get("file") === "result.md") return Response.json({error:"Missing log"},{status:404});
      if (holdLog && path.includes("/run-a/")) await new Promise<void>(r=>deferred.set("log",r));
      return Response.json({text:`${path} ${u.searchParams.get("file")}`,size:50});
    }
    if (path === "/api/control/sessions") {
      if (holdSessionIndex) await new Promise<void>(r => deferred.set("slow", r));
      return Response.json(["hello", "slow", "fast"].map(id => ({host:"Test",tool:"cx",id,title:id,cwd:"/home/test",updated:"2026-10-12",started:"2026-10-12",file:""})));
    }
    if (path === "/api/decisions") return Response.json({ items: decisionItems, errors: {} });
    if (path === "/api/repos") return Response.json([]);
    if (path === "/api/data") return Response.json({dirs:[{id:1,root:"/home/test",path:"/home/test/media",name:"media",kind:"data",size_bytes:1,cache_bytes:0,mtime:1},{id:2,root:"/other",path:"/other/cache",name:"cache",kind:"cache",size_bytes:1,cache_bytes:0,mtime:1}]});
    if (path === "/api/disks") return original.includes("peer-b") ? Response.json({error:"disk probe failed"},{status:503}) : Response.json({at:Date.now(),disks:[{filesystem:"tank/iris",mount:"/mnt/Iris ambience",totalBytes:100 * 1024 ** 3,usedBytes:40 * 1024 ** 3,freeBytes:60 * 1024 ** 3,percent:40,paths:["/mnt/Iris ambience"]}]});
    if (path === "/api/desktop/status") return Response.json({host:"Test", platform:"linux", backend:"rdp", ready:true, message:"Ready"});
    if (path === "/api/status") return Response.json({nodeName:"Test",version:"test",roots:[],repos:0});
    if (path === "/api/fs/list") {
      const dir = u.searchParams.get("path") || "/home/test";
      if (dir === "/slow") await new Promise<void>(r => deferred.set("files", r));
      if (dir === "/missing") return Response.json({error:"Directory not found"},{status:404});
      if (dir.startsWith("/tree-fixture") || dir === "/") {
        const children: Record<string,string[]> = { "/": ["tree-fixture"], "/tree-fixture": ["Library", "Other"], "/tree-fixture/Library": ["Summer"] };
        return Response.json({ path:dir, parent:dir === "/" ? null : "/", home:"/tree-fixture", users:{1:"test"}, groups:{1:"test"},
          entries:[...(children[dir] || []).map(name => ({...entry(name), type:"dir"})),entry("report #1.txt"),entry("a+b.md")] });
      }
      return Response.json({path:dir,parent:"/home",home:"/home/test",users:{1:"test"},groups:{1:"test"},entries:[entry("alpha.txt",20),entry("beta.txt",10),entry(".hidden",30)]});
    }
    if (path === "/api/fs/text") {
      const file = u.searchParams.get("path");
      if (file === "/slow.txt") await new Promise<void>(resolve => deferred.set("editor", resolve));
      if (file === "/missing.txt") return Response.json({error:"File not found"},{status:404});
      if (file === "/binary.bin") return Response.json({error:"Binary file"},{status:415});
      return Response.json({content:`Text for ${file}`,size:30});
    }
    if (path === "/api/fs/search") return Response.json({results:[`${u.searchParams.get("dir")}/nested/${u.searchParams.get("q")}.txt`]});
    if (path === "/api/cmux/tree") return Response.json({available:true,running:true,tree:[{kind:"window",ref:"w1",children:[{kind:"workspace",ref:"ws1",title:"Work",children:[{kind:"surface",ref:"s1",title:"First shell",active:true,children:[]},{kind:"surface",ref:"s2",title:"Second shell",children:[]}]}]}]});
    if (path === "/api/cmux/screen") return Response.json({text:`screen ${u.searchParams.get("surface")} scrollback=${u.searchParams.get("scrollback")}`});
    if (path === "/api/applications") return Response.json({applications:[]});
    if (path === "/api/sessions") {
      if(original.includes("/peer-a/")) {
        if(termUnavailable)return Response.json({error:"Peer A is offline"},{status:503});
        if(holdTerm){await new Promise<void>(r=>termWaiters.add(r));return Response.json({sessions:[session("remote")]});}
      }
      return Response.json({sessions:[session("one"),session("two")]});
    }
    if (path === "/api/browser/profiles") return Response.json({available:!browserUnavailable,profiles:[{name:"chatgpt",open:true,exists:true},{name:"claude",open:false,exists:true},{name:"default",open:false,exists:false}]});
    const conv = path.match(/^\/api\/cloud\/(?:chatgpt|claude)\/conversations\/(.+)$/)?.[1];
    if (conv) {
      if (conv === "missing") return Response.json({error:"Not found"},{status:404});
      if (conv === "slow") await new Promise<void>(r => deferred.set("cloud", r));
      return Response.json({frontmatter:{title:conv === "conversation-b" ? "Conversation B" : "Slow conversation",provider:"chatgpt",messages:"1"},markdown:`Body for ${conv}`});
    }
    if (/^\/api\/cloud\/.*\/conversations/.test(path)) return Response.json([]);
    return Response.json({error:"Fixture endpoint unavailable"},{status:404});
  }
  if (process.env.CYBERDECK_TEST_ASSETS) return fetch(new URL(original, process.env.CYBERDECK_TEST_ASSETS));
  const file = Bun.file(join(import.meta.dir,"../dist/ui",original === "/" ? "index.html" : original));
  return await file.exists() ? new Response(file) : new Response("Not found",{status:404});
}, websocket: {
  open(ws) {
    if (ws.data.terminal) return;
    browserSockets.add(ws);
    ws.send(JSON.stringify({t:"state",...(ws.data.legacy?{}:{navigationProtocol:1}),url:"about:blank",title:""}));
  },
  message(ws, raw) {
    if (ws.data.terminal) return;
    const message = JSON.parse(String(raw));
    browserMessages.push(message);
    if (!["nav","back","forward","reload"].includes(message.t) || message.navigationId === undefined) return;
    // A parent restore must ignore unacknowledged state from the already-open profile.
    ws.send(JSON.stringify({t:"state",url:"https://stale.example/",title:"Stale profile"}));
    const url = message.t === "nav" ? new URL(message.url).toString() : "https://remote.example/one";
    const label = new URL(url).pathname.split("/").filter(Boolean).at(-1) || "home";
    if (ws.data.legacy) {
      ws.send(JSON.stringify({t:"state",url,title:`Remote ${label[0].toUpperCase()}${label.slice(1)}`}));
      return;
    }
    ws.send(JSON.stringify({t:"state",navigationProtocol:1,url,title:`Remote ${label[0].toUpperCase()}${label.slice(1)}`,navigationId:message.navigationId}));
  },
  close(ws) { browserSockets.delete(ws); },
}});
let browser: Browser, page: Page;
const hash = () => page.evaluate(() => location.hash);
const param = (key: string) => page.evaluate(key => new URLSearchParams(location.hash.split("?")[1]).get(key), key);
let visit = 0;
async function go(route: string) { await page.goto(`${server.url}?visit=${++visit}#/${route}`); }
async function title(value: string) { try { await page.waitForFunction(value => document.title === value, value); } catch (e) { throw new Error(`Expected title ${value}, got ${await page.title()}; errors=${errors.join("; ")}; hash=${await hash()}; bar=${await page.getByPlaceholder("https://").inputValue({timeout:100}).catch(()=>"none")}; messages=${JSON.stringify(browserMessages.slice(-12))}`); } }
async function settle() { await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); }
beforeAll(async () => { browser = await chromium.launch(); });
beforeEach(async () => {
  await page?.close();
  page = await browser.newPage({viewport:{width:1440,height:1000}});
  page.setDefaultTimeout(15000);
  page.on("pageerror",e => errors.push(e.message));
});
afterAll(async () => { for (const release of deferred.values()) release(); await page?.close(); await browser?.close(); server.stop(true); }, 30000);

test("primary views have titles and unknown routes render a useful error on fresh open", async () => {
  for (const [route, expected] of [["fleet","Home"],["desktop","Desktop"],["applications","Applications"],["applications?app=afterglow&tab=music","Music · Afterglow"],["desk","Desk"],["services","Services"],["data","Data"],["cloud","Cloud"],["remote","Screen remote"]]) {
    await go(route); await title(`${expected} · Cyberdeck`);
  }
  await go("missing/nested"); await page.getByRole("heading",{name:"Page not found",exact:true}).waitFor(); await title("Page not found · Cyberdeck");
  await page.reload(); await page.getByRole("heading",{name:"Page not found",exact:true}).waitFor();
});

test("node links ignore stale storage, restore in new tabs, traverse browser history, and never leak into other views", async () => {
  await go("files?path=%2Fhome%2Ftest&node=peer-a"); await page.getByTestId("files-table").waitFor();
  // the machine is named in the view, next to the path; there is no page-wide selector
  expect(await page.getByTestId("files-node").inputValue()).toBe("peer-a");
  expect(await page.getByTestId("node-switcher").count()).toBe(0);
  expect(requests.some(p=>p.startsWith("/api/nodes/peer-a/proxy/fs/list"))).toBe(true);
  await page.evaluate(()=>localStorage.setItem("cyberdeck-active-node","peer-b"));
  const shared=page.url(), fresh=await browser.newPage();
  await fresh.goto(shared); await fresh.getByTestId("files-table").waitFor(); expect(await fresh.getByTestId("files-node").inputValue()).toBe("peer-a"); await fresh.close();
  const before=await page.evaluate(()=>history.length);
  await page.getByTestId("files-node").selectOption("peer-b"); await page.getByTestId("files-table").waitFor();
  expect(await page.evaluate(()=>history.length)).toBe(before+1);
  await page.waitForFunction(()=>new URLSearchParams(location.hash.split("?")[1]).get("node")==="peer-b");
  await page.goBack(); await page.waitForFunction(()=>new URLSearchParams(location.hash.split("?")[1]).get("node")==="peer-a");
  await page.goForward(); await page.waitForFunction(()=>new URLSearchParams(location.hash.split("?")[1]).get("node")==="peer-b");
  await title("~ · Files · Peer B · Cyberdeck");
  // another view is the fleet's, not Peer B's: the node does not travel with the navigation
  await page.getByTestId("nav-services").click(); await title("Services · Cyberdeck"); expect(await param("node")).toBe(null);
  await go("files?path=%2Fhome%2Ftest"); await page.getByTestId("files-table").waitFor(); expect(await page.getByTestId("files-node").inputValue()).toBe("");
  expect(await page.evaluate(()=>localStorage.getItem("cyberdeck-active-node"))).toBe(null);
});

for (const legacy of [false, true]) test("controller Back follows browser history across coalesced filters, machine changes and Forward" + (legacy ? " without the Navigation API" : ""), async () => {
  if (legacy) await page.addInitScript(() => { delete (window as any).navigation; });
  await go("files?node=peer-a&path=%2Fhome%2Ftest");
  await page.getByTestId("files-table").waitFor();
  expect(await page.evaluate(() => "navigation" in window)).toBe(!legacy);
  const initial = page.url(), before = await page.evaluate(() => history.length);
  const filter = page.getByTestId("files-filter");
  await filter.pressSequentially("alpha");
  const filtered = page.url();
  await page.getByTestId("files-node").selectOption("peer-b");
  await title("~ · Files · Peer B · Cyberdeck");
  const other = page.url();
  expect(await page.evaluate(() => history.length)).toBe(before + 2);
  const back = () => page.evaluate(() => window.__cyberdeckTV.dispatch("back"));
  await back();
  await page.waitForURL(filtered);
  expect(await page.getByTestId("files-node").inputValue()).toBe("peer-a");
  expect(await filter.inputValue()).toBe("alpha");
  await back();
  await page.waitForURL(initial);
  expect(await filter.inputValue()).toBe("");
  expect(await page.evaluate(() => history.length)).toBe(before + 2);
  await page.goForward();
  await page.waitForURL(filtered);
  await page.goForward();
  await page.waitForURL(other);
  await page.reload();
  await title("~ · Files · Peer B · Cyberdeck");
  await back();
  await page.waitForURL(filtered);
  await title("alpha · /home/test · Files · Peer A · Cyberdeck");
  await page.goForward();
  await page.waitForURL(other);
  await page.goBack();
  await page.waitForURL(filtered);
  await back();
  await page.waitForURL(initial);
  expect(await page.evaluate(() => history.length)).toBe(before + 2);
});

test("controller Back from a fresh application link keeps the selected node and stays inside the dashboard", async () => {
  await go("controls");
  await go("applications?app=missing&node=peer-a");
  await title("Application not found · Cyberdeck");
  const before = await page.evaluate(() => history.length);
  await page.evaluate(() => window.__cyberdeckTV.dispatch("back"));
  await page.waitForFunction(() => location.hash === "#/applications?node=peer-a");
  await title("Applications · Peer A · Cyberdeck");
  await page.evaluate(() => window.__cyberdeckTV.dispatch("back"));
  await title("Home · Cyberdeck");
  expect(await hash()).toBe("#/fleet");
  expect(await page.evaluate(() => history.length)).toBe(before);
});

test("canonical aliases and repeated navigation replace or deduplicate, not add entries", async () => {
  await go("services?service=worker&host=Test"); await title("Service not found · Services · Cyberdeck");
  expect(await param("service")).toBe(null); expect(await param("svc")).toBe("worker");
  await page.getByTestId("nav-services").click(); const before=await page.evaluate(()=>history.length);
  await page.getByTestId("nav-services").click(); expect(await page.evaluate(()=>history.length)).toBe(before);
  await go("applications?app=steam"); expect(await param("app")).toBe("vimm"); expect(await param("tab")).toBe("steam");
});

test("file filters, hidden files, sort order and recursive search restore on reload and Back", async () => {
  await go("files?path=%2Fhome%2Ftest&hidden=1&sort=size&order=desc&q=txt"); await page.getByTestId("files-table").waitFor();
  expect(await page.getByTestId("files-filter").inputValue()).toBe("txt"); expect(await page.getByTestId("toggle-hidden").isChecked()).toBe(true);
  expect(await page.locator('[data-testid^="row-"]').allTextContents()).toEqual(expect.arrayContaining([expect.stringContaining("alpha.txt")]));
  await page.getByTestId("toggle-hidden").uncheck(); expect(await param("hidden")).toBe(null);
  await page.goBack(); await page.waitForFunction(()=>new URLSearchParams(location.hash.split("?")[1]).get("hidden")==="1"); expect(await page.getByTestId("toggle-hidden").isChecked()).toBe(true);
  await page.reload(); await page.getByTestId("files-table").waitFor(); expect(await page.getByTestId("files-filter").inputValue()).toBe("txt");
  await page.getByTestId("files-filter").press("Enter"); await page.getByText("1 result for",{exact:false}).waitFor(); expect(await param("deep")).toBe("1");
  await page.reload(); await page.getByText("1 result for",{exact:false}).waitFor();
});

test("rapid file navigation ignores late results; missing directories have matching error titles", async () => {
  await go("files?path=%2Fslow"); while(!deferred.has("files")) await new Promise(r=>setTimeout(r,10));
  await page.evaluate(()=>location.hash="#/files?path=%2Fhome%2Ftest"); await page.getByTestId("files-table").waitFor();
  deferred.get("files")!(); deferred.delete("files"); await settle();
  expect(await page.getByTestId("breadcrumbs").innerText()).not.toContain("slow"); await title("/home/test · Files · Cyberdeck");
  await go("files?path=%2Fmissing"); await title("Cannot open /missing · Files · Cyberdeck");
});

test("project selection canonicalizes once, supports Back, and never substitutes unknown projects", async () => {
  await go("projects"); await title("Alpha project · Projects · Cyberdeck"); expect(await param("p")).toBe("alpha");
  await page.getByTestId("project-tree").getByRole("button",{name:/Beta project/}).click(); await title("Beta project · Projects · Cyberdeck");
  await page.goBack(); await title("Alpha project · Projects · Cyberdeck");
  await go("projects?p=missing"); await title("Project not found · Cyberdeck"); await page.getByRole("alert").filter({hasText:"Project not found"}).waitFor();
});

test("Agents run/log/filter/handoff state survives fresh links and history", async () => {
  await go("agents?run=run-b&log=worker.log&q=hello&host=Test&tool=cx&handoff=1");
  await page.getByTestId("run-log").filter({hasText:"worker.log"}).waitFor(); await title("Search: hello · Test · cx · Handoff · run-b · worker.log · Agents · Cyberdeck");
  expect(await page.getByTestId("session-search").inputValue()).toBe("hello"); await page.getByText("test notes",{exact:true}).waitFor();
  await page.getByRole("button",{name:"reviewer.log",exact:true}).click(); await page.getByTestId("run-log").filter({hasText:"reviewer.log"}).waitFor();
  await page.goBack(); await page.getByTestId("run-log").filter({hasText:"worker.log"}).waitFor();
  await page.reload(); await page.getByTestId("run-log").filter({hasText:"worker.log"}).waitFor();
  await go("agents?run=missing"); await title("Run not found · Agents · Cyberdeck");
});

test("late session searches cannot replace a newer search", async () => {
  holdSessionIndex = true;
  try {
    await go("agents?tool=cx&q=slow"); while(!deferred.has("slow")) await new Promise(r=>setTimeout(r,10));
    await page.getByTestId("session-search").fill("fast");
    holdSessionIndex = false;
    deferred.get("slow")!(); deferred.delete("slow");
    await page.locator('[title="fast"]').waitFor();
    expect(await page.locator('[title="slow"]').count()).toBe(0);
    expect(await param("q")).toBe("fast");
  } finally { holdSessionIndex=false; deferred.get("slow")?.(); deferred.delete("slow"); }
});

test("Data filters and cmux surfaces restore without sending terminal input", async () => {
  await go("data?root=%2Fother&q=repo"); await page.getByTestId("data-table").getByText("cache",{exact:true}).first().waitFor();
  expect(await page.getByTestId("repo-filter").inputValue()).toBe("repo");
  expect(await page.getByTestId("data-table").getByText("media",{exact:true}).count()).toBe(0);
  await go("cmux?surface=s2&scrollback=1"); await page.getByText("screen s2 scrollback=1",{exact:true}).waitFor(); await title("Second shell · cmux · Cyberdeck");
  // every machine's cmux is in the one tree (the fixture answers the same for each); pick this machine's surface
  await page.getByTestId("cmux-host-Test").getByTestId("cmux-surface").filter({hasText:"First shell"}).click(); await page.getByText("screen s1 scrollback=1",{exact:true}).waitFor();
  expect(await param("node")).toBe(null);
  await page.getByTestId("cmux-host-Peer A").getByTestId("cmux-surface").filter({hasText:"Second shell"}).click(); await title("Second shell · cmux · Peer A · Cyberdeck");
  expect(requests.some(p => p.startsWith("/api/nodes/peer-a/proxy/cmux/screen?surface=s2"))).toBe(true);
  await page.goBack(); await page.getByText("screen s1 scrollback=1",{exact:true}).waitFor();
  await page.goBack(); await page.getByText("screen s2 scrollback=1",{exact:true}).waitFor();
  await page.reload(); await page.getByText("screen s2 scrollback=1",{exact:true}).waitFor();
});

test("terminal cwd links are read-only; session selection uses replace for defaults and leaves processes alone", async () => {
  await go("term?cwd=%2Fhome%2Ftest"); await page.getByTestId("term-new-form").waitFor(); await title("New session on Test · Cyberdeck");
  expect(await page.locator('[data-testid="term-new-form"] input[list="cwd-options"]').inputValue()).toBe("/home/test");
  expect(await page.getByTestId("term-new-node").inputValue()).toBe("");
  await page.reload(); await page.getByTestId("term-new-form").waitFor();
  // the same link for a peer prefills the form on that machine, and still starts nothing
  await go("term?cwd=%2Fhome%2Ftest&node=peer-a"); await page.getByTestId("term-new-form").waitFor(); await title("New session on Peer A · Cyberdeck");
  expect(await page.getByTestId("term-new-node").inputValue()).toBe("peer-a");
  await go("term?session=one"); await title("Shell one · Test · Sessions · Cyberdeck");
  // the same session id on a peer is that peer's row, tagged with its machine
  await go("term?session=one&node=peer-a"); await title("Shell one · Peer A · Sessions · Cyberdeck");
  expect(await page.locator('[data-testid="term-tab"][data-node="peer-a"][data-session="one"]').textContent()).toContain("Peer A");
  await go("term?session=missing"); await title("Session not found · Cyberdeck");
  await page.getByText("No session missing",{exact:false}).waitFor();
});

test("search typing creates one undoable history step; file info is shareable content", async () => {
  await go("files?path=%2Fhome%2Ftest"); await page.getByTestId("files-table").waitFor();
  const before = await page.evaluate(()=>history.length);
  await page.getByTestId("files-filter").pressSequentially("alpha");
  expect(await page.evaluate(()=>history.length)).toBe(before+1);
  await page.goBack(); await page.waitForFunction(()=>!new URLSearchParams(location.hash.split("?")[1]).has("q"));
  expect(await page.getByTestId("files-filter").inputValue()).toBe("");
  await page.getByTestId("row-alpha.txt").click({button:"right"});
  await page.getByTestId("context-menu").getByRole("button",{name:"Get info",exact:true}).click();
  await page.getByRole("heading",{name:"Info — alpha.txt",exact:true}).waitFor();
  expect(await param("info")).toBe("alpha.txt"); await title("alpha.txt · File info · Cyberdeck");
  await page.goBack(); await page.getByRole("heading",{name:"Info — alpha.txt",exact:true}).waitFor({state:"hidden"});
  await page.goForward(); await page.getByRole("heading",{name:"Info — alpha.txt",exact:true}).waitFor();
  await page.reload(); await page.getByRole("heading",{name:"Info — alpha.txt",exact:true}).waitFor();
});

test("Cloud archive links restore independent of filters and ignore late conversation responses", async () => {
  await go("cloud?profile=claude&conversation=conversation-b&provider=chatgpt&q=unrelated");
  await title("Conversation B · Cloud · Cyberdeck"); await page.getByText("Body for conversation-b",{exact:true}).waitFor();
  await page.reload(); await page.getByText("Body for conversation-b",{exact:true}).waitFor();
  await go("cloud?conversation=slow"); while(!deferred.has("cloud")) await new Promise(r=>setTimeout(r,10));
  await page.evaluate(()=>location.hash="#/cloud?conversation=conversation-b"); await title("Conversation B · Cloud · Cyberdeck");
  deferred.get("cloud")!(); deferred.delete("cloud"); await settle(); await title("Conversation B · Cloud · Cyberdeck");
  await go("cloud?conversation=missing"); await page.getByRole("alert").filter({hasText:"Conversation not found"}).waitFor(); await title("Conversation not found · Cloud · Cyberdeck");
});

test("Cloud browser URL/title restoration uses one acknowledged history owner", async () => {
  const one = "https://remote.example/one";
  const two = "https://remote.example/two";
  await go(`cloud?profile=chatgpt&url=${encodeURIComponent(one)}`);
  await title("Remote One · Cloud · Cyberdeck");
  expect(await param("url")).toBe(one);
  expect(await hash()).not.toContain("stale.example");
  await page.reload();
  await title("Remote One · Cloud · Cyberdeck");
  expect(await param("url")).toBe(one);

  const before = await page.evaluate(() => history.length);
  await page.getByPlaceholder("https://").fill(two);
  await page.getByPlaceholder("https://").press("Enter");
  await page.waitForFunction(url => new URLSearchParams(location.hash.split("?")[1]).get("url") === url, two);
  await title("Remote Two · Cloud · Cyberdeck");
  expect(await page.evaluate(() => history.length)).toBe(before + 1);

  await page.goBack();
  await page.waitForFunction(url => new URLSearchParams(location.hash.split("?")[1]).get("url") === url, one);
  await title("Remote One · Cloud · Cyberdeck");
  await page.goForward();
  await page.waitForFunction(url => new URLSearchParams(location.hash.split("?")[1]).get("url") === url, two);
  await title("Remote Two · Cloud · Cyberdeck");

  const beforePageNavigation = await page.evaluate(() => history.length);
  for (const ws of browserSockets) {
    ws.send(JSON.stringify({t:"state",url:"https://remote.example/intermediate",title:"Intermediate"}));
    ws.send(JSON.stringify({t:"state",url:"https://remote.example/final",title:"Remote Final"}));
  }
  await page.waitForFunction(() => new URLSearchParams(location.hash.split("?")[1]).get("url") === "https://remote.example/final");
  await title("Remote Final · Cloud · Cyberdeck");
  expect(await page.evaluate(() => history.length)).toBe(beforePageNavigation + 1);
  expect(await hash()).not.toContain("intermediate");
  expect(browserMessages.filter(m => m.t === "nav" && m.url === one).length).toBeGreaterThanOrEqual(2);
});

test("Cloud browser remains canonical while older daemons roll forward", async () => {
  const url = "https://remote.example/legacy";
  await go(`cloud?profile=claude&url=${encodeURIComponent(url)}`);
  for (let i=0;i<400 && !browserMessages.some(m=>m.t==="nav"&&m.url===url);i++) await new Promise(r=>setTimeout(r,25));
  expect(browserMessages.some(m=>m.t==="nav"&&m.url===url)).toBe(true);
  await title("Remote Legacy · Cloud · Cyberdeck");
  expect(await param("url")).toBe(url);
  expect(await hash()).not.toContain("stale.example");
});

test("unknown applications and locked deep links keep honest titles and recover the original URL", async () => {
  await go("applications?app=unknown"); await page.getByRole("heading",{name:"Application not found"}).waitFor(); await title("Application not found · Cyberdeck");
  locked=true;
  try {
    await go("files?path=%2Fhome%2Ftest&node=peer-a"); await page.getByRole("heading",{name:"Cyberdeck is locked"}).waitFor(); await title("Locked · Cyberdeck");
    const target=page.url(); await page.getByPlaceholder("access token").fill("fixture-token"); await page.getByRole("button",{name:"Unlock",exact:true}).click();
    await page.getByTestId("files-table").waitFor(); expect(page.url()).toBe(target);
  } finally { locked=false; }
  expect(mutations).toEqual([]); expect(errors).toEqual([]);
});


test("missing cmux surfaces and service links render matching errors without actions", async () => {
  await go("cmux?surface=missing"); await title("Surface not found · cmux · Cyberdeck");
  await page.getByRole("alert").filter({hasText:"Surface not found"}).waitFor();
  expect(requests.some(p => p.includes("/cmux/screen?surface=missing"))).toBe(false);
  await go("services?host=missing"); await title("Host not found · Services · Cyberdeck");
  await page.reload(); await title("Host not found · Services · Cyberdeck");
  await go("services?host=Test&svc=missing"); await title("Service not found · Services · Cyberdeck");
  await page.getByRole("alert").filter({hasText:"Service not found"}).waitFor();
});

test("Seed links keep node selection and reject invalid nested paths", async () => {
  await go("seed?node=peer-a&r=" + encodeURIComponent("agent/example?tab=memory&file=notes%2Ftoday.md"));
  await title("Seed agents unavailable · Cyberdeck");
  await page.getByRole("alert").filter({hasText:"Seed agents unavailable"}).waitFor();
  expect(requests).toContain("/api/seed-agents/nodes/peer-a/session");
  await page.reload(); await title("Seed agents unavailable · Cyberdeck");
  await page.getByTestId("nav-services").click(); await page.goBack();
  await title("Seed agents unavailable · Cyberdeck");
  expect(await param("node")).toBe("peer-a");
  await go("seed?r=not-a-route"); await title("Page not found · Seed · Cyberdeck");
  await page.getByRole("heading",{name:"Page not found",exact:true}).waitFor();
  await go("seed?r=agent%2F%25ZZ"); await title("Page not found · Seed · Cyberdeck");
  expect(errors).toEqual([]); expect(mutations).toEqual([]);
});

test("late remote-browser events cannot navigate or retitle a different primary view", async () => {
  await page.addInitScript(() => {
    const Base = window.WebSocket;
    (window as any).navigationTestSockets = [];
    window.WebSocket = class extends Base {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        (window as any).navigationTestSockets.push(this);
      }
    };
  });
  await go("cloud?profile=chatgpt&url=https%3A%2F%2Fremote.example%2Fone");
  await title("Remote One · Cloud · Cyberdeck");
  await page.getByTestId("nav-data").click(); await title("Data · Cyberdeck");
  const destination=page.url();
  await page.evaluate(() => {
    for(const socket of (window as any).navigationTestSockets as WebSocket[]) {
      if(socket.url.includes("/browser/")) socket.dispatchEvent(new MessageEvent("message",{data:JSON.stringify({t:"state",url:"https://late.example/",title:"Late browser"})}));
    }
  });
  await page.waitForTimeout(350);
  expect(page.url()).toBe(destination); expect(await page.title()).toBe("Data · Cyberdeck");
  expect(errors).toEqual([]); expect(mutations).toEqual([]);
});


test("Desk tabs have canonical links and history without remounting the voice view", async () => {
  // A fresh context keeps this history-count assertion below Chromium’s entry cap.
  await page.close(); page = await browser.newPage({viewport:{width:1440,height:1000}}); page.setDefaultTimeout(15000); page.on("pageerror",e=>errors.push(e.message));
  await page.addInitScript(()=>localStorage.setItem("cyberdeck-desk-glance","agents"));
  await go("desk");await page.getByTestId("glance-fleet").waitFor();await title("Desk · Cyberdeck");
  await page.getByTestId("voice-transcript").evaluate(node=>node.setAttribute("data-session-proof","preserved"));
  const before=await page.evaluate(()=>history.length);
  await page.getByTestId("glance-tab-services").click();await title("Services · Desk · Cyberdeck");
  expect(await param("tab")).toBe("services");expect(await page.evaluate(()=>history.length)).toBe(before+1);
  await page.getByTestId("glance-tab-services").click();expect(await page.evaluate(()=>history.length)).toBe(before+1);
  await page.getByTestId("glance-tab-agents").click();await page.getByTestId("glance-agents").waitFor();await title("Agents · Desk · Cyberdeck");
  await page.goBack();await page.getByTestId("glance-services").waitFor();await title("Services · Desk · Cyberdeck");
  await page.goForward();await page.getByTestId("glance-agents").waitFor();
  expect(await page.getByTestId("voice-transcript").getAttribute("data-session-proof")).toBe("preserved");
  await page.reload();await page.getByTestId("glance-agents").waitFor();await title("Agents · Desk · Cyberdeck");
  const other=await browser.newPage();await other.goto(page.url());await other.getByTestId("glance-agents").waitFor();expect(await other.title()).toBe("Agents · Desk · Cyberdeck");await other.close();
  await go("desk?tab=invalid");await page.getByTestId("glance-fleet").waitFor();expect(await param("tab")).toBeNull();await title("Desk · Cyberdeck");
  await go("desk?tab=fleet");await page.getByTestId("glance-fleet").waitFor();expect(await param("tab")).toBeNull();
  expect(mutations).toEqual([]);
});


test("Cloud invalid URLs, missing profiles and unavailable browsers have honest titles without opening a session", async () => {
  const before=browserConnections.length;
  await go("cloud?profile=missing");await page.getByRole("alert").filter({hasText:"Browser profile not found"}).waitFor();await title("Browser profile not found · Cloud · Cyberdeck");
  await page.reload();await title("Browser profile not found · Cloud · Cyberdeck");
  await go("cloud?profile=chatgpt&url=javascript%3Aalert%281%29");await title("Invalid browser URL · Cloud · Cyberdeck");
  await page.getByRole("alert").filter({hasText:"Invalid browser URL"}).waitFor();
  browserUnavailable=true;
  try {await go("cloud?profile=chatgpt");await page.getByRole("alert").filter({hasText:"Browser unavailable"}).waitFor();await title("Browser unavailable · Cloud · Cyberdeck");}
  finally {browserUnavailable=false;}
  expect(browserConnections.length).toBe(before);
  await go("files?path=%2Fhome%2Ftest");await title("/home/test · Files · Cyberdeck");expect(mutations).toEqual([]);
});


test("Agents missing tasks/logs have matching titles and never retain another log", async () => {
  await go("agents?task=missing");await page.getByRole("alert").filter({hasText:"Task not found"}).waitFor();await title("Task not found · Agents · Cyberdeck");
  await page.reload();await title("Task not found · Agents · Cyberdeck");
  await go("agents?run=run-a&log=invalid");await page.getByTestId("run-log").filter({hasText:"worker.log"}).waitFor();expect(await param("log")).toBeNull();
  missingLog=true;
  try {
    await page.getByRole("button",{name:"result.md",exact:true}).click();await page.getByRole("alert").filter({hasText:"Log not found"}).waitFor();await title("run-a · Log not found · Agents · Cyberdeck");
    expect(await page.getByTestId("run-log").count()).toBe(0);
    await page.reload();await page.getByRole("alert").filter({hasText:"Log not found"}).waitFor();await title("run-a · Log not found · Agents · Cyberdeck");
    await page.getByRole("button",{name:"worker.log",exact:true}).click();await page.getByTestId("run-log").filter({hasText:"worker.log"}).waitFor();await title("run-a · worker.log · Agents · Cyberdeck");
  } finally {missingLog=false;}
});

test("Agents late log responses cannot overwrite a newer run", async () => {
  holdLog=true;
  try {
    await go("agents?run=run-a");while(!deferred.has("log")) await new Promise(r=>setTimeout(r,10));
    await page.evaluate(()=>location.hash="#/agents?run=run-b&log=reviewer.log");
    await page.getByTestId("run-log").filter({hasText:"run-b/log reviewer.log"}).waitFor();
    deferred.get("log")!();deferred.delete("log");await settle();
    expect(await page.getByTestId("run-log").textContent()).toContain("run-b/log reviewer.log");await title("run-b · reviewer.log · Agents · Cyberdeck");
    expect(mutations).toEqual([]);
  } finally {holdLog=false;deferred.get("log")?.();deferred.delete("log");}
});

test("Desk retains its voice owner across primary views and machine-bound views without retitling hidden pages", async () => {
  await go("desk?tab=services");
  await page.getByTestId("voice-transcript").waitFor();
  await page.getByTestId("voice-transcript").evaluate(node => node.setAttribute("data-session-proof", "same-call-owner"));
  const configs = requests.filter(path => path === "/api/voice/config").length;
  await page.getByTestId("nav-files").click();
  await page.getByPlaceholder("filter · Enter = deep search").waitFor();
  await page.getByTestId("files-node").selectOption("peer-b");
  await page.getByTestId("files-table").waitFor();
  await page.getByTestId("nav-desk").click();
  await page.getByTestId("glance-fleet").waitFor();
  expect(await page.getByTestId("voice-transcript").getAttribute("data-session-proof")).toBe("same-call-owner");
  expect(requests.filter(path => path === "/api/voice/config").length).toBeGreaterThanOrEqual(configs);
  expect(requests.filter(path => path.includes("/proxy/voice/"))).toEqual([]);
  await page.getByTestId("glance-tab-agents").click();
  await title("Agents · Desk · Cyberdeck");
  await page.getByTestId("nav-data").click();
  await title("Data · Cyberdeck");
  await page.goBack();
  await page.getByTestId("glance-agents").waitFor();
  await title("Agents · Desk · Cyberdeck");
  expect(await page.getByTestId("voice-transcript").getAttribute("data-session-proof")).toBe("same-call-owner");
  expect(mutations).toEqual([]);
});

test("active Desk calls survive navigation, release push-to-talk while hidden, and stop at the auth boundary", async () => {
  const callPage = await browser.newPage({viewport:{width:1440,height:1000}});
  callPage.setDefaultTimeout(5000);
  const voiceRequests: string[] = [];
  try {
    await callPage.route("**/assets/livekit-client.esm-*.js", route => route.fulfill({contentType:"text/javascript",body:`
      window.callProof = {connections:0,disconnections:0,mic:[],rooms:[]};
      export const RoomEvent = new Proxy({}, {get:(_,key)=>key});
      export const Track = {Kind:{Audio:"audio"}};
      export const createAudioAnalyser = () => ({calculateVolume:()=>0,cleanup:()=>{}});
      export class Room {
        events = new Map(); remoteParticipants = new Map();
        localParticipant = {identity:"fixture", isMicrophoneEnabled:false,
          setMicrophoneEnabled: async value => { this.localParticipant.isMicrophoneEnabled=value; window.callProof.mic.push(value); }, sendText:async()=>{}};
        constructor(){window.callProof.rooms.push(this);}
        on(name,fn){this.events.set(name,fn);return this;}
        removeAllListeners(){this.events.clear();}
        async connect(){window.callProof.connections++;}
        async disconnect(){window.callProof.disconnections++;}
        async startAudio(){}
      }
    `}));
    await callPage.route("**/api/**voice/**", route => {
      const path = new URL(route.request().url()).pathname;
      voiceRequests.push(`${route.request().method()} ${path}`);
      const body = path.endsWith("/config") ? {configured:true,provider:"livekit",via:{node:"hub",name:"Fixture hub"}}
        : path.endsWith("/livekit") ? {url:"wss://fixture.invalid",token:"fixture-only",room:"fixture-call"}
        : path.endsWith("/transcript") ? {supported:true,messages:[]} : {configured:true,agent:{name:"Fixture agent"}};
      return route.fulfill({json:body});
    });
    await callPage.goto(`${server.url}#/desk?tab=services`);
    await callPage.getByRole("button",{name:"Start call",exact:true}).click();
    await callPage.getByRole("button",{name:"End call",exact:true}).waitFor();
    expect(voiceRequests).toContain("POST /api/voice/livekit");
    expect(voiceRequests.some(path=>path.includes("/proxy/"))).toBe(false);
    await callPage.getByTestId("nav-files").click();
    await callPage.getByTestId("files-node").selectOption("peer-b");
    await callPage.getByTestId("files-table").waitFor();
    await callPage.goBack(); await callPage.goBack();
    await callPage.getByRole("button",{name:"End call",exact:true}).waitFor();
    expect(await callPage.evaluate(()=>(window as any).callProof.connections)).toBe(1);
    expect(await callPage.evaluate(()=>(window as any).callProof.disconnections)).toBe(0);
    await callPage.getByTestId("voice-mode-push-to-talk").click();
    await callPage.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    await callPage.keyboard.down("Space");
    await callPage.waitForFunction(()=>(window as any).callProof.mic.at(-1)===true);
    await callPage.getByTestId("nav-data").click();
    await callPage.keyboard.up("Space");
    await callPage.waitForFunction(()=>(window as any).callProof.mic.at(-1)===false);
    const count = await callPage.evaluate(()=>(window as any).callProof.mic.length);
    await callPage.keyboard.press("Space");
    expect(await callPage.evaluate(()=>(window as any).callProof.mic.length)).toBe(count);
    await callPage.evaluate(()=>{history.pushState(null,"","#/remote");dispatchEvent(new HashChangeEvent("hashchange"));});
    await callPage.getByTestId("screen-remote").waitFor();
    expect(await callPage.evaluate(()=>(window as any).callProof.disconnections)).toBe(0);
    await callPage.goBack();
    await callPage.route("**/fs/list**",route=>route.fulfill({status:401,json:{error:"Locked"}}));
    await callPage.getByTestId("nav-files").click();
    await callPage.getByPlaceholder("access token").waitFor();
    await callPage.waitForFunction(()=>(window as any).callProof.disconnections===1);
    expect(await callPage.title()).toBe("Locked · Cyberdeck");
  } finally { await callPage.close(); }
});


test("Editor empty and failed links have honest titles, and another file clears old errors and dirty state", async () => {
  await go("edit");await page.getByRole("heading",{name:"Choose a file"}).waitFor();await title("Choose a file · Editor · Cyberdeck");
  await go("edit?path=%2Fmissing.txt");await page.getByRole("alert").filter({hasText:"File not found"}).waitFor();await title("/missing.txt unavailable · Editor · Cyberdeck");
  await page.reload();await title("/missing.txt unavailable · Editor · Cyberdeck");
  await page.evaluate(()=>location.hash="#/edit?path=%2Fone.txt");
  await page.locator(".cm-content:visible").getByText("Text for /one.txt",{exact:true}).waitFor();
  expect(await page.getByRole("alert").count()).toBe(0);await title("/one.txt · Editor · Cyberdeck");
  await page.locator(".cm-content:visible").fill("Unsaved first draft");expect(await page.locator('[data-testid="save-btn"]:visible').isEnabled()).toBe(true);
  await page.evaluate(()=>location.hash="#/edit?path=%2Ftwo.txt");
  await page.locator(".cm-content:visible").getByText("Text for /two.txt",{exact:true}).waitFor();
  expect(await page.locator('[data-testid="save-btn"]:visible').isEnabled()).toBe(false);
  await page.evaluate(()=>location.hash="#/edit?path=%2Fbinary.bin");await page.getByText("Binary file — no text preview.").waitFor();
  expect(await page.getByRole("alert").count()).toBe(0);
});

test("late Editor loads and saves cannot overwrite another file or clear its unsaved indicator", async () => {
  await go("edit?path=%2Fslow.txt");while(!deferred.has("editor"))await page.waitForTimeout(10);
  await page.evaluate(()=>location.hash="#/edit?path=%2Fone.txt");await page.locator(".cm-content:visible").getByText("Text for /one.txt",{exact:true}).waitFor();
  deferred.get("editor")!();deferred.delete("editor");await page.waitForTimeout(30);
  expect(await page.locator(".cm-content:visible").textContent()).toBe("Text for /one.txt");
  let release: (() => void) | undefined;
  await page.route("**/api/fs/write",async route=>{await new Promise<void>(resolve=>release=resolve);await route.fulfill({json:{ok:true}});});
  try {
    await page.locator(".cm-content:visible").fill("First draft");await page.locator('[data-testid="save-btn"]:visible').click();
    while(!release)await page.waitForTimeout(10);
    await page.evaluate(()=>location.hash="#/edit?path=%2Ftwo.txt");await page.locator(".cm-content:visible").getByText("Text for /two.txt",{exact:true}).waitFor();
    await page.locator(".cm-content:visible").fill("Second draft");release();await page.waitForTimeout(50);
    expect(await page.locator(".cm-content:visible").textContent()).toBe("Second draft");
    expect(await page.locator('[data-testid="save-btn"]:visible').isEnabled()).toBe(true);await title("/two.txt · Editor · Cyberdeck");
  } finally {release?.();await page.unroute("**/api/fs/write");}
});

test("Seed unavailable titles survive route and node changes and ignore late backend errors", async () => {
  const isolated=await browser.newPage({viewport:{width:1440,height:1000}});isolated.setDefaultTimeout(10000);
  let release:(()=>void)|undefined;
  try {
    await isolated.route("**/api/seed-agents/**",async route=>{
      if(route.request().url().includes("/peer-a/session"))await new Promise<void>(resolve=>release=resolve);
      return route.fulfill({status:503,json:{error:route.request().url().includes("peer-b")?"Peer B unavailable":"Old peer unavailable"}});
    });
    await isolated.goto(`${server.url}#/seed?node=peer-a&r=agent%2Fexample`);
    while(!release)await isolated.waitForTimeout(10);
    await isolated.getByTestId("seed-node").selectOption("peer-b");
    await isolated.getByRole("alert").filter({hasText:"Peer B unavailable"}).waitFor();release();await isolated.waitForTimeout(50);
    expect(await isolated.getByRole("alert").textContent()).toContain("Peer B unavailable");
    expect(await isolated.title()).toBe("Seed agents unavailable · Cyberdeck");
    await isolated.evaluate(()=>location.hash="#/seed?node=peer-b&r=agent%2Fother");await isolated.waitForTimeout(30);
    expect(await isolated.title()).toBe("Seed agents unavailable · Cyberdeck");
    await isolated.getByTestId("nav-data").click();await isolated.waitForFunction(()=>document.title==="Data · Cyberdeck");
  } finally {release?.();await isolated.close();}
});

test("Seed identity and server failures keep their own titles on reload and nested history", async () => {
  const isolated=await browser.newPage({viewport:{width:1440,height:1000}});isolated.setDefaultTimeout(10000);
  let identity=false;
  try {
    await isolated.route("**/api/seed-agents/**",route=>route.fulfill({json:{available:identity,reachable:false,accountUid:null,identity:"fixture",agentsUrl:"http://fixture.invalid",serverPath:"/seed-fixture",hmPath:"/hm-fixture",error:"Fixture identity unavailable"}}));
    await isolated.route("**/seed-fixture**",route=>route.fulfill({status:503,json:{error:"Fixture server unavailable"}}));
    await isolated.route("**/hm-fixture**",route=>route.fulfill({status:503,json:{error:"Fixture server unavailable"}}));
    await isolated.goto(`${server.url}#/seed`);
    await isolated.waitForFunction(()=>document.title==="Seed identity unavailable · Cyberdeck");
    await isolated.getByText(/This node cannot sign for Seed/).waitFor();
    identity=true;await isolated.reload();
    await isolated.waitForFunction(()=>document.title==="Seed server unavailable · Cyberdeck");
    await isolated.getByText(/is not answering/).waitFor();
    await isolated.evaluate(()=>location.hash="#/seed?r=agent%2Fexample");
    await isolated.waitForTimeout(30);expect(await isolated.title()).toBe("Seed server unavailable · Cyberdeck");
    await isolated.getByTestId("nav-applications").click();await isolated.getByRole("heading",{name:"Applications",exact:true}).waitFor();
    expect(await isolated.title()).toBe("Applications · Cyberdeck");await isolated.goBack();
    await isolated.waitForFunction(()=>document.title==="Seed server unavailable · Cyberdeck");
  } finally {await isolated.close();}
});

test("session machine filters and new-session destinations survive history and fresh loads", async () => {
  await go("term?session=one&node=peer-a&filter=self"); await title("Shell one · Peer A · Sessions · Cyberdeck");
  expect(await page.getByTestId("term-filter-node").inputValue()).toBe("");
  expect(await page.getByTestId("term-tab").count()).toBe(2);
  await page.getByTestId("terminal-host").evaluate(el=>(el as HTMLElement).dataset.navigationOwner="retained");
  const before=await page.evaluate(()=>history.length);
  await page.getByTestId("term-filter-node").selectOption("peer-b");await settle();
  expect(await param("filter")).toBe("peer-b");expect(await page.evaluate(()=>history.length)).toBe(before+1);
  await page.goBack();await page.waitForFunction(()=>new URLSearchParams(location.hash.split("?")[1]).get("filter")==="self");
  await page.goForward();await page.waitForFunction(()=>new URLSearchParams(location.hash.split("?")[1]).get("filter")==="peer-b");
  expect(await page.getByTestId("terminal-host").getAttribute("data-navigation-owner")).toBe("retained");
  await page.reload();await title("Shell one · Peer A · Sessions · Cyberdeck");expect(await page.getByTestId("term-filter-node").inputValue()).toBe("peer-b");
  await page.getByTestId("term-tab").filter({hasText:"Shell two"}).getByRole("button",{name:"Shell two",exact:true}).click();await title("Shell two · Peer B · Sessions · Cyberdeck");expect(await param("filter")).toBe("peer-b");
  await page.evaluate(()=>location.hash="#/term?session=one&node=peer-a&new=1&target=self&filter=peer-b");await title("New session on Test · Cyberdeck");
  await page.getByTestId("term-new-node").selectOption("peer-b");await title("New session on Peer B · Cyberdeck");
  await page.goBack();await title("New session on Test · Cyberdeck");await page.goForward();await title("New session on Peer B · Cyberdeck");
  await page.reload();await title("New session on Peer B · Cyberdeck");
  const tab=await browser.newPage();try{await tab.goto(page.url());await tab.getByTestId("term-new-form").waitFor();expect(await tab.getByTestId("term-new-node").inputValue()).toBe("peer-b");}finally{await tab.close();}
  await page.getByRole("button",{name:"Cancel",exact:true}).click();await title("Shell one · Peer A · Sessions · Cyberdeck");
  expect(await param("target")).toBe(null);expect(await param("filter")).toBe("peer-b");expect(mutations).toEqual([]);
});

test("a delayed selected session owner cannot become missing or a new session prematurely", async () => {
  const release=()=>{for(const resolve of termWaiters)resolve();termWaiters.clear();};
  holdTerm=true;
  try{
    await go("term?node=peer-a");while(!termWaiters.size)await page.waitForTimeout(10);
    await page.waitForTimeout(150);expect(await param("new")).toBe(null);expect(await page.getByTestId("term-missing").count()).toBe(0);
    const before=await page.evaluate(()=>history.length);release();await title("Shell remote · Peer A · Sessions · Cyberdeck");
    expect(await param("session")).toBe("remote");expect(await page.evaluate(()=>history.length)).toBe(before);
    await go("term?node=peer-a&session=remote");while(!termWaiters.size)await page.waitForTimeout(10);
    await title("Loading sessions · Peer A · Cyberdeck");expect(await page.getByTestId("term-missing").count()).toBe(0);
    await page.getByTestId("nav-data").click();release();await title("Data · Cyberdeck");await page.waitForTimeout(50);expect(await page.title()).toBe("Data · Cyberdeck");
  }finally{holdTerm=false;release();}
});

test("unavailable and unknown session owners have honest reloadable errors", async () => {
  termUnavailable=true;
  try{
    await go("term?node=peer-a&session=missing");await title("Sessions unavailable · Peer A · Cyberdeck");await page.getByTestId("term-unavailable").waitFor();expect(await page.getByTestId("term-missing").count()).toBe(0);
    await page.reload();await title("Sessions unavailable · Peer A · Cyberdeck");
    await go("term?node=peer-a");await title("Sessions unavailable · Peer A · Cyberdeck");expect(await param("new")).toBe(null);
    await go("term?node=unknown&session=missing");await title("Machine not found · Sessions · Cyberdeck");await page.getByTestId("term-unavailable").waitFor();
    await go("term?session=one&filter=*&target=peer-b");await title("Shell one · Test · Sessions · Cyberdeck");expect(await param("filter")).toBe(null);expect(await param("target")).toBe(null);
    expect(mutations).toEqual([]);
  }finally{termUnavailable=false;}
});


test("local session defaults remain usable when fleet metadata is unavailable", async () => {
  await page.route("**/api/fleet/nodes",route=>route.fulfill({status:503,json:{error:"Fleet metadata unavailable"}}));
  try {
    await go("term");await title("Shell one · local · Sessions · Cyberdeck");
    expect(await param("session")).toBe("one");expect(await param("node")).toBe(null);expect(mutations).toEqual([]);
  } finally {await page.unroute("**/api/fleet/nodes");}
});
test("Editor preserves drafts and undo across files, primary views and nodes without cross-node saves", async () => {
  await go("edit?path=%2Fone.txt&node=peer-a");
  const editor = () => page.locator(".cm-content:visible");
  await editor().getByText("Text for /one.txt",{exact:true}).waitFor();
  await editor().fill("Peer A unsaved draft");
  await editor().press("End"); await editor().press("!");
  await page.getByTestId("nav-files").click(); await page.getByTestId("files-table").waitFor();
  await title("Files · Cyberdeck");
  await page.goBack(); await editor().getByText("Peer A unsaved draft!",{exact:true}).waitFor();
  await editor().press(process.platform === "darwin" ? "Meta+z" : "Control+z");
  expect(await editor().textContent()).toBe("Peer A unsaved draft");
  await page.evaluate(()=>{const p=new URLSearchParams(location.hash.split("?")[1]);p.set("node","peer-b");location.hash=location.hash.split("?")[0]+"?"+p;});
  await editor().getByText("Text for /one.txt",{exact:true}).waitFor();
  await editor().fill("Peer B unsaved draft");
  await page.goBack(); await editor().getByText("Peer A unsaved draft",{exact:true}).waitFor();
  const writes: {url:string;content:string}[] = [];
  await page.route("**/api/**/fs/write",async route=>{writes.push({url:new URL(route.request().url()).pathname,content:route.request().postDataJSON().content});await route.fulfill({json:{ok:true}});});
  try {
    await page.locator('[data-testid="save-btn"]:visible').click();
    await page.waitForFunction(()=>document.querySelector<HTMLButtonElement>('[data-editor-document]:not([aria-hidden="true"]) [data-testid="save-btn"]')?.disabled);
    expect(writes).toEqual([{url:"/api/nodes/peer-a/proxy/fs/write",content:"Peer A unsaved draft"}]);
    await page.goForward();await editor().getByText("Peer B unsaved draft",{exact:true}).waitFor();
    expect(await page.locator('[data-testid="save-btn"]:visible').isEnabled()).toBe(true);
    const fresh=await browser.newPage();await fresh.goto(page.url());await fresh.locator(".cm-content").getByText("Text for /one.txt",{exact:true}).waitFor();
    expect(await fresh.evaluate(()=>new URLSearchParams(location.hash.split("?")[1]).get("node"))).toBe("peer-b");await fresh.close();
  } finally {await page.unroute("**/api/**/fs/write");}
});

test("Editor retains media through history and node changes; hidden ends and errors cannot navigate or retitle", async () => {
  await page.route("**/api/**fs/read**",route=>route.fulfill({contentType:"audio/wav",body:Buffer.from(silence)}));
  try {
    await go("edit?path=%2Fone.wav&node=peer-a");
    const audio=page.locator("audio");await audio.waitFor();
    await audio.evaluate(async (element:HTMLAudioElement)=>{element.dataset.proof="retained";element.loop=true;await element.play();});
    await page.getByTestId("nav-files").click();await page.getByTestId("files-table").waitFor();
    await page.getByTestId("files-node").selectOption("peer-b");
    const before=await hash();
    await audio.evaluate(element=>{element.dispatchEvent(new Event("ended"));element.dispatchEvent(new Event("error"));});
    await settle();expect(await hash()).toBe(before);await title("~ · Files · Peer B · Cyberdeck");
    expect(await audio.getAttribute("src")).toContain("/api/nodes/peer-a/proxy/fs/read");
    expect(await audio.evaluate((element:HTMLAudioElement)=>element.paused)).toBe(false);
    await page.goBack();await page.goBack();
    await page.locator("audio:visible").waitFor();expect(await audio.getAttribute("data-proof")).toBe("retained");
    await title("/one.wav unavailable · Editor · Peer A · Cyberdeck");
    await page.reload();await page.locator("audio:visible").waitFor();
    expect(await audio.getAttribute("data-proof")).toBe(null);await title("/one.wav · Editor · Peer A · Cyberdeck");
    expect(await param("node")).toBe("peer-a");
  } finally {await page.unroute("**/api/**fs/read**");}
});

test("Editor saving captures a revision; later typing remains dirty and authentication disposes retained documents", async () => {
  let release:(()=>void)|undefined;
  await page.route("**/api/fs/write",async route=>{await new Promise<void>(r=>release=r);await route.fulfill({json:{ok:true}});});
  try {
    await go("edit?path=%2Fone.txt");await page.locator(".cm-content:visible").getByText("Text for /one.txt",{exact:true}).waitFor();
    await page.locator(".cm-content:visible").fill("Saved revision");await page.locator('[data-testid="save-btn"]:visible').click();
    while(!release)await page.waitForTimeout(10);
    await page.locator(".cm-content:visible").fill("Newer unsaved revision");release();
    await page.getByRole("button",{name:"Save ⌘S"}).waitFor();
    expect(await page.locator('[data-testid="save-btn"]:visible').isEnabled()).toBe(true);
    await page.route("**/api/fs/list**",route=>route.fulfill({status:401,json:{error:"Locked"}}));
    await page.getByTestId("nav-files").click();await page.getByPlaceholder("access token").waitFor();
    expect(await page.locator("[data-editor-document]").count()).toBe(0);await title("Locked · Cyberdeck");
  } finally {release?.();await page.unroute("**/api/fs/write");await page.unroute("**/api/fs/list**");}
});


test("Editor playlist selection hands playback to one track while ordinary navigation preserves it", async () => {
  await page.route("**/api/fs/list**", route => route.fulfill({json:{path:"/music",entries:[entry("one.wav"),entry("two.wav")]}}));
  await page.route("**/api/fs/read**", route => route.fulfill({contentType:"audio/wav",body:Buffer.from(silence)}));
  await go("edit?path=%2Fmusic%2Fone.wav");
  const first = page.locator('audio[src*="one.wav"]');
  await first.evaluate(async (audio:HTMLAudioElement) => { audio.loop=true; await audio.play(); });
  await page.getByRole("button",{name:"2 two.wav",exact:false}).click();
  await page.locator("audio:visible").evaluate(async (audio:HTMLAudioElement) => { audio.loop=true; await audio.play(); });
  expect(await first.evaluate((audio:HTMLAudioElement)=>audio.paused)).toBe(true);
  await page.getByTestId("nav-applications").click();
  expect(await page.locator('audio[src*="two.wav"]').evaluate((audio:HTMLAudioElement)=>audio.paused)).toBe(false);
  await page.goBack();expect(await page.locator('audio[src*="two.wav"]:visible').count()).toBe(1);
});

test("storage detail loads the named peer's volume, handles unavailable and missing items", async () => {
  await go("storage?node=peer-a&filesystem=tank%2Firis&mount=%2Fmnt%2FIris+ambience");
  await page.getByTestId("storage-warning").waitFor();
  expect(await page.getByTestId("storage-detail").innerText()).toContain("Peer A");
  expect(await page.getByTestId("storage-detail").innerText()).toContain("60.00 GB");
  expect(requests.some(r => r.startsWith("/api/nodes/peer-a/proxy/disks"))).toBe(true);
  await title("/mnt/Iris ambience · Storage · Peer A · Cyberdeck");
  await page.reload(); await page.getByTestId("storage-warning").waitFor();
  await go("storage?node=peer-b&filesystem=tank%2Firis&mount=%2Fmnt%2FIris+ambience");
  await page.getByTestId("storage-unavailable").getByText("Storage unavailable: disk probe failed").waitFor();
  await go("storage?node=peer-a&filesystem=tank%2Firis&mount=%2Fmissing");
  await page.getByTestId("storage-unavailable").getByText("no longer reported", { exact:false }).waitFor();
  await go("storage?node=not-paired&filesystem=tank%2Firis&mount=%2Fmissing");
  await page.getByTestId("storage-unavailable").getByText("Machine is not paired").waitFor();
});

test("Files row links restore selected names, visible actions and node through history and a fresh tab", async () => {
  await go("files?path=/tree-fixture&node=peer-a");
  const report = page.getByTestId("row-report #1.txt"), other = page.getByTestId("row-a+b.md");
  await report.waitFor();
  const initial = await page.evaluate(() => history.length);
  await report.click();
  await title("report #1.txt · /tree-fixture · Files · Peer A · Cyberdeck");
  await other.click({modifiers:["ControlOrMeta"]});
  await title("2 selected · /tree-fixture · Files · Peer A · Cyberdeck");
  expect(await page.evaluate(() => history.length)).toBe(initial + 2);
  const shared = page.url(), fresh = await browser.newPage();
  try {
    await fresh.goto(shared); await fresh.getByTestId("status-count").filter({hasText:"4 items · 2 selected"}).waitFor();
    expect(await fresh.getByTestId("row-report #1.txt").getAttribute("aria-pressed")).toBe("true");
    expect(fresh.url()).toBe(shared);
  } finally { await fresh.close(); }
  await page.goBack(); await title("report #1.txt · /tree-fixture · Files · Peer A · Cyberdeck");
  expect(await other.getAttribute("aria-pressed")).toBe("false");
  await page.goForward(); await page.reload(); await page.getByTestId("status-count").filter({hasText:"4 items · 2 selected"}).waitFor();
  await report.focus(); await page.keyboard.press("Escape"); await title("/tree-fixture · Files · Peer A · Cyberdeck");
  await page.goBack(); await page.getByTestId("status-count").filter({hasText:"4 items · 2 selected"}).waitFor();
  const before = mutations.length;
  await page.keyboard.press("Delete"); await page.getByRole("heading",{name:"Delete 2 items?"}).waitFor();
  await page.getByRole("button",{name:"Cancel",exact:true}).click(); expect(mutations.length).toBe(before);
});

test("Files missing and invalid selections cannot become action targets and canonicalize without added history", async () => {
  await go("files?path=/tree-fixture&selected=missing&selected=missing&selected=..&selected=%2Fetc&selected=a%2Bb.md&sort=wrong&hidden=no&deep=1&node=self");
  await title("Selection unavailable · /tree-fixture · Files · Cyberdeck");
  const canonical = new URLSearchParams(new URL(page.url()).hash.split("?")[1]);
  expect(canonical.getAll("selected")).toEqual(["a+b.md","missing"]);
  expect([...canonical.keys()]).toEqual(["path","selected","selected"]);
  const before = mutations.length;
  await page.keyboard.press("Delete"); await page.getByRole("heading",{name:"Delete 1 item?"}).waitFor();
  await page.getByRole("button",{name:"Cancel",exact:true}).click();
  await page.getByRole("button",{name:"Clear unavailable selection"}).click();
  await title("a+b.md · /tree-fixture · Files · Cyberdeck"); await page.goBack();
  await page.getByText("1 selected item is missing or filtered out.",{exact:false}).waitFor();
  expect(mutations.length).toBe(before);
});

test("Files tree paths restore nested branches, collapse only their descendants and keep the chosen machine", async () => {
  await go("files?path=/tree-fixture&node=peer-b");
  const toggle = (name:string) => page.getByTestId("file-tree").getByRole("button",{name,exact:true});
  await toggle("Expand ~/Library").click();
  await toggle("Expand ~/Library/Summer").click();
  const shared = page.url(), before = await page.evaluate(() => history.length);
  expect(await param("tree")).toBe("~/Library/Summer");
  const fresh = await browser.newPage();
  try { await fresh.goto(shared); await fresh.getByRole("button",{name:"Collapse ~/Library/Summer",exact:true}).waitFor(); }
  finally { await fresh.close(); }
  await toggle("Collapse ~/Library/Summer").click(); await toggle("Expand ~/Library/Summer").waitFor();
  expect(await param("tree")).toBe("~/Library"); expect(await page.evaluate(() => history.length)).toBe(before + 1);
  await page.goBack(); await toggle("Collapse ~/Library/Summer").waitFor();
  await toggle("Collapse ~").click(); expect(await param("home-tree")).toBe("closed"); expect(await param("tree")).toBeNull();
  await page.reload(); await toggle("Expand ~").waitFor();
  await toggle("Expand /").click(); await toggle("Expand /tree-fixture").click();
  await page.getByTestId("file-tree").getByText("Library",{exact:true}).click();
  expect(await param("path")).toBe("/tree-fixture/Library"); await toggle("Collapse /tree-fixture/Library").waitFor();
  await page.goBack(); await toggle("Expand /tree-fixture/Library").waitFor();
  await page.getByTestId("files-node").selectOption("peer-a");
  await toggle("Collapse ~").waitFor(); expect(await param("tree")).toBeNull(); expect(await param("home-tree")).toBeNull();
});

test("Files recursive search owns its error, retry and result selection without a history loop", async () => {
  let attempts = 0;
  await page.route("**/api/**/fs/search?**", route => {
    attempts++;
    return route.fulfill({status:attempts === 1 ? 503 : 200, json:attempts === 1 ? {error:"Search temporarily offline"} : {results:["/tree-fixture/report #1.txt"]}});
  });
  await go("files?path=/tree-fixture&node=peer-b&q=report&deep=1");
  await title("Search unavailable · report · /tree-fixture · Files · Peer B · Cyberdeck");
  await page.getByRole("alert").getByText("Search temporarily offline",{exact:false}).waitFor();
  expect(await page.getByTestId("files-table").count()).toBe(0);
  const link = page.url(), length = await page.evaluate(() => history.length);
  await page.getByRole("button",{name:"Retry search"}).click(); await title("Search · report · /tree-fixture · Files · Peer B · Cyberdeck");
  expect(page.url()).toBe(link); expect(await page.evaluate(() => history.length)).toBe(length);
  await page.getByRole("button",{name:"/tree-fixture/report #1.txt",exact:true}).click();
  await title("report #1.txt · /tree-fixture · Files · Peer B · Cyberdeck");
  await page.goBack(); await page.getByText("1 result for",{exact:false}).waitFor();
  await page.reload(); await page.getByText("1 result for",{exact:false}).waitFor();
  expect(page.url()).toBe(link);
});

test("Files stale recursive reads cannot lock the next view and a current 401 preserves the unlock link", async () => {
  let release!: () => void, started!: () => void;
  const pending = new Promise<void>(resolve => { started = resolve; });
  await page.route("**/api/fs/search?**", async route => {
    started(); await new Promise<void>(resolve => { release = resolve; });
    await route.fulfill({status:401,json:{error:"Sign in"}}).catch(() => {});
  });
  await go("files?path=/tree-fixture&deep=1&q=late");
  await pending; await title("Searching · late · /tree-fixture · Files · Cyberdeck");
  await page.getByTestId("nav-services").click(); release(); await settle(); await title("Services · Cyberdeck");
  await page.unroute("**/api/fs/search?**");
  await page.route("**/api/fs/search?**", route => route.fulfill({status:401,json:{error:"Sign in"}}));
  await go("files?deep=1&path=%2Ftree-fixture&q=denied"); await title("Locked · Cyberdeck");
  expect(await param("q")).toBe("denied"); expect(await param("deep")).toBe("1");
});

test("Files linked tree reports its missing folder and retries a failed branch in place", async () => {
  let status = 503;
  await page.route("**/api/**/fs/list?**", route => {
    const path = new URL(route.request().url()).searchParams.get("path");
    if (path !== "/tree-fixture/Library" || status === 200) return route.continue();
    return route.fulfill({status,json:{error:"Folder is offline"}});
  });
  await go("files?tree=~/Library/Missing&path=/tree-fixture&node=peer-b");
  await title("Folder unavailable · ~/Library/Missing · Files · Peer B · Cyberdeck");
  const tree = page.getByTestId("file-tree"), link=page.url(), length=await page.evaluate(()=>history.length);
  await tree.getByText("Folder is offline",{exact:false}).waitFor();
  status = 200; await tree.getByRole("button",{name:"Retry",exact:true}).click();
  await tree.getByText("Folder not found: Missing",{exact:false}).waitFor();
  expect(page.url()).toBe(link); expect(await page.evaluate(()=>history.length)).toBe(length);
  await tree.getByRole("button",{name:"Remove from link",exact:true}).click();
  await title("/tree-fixture · Files · Peer B · Cyberdeck");
  expect(await param("tree")).toBe("~/Library"); await page.goBack();
  await tree.getByText("Folder not found: Missing",{exact:false}).waitFor();
});

test("Files selections and search outcomes fit phone and desktop widths", async () => {
  const shots = process.env.CYBERDECK_NAV_SHOTS;
  for(const width of [390,1280]) for(const colorScheme of ["light","dark"] as const) {
    await page.setViewportSize({width,height:800}); await page.emulateMedia({colorScheme});
    for(const [state,query] of [
      ["selection","tree=~/Library&selected=a%2Bb.md&selected=report%20%231.txt"],
      ["missing","selected=absent"],
      ["results","deep=1&q=report"]
    ]) {
      await go("files?path=/tree-fixture&"+query);
      if(state==="results") await page.getByText("1 result for",{exact:false}).waitFor();
      else await page.getByTestId("row-report #1.txt").waitFor();
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      if(shots) await page.screenshot({path:join(shots,`files-${state}-${width}-${colorScheme}.png`),animations:"disabled"});
    }
  }
});

test("Files waits for the selected machine and retries unavailable, unknown and offline owners at the same link", async () => {
  const link = "files?node=peer-b&path=%2Ftree-fixture&selected=a%2Bb.md";
  let state = "unavailable";
  let fileReads = 0;
  await page.route("**/api/**/proxy/fs/**", async route => { fileReads++; await route.continue(); });
  await page.route("**/api/fleet/nodes", route => {
    if (state === "unavailable") return route.fulfill({status:503, json:{error:"Discovery unavailable"}});
    const nodes = state === "unknown" ? [] : [{id:"peer-b", name:"Peer B", online:state === "online"}];
    return route.fulfill({json:{self:{nodeId:"local", name:"Test"}, nodes}});
  });
  await go(link);
  await title("Machine list unavailable · Files · peer-b · Cyberdeck");
  const shared = page.url(), initial = await page.evaluate(() => history.length);
  for (const [result, expected] of [["unknown","Machine not paired · Files · peer-b"],["offline","Machine offline · Files · Peer B"]]) {
    state = result;
    await page.getByRole("button",{name:"Retry machine list"}).click();
    await title(expected + " · Cyberdeck");
    expect(await page.getByTestId("files-node").inputValue()).toBe("peer-b");
    expect(fileReads).toBe(0);
  }
  state = "online";
  await page.getByRole("button",{name:"Retry machine list"}).click();
  await title("a+b.md · /tree-fixture · Files · Peer B · Cyberdeck");
  await page.getByTestId("status-count").filter({hasText:"1 selected"}).waitFor();
  expect(await page.evaluate(() => history.length)).toBe(initial);
  expect(page.url()).toBe(shared);
  await page.getByTestId("nav-services").click();
  await page.goBack();
  await title("a+b.md · /tree-fixture · Files · Peer B · Cyberdeck");
  state = "unknown";
  await page.reload();
  await title("Machine not paired · Files · peer-b · Cyberdeck");
  expect(page.url()).toBe(shared);
});

test("Files distinguishes a peer denial from local sign-out and retains the selection through Retry", async () => {
  let denied = true;
  const pattern = "**/api/nodes/peer-b/proxy/fs/list?**";
  await page.route(pattern, route => denied ? route.fulfill({status:401, json:{error:"Peer credential refused"}}) : route.continue());
  await go("files?node=peer-b&path=%2Ftree-fixture&selected=a%2Bb.md");
  await title("Access denied · /tree-fixture · Files · Peer B · Cyberdeck");
  const shared = page.url(), length = await page.evaluate(() => history.length);
  await page.getByRole("alert").getByText("The selected machine denied access.", {exact:false}).waitFor();
  denied = false;
  await page.getByRole("button",{name:"Retry listing"}).click();
  await page.getByTestId("status-count").filter({hasText:"1 selected"}).waitFor();
  expect(page.url()).toBe(shared);
  expect(await page.evaluate(() => history.length)).toBe(length);
  denied = true;
  await page.route("**/api/status", route => route.fulfill({status:401,json:{error:"Local session expired"}}));
  await page.getByTitle("Refresh",{exact:true}).click();
  await title("Locked · Cyberdeck");
  expect(page.url()).toBe(shared);
});

test("Files keeps denied peer tree and search reads in their panels after reload", async () => {
  await page.route("**/api/nodes/peer-b/proxy/fs/**", route => {
    const url = new URL(route.request().url());
    const denied = url.pathname.endsWith("/search") || url.searchParams.get("path") === "/tree-fixture/Library";
    return denied ? route.fulfill({status:401, json:{error:"Peer denial"}}) : route.continue();
  });
  await go("files?path=/tree-fixture&node=peer-b&tree=~/Library");
  await title("Folder unavailable · ~/Library · Files · Peer B · Cyberdeck");
  await page.getByTestId("file-tree").getByText("The selected machine denied access.",{exact:false}).waitFor();
  await go("files?path=/tree-fixture&node=peer-b&deep=1&q=report");
  await title("Search unavailable · report · /tree-fixture · Files · Peer B · Cyberdeck");
  await page.reload();
  await page.getByRole("alert").getByText("The selected machine denied access.",{exact:false}).waitFor();
  await page.goBack();
  await title("Folder unavailable · ~/Library · Files · Peer B · Cyberdeck");
});

test("primary links drop unused parameters and preserve first-value filters on reload and history", async () => {
  await go("controls?q=ghost&node=peer-a&junk=yes");
  await title("Controls · Cyberdeck"); expect(new URL(page.url()).hash).toBe("#/controls");
  await page.evaluate(() => location.hash="#/services?host=missing&host=Test&node=peer-a&service=worker&junk=1");
  await title("Host not found · Services · Cyberdeck");
  expect(new URL(page.url()).hash).toBe("#/services?host=missing&svc=worker");
  await page.goBack();await title("Controls · Cyberdeck");await page.goForward();
  await page.reload();await title("Host not found · Services · Cyberdeck");
  await go("projects?p=missing&p=other&node=peer-a");
  await title("Project not found · Cyberdeck");expect(new URL(page.url()).hash).toBe("#/projects?p=missing");
  await go("fleet?node=peer-a&q=ghost");await title("Home · Cyberdeck");expect(new URL(page.url()).hash).toBe("#/fleet");
}, 45000);

test("Data restores machine, location and query through history, new tabs and missing locations", async () => {
  await go("data?node=peer-a&node=peer-b&root=%2Fother&root=bad&q=repo&junk=yes");
  await title("repo · /other · Data · Peer A · Cyberdeck");const shared=page.url();
  expect(new URL(shared).hash).toBe("#/data?node=peer-a&q=repo&root=%2Fother");
  await page.getByTestId("data-table").getByText("cache",{exact:true}).first().waitFor();
  expect(await page.getByTestId("data-node").inputValue()).toBe("peer-a");
  await page.reload();await title("repo · /other · Data · Peer A · Cyberdeck");
  const tab=await browser.newPage();try {
    await tab.goto(shared);await tab.getByTestId("data-table").getByText("cache",{exact:true}).first().waitFor();
    expect(await tab.getByTestId("repo-filter").inputValue()).toBe("repo");
  } finally {await tab.close();}
  const length=await page.evaluate(()=>history.length);
  await page.getByTestId("data-node").selectOption("self");await title("repo · /other · Data · Test · Cyberdeck");
  await page.goBack();await title("repo · /other · Data · Peer A · Cyberdeck");
  expect(await page.url()).toBe(shared);await page.goForward();expect(await page.evaluate(()=>history.length)).toBe(length+1);
  await go("data?node=peer-a&root=%2Fmissing");await title("Location not found · Data · Peer A · Cyberdeck");
  await page.getByRole("button",{name:"Clear location"}).click();await title("Data · Peer A · Cyberdeck");
  await page.goBack();await title("Location not found · Data · Peer A · Cyberdeck");
},45000);

test("Data keeps unavailable machine links and retries malformed discovery without a scan or fallback read", async () => {
  let phase=0;
  await page.route("**/api/fleet/nodes", route => route.fulfill({json:phase===0 ? {self:{name:"Test"},nodes:{bad:true}} :
    {self:{nodeId:"local",name:"Test"},nodes:phase===1 ? [] : [{id:"peer-a",name:"Peer A",online:phase===3}]}}));
  const start=requests.length;
  await go("data?node=peer-a&root=%2Fother");await title("Machine list unavailable · Data · peer-a · Cyberdeck");
  const shared=page.url(),length=await page.evaluate(()=>history.length);
  const retry=page.getByRole("button",{name:"Retry",exact:true});
  phase=1;await retry.click();await title("Machine not paired · Data · peer-a · Cyberdeck");
  phase=2;await retry.click();await title("Machine offline · Data · Peer A · Cyberdeck");
  expect(await page.getByRole("button",{name:"Scan now"}).isDisabled()).toBe(true);
  expect(requests.slice(start).filter(p=>p.endsWith("/data") || p==="/api/nodes/peer-a/proxy/repos")).toEqual([]);
  phase=3;await retry.click();await title("/other · Data · Peer A · Cyberdeck");
  await page.getByTestId("data-table").getByText("cache",{exact:true}).first().waitFor();
  expect(page.url()).toBe(shared);expect(await page.evaluate(()=>history.length)).toBe(length);
},45000);

test("Data distinguishes a denied peer, malformed results, and a locked recipient at the same link", async () => {
  let denied=true,localLocked=false;
  await page.route("**/api/nodes/peer-a/proxy/data",route=>route.fulfill(denied ? {status:401,json:{error:"Rejected"}} : {json:{dirs:[null]}}));
  await page.route("**/api/status",route=>localLocked ? route.fulfill({status:401,json:{error:"Locked"}}) : route.continue());
  await go("data?node=peer-a&root=%2Fother");await title("Access denied · Data · Peer A · Cyberdeck");
  const shared=page.url(),length=await page.evaluate(()=>history.length);
  denied=false;await page.getByRole("button",{name:"Retry",exact:true}).click();
  await title("Data unavailable · Peer A · Cyberdeck");
  denied=true;localLocked=true;await page.getByRole("button",{name:"Retry",exact:true}).click();await title("Locked · Cyberdeck");
  expect(page.url()).toBe(shared);expect(await page.evaluate(()=>history.length)).toBe(length);
},45000);

test("Data ignores an older denied location read after switching machines",async()=>{
  let begin!:()=>void,release!:()=>void;
  const started=new Promise<void>(resolve=>{begin=resolve;});
  await page.route("**/api/nodes/peer-a/proxy/data",async route=>{
    begin();await new Promise<void>(resolve=>{release=resolve;});
    await route.fulfill({status:401,json:{error:"Expired"}}).catch(()=>{});
  });
  await go("data?node=peer-a&root=%2Fother");await started;
  await page.getByTestId("data-node").selectOption("peer-b");await title("/other · Data · Peer B · Cyberdeck");
  const shared=page.url();release();await settle();
  expect(page.url()).toBe(shared);expect(await page.title()).toBe("/other · Data · Peer B · Cyberdeck");
},45000);

test("primary navigation exposes native links on desktop and mobile, including opening a new tab",async()=>{
  await go("controls");await title("Controls · Cyberdeck");
  const source=page.url(),length=await page.evaluate(()=>history.length);
  const projects=page.getByTestId("nav-projects");
  expect(await projects.getAttribute("href")).toBe("#/projects");
  expect(await page.getByTestId("nav-controls").getAttribute("aria-current")).toBe("page");
  const opened=page.context().waitForEvent("page");
  await projects.click({modifiers:["ControlOrMeta"]});const tab=await opened;
  try {await tab.getByTestId("nav-projects").waitFor();expect(new URL(tab.url()).hash.startsWith("#/projects")).toBe(true);} finally {await tab.close();}
  expect(page.url()).toBe(source);expect(await page.evaluate(()=>history.length)).toBe(length);
  await page.setViewportSize({width:390,height:820});
  const data=page.getByTestId("mnav-data");expect(await data.getAttribute("href")).toBe("#/data");
  await data.click();await title("Data · Cyberdeck");
  expect(await data.getAttribute("aria-current")).toBe("page");
  await page.goBack();await title("Controls · Cyberdeck");expect(page.url()).toBe(source);
},45000);

test("cmux waits for a named node and canonicalizes its default to a stable surface without an extra history entry", async () => {
  const uuid = "74ee4efb-192f-4656-8a74-e7592b9a02d4";
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/nodes/peer-a/proxy/cmux/tree", async route => {
    await wait;
    await route.fulfill({ json:{available:true, running:true, tree:[{kind:"surface", ref:"surface:2", uuid, title:"Owned shell", active:true, children:[]}]} });
  });
  await go("cmux?node=peer-a&noise=discard");
  await page.getByTestId("cmux-host-Test").waitFor();
  expect(await param("surface")).toBeNull();
  const length = await page.evaluate(() => history.length);
  release();
  await title("Owned shell · cmux · Peer A · Cyberdeck");
  expect(await param("node")).toBe("peer-a");
  expect(await param("surface")).toBe(uuid);
  expect(await page.evaluate(() => history.length)).toBe(length);
  expect(await param("noise")).toBeNull();
  await page.reload(); await title("Owned shell · cmux · Peer A · Cyberdeck");
  expect(await page.getByTestId("cmux-host-Peer A").getByRole("link").getAttribute("href")).toContain(uuid);
});

test("cmux workspace form and target survive reload, new tabs and history while drafts stay private to their machine", async () => {
  await go("cmux?node=peer-a&surface=s1"); await title("First shell · cmux · Peer A · Cyberdeck");
  await page.getByRole("button",{name:"New workspace"}).click();
  await title("New workspace on Peer A · cmux · Cyberdeck");
  await page.getByPlaceholder("name",{exact:true}).fill("untitled draft");
  await page.getByTestId("cmux-new-node").selectOption("peer-b");
  await title("New workspace on Peer B · cmux · Cyberdeck");
  expect(await page.getByPlaceholder("name",{exact:true}).inputValue()).toBe("");
  const address = page.url();
  const tab = await browser.newPage();
  try {
    await tab.goto(address); await tab.waitForFunction(() => document.title === "New workspace on Peer B · cmux · Cyberdeck");
    expect(await tab.getByTestId("cmux-new-node").inputValue()).toBe("peer-b");
  } finally { await tab.close(); }
  await page.goBack(); await title("New workspace on Peer A · cmux · Cyberdeck");
  expect(await page.getByPlaceholder("name",{exact:true}).inputValue()).toBe("untitled draft");
  expect(page.url()).not.toContain("draft");
  await page.goForward(); await page.reload(); await title("New workspace on Peer B · cmux · Cyberdeck");
  await page.getByRole("button",{name:"Cancel"}).click(); await title("First shell · cmux · Peer A · Cyberdeck");
  await page.goBack(); await title("New workspace on Peer B · cmux · Cyberdeck");
  expect(mutations.filter(p => p.includes("/cmux/"))).toEqual([]);
});

for (const [failure, expected] of [["denied","Access denied"],["invalid","Workspace tree unavailable"],["unknown","Machine not found"],["offline","Machine offline"]] as const) {
  test(`cmux ${failure} target keeps its link and cannot redirect creation to another running machine`, async () => {
    const target = failure === "unknown" ? "unpaired" : "peer-a";
    let failed = true;
    if (failure === "denied" || failure === "invalid") await page.route("**/api/nodes/peer-a/proxy/cmux/tree", route =>
      failed ? route.fulfill(failure === "denied" ? {status:403,json:{error:"Denied"}} : {json:{available:true,running:true,tree:[null]}}) : route.continue());
    if (failure === "offline") await page.route("**/api/fleet/nodes", route => route.fulfill({json:{self:{nodeId:"local",name:"Test"},nodes:[{id:"peer-a",name:"Peer A",online:false}]}}));
    await go("cmux?panel=new&target="+target); await title(expected+" · cmux · Cyberdeck");
    expect(await page.getByTestId("cmux-new-node").inputValue()).toBe(target);
    expect(await page.getByRole("button",{name:"Create",exact:true}).isDisabled()).toBe(true);
    const url = page.url(), historySize = await page.evaluate(() => history.length);
    if (failure === "denied" || failure === "invalid") {
      failed = false; await page.getByRole("button",{name:"Retry"}).click();
      await title("New workspace on Peer A · cmux · Cyberdeck");
      expect(await page.getByRole("button",{name:"Create",exact:true}).isEnabled()).toBe(true);
    } else await page.reload();
    expect(page.url()).toBe(url); expect(await page.evaluate(() => history.length)).toBe(historySize);
    expect(mutations.filter(p => p.includes("/cmux/"))).toEqual([]);
  });
}

test("cmux surface drafts and denied screens belong to the selected terminal through Back and Forward", async () => {
  await page.route("**/api/nodes/peer-a/proxy/cmux/screen?*", route => route.fulfill({status:403,json:{error:"Denied"}}));
  await go("cmux?surface=s1"); await title("First shell · cmux · Cyberdeck");
  await page.getByTestId("cmux-input").fill("unsent private text");
  await page.getByTestId("cmux-host-Peer A").getByTestId("cmux-surface").filter({hasText:"First shell"}).click();
  await title("Screen access denied · cmux · Cyberdeck");
  expect(await page.getByTestId("cmux-input").inputValue()).toBe("");
  expect(await page.getByTestId("cmux-screen").innerText()).not.toContain("screen s1");
  await page.goBack(); await title("First shell · cmux · Cyberdeck");
  expect(await page.getByTestId("cmux-input").inputValue()).toBe("unsent private text");
  await page.goForward(); await title("Screen access denied · cmux · Cyberdeck");
  expect(mutations.filter(p => p.includes("/cmux/"))).toEqual([]);
});

test("Cloud archive pages, queries and named conversations restore without starting a browser profile", async () => {
  const count = browserConnections.length;
  const rows = Array.from({length:302},(_,i) => ({
    id:"arch-"+String(i).padStart(3,"0"),title:"Archived "+i,updated:"2026-12-01",tool:"chatgpt",messages:1,url:"https://chatgpt.com/"
  }));
  const routed = async (target:Page) => target.route("**/api/cloud/chatgpt/conversations?*", route =>
    route.fulfill({json:new URL(route.request().url()).searchParams.get("q") === "none" ? [] : rows}));
  await routed(page);
  await go("cloud?q=Archived");await title("Search: Archived · Cloud · Cyberdeck");
  await page.getByRole("link",{name:"Next page"}).click();
  await title("Search: Archived · Page 2 · Cloud · Cyberdeck");
  await page.getByRole("link",{name:/Archived 301/}).waitFor();
  expect(await page.getByRole("link",{name:/Archived 299/}).count()).toBe(0);
  const shared = page.url(), tab = await browser.newPage();
  try {
    await routed(tab); await tab.goto(shared);
    await tab.getByRole("link",{name:/Archived 300/}).waitFor();
    expect(await tab.title()).toBe("Search: Archived · Page 2 · Cloud · Cyberdeck");
  } finally { await tab.close(); }
  await page.reload();await title("Search: Archived · Page 2 · Cloud · Cyberdeck");
  await page.getByRole("link",{name:/Archived 301/}).click();await page.getByText("Body for arch-301",{exact:true}).waitFor();
  await page.goBack();await title("Search: Archived · Page 2 · Cloud · Cyberdeck");
  await page.getByPlaceholder("search titles").fill("none");await title("Search: none · Cloud · Cyberdeck");
  await page.getByText("No matching conversations.").waitFor();expect(await param("page")).toBeNull();
  await page.goBack();await title("Search: Archived · Page 2 · Cloud · Cyberdeck");
  await go("cloud?page=4");await title("Archive page not found · Cloud · Cyberdeck");
  expect(await param("page")).toBe("4");expect(browserConnections.length).toBe(count);
});

for (const resource of ["conversation","profiles","archive"] as const) {
  test(`Cloud peer ${resource} denial stays on its URL and retries against the selected machine`, async () => {
    const path = resource === "conversation" ? "/cloud/chatgpt/conversations/conversation-b" : resource === "profiles" ? "/browser/profiles" : "/cloud/chatgpt/conversations?*";
    let failed = true, reads = 0;
    await page.route("**/api/nodes/peer-a/proxy"+path, route => {
      reads++;
      return failed ? route.fulfill({status:401,json:{error:"Peer denied"}}) : route.continue();
    });
    const suffix = resource === "conversation" ? "&conversation=conversation-b" : resource === "archive" ? "&q=needle" : "";
    await go("cloud?node=peer-a"+suffix);
    const label = resource === "conversation" ? "Conversation" : resource === "profiles" ? "Browser" : "Archive";
    await title(label+" access denied · Cloud · Cyberdeck");
    const address = page.url(), size = await page.evaluate(() => history.length);
    failed = false;
    await page.getByRole("button",{name:"Retry "+(resource === "profiles" ? "browser" : resource),exact:true}).click();
    await title((resource === "conversation" ? "Conversation B" : resource === "archive" ? "Search: needle" : "Peer A")+" · Cloud · Cyberdeck");
    expect(page.url()).toBe(address);expect(await page.evaluate(() => history.length)).toBe(size);
    expect(reads).toBeGreaterThan(1);
  });
}

test("Cloud preserves unknown and offline node links and never reads a conversation under an unknown provider", async () => {
  const seen = requests.length;
  await go("cloud?node=gone&conversation=private");await title("Machine not found · Cloud · Cyberdeck");
  await page.route("**/api/fleet/nodes", route => route.fulfill({json:{self:{nodeId:"local",name:"Test"},nodes:[{id:"peer-a",name:"Peer A",online:false}]}}));
  await go("cloud?node=peer-a&conversation=private");await title("Machine offline · Cloud · Cyberdeck");
  await go("cloud?provider=missing&conversation=private");await title("Archive provider not found · Cloud · Cyberdeck");
  expect(requests.slice(seen).some(p => p.endsWith("/conversations/private"))).toBe(false);
  expect(mutations.filter(p => p.includes("/cloud/"))).toEqual([]);
});

test("Decisions item links restore expanded cards, private drafts stay out of shared links", async () => {
  const before = mutations.length;
  await go("decisions");
  await title("Decisions · Cyberdeck");
  const alpha = page.getByTestId("decision-alpha"), beta = page.getByTestId("decision-beta");
  const length = await page.evaluate(() => history.length);
  await alpha.getByRole("link", {name: "More"}).click();
  await title("Decision alpha · Decisions · Cyberdeck");
  const single = page.url();
  expect(await hash()).toBe("#/decisions?item=alpha");
  await alpha.getByTestId("decision-response").fill("fixture draft");
  await beta.getByRole("link", {name: "More"}).click();
  await title("2 selected · Decisions · Cyberdeck");
  expect(await hash()).toBe("#/decisions?item=alpha&item=beta");
  const shared = page.url();
  const fresh = await browser.newPage();
  try {
    await fresh.goto(shared);
    await fresh.waitForFunction(() => document.title === "2 selected · Decisions · Cyberdeck");
    expect(await fresh.getByRole("link", {name:"Less", exact:true}).count()).toBe(2);
    expect(await fresh.getByTestId("decision-alpha").getByTestId("decision-response").inputValue()).toBe("");
  } finally { await fresh.close(); }
  await page.goBack(); await title("Decision alpha · Decisions · Cyberdeck");
  expect(page.url()).toBe(single);
  expect(await alpha.getByTestId("decision-response").inputValue()).toBe("fixture draft");
  await page.goForward(); await title("2 selected · Decisions · Cyberdeck");
  await page.reload(); await title("2 selected · Decisions · Cyberdeck");
  expect(await page.evaluate(() => history.length)).toBe(length + 2);
  await beta.getByRole("link", {name:"Decision beta"}).click();
  await title("Decision beta · Decisions · Cyberdeck");
  expect(await hash()).toBe("#/decisions?item=beta");
  expect(mutations.length).toBe(before);
});

test("Decisions Add and duplicate parameters restore canonical history without submitting", async () => {
  const before = mutations.length;
  await go("decisions?item=beta&item=alpha&item=beta&item=&panel=unused&node=unused");
  await title("2 selected · Decisions · Cyberdeck");
  expect(await hash()).toBe("#/decisions?item=alpha&item=beta");
  const length = await page.evaluate(() => history.length);
  await page.getByTestId("decisions-add-toggle").click();
  await title("Add decision · 2 selected · Decisions · Cyberdeck");
  await page.getByTestId("decisions-add-title").fill("unsubmitted fixture");
  expect(await hash()).toBe("#/decisions?item=alpha&item=beta&panel=add");
  await page.goBack(); await title("2 selected · Decisions · Cyberdeck");
  expect(await page.getByTestId("decisions-add").count()).toBe(0);
  await page.goForward(); await title("Add decision · 2 selected · Decisions · Cyberdeck");
  await page.reload(); await page.getByTestId("decisions-add").waitFor();
  expect(await page.getByTestId("decisions-add-title").inputValue()).toBe("");
  expect(await page.evaluate(() => history.length)).toBe(length + 1);
  await page.getByTestId("nav-controls").click(); await title("Controls · Cyberdeck");
  expect(mutations.length).toBe(before);
});

test("Decisions missing items, partial PR reads, invalid responses and retry keep the selected link", async () => {
  let payload: unknown = {items: [], errors: {prs: "fixture offline"}};
  await page.route("**/api/decisions", route => route.fulfill({ json: payload }));
  await go("decisions?item=pr-fixture");
  await title("Review unavailable · Decisions · Cyberdeck");
  const shared = page.url(), length = await page.evaluate(() => history.length);
  payload = {items: [], errors: {}};
  await page.getByRole("button", {name:"Retry"}).click();
  await title("Decision not found · Decisions · Cyberdeck");
  payload = {items: {}};
  await page.getByRole("button", {name:"Retry"}).click();
  await title("Queue unavailable · Decisions · Cyberdeck");
  await page.getByRole("alert").filter({hasText:"Invalid queue response"}).waitFor();
  payload = {items: [{...decisionItems[0], id: "pr-fixture"}], errors:{}};
  await page.getByRole("button", {name:"Retry"}).click();
  await title("Decision alpha · Decisions · Cyberdeck");
  expect(page.url()).toBe(shared);
  expect(await page.evaluate(() => history.length)).toBe(length);
});

test("Decisions late reads cannot rename another view or lock it after leaving", async () => {
  let resolve!: () => void;
  const gate = new Promise<void>(r => { resolve = r; });
  let started!: () => void;
  const requested = new Promise<void>(r => { started = r; });
  await page.route("**/api/decisions", async route => {
    started(); await gate;
    await route.fulfill({status:401, json:{error:"Signed out"}}).catch(() => {});
  });
  try {
    await go("decisions?item=alpha");
    await requested;
    await title("Loading decision · Decisions · Cyberdeck");
    await page.getByTestId("nav-controls").click(); await title("Controls · Cyberdeck");
    resolve(); await settle();
    expect(await page.title()).toBe("Controls · Cyberdeck");
    await page.goBack();
    await title("Locked · Cyberdeck");
    expect(await hash()).toBe("#/decisions?item=alpha");
    expect(await page.getByTestId("decision-alpha").count()).toBe(0);
  } finally { resolve(); }
});

test("Data directory pages restore rows, filters and stable ties across new tabs and history", async () => {
  const dirs = Array.from({ length: 205 }, (_, i) => {
    const name = "Directory " + String(i + 1).padStart(3, "0");
    return { name, root: "/large", path: "/large/" + name, size_bytes: 4096, cache_bytes: 0, mtime: 1, kind: "data" };
  });
  const serveDirectories = (tab: Page) => tab.route("**/api/nodes/peer-a/proxy/data", route => route.fulfill({ json: { dirs: [...dirs].reverse() } }));
  await serveDirectories(page);
  await go("data?node=peer-a&root=%2Flarge&q=repo");
  const table = page.getByTestId("data-table");
  await table.getByText("Directory 001", { exact: true }).waitFor({ timeout: 5000 });
  const first = page.url(), length = await page.evaluate(() => history.length);
  const next = page.getByRole("link", { name: "Next page" });
  await next.click();
  await title("Page 2 · repo · /large · Data · Peer A · Cyberdeck");
  await table.getByText("Directory 101", { exact: true }).waitFor();
  expect(await table.locator("tbody tr").count()).toBe(100);
  await next.click();
  const last = page.url();
  await title("Page 3 · repo · /large · Data · Peer A · Cyberdeck");
  await table.getByText("Directory 205", { exact: true }).waitFor();
  expect(await table.locator("tbody tr").count()).toBe(5);
  expect(await page.evaluate(() => history.length)).toBe(length + 2);
  await page.reload();
  await table.getByText("Directory 201", { exact: true }).waitFor();
  const fresh = await browser.newPage();
  await serveDirectories(fresh);
  try {
    await fresh.goto(last);
    await fresh.getByTestId("data-table").getByText("Directory 205", { exact: true }).waitFor();
    expect(await fresh.getByTestId("repo-filter").inputValue()).toBe("repo");
  } finally { await fresh.close(); }
  await page.goBack();
  await table.getByText("Directory 101", { exact: true }).waitFor();
  await page.goBack();
  expect(page.url()).toBe(first);
  await page.goForward();
  await page.getByRole("button", { name: "all", exact: true }).click();
  expect(new URL(page.url()).hash).toBe("#/data?node=peer-a&q=repo");
  await page.goBack();
  await page.getByTestId("data-node").selectOption("peer-b");
  expect(new URL(page.url()).hash).toBe("#/data?node=peer-b&q=repo&root=%2Flarge");
});

test("Data directory page errors keep the requested URL through retry and recovery", async () => {
  let denied = true;
  await page.route("**/api/nodes/peer-a/proxy/data", route => denied
    ? route.fulfill({ status: 403, json: { error: "Denied" } }) : route.fulfill({ json: { dirs: [] } }));
  await go("data?node=peer-a&page=3&page=2&extra=remove");
  await title("Access denied · Data · Peer A · Cyberdeck");
  expect(new URL(page.url()).hash).toBe("#/data?node=peer-a&page=3");
  const length = await page.evaluate(() => history.length);
  denied = false;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await title("Page 3 not found · Data · Peer A · Cyberdeck");
  expect(await page.evaluate(() => history.length)).toBe(length);
  await page.getByRole("link", { name: "First page" }).click();
  await title("Data · Peer A · Cyberdeck");
  await page.goBack();
  await title("Page 3 not found · Data · Peer A · Cyberdeck");
  await go("data?node=peer-a&page=9007199254740992");
  await title("Data · Peer A · Cyberdeck");
  expect(new URL(page.url()).hash).toBe("#/data?node=peer-a");
});

test("Editor Find restores a selected match, options and machine from a fresh link", async () => {
  const params = new URLSearchParams({ path: "/manual.txt", node: "peer-a", panel: "find", q: "manual", match: "0010", case: "1", regex: "1", word: "1", replace: "private draft" });
  await go("edit?" + params);
  const find = page.getByRole("textbox", { name: "Find", exact: true });
  await find.waitFor({ timeout: 5000 });
  await title("Find “manual” · /manual.txt · Editor · Peer A · Cyberdeck");
  expect(await find.inputValue()).toBe("manual");
  expect(await page.locator(".cm-searchMatch-selected").textContent()).toBe("manual");
  for (const name of ["case", "re", "word"]) expect(await page.locator('.cm-search input[name="' + name + '"]').isChecked()).toBe(true);
  const link = page.url();
  expect(link).toContain("match=10");
  expect(link).not.toContain("private");
  await page.reload();
  await page.locator(".cm-searchMatch-selected").waitFor();
  expect(page.url()).toBe(link);
  const fresh = await browser.newPage();
  try {
    await fresh.goto(link);
    await fresh.locator(".cm-searchMatch-selected").waitFor();
    expect(await fresh.locator("input[name=replace]").inputValue()).toBe("");
  } finally { await fresh.close(); }
});

test("Editor Find coalesces typing and restores match history without editing or reopening the file", async () => {
  await page.route("**/api/fs/text?*", route => route.fulfill({ json: { content: "pear pear pear", size: 14 } }));
  await go("edit?path=%2Fguide.txt&node=self&q=unused");
  const editor = page.locator(".cm-content:visible");
  await editor.getByText("pear pear pear").waitFor();
  expect(new URL(page.url()).hash).toBe("#/edit?path=%2Fguide.txt");
  await editor.fill("pear pear pear draft");
  await editor.press("Home");
  await editor.press("ControlOrMeta+f");
  const find = page.getByRole("textbox", { name: "Find", exact: true });
  await find.waitFor();
  const base = await page.evaluate(() => history.length);
  await find.pressSequentially("pear");
  await title("Find “pear” · /guide.txt · Editor · Cyberdeck");
  expect(await page.evaluate(() => history.length)).toBe(base + 1);
  await find.press("Enter");
  await page.waitForFunction(() => new URLSearchParams(location.hash.split("?")[1]).get("match") === "0");
  await find.press("Enter");
  await page.waitForFunction(() => new URLSearchParams(location.hash.split("?")[1]).get("match") === "5");
  await page.goBack();
  await page.waitForFunction(() => new URLSearchParams(location.hash.split("?")[1]).get("match") === "0");
  await page.goBack();
  await page.waitForFunction(() => !new URLSearchParams(location.hash.split("?")[1]).has("match") && !document.querySelector(".cm-searchMatch-selected"));
  await page.goForward();
  await page.goForward();
  const replace = page.locator("input[name=replace]");
  await replace.pressSequentially("private replacement");
  const address = page.url(), count = await page.evaluate(() => history.length);
  expect(address).not.toContain("replacement");
  await page.locator(".cm-search button[name=close]").click();
  await title("/guide.txt · Editor · Cyberdeck");
  await page.goBack();
  await find.waitFor();
  expect(page.url()).toBe(address);
  expect(await replace.inputValue()).toBe("private replacement");
  expect(await editor.textContent()).toBe("pear pear pear draft");
  expect(await page.getByTestId("save-btn").isEnabled()).toBe(true);
  expect(await page.evaluate(() => history.length)).toBe(count + 1);
});

test("Editor Find keeps missing matches and delayed reads bound to their requested document", async () => {
  await go("edit?node=peer-a&path=%2Fslow.txt&panel=find&q=slow&match=10");
  while (!deferred.has("editor")) await page.waitForTimeout(10);
  await page.evaluate(() => { location.hash = "#/edit?path=%2Fother.txt&panel=find&q=absent&match=21"; });
  await title("Search match not found · /other.txt · Editor · Cyberdeck");
  const destination = page.url();
  deferred.get("editor")!(); deferred.delete("editor");
  await page.locator('[aria-hidden=true] .cm-content').getByText("Text for /slow.txt").waitFor({ state: "attached" });
  expect(page.url()).toBe(destination);
  expect(await page.getByRole("status").filter({ hasText: "Search match not found" }).isVisible()).toBe(true);
  await page.goBack();
  await title("Find “slow” · /slow.txt · Editor · Peer A · Cyberdeck");
  expect(await page.locator(".cm-searchMatch-selected:visible").textContent()).toBe("slow");
  await page.evaluate(() => { location.hash = "#/edit?path=%2Fother.txt&panel=find&q=%5B&regex=1"; });
  await title("Invalid search expression · /other.txt · Editor · Cyberdeck");
});

test("Editor Find on a denied peer preserves the serving session and locks on a local denial", async () => {
  let localDenied = false;
  await page.route("**/api/nodes/peer-a/proxy/fs/text?*", route => route.fulfill({ status: 401, json: { error: "Denied" } }));
  await page.route("**/api/status", route => localDenied ? route.fulfill({ status: 401, json: { error: "Locked" } }) : route.continue());
  await go("edit?node=peer-a&path=%2Fnotes.txt&panel=find&q=guide");
  await title("/notes.txt unavailable · Editor · Peer A · Cyberdeck");
  const address = page.url(), length = await page.evaluate(() => history.length);
  await page.getByRole("alert").getByText(/selected machine denied/).waitFor();
  localDenied = true;
  await page.getByRole("button", { name: "Retry preview" }).click();
  await title("Locked · Cyberdeck");
  expect(await page.locator(".cm-editor").count()).toBe(0);
  expect(page.url()).toBe(address);
  expect(await page.evaluate(() => history.length)).toBe(length);
});

test("Editor Find and Data page controls are visible at phone and desktop widths", async () => {
  const dirs = Array.from({ length: 101 }, (_, i) => ({
    name: "Item " + i, path: "/docs/" + i, root: "/docs", kind: "data", size_bytes: 101 - i, cache_bytes: 0, mtime: 1,
  }));
  await page.route("**/api/data", route => route.fulfill({ json: { dirs } }));
  for (const width of [390, 1280]) for (const colorScheme of ["light", "dark"] as const) {
    await page.setViewportSize({ width, height: 800 }); await page.emulateMedia({ colorScheme });
    for (const state of ["find", "missing-match", "directory-page", "missing-page"]) {
      if (state === "find") {
        await go("edit?path=%2Fguide.txt"); await page.getByRole("link", { name: "Find", exact: true }).click();
        await page.getByRole("textbox", { name: "Find", exact: true }).waitFor();
      } else if (state === "missing-match") {
        await go("edit?path=%2Fguide.txt&panel=find&q=absent&match=100");
        await title("Search match not found · /guide.txt · Editor · Cyberdeck");
      } else {
        await go("data?node=self&page=" + (state === "directory-page" ? 2 : 3));
        const control = page.getByRole("link", { name: state === "directory-page" ? "Previous page" : "First page" });
        await control.scrollIntoViewIfNeeded();
        expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const shots = process.env.CYBERDECK_NAV_SHOTS;
      if (shots) await page.screenshot({ path: join(shots, state + "-" + width + "-" + colorScheme + ".png"), animations: "disabled" });
    }
  }
});

test("Files permissions restore the selected entry and node without applying a draft", async () => {
  await go("files?path=/tree-fixture&node=peer-a&selected=report+%231.txt");
  const row=page.getByTestId("row-report #1.txt");await row.click({button:"right"});
  await page.getByText("Permissions…",{exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"Permissions — report #1.txt"});
  await dialog.waitFor();await title("report #1.txt · Permissions · /tree-fixture · Files · Peer A · Cyberdeck");
  const saved=page.url(),length=await page.evaluate(()=>history.length);
  expect(await param("permissions")).toBe("report #1.txt");
  await dialog.getByLabel("Others write").check();expect(page.url()).toBe(saved);
  const tab=await browser.newPage();
  try {
    await tab.goto(saved);const check=tab.getByRole("dialog").getByLabel("Others write");await check.waitFor();
    expect(await check.isChecked()).toBe(false);expect(await tab.title()).toContain("Peer A");
  } finally {await tab.close();}
  await page.reload();await dialog.waitFor();expect(await dialog.getByLabel("Others write").isChecked()).toBe(false);
  await page.goBack();await title("report #1.txt · /tree-fixture · Files · Peer A · Cyberdeck");
  await page.goForward();await dialog.waitFor();expect(page.url()).toBe(saved);
  expect(await page.evaluate(()=>history.length)).toBe(length);
  await dialog.getByLabel("Owner read").focus();await page.keyboard.press("Escape");
  expect(await param("permissions")).toBeNull();expect(await param("selected")).toBe("report #1.txt");
  expect(mutations).toEqual([]);
});

test("Files creation forms restore the directory and keep proposed names private", async () => {
  await go("files?path=/tree-fixture&node=peer-b&sort=size");
  await page.getByTestId("row-a+b.md").waitFor();
  for(const [kind,id,initial] of [["folder","new-folder","untitled folder"],["file","new-file","untitled.txt"]]){
    await page.getByTestId(id).click();const name="New "+kind;
    const dialog=page.getByRole("dialog",{name});await dialog.waitFor();
    await title(name+" · /tree-fixture · Files · Peer B · Cyberdeck");
    expect(await param("create")).toBe(kind);const shared=page.url();
    await dialog.getByLabel("Name").fill("private unsaved name");expect(page.url()).toBe(shared);
    await page.reload();await dialog.waitFor();expect(await dialog.getByLabel("Name").inputValue()).toBe(initial);
    await dialog.getByRole("button",{name:"Cancel"}).click();await title("/tree-fixture · Files · Peer B · Cyberdeck");
    await page.goBack();await dialog.waitFor();expect(page.url()).toBe(shared);
    await page.goForward();await title("/tree-fixture · Files · Peer B · Cyberdeck");
  }
  expect(await param("sort")).toBe("size");expect(mutations).toEqual([]);
});

test("Files dialog links canonicalize conflicts and keep missing or filtered permission targets read only",async()=>{
  await go("files?path=/tree-fixture&permissions=absent&permissions=Other&create=file");
  await title("File unavailable · Permissions · /tree-fixture · Files · Cyberdeck");
  expect(await param("permissions")).toBe("absent");expect(await param("create")).toBeNull();
  expect(await page.getByRole("dialog").getByRole("button",{name:"Apply"}).count()).toBe(0);
  await page.getByRole("button",{name:"Close",exact:true}).click();await page.goBack();
  await page.getByRole("dialog",{name:"File unavailable"}).waitFor();
  await go("files?path=/tree-fixture&q=report&permissions=Other");
  await page.getByRole("dialog",{name:"File unavailable"}).waitFor();
  await go("files?path=/tree-fixture&info=Other&permissions=Other&create=folder");
  await title("Other · File info · Cyberdeck");expect(await param("permissions")).toBeNull();expect(await param("create")).toBeNull();
  await go("files?path=/tree-fixture&permissions=..%2Felsewhere&create=bad");
  await title("/tree-fixture · Files · Cyberdeck");expect(await param("permissions")).toBeNull();expect(await param("create")).toBeNull();
  expect(mutations).toEqual([]);
});

test("Files form links wait for authorization, retry in place and ignore a previous directory",async()=>{
  const pattern="**/api/nodes/peer-b/proxy/fs/list?**";let deny=true;
  await page.route(pattern,r=>deny?r.fulfill({status:403,json:{error:"Denied"}}):r.continue());
  await go("files?node=peer-b&path=/tree-fixture&create=file");
  await title("Access denied · /tree-fixture · Files · Peer B · Cyberdeck");
  const saved=page.url();expect(await page.getByRole("dialog").count()).toBe(0);
  deny=false;await page.getByRole("button",{name:"Retry listing"}).click();await page.getByRole("dialog",{name:"New file"}).waitFor();
  expect(page.url()).toBe(saved);
  await go("files?path=/slow&permissions=alpha.txt");while(!deferred.has("files")) await new Promise(resolve=>setTimeout(resolve,10));
  await page.evaluate(()=>location.hash="#/files?path=/tree-fixture&create=folder");await page.getByRole("dialog",{name:"New folder"}).waitFor();
  deferred.get("files")?.();deferred.delete("files");await settle();await title("New folder · /tree-fixture · Files · Cyberdeck");
  await page.route("**/api/fs/list?**",r=>r.fulfill({status:401,json:{error:"Expired"}}));await page.reload();
  await title("Locked · Cyberdeck");expect(await param("create")).toBe("folder");expect(mutations).toEqual([]);
});

const unassignedRepos = Array.from({length: 303}, (_, index) => {
  const name = "fixture-" + String(index + 1).padStart(3, "0");
  return {path: "/home/test/Code/" + name, name, last_commit_at: 7, risk: "safe"};
}).reverse();

test("Projects repository pages restore stable rows, node links and filters across tabs and history", async () => {
  const beforeWrites = mutations.length;
  await page.route("**/api/**/proxy/repos", route => route.fulfill({ json: route.request().url().includes("/peer-b/") ? unassignedRepos : [] }));
  await go("projects?p=_repos&page=01&q=fixture");
  await title("fixture · Unassigned repos · Projects · Cyberdeck");
  expect(await param("page")).toBeNull();
  const next = page.getByRole("link", {name: "Next page"});
  await next.waitFor();
  expect(await page.getByTestId("unassigned-row").count()).toBe(300);
  const length = await page.evaluate(() => history.length);
  await next.click();
  await title("Page 2 · fixture · Unassigned repos · Projects · Cyberdeck");
  const shared = page.url();
  const file = page.getByRole("link", {name: "fixture-301"});
  expect(await file.getAttribute("href")).toBe("#/files?node=peer-b&path=%2Fhome%2Ftest%2FCode%2Ffixture-301");
  expect(await page.getByTestId("unassigned-row").count()).toBe(3);
  expect(await page.evaluate(() => history.length)).toBe(length + 1);
  await page.reload(); await file.waitFor();
  const tab = await browser.newPage();
  try {
    await tab.route("**/api/nodes/peer-b/proxy/repos", route => route.fulfill({ json: unassignedRepos }));
    await tab.goto(shared);
    await tab.getByRole("link", {name:"fixture-303"}).waitFor();
    expect(await tab.getByTestId("unassigned-row").count()).toBe(3);
  } finally { await tab.close(); }
  await file.click(); await page.getByTestId("files-table").waitFor();
  expect(await param("node")).toBe("peer-b");
  await page.goBack(); await file.waitFor();
  await page.getByTestId("unassigned-filter").fill("fixture-007");
  await title("fixture-007 · Unassigned repos · Projects · Cyberdeck");
  expect(await param("page")).toBeNull();
  await page.goBack(); await file.waitFor(); expect(page.url()).toBe(shared);
  await page.goBack(); await next.waitFor(); await page.goForward(); await file.waitFor();
  expect(mutations.slice(beforeWrites)).toEqual([]);
});

test("Projects repository pages distinguish missing results from an interrupted machine and retry in place", async () => {
  let denied = true;
  await page.route("**/api/nodes/peer-b/proxy/repos", route => denied ? route.fulfill({status:403, json:{error:"Archive denied"}}) : route.fulfill({json:unassignedRepos}));
  await go("projects?p=_repos&page=0002&page=3");
  const where = "#/projects?p=_repos&page=2";
  await title("Page unavailable · Unassigned repos · Projects · Cyberdeck");
  expect(new URL(page.url()).hash).toBe(where);
  await page.getByText("This page is outside the results from the machines that answered.").waitFor();
  const length = await page.evaluate(() => history.length);
  denied = false;
  await page.getByRole("button", {name:"Retry repositories"}).click();
  await page.getByRole("link", {name:"fixture-301"}).waitFor();
  await title("Page 2 · Unassigned repos · Projects · Cyberdeck");
  expect(await page.evaluate(() => history.length)).toBe(length);
  await go("projects?p=_repos&page=4");
  await title("Page not found · Unassigned repos · Projects · Cyberdeck");
  await page.getByRole("link", {name:"First page"}).click();
  await page.getByRole("link", {name:"Next page"}).waitFor();
  expect(await param("page")).toBeNull();
  await go("projects?p=alpha&q=ghost&page=2");
  await title("Alpha project · Projects · Cyberdeck");
  expect(new URL(page.url()).hash).toBe("#/projects?p=alpha");
});

test("Projects repository pages fit desktop and phone widths", async () => {
  await page.route("**/api/nodes/peer-b/proxy/repos", route => route.fulfill({json:unassignedRepos}));
  const shots = process.env.CYBERDECK_NAV_SHOTS;
  for (const width of [390,1280]) for (const colorScheme of ["light","dark"] as const) {
    await page.setViewportSize({width,height:800}); await page.emulateMedia({colorScheme});
    for (const [number, label] of [[2,"Page 2"],[5,"Page not found"]] as const) {
      await go("projects?p=_repos&page=" + number);
      await title(label + " · Unassigned repos · Projects · Cyberdeck");
      const nav = page.getByRole("navigation", {name:"Repository pages"});
      await nav.scrollIntoViewIfNeeded();
      expect(await nav.evaluate(el => el.getBoundingClientRect().right <= innerWidth)).toBe(true);
      if (shots) await page.screenshot({path:join(shots, `projects-${number}-${width}-${colorScheme}.png`), animations:"disabled"});
    }
  }
}, 90000);

test("Agents session pages restore across fresh tabs, reload, search edits and history", async () => {
  const rows = Array.from({length:164}, (_,i) => ({
    host:"Test",tool:"cx",id:"session-" + i,title:"Indexed session " + i,cwd:"/home/test",updated:new Date(2026,0,1,0,0,i).toISOString(),
  }));
  const fakeIndex = (tab: Page) => tab.route("**/api/control/sessions", route => route.fulfill({json:rows}));
  await fakeIndex(page);
  await go("agents?run=run-a&tool=cx&host=Test&page=02&page=30&unknown=1");
  await page.locator('[title="Indexed session 83"]').waitFor();
  await title("Page 2 · Test · cx · run-a · worker.log · Agents · Cyberdeck");
  expect(await param("page")).toBe("2"); expect(await param("unknown")).toBeNull();
  const link=page.url();
  await page.reload(); await page.locator('[title="Indexed session 83"]').waitFor();
  const tab = await browser.newPage();
  try {
    await fakeIndex(tab); await tab.goto(link);
    await tab.locator('[title="Indexed session 83"]').waitFor();
    expect(await tab.getByLabel("Session host").inputValue()).toBe("Test");
  } finally { await tab.close(); }
  const pages=page.getByRole("navigation",{name:"Session pages"});
  await pages.getByRole("link",{name:"Next page"}).click();
  await page.locator('[title="Indexed session 0"]').waitFor();
  expect(await param("page")).toBe("3");
  await page.goBack(); await page.locator('[title="Indexed session 83"]').waitFor();
  await page.getByTestId("session-search").fill("session 161");
  await page.locator('[title="Indexed session 161"]').waitFor();
  expect(await param("page")).toBeNull();
  await page.goBack(); await page.locator('[title="Indexed session 83"]').waitFor();
  expect(page.url()).toBe(link);
  await page.getByRole("checkbox",{name:"follow",exact:true}).uncheck();
  expect(await param("follow")).toBe("0");
  await page.reload(); await page.locator('[title="Indexed session 83"]').waitFor();
  expect(await page.getByRole("checkbox",{name:"follow",exact:true}).isChecked()).toBe(false);
  await go("agents?run=run-a&tool=cx&host=Unknown&page=2");
  await title("Session page not found · Page 2 · Unknown · cx · run-a · worker.log · Agents · Cyberdeck");
  expect(await page.getByLabel("Session host").inputValue()).toBe("Unknown");
  expect(await page.getByRole("link",{name:"First page"}).isVisible()).toBe(true);
}, 60000);

test("Agents partial session indexes keep page links and archived conversations open on the reporting node", async () => {
  let failed = true;
  await page.route("**/api/control/overview", route => route.fulfill({status:404,json:{error:"Deck is on a peer"}}));
  await page.route("**/proxy/cloud/chatgpt/conversations", route => route.fulfill({json:[{host:"Test",tool:"chatgpt",title:"Saved thread",id:"conversation-b",updated:"2026-12-01",cwd:""}]}));
  await page.route("**/proxy/cloud/claude/conversations", route => route.fulfill(failed ? {status:403,json:{error:"Denied"}} : {json:[]}));
  await go("agents?tool=cloud&page=2&run=run-a");
  await page.getByText(/Claude access denied/).waitFor();
  await title("Session page unconfirmed · Page 2 · cloud · run-a · worker.log · Agents · Cyberdeck");
  const link=page.url();
  failed=false;
  await page.getByRole("button",{name:"Retry session indexes"}).click();
  await title("Session page not found · Page 2 · cloud · run-a · worker.log · Agents · Cyberdeck");
  expect(page.url()).toBe(link);
  await page.getByRole("link",{name:"First page"}).click();
  const saved=page.getByRole("link",{name:"Saved thread"});
  expect(await saved.getAttribute("href")).toBe("#/cloud?conversation=conversation-b&node=peer-a");
  await saved.click(); await page.getByText("Body for conversation-b",{exact:true}).waitFor();
  expect(await param("node")).toBe("peer-a");
  await page.goBack(); await saved.waitFor();
  expect(mutations).toEqual([]);
}, 60000);

test("Editor playlist modes share one playing track through URL edits, history and a fresh tab", async () => {
  const serveAudio = (tab:Page) => tab.route("**/api/**fs/read**",route=>route.fulfill({contentType:"audio/wav",body:Buffer.from(silence)}));
  await serveAudio(page);
  await page.route("**/api/**fs/list**", route => route.fulfill({json:{path:"/music",home:"/",parent:"/",entries:[entry("one.wav"),entry("two.wav")]}}));
  await go("edit?node=peer-a&path=%2Fmusic%2Fone.wav&repeat=0&shuffle=off");
  const first = page.locator("audio:visible");
  await first.evaluate(async (audio:HTMLAudioElement) => { audio.dataset.owner="original";await audio.play(); });
  const before=await page.evaluate(()=>history.length);
  await page.getByTitle("Repeat one",{exact:true}).click();
  await page.getByTitle("Shuffle",{exact:true}).click();
  await title("Shuffle · Repeat one · /music/one.wav · Editor · Peer A · Cyberdeck");
  const shared=page.url();
  expect(await first.evaluate((el:HTMLAudioElement)=>[el.dataset.owner,el.paused,el.loop])).toEqual(["original",false,true]);
  expect(await page.evaluate(()=>history.length)).toBe(before+2);
  const fresh=await browser.newPage();
  try {
    await serveAudio(fresh);await fresh.goto(shared);await fresh.locator("audio").waitFor();
    expect(await fresh.getByRole("button",{name:"Shuffle",pressed:true}).count()).toBe(1);
    expect(await fresh.locator("audio").evaluate((el:HTMLAudioElement)=>el.loop)).toBe(true);
    await fresh.reload();await fresh.getByRole("button",{name:"Repeat one",pressed:true}).waitFor();
  } finally { await fresh.close(); }
  await page.goBack();await title("Repeat one · /music/one.wav · Editor · Peer A · Cyberdeck");
  await page.goForward();await title("Shuffle · Repeat one · /music/one.wav · Editor · Peer A · Cyberdeck");
  expect(await first.evaluate((el:HTMLAudioElement)=>[el.dataset.owner,el.paused])).toEqual(["original",false]);
  await page.getByRole("button",{name:"2 two.wav",exact:false}).click();
  await title("Shuffle · Repeat one · /music/two.wav · Editor · Peer A · Cyberdeck");
  expect(await page.locator('audio[data-owner="original"]').evaluate((el:HTMLAudioElement)=>el.paused)).toBe(true);
});

test("Markdown references open the source machine's document and exact heading through history", async () => {
  const path="/home/test/Code/Deck/notes/Field #1.md";
  const content=["# Notes", "", "```md", "## Track list", "```", "", "## Track list", "First notes", "", "## Track list", "Second notes"].join("\n");
  const serveDocs = async (tab:Page) => {
    await tab.route("**/api/control/overview", route=>route.fulfill({status:404,json:{error:"No local Deck"}}));
    await tab.route("**/proxy/control/overview", route=>route.fulfill({json:{...overview,projects:projects.map(project=>({...project,body:"[Second track list](../../notes/Field%20%231.md#track-list-1) · [Notes folder](../../notes/) · [Project home](#/projects?p=alpha)"}))}}));
    await tab.route("**/proxy/fs/text?*",route=>route.fulfill({json:{size:content.length,content}}));
  };
  await serveDocs(page);
  await go("projects?p=alpha");
  const link=page.getByRole("link",{name:"Second track list"});
  const hash=await link.getAttribute("href");
  expect(hash).toBe("#/edit?anchor=track-list-1&node=peer-a&path=%2Fhome%2Ftest%2FCode%2FDeck%2Fnotes%2FField+%231.md");
  expect(await page.getByRole("link",{name:"Notes folder"}).getAttribute("href")).toBe("#/files?node=peer-a&path=%2Fhome%2Ftest%2FCode%2FDeck%2Fnotes");
  await link.click();await title(`Track list · ${path} · Editor · Peer A · Cyberdeck`);
  await page.locator('.cm-activeLine').filter({hasText:"Track list"}).waitFor();
  const shared=page.url();await page.reload();await title(`Track list · ${path} · Editor · Peer A · Cyberdeck`);
  const tab=await browser.newPage();
  try{await serveDocs(tab);await tab.goto(shared);await tab.waitForFunction(path=>document.title.startsWith("Track list · "+path),path);}
  finally{await tab.close();}
  await page.goBack();await link.waitFor();await page.goForward();await title(`Track list · ${path} · Editor · Peer A · Cyberdeck`);
  await page.evaluate(()=>{location.hash=location.hash.replace("track-list-1","no-such-heading");});
  await title(`Document anchor not found · ${path} · Editor · Peer A · Cyberdeck`);
  await page.getByRole("status").filter({hasText:"no-such-heading"}).waitFor();
  await page.evaluate(()=>{location.hash=location.hash.replace("no-such-heading","L7-L8");});
  await title(`Lines 7–8 · ${path} · Editor · Peer A · Cyberdeck`);
  expect(mutations).toEqual([]);
}, 60000);

const serviceInventory = {
  ...overview,
  projects: projects.map(project => ({...project, services:["*/*"]})),
  status: {...overview.status, hosts: ["Test", "West"].map(name => ({...overview.status.hosts[0], name}))},
  services: {probedAt: "2026-12-10T09:00:00Z", rows: [
    {host:"Test", service:"db #1", type:"http", ok:false, state:"down"},
    {host:"Test", service:"db #1", type:"systemd", ok:true, state:"running"},
    {host:"West", service:"db #1", type:"http", ok:true, state:"up"},
    {host:"Test", service:"sidecar", type:"systemd", ok:true, state:"running"},
  ]},
};
const typedService = "#/services?host=Test&svc=db+%231&type=http";
const serveInventory = (tab: Page) => tab.route("**/control/overview", route => route.fulfill({json: serviceInventory}));

test("Services links distinguish the same name across types and hosts through reload, history and fresh tabs", async () => {
  const writes = mutations.length;
  await serveInventory(page);
  await go("services?svc=db+%231");
  const links = page.locator("a[href*='svc=db'][href*='type=']");
  await links.first().waitFor();
  expect(await links.count()).toBe(3);
  expect(await page.getByText("sidecar", {exact:true}).count()).toBe(0);
  const before = await page.evaluate(() => history.length);
  const http = page.locator(`a[href="${typedService}"]`);
  await http.focus(); await page.keyboard.press("Enter");
  await title("Test / db #1 / http · Services · Cyberdeck");
  expect(await links.count()).toBe(1);
  expect(await http.getAttribute("aria-current")).toBe("location");
  expect(await page.evaluate(() => history.length)).toBe(before + 1);
  await http.click(); expect(await page.evaluate(() => history.length)).toBe(before + 1);
  await page.goBack(); await title("db #1 · Services · Cyberdeck"); expect(await links.count()).toBe(3);
  await page.goForward(); await page.reload(); await title("Test / db #1 / http · Services · Cyberdeck");
  const tab = await browser.newPage();
  try {
    await serveInventory(tab); await tab.goto(page.url());
    await tab.locator('a[aria-current="location"]').waitFor();
    expect(await tab.title()).toBe(await page.title());
  } finally { await tab.close(); }
  await go("services?host=west&service=db+%231&junk=0");
  await title("West / db #1 / http · Services · Cyberdeck");
  expect(await hash()).toBe("#/services?host=West&svc=db+%231&type=http");
  expect(mutations.length).toBe(writes);
});

test("Services links from Projects and Desk reuse the exact row address", async () => {
  await serveInventory(page);
  await go("projects?p=alpha");
  await page.locator(`a[href="${typedService}"]`).click();
  await title("Test / db #1 / http · Services · Cyberdeck");
  await page.goBack(); await title("Alpha project · Projects · Cyberdeck");
  await go("desk?tab=services");
  const source = page.getByTestId("glance-services").locator(`a[href="${typedService}"]`);
  await source.click(); await title("Test / db #1 / http · Services · Cyberdeck");
  await page.goBack(); await title("Services · Desk · Cyberdeck");
  await source.waitFor();
});

test("Services preserves the selected address across incomplete, denied and recovered inventory reads", async () => {
  let mode = "unprobed";
  const writes = mutations.length;
  await page.route("**/control/overview", route => {
    if (mode === "denied") return route.fulfill({status:403,json:{error:"Service inventory denied"}});
    const data = mode === "unprobed" ? {...overview, services:null} :
      mode === "offline" ? {...overview, status:{...overview.status,hosts:[{...overview.status.hosts[0], online:false}]}} :
      mode === "partial" ? {...overview, status:null} : serviceInventory;
    return route.fulfill({json:data});
  });
  await go(typedService.slice(2));
  for (const [state, text] of [["unprobed","No service probe"],["offline","unreachable host"],["partial","Host inventory unavailable"],["denied","inventory denied"]]) {
    mode = state;
    if (state !== "unprobed") await page.getByRole("button",{name:"Retry reading"}).click();
    await page.getByRole("alert").filter({hasText:text}).waitFor();
    await title("Services unavailable · Cyberdeck");
    expect(await hash()).toBe(typedService);
  }
  const before = await page.evaluate(() => history.length);
  mode = "ok"; await page.getByRole("button",{name:"Retry reading"}).click();
  await page.locator('a[aria-current="location"]').waitFor();
  await title("Test / db #1 / http · Services · Cyberdeck");
  expect(await page.evaluate(() => history.length)).toBe(before);
  await page.evaluate(() => {location.hash = "#/services?host=Test&svc=sidecar&type=no-such-type";});
  await title("Service not found · Services · Cyberdeck");
  expect(await page.getByRole("alert").textContent()).toContain("no-such-type");
  expect(mutations.length).toBe(writes);
});

test("Services peer permission failures leave the serving session and link intact", async () => {
  await page.route("**/api/control/overview", route => route.fulfill({status:404,json:{error:"No local Deck"}}));
  await page.route("**/proxy/control/overview", route => route.fulfill({status:401,json:{error:"Peer rejected the read"}}));
  await go(typedService.slice(2)); await title("Services unavailable · Cyberdeck");
  await page.getByRole("alert").filter({hasText:"denied access"}).waitFor();
  expect(await hash()).toBe(typedService);
  await page.route("**/api/status", route => route.fulfill({status:401,json:{error:"Locked"}}));
  await page.getByRole("button",{name:"Retry reading"}).click();
  await title("Locked · Cyberdeck"); expect(await hash()).toBe(typedService);
});

test("Services renders specific rows and recovery controls at phone and desktop widths", async () => {
  await serveInventory(page);
  const shots = process.env.CYBERDECK_NAV_SHOTS;
  for (const width of [390,1280]) for (const colorScheme of ["light","dark"] as const) {
    await page.setViewportSize({width,height:800}); await page.emulateMedia({colorScheme});
    for (const [routeName, route] of [["selected",typedService.slice(2)],["matches","services?svc=db+%231"],["missing","services?host=West&svc=unknown"]]) {
      await go(route);
      const el = routeName === "missing" ? page.getByRole("alert") : page.locator('a[href*="type=http"]').last();
      await el.waitFor();
      expect(await el.evaluate(el => el.getBoundingClientRect().right <= innerWidth)).toBe(true);
      if (shots) await page.screenshot({path:join(shots,`services-${routeName}-${width}-${colorScheme}.png`), animations:"disabled"});
    }
  }
});

test("Sessions restores local aliases and keeps an open terminal attached under the New form", async () => {
  const writes = mutations.length;
  await go("term?session=one&session=two&node=self&panel=tool&new=no&cwd=ignored&unknown=1");
  await title("Shell one · Test · Sessions · Cyberdeck");
  expect(await hash()).toBe("#/term?session=one");
  const host = page.getByTestId("terminal-host");
  await host.waitFor();
  await host.evaluate(el => el.setAttribute("data-attachment", "original"));
  const length = await page.evaluate(() => history.length);
  await page.getByTestId("term-new").click(); await title("New session on Test · Cyberdeck");
  expect(await host.isHidden()).toBe(true);
  expect(await host.getAttribute("data-attachment")).toBe("original");
  await page.getByTestId("term-new-node").selectOption("peer-a");
  await title("New session on Peer A · Cyberdeck");
  await page.goBack(); await title("New session on Test · Cyberdeck");
  await page.goBack(); await host.waitFor();
  expect(await host.getAttribute("data-attachment")).toBe("original");
  expect(await page.evaluate(() => history.length)).toBe(length + 2);
  await page.goForward(); await page.reload(); await page.getByTestId("term-new-form").waitFor();
  expect(await host.count()).toBe(0);
  const tab = await browser.newPage();
  try {
    await tab.goto(page.url()); await tab.getByTestId("term-new-form").waitFor();
    expect(await tab.getByTestId("terminal-host").count()).toBe(0);
  } finally { await tab.close(); }
  expect(mutations.length).toBe(writes);
});

test("Sessions identifies an unknown or offline New form destination before enabling Open", async () => {
  await page.route("**/api/fleet/nodes", route => route.fulfill({json:{self:{nodeId:"local", name:"Test"},nodes:[{id:"sleeping",name:"Sleeping",online:false}]}}));
  await go("term?new=1&target=sleeping");
  await title("Machine offline · New session on Sleeping · Cyberdeck");
  expect(await page.getByTestId("term-new-open").isDisabled()).toBe(true);
  await page.evaluate(() => { location.hash="#/term?new=1&target=unknown"; });
  await title("Machine not found · New session on unknown · Cyberdeck");
  expect(await page.getByTestId("term-new-open").isDisabled()).toBe(true);
  await page.reload(); await title("Machine not found · New session on unknown · Cyberdeck");
  expect(await hash()).toBe("#/term?new=1&target=unknown");
});

test("Services ignores a slower inventory failure after a newer poll resolves the same link", async () => {
  let waiting = 0, reply!: () => void;
  const held = new Promise<void>(resolve => { reply = resolve; });
  let slow = true;
  await page.clock.install();
  await page.route("**/api/control/overview", async route => {
    if (!slow) return route.fulfill({json:serviceInventory});
    waiting++;
    await held;
    await route.fulfill({status:401,json:{error:"Earlier read"}}).catch(() => {});
  });
  try {
    await go(typedService.slice(2));
    for(let n=0; waiting < 2 && n<100; n++) await Bun.sleep(20);
    expect(waiting).toBeGreaterThanOrEqual(2);
    slow = false;
    await page.clock.fastForward(61_000);
    await page.locator('a[aria-current="location"]').waitFor();
    reply(); await settle();
    await title("Test / db #1 / http · Services · Cyberdeck");
    expect(await page.getByRole("alert").count()).toBe(0);
  } finally { reply(); }
});

test("Services waits for a cold inventory read while a later poll is still outstanding", async () => {
  const initial: (()=>void)[] = [], later: (()=>void)[] = [];
  let first = true;
  await page.clock.install();
  await page.route("**/api/control/overview", async request => {
    await new Promise<void>(resolve => (first ? initial : later).push(resolve));
    await request.fulfill({json:serviceInventory}).catch(()=>{});
  });
  try {
    await go(typedService.slice(2));
    for(let i=0; initial.length<2 && i<100;i++) await Bun.sleep(15);
    await settle();
    expect(initial.length).toBeGreaterThanOrEqual(2);
    first = false;
    await page.clock.fastForward(61_000);
    for(let i=0; later.length<2 && i<100;i++) await Bun.sleep(15);
    expect(later.length).toBeGreaterThanOrEqual(2);
    for(const release of initial) release();
    await page.locator('a[aria-current="location"]').waitFor();
    await title("Test / db #1 / http · Services · Cyberdeck");
    expect(await hash()).toBe(typedService);
  } finally {for(const release of [...initial,...later]) release();}
});

test("Seed waits for the requested machine and never opens another signer for an offline or unknown link", async () => {
  let state = "offline", handshakes = 0;
  let release!:()=>void;
  const hold = new Promise<void>(resolve => {release=resolve;});
  const direct = "#/seed?node=peer-a&r=session%2Fsaved";
  await page.route("**/api/fleet/nodes", async route => {
    if (state === "offline") await hold;
    return route.fulfill({json:{self:{nodeId:"local",name:"Test"},nodes:
      state==="missing" ? [] : [{id:"peer-a",name:"Peer A",online:state==="ready"}]}}).catch(()=>{});
  });
  await page.route("**/api/seed-agents/**/session", route => {
    handshakes++; return route.fulfill({status:503,json:{error:"Machine is now reachable but the bridge is unavailable"}});
  });
  try {
    await go(direct.slice(2));
    await title("Reading machines · Seed · peer-a · Cyberdeck");
    expect(handshakes).toBe(0);
    release(); await title("Machine offline · Seed · Peer A · Cyberdeck");
    expect(handshakes).toBe(0);
    state="missing"; await page.getByRole("button",{name:"Retry reading machines"}).click();
    await title("Machine not found · Seed · peer-a · Cyberdeck");expect(handshakes).toBe(0);
    await page.reload(); await title("Machine not found · Seed · peer-a · Cyberdeck");
    expect(await hash()).toBe(direct);expect(handshakes).toBe(0);
    const length=await page.evaluate(()=>history.length);
    state="ready"; await page.getByRole("button",{name:"Retry reading machines"}).click();
    await title("Seed agents unavailable · Cyberdeck"); expect(handshakes).toBeGreaterThan(0);
    expect(await hash()).toBe(direct); expect(await page.evaluate(()=>history.length)).toBe(length);
  } finally {release();}
});

test("Seed peer bridge denial distinguishes the serving login and preserves a nested URL", async () => {
  const direct="seed?node=peer-a&r=session%2Fsaved";
  await page.route("**/api/seed-agents/nodes/peer-a/session",route=>route.fulfill({status:401,json:{error:"Unauthorized"}}));
  await go(direct); await title("Access denied · Seed · Peer A · Cyberdeck");
  expect(await page.getByRole("alert").innerText()).toContain("selected machine denied access");
  await page.reload(); await title("Access denied · Seed · Peer A · Cyberdeck");
  await page.route("**/api/status",route=>route.fulfill({status:401,json:{error:"Expired"}}));
  await page.getByRole("button",{name:"Retry",exact:true}).click(); await title("Locked · Cyberdeck");
  expect(await hash()).toBe("#/"+direct);
});

test("Seed keeps its mounted content through a transient machine outage and clears a hidden title", async () => {
  await page.clock.install();
  let online = true, opens = 0;
  await page.route("**/api/fleet/nodes",route=>route.fulfill({json:{self:{nodeId:"local",name:"Test"},nodes:[{id:"peer-a",name:"Peer A",online}]}}));
  await page.route("**/api/seed-agents/nodes/peer-a/session",route=>{
    opens++;
    return route.fulfill({json:{available:false,reachable:false,accountUid:null,identity:"fixture",agentsUrl:"http://fixture.invalid",serverPath:"/seed-fixture",hmPath:"/hm-fixture"}});
  });
  await go("seed?node=peer-a");
  await title("Seed identity unavailable · Cyberdeck");
  const surface=page.getByTestId("seed-agents");
  await surface.evaluate(el=>el.setAttribute("data-proof","original"));
  const count=opens, address=page.url();
  online=false;await page.clock.fastForward(31000);
  await title("Machine offline · Seed · Peer A · Cyberdeck");
  expect(await surface.isHidden()).toBe(true);
  online=true;await page.getByRole("button",{name:"Retry reading machines"}).click();
  await title("Seed identity unavailable · Cyberdeck");
  expect(await surface.getAttribute("data-proof")).toBe("original");
  expect(await surface.isVisible()).toBe(true); expect(opens).toBe(count);
  expect(page.url()).toBe(address);
});

test("Seed, Files and Desk remove unrelated state while keeping their canonical selection on reload", async () => {
  const paths:string[]=[];
  await page.route("**/api/seed-agents/**",route=>{
    paths.push(new URL(route.request().url()).pathname);
    return route.fulfill({status:503,json:{error:"Selected local bridge is offline"}});
  });
  await go("seed?r=session%2Fone&r=session%2Ftwo&junk=1&node=self");
  await title("Seed agents unavailable · Cyberdeck");expect(await hash()).toBe("#/seed?r=session%2Fone");
  expect(paths.includes("/api/seed-agents/session")).toBe(true);
  expect(paths.some(p=>p.includes("/nodes/self/"))).toBe(false);
  await go("files?path=%2Ftree-fixture&q=jazz&panel=foreign&unknown=2&node=self");
  await page.getByTestId("files-table").waitFor();
  expect(await hash()).toBe("#/files?path=%2Ftree-fixture&q=jazz");
  await page.evaluate(()=>{location.hash="#/desk?tab=agents&tab=services&r=foreign&node=peer-a";});
  await title("Agents · Desk · Cyberdeck"); expect(await hash()).toBe("#/desk?tab=agents");
  await page.reload();await title("Agents · Desk · Cyberdeck");
  await page.goBack();await page.getByTestId("files-table").waitFor();
  expect(await hash()).toBe("#/files?path=%2Ftree-fixture&q=jazz");
});

test("Sessions waits for the paired Seed signer and retries a denied bridge without changing the session", async () => {
  let online=false,signerStatus=403;
  const handshakes:string[]=[];
  await page.route("**/api/fleet/nodes",route=>route.fulfill({json:{self:{nodeId:"local",name:"Test"},nodes:[{id:"peer-a",name:"Peer A",online}]}}));
  await page.route("**/api/seed-agents/**/session",route=>{
    handshakes.push(new URL(route.request().url()).pathname);
    return signerStatus===200 ? route.fulfill({json:{available:false,reachable:false,accountUid:null,identity:"fixture",agentsUrl:"http://fixture.invalid",serverPath:"/seed-fixture",hmPath:"/hm-fixture"}}) :
      route.fulfill({status:signerStatus,json:{error:"Signer access denied"}});
  });
  await go("term?node=peer-a&session=seed-recorded");
  await title("Machine offline · Seed · Peer A · Cyberdeck");expect(handshakes).toEqual([]);
  const address=page.url(), length=await page.evaluate(()=>history.length);
  online=true;await page.getByRole("button",{name:"Retry reading machines"}).click();
  await title("Access denied · Seed · Peer A · Cyberdeck");
  signerStatus=200;await page.getByRole("button",{name:"Retry",exact:true}).click();
  await title("Seed identity unavailable · Cyberdeck");
  expect(handshakes.length).toBeGreaterThan(0);
  expect(new Set(handshakes)).toEqual(new Set(["/api/seed-agents/nodes/peer-a/session"]));
  expect(page.url()).toBe(address);expect(await page.evaluate(()=>history.length)).toBe(length);
});

test("Seed machine recovery, the session target and Casework instructions fit a phone and a desktop", async () => {
  await page.route("**/api/fleet/nodes",route=>route.fulfill({json:{self:{nodeId:"local",name:"Test"},nodes:[{id:"sleeping",name:"Sleeping",online:false}]}}));
  const states = [
    {name:"seed-offline", path:"seed?node=sleeping", control:"Retry reading machines"},
    {name:"term-offline", path:"term?new=1&target=sleeping", control:"Open"},
    {name:"casework-connect", path:"applications?panel=connect", control:"Show pairing QR"},
  ];
  const shots=process.env.CYBERDECK_NAV_SHOTS;
  for(const width of [390,1280]) for(const colorScheme of ["light","dark"] as const) {
    await page.setViewportSize({width,height:800}); await page.emulateMedia({colorScheme});
    for(const state of states) {
      await go(state.path);
      const button=page.getByRole("button",{name:state.control,exact:true});
      await button.waitFor();
      expect(await button.evaluate(el=>el.getBoundingClientRect().right<=innerWidth)).toBe(true);
      if(shots) await page.screenshot({path:join(shots,`${state.name}-${width}-${colorScheme}.png`),animations:"disabled"});
    }
  }
});

const primaryDefaults: Record<string, { query?: string; title: string }> = {
  seed: { title: "Seed agents unavailable" },
  storage: { query: "?node=self", title: "No storage item selected · Storage · Test" },
  projects: { query: "?p=alpha", title: "Alpha project · Projects" },
  agents: { query: "?run=run-a", title: "run-a · worker.log · Agents" },
  edit: { title: "Choose a file · Editor" },
  term: { query: "?session=one", title: "Shell one · Test · Sessions" },
  cmux: { query: "?surface=s1", title: "First shell · cmux" },
};

for (const [view, label] of Object.entries(VIEW_NAMES)) {
  test(`Primary root restores the canonical address and title for ${label}`, async () => {
    const state = primaryDefaults[view];
    const expectedHash = `#/${view}${state?.query || ""}`;
    const expectedTitle = `${state?.title || label} · Cyberdeck`;
    await go(view);
    await title(expectedTitle);
    expect(await hash()).toBe(expectedHash);
    await page.reload({ waitUntil: "domcontentloaded" });
    await title(expectedTitle);
    expect(await hash()).toBe(expectedHash);

    const tab = await browser.newPage();
    try {
      await tab.goto(page.url(), { waitUntil: "domcontentloaded" });
      await tab.waitForFunction(value => document.title === value, expectedTitle);
      expect(new URL(tab.url()).hash).toBe(expectedHash);
    } finally {
      await tab.close();
    }

    const next = view === "services" ? "controls" : "services";
    const nextTitle = `${VIEW_NAMES[next]} · Cyberdeck`;
    const before = await page.evaluate(() => history.length);
    await page.evaluate(next => { location.hash = `#/${next}`; }, next);
    await title(nextTitle);
    expect(await page.evaluate(() => history.length)).toBe(before + 1);
    await page.goBack();
    await title(expectedTitle);
    expect(await hash()).toBe(expectedHash);
    await page.goForward();
    await title(nextTitle);
    expect(await hash()).toBe(`#/${next}`);
  });
}

test("Sessions with equal timestamps select the same shell when peers answer before the local machine", async () => {
  const local = Promise.withResolvers<void>();
  const peers = new Set<string>();
  const bothPeers = Promise.withResolvers<void>();
  await page.route(/\/(?:api|proxy)\/sessions$/, async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/sessions") {
      await local.promise;
      await route.fulfill({ json: { sessions: [session("two"), session("one")] } });
    } else {
      await route.fulfill({ json: { sessions: [session("remote")] } });
      peers.add(path);
      if (peers.size === 2) bothPeers.resolve();
    }
  });
  try {
    await go("term");
    await bothPeers.promise;
    expect(await hash()).toBe("#/term");
    local.resolve();
    await title("Shell one · Test · Sessions · Cyberdeck");
    expect(await hash()).toBe("#/term?session=one");
    const labels = await page.getByTestId("term-tab").getByRole("button").allTextContents();
    expect(labels.indexOf("Shell one")).toBeGreaterThanOrEqual(0);
    expect(labels.indexOf("Shell two")).toBeGreaterThan(labels.indexOf("Shell one"));
  } finally {
    local.resolve();
  }
});

for (const view of Object.keys(VIEW_NAMES)) {
  if (view === "controls") continue;
  test(`Signed-out primary link restores the token gate for ${view}`, async () => {
    locked = true;
    try {
      await go(view);
      await page.getByPlaceholder("access token").waitFor();
      await title("Locked · Cyberdeck");
      const before = await page.evaluate(() => history.length);
      await page.getByPlaceholder("access token").fill("fixture-token");
      await page.getByRole("button", { name: "Unlock", exact: true }).click();
      const state = primaryDefaults[view];
      await title(`${state?.title || VIEW_NAMES[view]} · Cyberdeck`);
      expect(await hash()).toBe(`#/${view}${state?.query || ""}`);
      expect(await page.evaluate(() => history.length)).toBe(before);
    } finally { locked = false; }
  });
}

test("Signed-out local Controls remain usable until a private link opens", async () => {
  locked = true;
  try {
    await go("controls");
    await page.getByTestId("controls-view").waitFor();
    await title("Controls · Cyberdeck");
    await page.evaluate(() => { location.hash = "#/storage"; });
    await title("Locked · Cyberdeck");
    expect(await hash()).toBe("#/storage?node=self");
  } finally { locked = false; }
});

test("Storage keeps one canonical peer link through denial, retry and history", async () => {
  const target = "#/storage?filesystem=tank%2Firis&mount=%2Fmnt%2FIris+ambience&node=peer-a";
  let denied = true;
  await page.route("**/api/nodes/peer-a/proxy/disks", route => denied
    ? route.fulfill({ status: 401, json: { error: "Denied" } }) : route.continue());
  await go("controls");
  const before = await page.evaluate(() => history.length);
  await page.evaluate(link => { location.hash = link; }, target + "&node=peer-b&mount=wrong&q=unused");
  await title("Storage access denied · Peer A · Cyberdeck");
  expect(await hash()).toBe(target);
  denied = false;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await title("/mnt/Iris ambience · Storage · Peer A · Cyberdeck");
  expect(await page.evaluate(() => history.length)).toBe(before + 1);
  await page.goBack();
  await title("Controls · Cyberdeck");
  await page.goForward();
  await title("/mnt/Iris ambience · Storage · Peer A · Cyberdeck");
  expect(await hash()).toBe(target);
  denied = true;
  await page.route("**/api/status", route => route.fulfill({ status: 401, json: { error: "Expired" } }));
  await page.reload();
  await title("Locked · Cyberdeck");
  expect(await hash()).toBe(target);
});

test("Storage applies delayed login failures to the current volume only while its machine is selected", async () => {
  for (const leave of [true, false]) {
    const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    const first = "#/storage?filesystem=tank&mount=%2Fold&node=peer-a";
    const next = leave ? "#/controls" : first.replace("old", "new");
    await page.route("**/api/nodes/peer-a/proxy/disks", async route => {
      started.resolve();
      await release.promise;
      await route.fulfill({ status: 401, json: { error: "Expired" } });
    }, { times: 1 });
    await page.route("**/api/status", route => route.fulfill({ status: 401, json: { error: "Expired" } }));
    await go(first.slice(2));
    await started.promise;
    await page.evaluate(hash => { location.hash = hash; }, next);
    if (leave) await title("Controls · Cyberdeck");
    else await page.getByRole("heading", { name: "/new" }).waitFor();
    const response = page.waitForResponse("**/api/nodes/peer-a/proxy/disks");
    release.resolve();
    await response;
    await settle();
    await title(leave ? "Controls · Cyberdeck" : "Locked · Cyberdeck");
    expect(await hash()).toBe(next);
  }
});

test("Cloud browser keyboard navigation stays on the selected session while its canvas has focus", async () => {
  await go("cloud?url=" + encodeURIComponent("https://remote.example/one"));
  await title("Remote One · Cloud · Cyberdeck");
  const address = page.url(), count = await page.evaluate(() => history.length);
  const start = browserMessages.length;
  const canvas = page.locator("canvas").filter({visible:true});
  await canvas.focus();
  for (const key of ["ArrowLeft", "Backspace", "Escape"]) await page.keyboard.press(key);
  await settle();
  expect(page.url()).toBe(address);
  expect(await page.evaluate(() => history.length)).toBe(count);
  expect(browserMessages.slice(start).filter(m => m.t === "key").map(m => [m.type,m.key])).toEqual([
    ["keyDown","ArrowLeft"], ["keyUp","ArrowLeft"], ["keyDown","Backspace"],
    ["keyUp","Backspace"], ["keyDown","Escape"], ["keyUp","Escape"],
  ]);
  await title("Remote One · Cloud · Cyberdeck");
});
