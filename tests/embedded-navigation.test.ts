import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { attachInputBridge } from "../desktop/input-bridge";
import { chromium, type Browser, type Page } from "playwright";

const ui = process.env.CYBERDECK_TEST_UI || join(import.meta.dir, "../dist/ui");
async function asset(path: string) {
  const origin = process.env.CYBERDECK_TEST_ASSETS;
  if (origin) return fetch(new URL(path, origin));
  const file = Bun.file(join(ui, path === "/" ? "index.html" : path));
  return await file.exists() ? new Response(file) : new Response("Not found", { status: 404 });
}
let parentOrigin = "";
let fixtureName = "Fixture";
let fixtureEntry = "library";
const errors: string[] = [];
const child = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
  const url = new URL(request.url);
  if (url.pathname === "/embedded-navigation.js") return asset(url.pathname);
  if (url.pathname === "/plain") return new Response("<!doctype html><h1>Uncooperative app</h1>", { headers: { "content-type": "text/html" } });
  return new Response(`<!doctype html><title>Library</title><h1>Loading</h1><output id="route"></output>
    <button id="next">Next</button><button id="replace">Replace</button><button id="same">Same</button>
    <script type="module">
    import { createEmbeddedNavigation } from '/embedded-navigation.js';
    window.identity = 'document-' + Math.random(); window.ticks = 0; setInterval(() => window.ticks++, 20);
    window.messages = []; addEventListener('message', e => { if(e.source === parent) window.messages.push(e.data); });
    const render = async (route, {signal}) => {
      if (route.includes('slow')) await new Promise(r => setTimeout(r, 400));
      if(signal.aborted) return;
      route = route === '/legacy' ? '/library?tab=saved' : route;
      document.querySelector('#route').textContent = route;
      document.title = route.includes('missing') ? 'Item not found' : route.includes('detail') ? 'Detail' : 'Library';
      document.querySelector('h1').textContent = document.title;
      return route;
    };
    window.bridge = createEmbeddedNavigation({parentOrigins: [${JSON.stringify(parentOrigin)}], onNavigate: render});
    document.querySelector('#next').onclick = () => bridge.navigate('/detail?id=two%20%26%20three#part');
    document.querySelector('#replace').onclick = () => bridge.navigate('/library?tab=saved', {replace:true});
    document.querySelector('#same').onclick = () => bridge.navigate(bridge.route());
    </script>`, { headers: { "content-type": "text/html" } });
} });
const parent = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
  const path = new URL(request.url).pathname;
  if (path === "/api/applications") return Response.json({ applications: [
    { id: "fixture", name: fixtureName, url: `${child.url}${fixtureEntry}`, description: "Fixture" },
    { id: "plain", name: "Plain", url: `${child.url}plain`, description: "Plain" },
  ] });
  if (path === "/api/fleet/nodes") return Response.json({ self: { nodeId: "local", name: "Local" }, nodes: [] });
  if (path.startsWith("/api/")) return Response.json({ error: "Fixture only" }, { status: 404 });
  return asset(path);
} });
parentOrigin = parent.url.origin;
let browser: Browser, page: Page;
const url = (route?: string, app = "fixture") => `${parent.url}#/applications?${new URLSearchParams({app, ...(route === undefined ? {} : {route})})}`;
const frame = () => page.frames().find(f => f.url().startsWith(child.url.href))!;
const view = () => page.frameLocator('iframe[title="Fixture"]');
const route = () => page.evaluate(() => new URLSearchParams(location.hash.split("?")[1]).get("route"));
async function settled(value: string, title = "Library") {
  await page.waitForFunction(value => new URLSearchParams(location.hash.split("?")[1]).get("route") === value && document.title.endsWith(" · Fixture · Cyberdeck"), value);
  await view().locator("#route").filter({hasText:value}).waitFor();
  expect(await page.title()).toBe(`${title} · Fixture · Cyberdeck`);
}
beforeAll(async () => { browser = await chromium.launch(); });
beforeEach(async () => { fixtureName = "Fixture"; fixtureEntry = "library"; await page?.close(); page = await browser.newPage(); page.on("pageerror", e => errors.push(e.message)); });
afterAll(async () => { await browser?.close(); parent.stop(true); child.stop(true); });

test("generic child direct links, canonical defaults, reload and new tabs", async () => {
  await page.goto(url()); await settled('/library');
  await page.goto(url('/detail?q=A%20%26%20B%3F#section')); await settled('/detail?q=A%20%26%20B%3F#section', 'Detail');
  await page.reload(); await settled('/detail?q=A%20%26%20B%3F#section', 'Detail');
  const other = await browser.newPage();
  try { await other.goto(page.url()); await other.waitForFunction(() => document.title === 'Detail · Fixture · Cyberdeck'); expect(await other.frameLocator('iframe[title="Fixture"]').locator('#route').textContent()).toBe('/detail?q=A%20%26%20B%3F#section'); } finally { await other.close(); }
});

test("kiosk Back inside a focused path-based app uses only the parent history", async () => {
  const bundle = await Bun.build({ entrypoints:["desktop/input-entry.ts"], target:"browser", format:"iife" });
  expect(bundle.success).toBe(true);
  await attachInputBridge(page.context(), {origin:parentOrigin, load:async () => null, save:async () => {}});
  await page.context().addInitScript({content:await bundle.outputs[0].text()});
  await page.goto(url("/library"));
  await settled("/library");
  const first = page.url(), identity = await frame().evaluate(() => (window as any).identity);
  const count = await page.evaluate(() => history.length);
  await view().locator("#next").click();
  await settled("/detail?id=two%20%26%20three#part", "Detail");
  const detail = page.url();
  await view().locator("#replace").click();
  await settled("/library?tab=saved");
  const saved = page.url();
  expect(saved).not.toBe(detail);
  const back = () => page.evaluate(() => window.__cyberdeckInputBridge!("dispatch", {action:"back"}));
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("IFRAME");
  // The child cannot send a controller action to the dashboard.
  expect(await frame().evaluate(async () => {
    try { await window.__cyberdeckInputBridge!("dispatch", {action:"back"}); return true; }
    catch { return false; }
  })).toBe(false);
  // A local overlay takes precedence over navigation.
  await frame().evaluate(() => {
    const dialog = document.createElement("dialog");
    document.body.append(dialog);
    dialog.showModal();
  });
  await back();
  await view().locator("dialog[open]").waitFor({state:"hidden"});
  expect(page.url()).toBe(saved);
  await view().locator("#replace").focus();
  await back();
  await page.waitForURL(first, {timeout:5000});
  await settled("/library");
  await page.goForward();
  await settled("/library?tab=saved");
  expect(page.url()).toBe(saved);
  expect(await page.evaluate(() => history.length)).toBe(count + 1);
  expect(await frame().evaluate(() => (window as any).identity)).toBe(identity);
}, 30000);

test("one history owner: pushes, replace, no-op, Back/Forward preserve child document", async () => {
  await page.goto(url('/library')); await settled('/library');
  const id = await frame().evaluate(() => (window as any).identity);
  const length = await page.evaluate(() => history.length);
  await view().locator('#next').click(); await settled('/detail?id=two%20%26%20three#part', 'Detail');
  expect(await page.evaluate(() => history.length)).toBe(length + 1);
  await view().locator('#same').click(); await page.waitForTimeout(100); expect(await page.evaluate(() => history.length)).toBe(length + 1);
  await page.goBack(); await settled('/library');
  await page.goForward(); await settled('/detail?id=two%20%26%20three#part', 'Detail');
  await view().locator('#replace').click(); await settled('/library?tab=saved');
  expect(await page.evaluate(() => history.length)).toBe(length + 1);
  expect(await frame().evaluate(() => (window as any).identity)).toBe(id);
  await page.goBack(); await settled('/library');
});

test("parent restoration wins rapid asynchronous transitions and canonical acknowledgements", async () => {
  await page.goto(url('/legacy')); await settled('/library?tab=saved');
  const length = await page.evaluate(() => history.length);
  await page.evaluate(() => { location.hash = '#/applications?app=fixture&route=%2Fslow'; });
  await page.waitForTimeout(30);
  await page.evaluate(() => { location.hash = '#/applications?app=fixture&route=%2Fdetail%3Fid%3Dfast'; });
  await settled('/detail?id=fast', 'Detail'); await page.waitForTimeout(500);
  expect(await route()).toBe('/detail?id=fast'); expect(await page.title()).toBe('Detail · Fixture · Cyberdeck');
  expect(await page.evaluate(() => history.length)).toBe(length + 2);
});

test("hidden apps retain timers but cannot change parent URL/title; return restores route", async () => {
  await page.goto(url('/library')); await settled('/library');
  const f = frame(), identity = await f.evaluate(() => (window as any).identity), ticks = await f.evaluate(() => (window as any).ticks);
  await page.evaluate(() => { location.hash = '#/controls'; }); await page.getByRole('heading', {name:'Controller & keyboard'}).waitFor();
  await f.evaluate(() => (window as any).bridge.navigate('/detail?id=hidden'));
  expect(new URL(page.url()).hash).toBe('#/controls'); expect(await page.title()).toBe('Controls · Cyberdeck');
  // Hidden frames may throttle timers and pause animation frames entirely.
  // Poll with timers so this wait can observe the retained hidden interval.
  await f.waitForFunction(ticks => (window as any).ticks > ticks, ticks, {polling: 100, timeout: 5000});
  await page.goBack(); await settled('/library');
  expect(await f.evaluate(() => (window as any).identity)).toBe(identity);
  expect(await f.evaluate(() => (window as any).ticks)).toBeGreaterThan(ticks);
});

test("wrong origin/source/request, malformed routes and stale titles are ignored", async () => {
  await page.goto(url('/library')); await settled('/library');
  const message = await frame().evaluate(() => (window as any).messages.at(-1));
  await page.evaluate(({message, origin}) => {
    const source = document.querySelector('iframe')!.contentWindow;
    for (const [eventOrigin,eventSource,request,route] of [[location.origin,source,message.request,'/detail'],[origin,window,message.request,'/detail'],[origin,source,message.request-1,'/detail'],[origin,source,message.request,'//evil.invalid/'],[origin,source,message.request,'/\\evil.invalid/']]) {
      window.dispatchEvent(new MessageEvent('message', {origin:eventOrigin as string,source:eventSource as Window,data:{...message,type:'embedded:navigation',request,route,title:'Forged'}}));
    }
  }, {message, origin:child.url.origin});
  await frame().evaluate(() => { document.title='Stale'; (window as any).bridge.title('/old'); });
  expect(await route()).toBe('/library'); expect(await page.title()).toBe('Library · Fixture · Cyberdeck');
});

test("child validates parent origin/source and restores errors without action replay", async () => {
  await page.goto(url('/missing')); await settled('/missing','Item not found');
  await frame().evaluate(() => {
    const data = {type:'cyberdeck:connect',version:1,channel:'forged',request:1,route:'/detail'};
    dispatchEvent(new MessageEvent('message',{origin:'https://evil.invalid',source:parent,data}));
    dispatchEvent(new MessageEvent('message',{origin:document.referrer ? new URL(document.referrer).origin : '',source:window,data}));
  });
  await page.waitForTimeout(100); expect(await route()).toBe('/missing'); expect(await page.title()).toBe('Item not found · Fixture · Cyberdeck');
});

test("invalid and unsupported nested links have honest error titles", async () => {
  await page.goto(url('https://evil.invalid')); await page.getByRole('alert').filter({hasText:'Invalid embedded'}).waitFor();
  await page.waitForFunction(() => document.title === 'Invalid application route · Cyberdeck');
  await page.goto(url('/missing','plain')); await page.getByRole('alert').filter({hasText:'could not be restored'}).waitFor();
  expect(await page.title()).toBe('View unavailable · Plain · Cyberdeck');
}, 15000);

test("explicit Reload replaces the child document without adding history", async () => {
  await page.goto(url('/library?tab=saved')); await settled('/library?tab=saved');
  const id = await frame().evaluate(() => (window as any).identity), length = await page.evaluate(() => history.length);
  await page.getByRole('button',{name:'Reload',exact:true}).click();
  await page.waitForFunction(() => !!document.querySelector('iframe'));
  await frame().waitForFunction(id => (window as any).identity && (window as any).identity !== id, id);
  await settled('/library?tab=saved'); expect(await page.evaluate(() => history.length)).toBe(length);
  expect(errors).toEqual([]);
});


test("authentication lock disposes the child and rejects subsequent messages", async () => {
  await page.goto(url('/library')); await settled('/library');
  const message = await frame().evaluate(() => (window as any).messages.at(-1));
  await page.getByTestId('nav-data').click();
  await page.route('**/api/applications', route => route.fulfill({status:401,contentType:'application/json',body:'{"error":"Unauthorized"}'}));
  await page.goBack();
  await page.waitForFunction(() => document.title === 'Locked · Cyberdeck');
  expect(await page.locator('iframe').count()).toBe(0);
  await page.evaluate(message => window.postMessage({...message,type:'embedded:navigation',route:'/detail',title:'Forged'},location.origin),message);
  expect(await route()).toBe('/library'); expect(await page.title()).toBe('Locked · Cyberdeck');
});


test("failed application lookup preserves the requested route with an unavailable title", async () => {
  await page.route('**/api/applications', route => route.fulfill({status:503,contentType:'application/json',body:'{"error":"Fixture offline"}'}));
  await page.goto(url('/detail'));
  await page.getByRole('heading',{name:'Applications unavailable'}).waitFor();
  expect(await page.title()).toBe('Applications unavailable · Cyberdeck');
  expect(await route()).toBe('/detail'); expect(await page.locator('iframe').count()).toBe(0);
  await page.reload(); await page.getByRole('heading',{name:'Applications unavailable'}).waitFor();
  expect(await page.title()).toBe('Applications unavailable · Cyberdeck');
  await page.unroute('**/api/applications'); await page.reload(); await settled('/detail','Detail');
  expect(errors).toEqual([]);
});


test("private HTTP does not require randomUUID and standalone adapter owns its own history", async () => {
  await page.addInitScript(() => Object.defineProperty(crypto,'randomUUID',{value:undefined}));
  await page.goto(url('/library')); await settled('/library');
  await page.goto(child.url.href + 'library');
  await page.waitForFunction(() => !!(window as any).bridge);
  await page.evaluate(() => (window as any).bridge.navigate('/library', {replace:true}));
  const length = await page.evaluate(() => history.length);
  await page.locator('#next').click(); await page.waitForFunction(() => document.title === 'Detail');
  expect(await page.evaluate(() => history.length)).toBe(length + 1);
  await page.goBack(); await page.waitForFunction(() => document.title === 'Library');
  expect(new URL(page.url()).pathname).toBe('/library');
  expect(errors).toEqual([]);
});


test("child interaction during parent restoration follows the acknowledgement once", async () => {
  await page.goto(url('/slow'));
  await view().locator('#next').waitFor();
  const length=await page.evaluate(()=>history.length);
  await view().locator('#next').click();
  await settled('/detail?id=two%20%26%20three#part','Detail');
  expect(await page.evaluate(()=>history.length)).toBe(length+1);
  await page.goBack();await settled('/slow');
});


test("default canonical acknowledgement does not lose an immediately queued child selection", async () => {
  await page.goto(url()); await view().locator('#next').waitFor();
  const f=frame();
  // Force a new default handshake and queue a user selection before its reply.
  await page.evaluate(()=>{history.replaceState(null,'','#/applications?app=fixture');dispatchEvent(new HashChangeEvent('hashchange'));});
  await f.evaluate(()=> (window as any).bridge.navigate('/detail?id=queued'));
  await settled('/detail?id=queued','Detail');
  await page.goBack();await settled('/library');
});


test("duplicate old acknowledgements cannot undo a later child selection", async () => {
  await page.goto(url('/library')); await settled('/library');
  const f=frame(),message=await f.evaluate(()=>(window as any).messages.at(-1));
  await view().locator('#next').click();await settled('/detail?id=two%20%26%20three#part','Detail');
  await f.evaluate(({message,origin})=>parent.postMessage({...message,type:'embedded:ack',route:'/library',title:'Old library'},origin),{message,origin:parent.url.origin});
  await page.waitForTimeout(30);expect(await route()).toBe('/detail?id=two%20%26%20three#part');expect(await page.title()).toBe('Detail · Fixture · Cyberdeck');
});


test("renamed application metadata updates the title without replacing its document", async () => {
  await page.goto(url('/library'));await settled('/library');
  const f=frame(),identity=await f.evaluate(()=>(window as any).identity);
  await page.getByTestId('nav-data').click();await page.waitForFunction(()=>location.hash==='#/data');
  fixtureName='Renamed fixture';
  await page.goBack();await page.waitForFunction(()=>document.title==='Library · Renamed fixture · Cyberdeck');
  expect(await page.locator('iframe[title="Renamed fixture"]').count()).toBe(1);
  expect(await f.evaluate(()=>(window as any).identity)).toBe(identity);
  expect(await route()).toBe('/library');
});


test("Reload invalidates messages queued by the previous child document", async () => {
  await page.goto(url('/library'));await settled('/library');
  const message=await frame().evaluate(()=>(window as any).messages.at(-1));
  await page.evaluate(({message,origin})=>{
    const source=document.querySelector('iframe')!.contentWindow;
    (Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Reload') as HTMLButtonElement).click();
    dispatchEvent(new MessageEvent('message',{origin,source,data:{...message,type:'embedded:navigation',route:'/detail',title:'Stale'}}));
  },{message,origin:child.url.origin});
  await settled('/library');expect(await route()).toBe('/library');
});

test("opening the app card after a deep link restores its registered entry in the same frame", async () => {
  fixtureEntry = "library?tab=featured#today";
  const entry = "/" + fixtureEntry;
  await page.goto(url("/detail?id=old"));
  await settled("/detail?id=old", "Detail");
  const documentId = await frame().evaluate(() => (window as any).identity);
  await page.getByRole("link", {name: "← Applications"}).click();
  const length = await page.evaluate(() => history.length);
  await page.getByRole("link", {name: /Open Fixture/}).click();
  await settled(entry);
  expect(await page.evaluate(() => history.length)).toBe(length + 1);
  await page.goBack();
  await page.getByRole("heading", {name: "Applications", exact: true}).waitFor();
  await page.goBack();
  await settled("/detail?id=old", "Detail");
  await page.goForward();
  await page.goForward();
  await settled(entry);
  expect(await frame().evaluate(() => (window as any).identity)).toBe(documentId);
  await page.reload(); await settled(entry);
});

test("catalog retry restores a nested app without unloading another visited frame or adding a history entry", async () => {
  await page.goto(url("/detail")); await settled("/detail","Detail");
  const id = await frame().evaluate(() => (window as any).identity);
  await page.getByTestId("nav-data").click();
  let mode = "offline";
  await page.route("**/api/applications", req => mode === "offline"
    ? req.fulfill({status:503,json:{error:"Catalog offline"}})
    : req.fulfill({json:{applications:[
      {id:"fixture",name:"Fixture",url:child.url+"library",description:"Fixture"},
      {id:"installed",name:"Installed",url:child.url+"library",description:"Installed"},
    ]}}));
  await page.evaluate(() => {location.hash = "#/applications?app=installed&route=%2Fdetail";});
  await page.getByRole("heading",{name:"Applications unavailable"}).waitFor();
  const address = page.url(), length = await page.evaluate(() => history.length);
  mode = "online"; await page.getByRole("button",{name:"Retry reading applications"}).click();
  await page.waitForFunction(() => document.title === "Detail · Installed · Cyberdeck");
  expect(page.url()).toBe(address); expect(await page.evaluate(() => history.length)).toBe(length);
  expect(await view().locator("#route").evaluate(() => (window as any).identity)).toBe(id);
  await page.goBack(); await page.goBack(); await settled("/detail","Detail");
  expect(await frame().evaluate(() => (window as any).identity)).toBe(id);
});

test("a denied catalog read disposes private frames and recovers at the same nested link", async () => {
  await page.goto(url("/detail")); await settled("/detail","Detail");
  const address = page.url();
  await page.getByTestId("nav-data").click();
  await page.route("**/api/applications", req => req.fulfill({status:403,json:{error:"Catalog access denied"}}));
  await page.goBack(); await page.getByRole("heading",{name:"Applications unavailable"}).waitFor();
  expect(await page.locator("iframe").count()).toBe(0);
  expect(page.url()).toBe(address);
  await page.unroute("**/api/applications");
  await page.getByRole("button",{name:"Retry reading applications"}).click(); await settled("/detail","Detail");
  expect(page.url()).toBe(address);
});

test("Casework connection instructions restore through history without redisplaying private pairing data", async () => {
  let reads = 0;
  await page.context().route("**/api/casework/pairing?*", req => {
    reads++; return req.fulfill({json:{qr:'<svg xmlns="http://www.w3.org/2000/svg"><rect width="20" height="20"/></svg>'}});
  });
  await page.goto(parent.url+"#/applications");
  const connect = page.getByRole("link",{name:"Connect Casework remote"});
  const length = await page.evaluate(() => history.length);
  await connect.click();
  await page.getByRole("dialog",{name:"Connect Casework"}).waitFor();
  expect(await page.title()).toBe("Connect Casework · Applications · Cyberdeck");
  expect(page.url()).toBe(parent.url+"#/applications?panel=connect");
  expect(await page.evaluate(() => history.length)).toBe(length+1);
  expect(reads).toBe(0);
  await page.getByRole("button",{name:"Show pairing QR"}).click();
  await page.getByRole("img",{name:"Casework pairing QR"}).waitFor(); expect(reads).toBe(1);
  const address = page.url();
  await page.goBack(); await connect.waitFor(); expect(await page.getByRole("dialog").count()).toBe(0);
  await page.goForward(); await page.getByRole("button",{name:"Show pairing QR"}).waitFor();
  await page.reload(); await page.getByRole("button",{name:"Show pairing QR"}).waitFor();
  const tab = await browser.newPage();
  try {
    await tab.route("**/api/casework/pairing?*", req => {reads++;return req.abort();});
    await tab.goto(address); await tab.getByRole("dialog",{name:"Connect Casework"}).waitFor();
    expect(await tab.title()).toBe(await page.title());
    await tab.getByRole("link",{name:"Done"}).click(); await tab.getByRole("link",{name:"Connect Casework remote"}).waitFor();
    expect(new URL(tab.url()).hash).toBe("#/applications");
  } finally {await tab.close();}
  expect(reads).toBe(1);
});

test("late pairing QR reads cannot reopen a dismissed dialog or change another view's title", async () => {
  let release!:()=>void, started=false;
  const held=new Promise<void>(resolve=>{release=resolve;});
  await page.route("**/api/casework/pairing?*",async req=>{
    started=true; await held; await req.fulfill({status:401,json:{error:"An old response"}}).catch(()=>{});
  });
  try {
    await page.goto(parent.url+"#/applications?panel=connect&junk=removed");
    await page.getByRole("button",{name:"Show pairing QR"}).click();
    for(let i=0;!started && i<100;i++) await Bun.sleep(10);
    expect(started).toBe(true);
    await page.getByTestId("nav-data").click();
    release(); await page.waitForFunction(()=>document.title==="Data · Cyberdeck");
    await page.goBack(); await page.getByRole("button",{name:"Show pairing QR"}).waitFor();
    expect(new URL(page.url()).hash).toBe("#/applications?panel=connect");
    expect(await page.getByRole("img",{name:"Casework pairing QR"}).count()).toBe(0);
  } finally {release();}
});

test("generic app links retain the first node and route through list, history and reload", async () => {
  const link = url('/detail?id=42') + '&node=peer&app=other&route=%2Fold&node=wrong&tab=unused';
  const canonical = parent.url.href + '#/applications?app=fixture&node=peer&route=%2Fdetail%3Fid%3D42';
  await page.goto(link);
  await settled('/detail?id=42', 'Detail');
  expect(page.url()).toBe(canonical);
  await page.reload();
  await settled('/detail?id=42', 'Detail');
  const id = await frame().evaluate(() => (window as any).identity);
  const count = await page.evaluate(() => history.length);
  await page.locator('[data-tv-frame-back]:visible').click();
  await page.waitForURL(parent.url.href + '#/applications?node=peer');
  await page.goBack();
  await settled('/detail?id=42', 'Detail');
  expect(page.url()).toBe(canonical);
  await page.goForward();
  await page.waitForURL(parent.url.href + '#/applications?node=peer');
  await page.getByRole('link', {name:/Fixture/}).click();
  await settled('/library');
  expect(page.url()).toBe(canonical.replace('%2Fdetail%3Fid%3D42', '%2Flibrary'));
  expect(await page.evaluate(() => history.length)).toBe(count + 2);
  expect(await frame().evaluate(() => (window as any).identity)).toBe(id);
});

test("invalid normalized app paths hide the old view until Back restores the same document", async () => {
  await page.goto(url('/library'));
  await settled('/library');
  const id = await frame().evaluate(() => (window as any).identity);
  for (const path of ['/folder/..//invalid', '/' + 'é'.repeat(800)]) {
    await page.goto(url(path));
    await page.waitForFunction(() => document.title === 'Invalid application route · Cyberdeck', undefined, {timeout:3000});
    expect(await page.locator('iframe[title="Fixture"]').isVisible()).toBe(false);
    await page.goBack();
    await settled('/library');
    expect(await frame().evaluate(() => (window as any).identity)).toBe(id);
  }
});
