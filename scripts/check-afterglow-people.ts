// Use real client scripts, two loopback origins, fictional credits and read-only fixtures.
import assert from "node:assert/strict";
import {join, resolve} from "node:path";
import {chromium, type Page} from "playwright";

const publicDir = process.env.AFTERGLOW_PUBLIC;
if (!publicDir) throw Error("Set AFTERGLOW_PUBLIC to a local copy of Afterglow's public directory.");
const ui = process.env.CYBERDECK_TEST_UI || join(import.meta.dir, "../dist/ui");
const paths = (await Bun.file(join(publicDir, "navigation.js")).text()).includes("fromLocation");
let release: (() => void) | undefined, denied = true;
const unexpected: string[] = [], passed: string[] = [];
async function asset(dir: string, path: string) {
  const file = resolve(dir, "." + (path === "/" ? "/index.html" : path));
  if (!file.startsWith(resolve(dir) + "/")) return new Response(null,{status:404});
  return await Bun.file(file).exists() ? new Response(Bun.file(file)) : new Response(null,{status:404});
}
function reject(req: Request) {
  unexpected.push(req.method + " " + new URL(req.url).pathname);
  return new Response(null,{status:405});
}
const child = Bun.serve({hostname:"127.0.0.1", port:0, async fetch(req) {
  if (req.method !== "GET") return reject(req);
  const { pathname } = new URL(req.url);
  if (!pathname.startsWith("/api/")) return asset(publicDir!, paths && pathname.startsWith("/person/") ? "/" : pathname);
  if (pathname === "/api/build") return Response.json({build:"fixture"});
  if (pathname === "/api/me") return Response.json({accounts:false});
  if (pathname === "/api/state") return Response.json({saved:[]});
  if (pathname === "/api/health") return Response.json({disk:{free:10000}});
  if (pathname === "/api/library") return Response.json({items:[],requests:[]});
  if (pathname === "/api/history") return Response.json({items:[]});
  if (pathname === "/api/collection") return Response.json({films:[],shows:[],music:[]});
  if (pathname === "/api/catalog") return Response.json({items:[]});
  if (pathname === "/api/people/search") return Response.json({people:[{id:"Q42",name:"Ada Example"},{id:"Q43",name:"Other"}]});
  if (/^\/api\/people\/Q\d+$/.test(pathname)) {
    const id = pathname.split("/").pop();
    if (id === "Q404") return Response.json({error:"Not found"},{status:404});
    if (id === "Q403" && denied) return Response.json({error:"Denied"},{status:403});
    if (id === "Q43") await new Promise<void>(resolve => {release = resolve;});
    const works = ["Director", "Writer"].map((role,i) => ({id:"tt12345"+i,name:"Work "+i,type:"movie",roles:[role]}));
    return Response.json({id,name:id === "Q43" ? "Delayed" : "Ada Example",description:"Fixture",awards:[],url:"",works});
  }
  return reject(req);
}});
const parent = Bun.serve({hostname:"127.0.0.1",port:0,fetch(req) {
  if (req.method !== "GET") return reject(req);
  const {pathname} = new URL(req.url);
  if (pathname === "/api/applications") return Response.json({applications:[{id:"afterglow",name:"Afterglow",url:child.url.href}]});
  if (pathname === "/api/fleet/nodes") return Response.json({self:{nodeId:"test",name:"Test"},nodes:[]});
  if (pathname.startsWith("/api/")) return new Response(null,{status:404});
  return asset(ui,pathname);
}});
const link = (route:string) => parent.url.href+"#/applications?"+new URLSearchParams({app:"afterglow",node:"peer",route});
const browser = await chromium.launch();
const context = await browser.newContext({serviceWorkers:"block"});
context.setDefaultTimeout(7500);
await context.routeWebSocket("**/*", ws => ws.close());
await context.route("**/*", route => [parent.url.origin,child.url.origin].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort());
const title = (p:Page, label:string) => p.waitForFunction(t=>document.title===t,label+" · Afterglow · Cyberdeck");
const page = await context.newPage(), frame = page.frameLocator("iframe").first();
const length = () => page.evaluate(()=>history.length);
const open = (route:string) => page.goto(link(route));
const person = paths ? "person/Q42" : "saved?person=Q42";
const filtered = (role:string) => person+(paths ? "?" : "&")+"role="+role;
async function check(p:Page, role:string) {
  const f = p.frameLocator("iframe").first();
  await f.locator('[data-credit-role="'+role+'"][aria-pressed=true]').waitFor();
  await title(p,"Ada Example"+(role==="All" ? "" : " · "+role));
  assert.equal(p.url(),link(role==="All" ? person : filtered(role)));
  assert.equal(await f.locator("#person-works article").count(),role==="All" ? 2 : 1);
}
try {
  await open(person);
  await check(page,"All");
  const n = await length();
  await frame.locator("body").evaluate(el=>el.dataset.proof="kept");
  await frame.getByRole("button",{name:"Director",exact:true}).click();
  await check(page,"Director");
  assert.equal(await length(),n+1);
  await frame.getByRole("button",{name:"Writer",exact:true}).click();
  await check(page,"Writer");
  assert.equal(await length(),n+2);
  passed.push("credit filters create one entry each");
  await page.goBack(); await check(page,"Director");
  await page.goBack(); await check(page,"All");
  await page.goForward(); await check(page,"Director");
  assert.equal(await frame.locator("body").getAttribute("data-proof"),"kept");
  assert.equal(await length(),n+2);
  passed.push("Back and Forward retain frame, node and matching credits");
  await page.reload(); await check(page,"Director");
  const fresh = await context.newPage(); await fresh.goto(page.url()); await check(fresh,"Director"); await fresh.close();
  passed.push("reload and fresh tab");
  if (!paths) {
    await frame.getByRole("button",{name:"Close",exact:true}).click();
    await title(page,"My list"); assert.equal(page.url(),link("saved"));
    await page.goBack(); await check(page,"Director");
    await page.goForward(); await title(page,"My list");
    passed.push("close and restore over My list");
    await open("search/Ada?person=Q42&role=Writer");
    await title(page,"Ada Example · Writer");
    await frame.getByRole("button",{name:"Close",exact:true}).click();
    await title(page,"Search: Ada");
    passed.push("dialog owns the title over search");
    await open("saved?person=name%3AAda+Example"); await title(page,"Ada Example");
    await frame.getByText("Choose a person").waitFor();
    await frame.getByRole("button",{name:"Ada Example"}).click(); await check(page,"All");
    await page.goBack(); await frame.getByText("Choose a person").waitFor();
    await page.goForward(); await check(page,"All");
    passed.push("name lookup and selection");
    await open("saved?person=Q42&role=Missing"); await check(page,"All");
    passed.push("unavailable filter replaces to All");
    await open("person/Q42?role=Director");
    await title(page,"Ada Example · Director");
    await frame.locator('[data-credit-role="Director"][aria-pressed=true]').waitFor();
    await frame.getByRole("button",{name:"Close",exact:true}).click();
    await title(page,"My list"); assert.equal(page.url(),link("saved"));
    await page.goBack(); await title(page,"Ada Example · Director");
    passed.push("page links open on a private dialog");
    await page.goForward(); await title(page,"My list");
    const count = await length();
    await open("person/Q42?role=Composer");
    await title(page,"Ada Example");
    await frame.locator('[data-credit-role="All"][aria-pressed=true]').waitFor();
    assert.equal(page.url(),link("person/Q42"));
    assert.equal(await length(),count+1);
    passed.push("missing role correction preserves history");
    await open("library?tab=films");
    const audio = frame.locator("#library-audio");
    await audio.evaluate(el => el.dataset.proof="kept");
    await open("library?tab=films&person=Q42");
    await title(page,"Ada Example");
    await frame.getByRole("button",{name:"Writer",exact:true}).click();
    await title(page,"Ada Example · Writer");
    await page.goBack(); await title(page,"Ada Example");
    await page.goBack(); await title(page,"Films · Library");
    assert.equal(await audio.getAttribute("data-proof"),"kept");
    passed.push("Library player stays mounted beneath credits");
    await open("saved?person=invalid"); await title(page,"Invalid person link");
    assert.equal(page.url(),link("saved?person=invalid"));
    await open("saved?person=Q404"); await title(page,"Person not found");
    assert.equal(page.url(),link("saved?person=Q404"));
    await open("person/Q404?role=Composer"); await title(page,"Person not found");
    await open("saved?person=Q403"); await title(page,"Access denied");
    const before = await length(); denied = false;
    await frame.getByRole("button",{name:"Retry"}).click(); await title(page,"Ada Example");
    assert.equal(await length(),before);
    passed.push("missing, denied and retry in place");
    await open("saved?person=Q43");
    const deadline=Date.now()+4000;
    while (!release && Date.now()<deadline) await Bun.sleep(20);
    assert.ok(release);
    await open(person); await check(page,"All");
    release(); await page.waitForTimeout(200); await check(page,"All");
    passed.push("late response cannot replace a newer person");
  }
  await page.getByTestId("nav-controls").click();
  await page.waitForFunction(()=>document.title==="Controls · Cyberdeck");
  await page.goBack(); await check(page,paths?"Director":"All");
  passed.push("title cleanup and return");
  assert.deepEqual(unexpected,[]);
  console.log(JSON.stringify({paths,passed}));
} catch (error) {
  console.error({passed,unexpected,url:page.url(),title:await page.title(),length:await length()});
  throw error;
} finally {release?.();await browser.close();parent.stop(true);child.stop(true);}
