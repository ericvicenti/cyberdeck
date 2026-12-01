import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type Page } from "playwright";
import { join } from "node:path";

type Wire = { node: string; backend: "vnc" | "rdp"; handshake: number };
const opened: string[] = [], writes: string[] = [], mutations: string[] = [];
const clients = new Set<Bun.ServerWebSocket<Wire>>();
let holdRdp = false;
let vncLogin = false;
const display = (socket: Bun.ServerWebSocket<Wire>) => socket.send("4.size,1.0,3.320,3.200;4.sync,1.1;");
const status = (host: string, backend = "rdp") => ({host, backend, platform:backend === "rdp" ? "linux" : "darwin", ready:true, message:"Ready"});
const fixture = Bun.serve<Wire>({hostname:"127.0.0.1", port:0, async fetch(req, server) {
  const url = new URL(req.url), path = url.pathname;
  if (req.method !== "GET") { mutations.push(req.method+" "+path); return new Response(null,{status:405}); }
  if (path.endsWith("/desktop/stream")) {
    const node = path.includes("/nodes/peer/") ? "peer" : "local";
    if (server.upgrade(req,{data:{node,backend:node === "peer" ? "vnc" : "rdp",handshake:0}})) return;
    return new Response(null,{status:400});
  }
  if (path === "/api/fleet/nodes") return Response.json({self:{nodeId:"self-fixture",name:"Local"}, nodes:[{id:"peer",name:"Mac fixture",online:true},{id:"offline",name:"Offline fixture",online:false}]});
  if (path === "/api/desktop/status") return Response.json(status("Local"));
  if (path === "/api/nodes/peer/proxy/desktop/status") return Response.json(status("Mac fixture","vnc"));
  if (path === "/api/auth/whoami") return Response.json({method:"none"});
  if (path === "/api/status") return Response.json({nodeName:"Local"});
  if (path.startsWith("/api/")) return Response.json({error:"Fixture has no such resource"},{status:404});
  if (process.env.CYBERDECK_TEST_ORIGIN) return fetch(new URL(path,process.env.CYBERDECK_TEST_ORIGIN));
  const file = Bun.file(join(import.meta.dir,"../dist/ui",path === "/" ? "index.html" : path));
  return await file.exists() ? new Response(file) : new Response(null,{status:404});
}, websocket:{
  open(ws) {
    opened.push(ws.data.node); clients.add(ws);
    if (ws.data.backend === "vnc") ws.send(new TextEncoder().encode("RFB 003.008\n"));
    else if (!holdRdp) display(ws);
  },
  message(ws, message) {
    if (ws.data.backend === "rdp") {
      if (/\d+\.(key|mouse),/.test(String(message))) writes.push(String(message));
      return;
    }
    const step = ws.data.handshake++;
    if (step === 0) ws.send(new Uint8Array([1,vncLogin ? 2 : 1]));
    else if (step === 1) ws.send(new Uint8Array(vncLogin ? 16 : 4));
    else if (step === 2) {
      // A 320x200 true-colour display with an empty desktop name.
      ws.send(new Uint8Array([1,64,0,200,32,24,0,1,0,255,0,255,0,255,16,8,0,0,0,0,0,0,0,0]));
    } else if (message instanceof Uint8Array && [4,5].includes(message[0])) writes.push(`vnc:${message[0]}:${message[1]}`);
  },
  close(ws) { clients.delete(ws); }
}});
let browser: Browser;
beforeAll(async () => { browser = await chromium.launch(); }, 30000);
afterAll(async () => { await browser.close(); fixture.stop(true); expect(mutations).toEqual([]); }, 30000);
const url = (query = "") => fixture.url.href + "#/desktop" + (query ? "?"+query : "");
const title = (page:Page, label:string) => page.waitForFunction(value => document.title === value, label+" · Cyberdeck");
async function fresh(action:(page:Page)=>Promise<void>) {
  const page = await browser.newPage({viewport:{width:1280,height:850}});
  const errors: string[] = [];
  page.on("pageerror",error => errors.push(error.message)); page.setDefaultTimeout(20000); page.setDefaultNavigationTimeout(45000);
  await page.route("**/*",route => new URL(route.request().url()).origin === fixture.url.origin ? route.continue() : route.abort());
  try { await action(page); expect(errors).toEqual([]); }
  catch (error) { throw new Error(JSON.stringify({title:await page.title(),body:(await page.locator("body").innerText()).slice(0,600),errors}),{cause:error}); }
  finally { await page.close(); holdRdp=false; vncLogin=false; }
}
const desktop = (page:Page) => page.getByRole("region",{name:"Remote desktop"});
const connect = (page:Page) => desktop(page).getByRole("button",{name:"Connect",exact:true}).click();
const nav = (page:Page,id:string) => page.getByTestId("nav-"+id).click();

test("Desktop direct links restore the machine, canonicalize local aliases and keep connection explicit",() => fresh(async page => {
  const count=opened.length;
  await page.goto(url("node=peer&node=offline&connect=1&text=ignored"));
  await title(page,"Desktop · Mac fixture"); await page.waitForURL(url("node=peer"));
  await page.getByText("Mac fixture is ready").waitFor();
  await page.reload(); await page.getByText("Mac fixture is ready").waitFor();
  await fresh(async tab => { await tab.goto(page.url()); await tab.getByText("Mac fixture is ready").waitFor(); });
  await page.getByTestId("desktop-node").selectOption("");
  await page.getByText("Local is ready").waitFor();
  await page.goBack(); await title(page,"Desktop · Mac fixture");
  await page.goForward(); await title(page,"Desktop");
  await page.goto(url("node=self&mode=scroll")); await page.waitForURL(url());
  await page.getByText("Local is ready").waitFor(); expect(opened.length).toBe(count);
}));

test("Desktop distinguishes missing or unavailable machines, setup, denied status, and a locked recipient",() => fresh(async page => {
  const count=opened.length;
  await page.goto(url("node=unknown")); await title(page,"Machine not paired · Desktop · unknown");
  await page.goto(url("node=offline")); await title(page,"Machine offline · Desktop · Offline fixture");
  let reply=503;
  await page.route("**/api/nodes/peer/proxy/desktop/status",route => route.fulfill({status:reply === 201 ? 200 : reply,json:reply === 201 ? {...status("Mac fixture","vnc"),ready:false,message:"Enable sharing"} : {error:"Read failed"}}));
  await page.goto(url("node=peer")); await title(page,"Unavailable · Desktop · Mac fixture");
  const shared=page.url(), length=await page.evaluate(()=>history.length);
  const retry=desktop(page).getByRole("button",{name:"Check connection"});
  reply=401;await retry.click();await title(page,"Access denied · Desktop · Mac fixture");
  reply=200;await retry.click();await desktop(page).getByRole("alert").getByText("The machine returned an invalid desktop status.").waitFor();
  reply=201;await retry.click();await title(page,"Set up sharing · Desktop · Mac fixture");
  expect(await desktop(page).getByRole("button",{name:"Connect",exact:true}).isDisabled()).toBe(true);
  await page.route("**/api/status",route => route.fulfill({status:401,json:{error:"Signed out"}}));
  reply=401;await retry.click();await title(page,"Locked");
  expect(page.url()).toBe(shared);expect(await page.evaluate(()=>history.length)).toBe(length);expect(opened.length).toBe(count);
}));

test("Desktop keeps RDP and VNC clients, drafts and history across machines and other views",() => fresh(async page => {
  const count=opened.length;
  await page.goto(url());await connect(page);await title(page,"Connected · Desktop");
  await desktop(page).getByLabel("Text to type on host").fill("unsent local draft");
  await page.getByTestId("desktop-node").selectOption("peer");await connect(page);
  await title(page,"Connected · Desktop · Mac fixture");
  await desktop(page).getByLabel("Text to type on host").fill("unsent peer draft");
  const before=writes.length, length=await page.evaluate(()=>history.length);
  await nav(page,"controls");await title(page,"Controls");await page.keyboard.press("a");
  await page.goBack();await title(page,"Connected · Desktop · Mac fixture");
  expect(await desktop(page).getByLabel("Text to type on host").inputValue()).toBe("unsent peer draft");
  await page.goBack();await title(page,"Connected · Desktop");
  expect(await desktop(page).getByLabel("Text to type on host").inputValue()).toBe("unsent local draft");
  await page.goForward();await title(page,"Connected · Desktop · Mac fixture");
  expect(opened.slice(count)).toEqual(["local","peer"]);expect(await page.evaluate(()=>history.length)).toBe(length+1);
  expect(writes.length).toBe(before);
  await desktop(page).getByRole("button",{name:"Disconnect",exact:true}).click();
  await page.getByText("Mac fixture is ready").waitFor();
  await page.goBack();await title(page,"Connected · Desktop");
  await page.reload();await page.getByText("Local is ready").waitFor();expect(opened.length).toBe(count+2);
}),30000);

test("Desktop hidden handshakes cannot steal focus or titles and local lock closes the retained transport",() => fresh(async page => {
  const count=opened.length;holdRdp=true;
  await page.goto(url());await connect(page);await title(page,"Connecting · Desktop");
  await nav(page,"controls");await title(page,"Controls");
  const focused=await page.evaluate(()=>document.activeElement?.outerHTML);
  const socket=[...clients].find(ws=>ws.data.node==="local");expect(socket).toBeDefined();display(socket!);
  await page.locator('[aria-hidden="true"]').getByText("● Connected",{exact:true}).first().waitFor({state:"attached"});
  expect(await page.title()).toBe("Controls · Cyberdeck");
  expect(await page.evaluate(()=>document.activeElement?.outerHTML)).toBe(focused);
  await page.goBack();await title(page,"Connected · Desktop");
  await page.route("**/api/fs/list?**",route=>route.fulfill({status:401,json:{error:"Signed out"}}));
  await nav(page,"files");await title(page,"Locked");
  for(let i=0;clients.has(socket!) && i<100;i++)await page.waitForTimeout(20);
  expect(clients.has(socket!)).toBe(false);expect(opened.length).toBe(count+1);
}));

test("Desktop VNC sign-in stays on the selected URL and clears an unsent password when hidden",() => fresh(async page => {
  vncLogin=true;const start=opened.length;
  await page.goto(url("node=peer"));await connect(page);await title(page,"Sign in · Desktop · Mac fixture");
  await desktop(page).getByLabel("Password",{exact:true}).fill("fixture-only");
  const shared=page.url();await nav(page,"controls");await title(page,"Controls");await page.goBack();
  await title(page,"Sign in · Desktop · Mac fixture");expect(page.url()).toBe(shared);
  expect(await desktop(page).getByLabel("Password",{exact:true}).inputValue()).toBe("");
  expect(opened.length).toBe(start+1);
}));

test("Desktop releases held VNC keys and buttons when the session is hidden", () => fresh(async page => {
  await page.goto(url("node=peer"));await connect(page);await title(page,"Connected · Desktop · Mac fixture");
  const canvas=desktop(page).locator("canvas");
  await canvas.click();await page.keyboard.down("Shift");
  const start=writes.length;
  await page.mouse.down();
  // noVNC captures the first press in an overlay. Send the second press to
  // the canvas to exercise a client holding both remote buttons.
  await canvas.dispatchEvent("mousedown",{button:2,buttons:3,bubbles:true});
  await page.evaluate(()=>location.hash="#/controls");await title(page,"Controls");
  await page.waitForTimeout(70);
  const hidden=writes.slice(start);
  expect(hidden).toContain("vnc:5:1");
  expect(hidden).toContain("vnc:5:5");
  expect(hidden).toContain("vnc:4:0");
  expect(hidden).toContain("vnc:5:0");
  const released=writes.length;
  await page.keyboard.up("Shift");await page.mouse.up({button:"right"});await page.mouse.up();await page.keyboard.press("a");
  await page.waitForTimeout(50);
  expect(writes.length).toBe(released);
  await page.goBack();await title(page,"Connected · Desktop · Mac fixture");
}));

test("Desktop ignores late status reads after switching nodes and retries discovery in place", () => fresh(async page => {
  let release!: () => void, started!: () => void;
  const waiting=new Promise<void>(resolve => {started=resolve;});
  let discovery=false, slow=true;
  await page.route("**/api/fleet/nodes", route => discovery ? route.continue() : route.fulfill({status:503,json:{error:"Discovery offline"}}));
  await page.route("**/api/nodes/peer/proxy/desktop/status", async route => {
    if (!slow) return route.continue();
    started();await new Promise<void>(resolve=>{release=resolve;});
    await route.fulfill({status:401,json:{error:"Old read"}}).catch(()=>{});
  });
  const start=opened.length;await page.goto(url("node=peer"));await title(page,"Machine list unavailable · Desktop · peer");
  const length=await page.evaluate(()=>history.length);
  discovery=true;await page.getByRole("button",{name:"Retry machine list"}).click();await waiting;
  await title(page,"Checking connection · Desktop · Mac fixture");
  expect(await page.evaluate(()=>history.length)).toBe(length);
  await page.getByTestId("desktop-node").selectOption("");await page.getByText("Local is ready").waitFor();
  slow=false;release();await title(page,"Desktop");
  await page.goBack();await page.getByText("Mac fixture is ready").waitFor();await title(page,"Desktop · Mac fixture");
  expect(opened.length).toBe(start);
}));
