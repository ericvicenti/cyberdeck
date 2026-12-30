// Run against actual child assets and a production parent bundle. All API,
// playback and media requests terminate at these two loopback fixture servers.
import assert from "node:assert/strict";
import {join, resolve} from "node:path";
import {chromium, type Page} from "playwright";

const publicDir = process.env.AFTERGLOW_PUBLIC;
if (!publicDir) throw Error("Set AFTERGLOW_PUBLIC to the Afterglow public directory.");
const ui = process.env.CYBERDECK_TEST_UI || join(import.meta.dir, "../dist/ui");
const hash = "abc12345".repeat(5);
// Old deployments address the full hash in the fragment. The path-based
// child shortens it and resolves the item through a separate read.
const paths = (await Bun.file(join(publicDir, "navigation.js")).text()).includes("fromLocation");
const address = paths ? hash.slice(0, 10) : hash;
let id = 7, present = true, paused = true, libraryError = false, holds = false;
let starts = 0, prepares = 0;
const held = new Set<() => void>(), unexpected: string[] = [];
const wav = new Uint8Array(44 + 16000 * 45);
const view = new DataView(wav.buffer);
for (const [offset, word] of [[0,"RIFF"],[8,"WAVE"],[12,"fmt "],[36,"data"]] as const) {
  wav.set(new TextEncoder().encode(word), offset);
}
for (const [offset, value] of [[4,wav.length-8],[16,16],[24,8000],[28,16000],[40,wav.length-44]]) view.setUint32(offset,value,true);
for (const [offset,value] of [[20,1],[22,1],[32,2],[34,16]]) view.setUint16(offset,value,true);

async function asset(dir: string, path: string) {
  const name = resolve(dir, "." + (path === "/" ? "/index.html" : path));
  if (!name.startsWith(resolve(dir) + "/")) return new Response(null,{status:404});
  const file = Bun.file(name);
  return await file.exists() ? new Response(file) : new Response(null,{status:404});
}
const child = Bun.serve({hostname:"127.0.0.1",port:0,async fetch(req) {
  const {pathname} = new URL(req.url);
  if (req.method === "GET") {
    if (pathname === "/api/state") return Response.json({saved:[]});
    if (pathname === "/api/health") return Response.json({disk:{free:10000}});
    if (pathname === "/api/build") return Response.json({build:"fixture"});
    if (pathname === "/api/me") return Response.json({accounts:false});
    if (pathname === "/api/collection") return Response.json({shows:[],music:[],
      films:Array.from({length:49}, (_, i) => ({id:(i+1).toString(16).padStart(40, "0"), name:"Amélie & Friends " + (i+1)}))});
    if (pathname === "/api/collection/show/abc12345") return Response.json({
      id:"abc12345", name:"Fixture show", seasons:["1","2"].map(season=>({season,episodes:[
        {id:hash,season,title:"Episode in season "+season,code:"S"+season+"E1",size:100,alternates:[]}
      ]}))
    });
    const lookup = paths && pathname.startsWith("/api/watch-item/");
    if (pathname === "/api/library" || lookup) {
      if (holds) await new Promise<void>(res => held.add(res));
      if (libraryError) return Response.json({error:"Fixture offline"},{status:503});
      const items = present ? [{id,hash,name:"Fixture film",files:[{index:1,name:"Generated audio.wav",size:wav.length,video:true}],
        stats:{state:paused?"paused":"live",finished:false,total_bytes:wav.length,progress_bytes:100},progress:{}}] : [];
      if (id !== 7) items.push({id:7,hash:"f".repeat(40),name:"Reused ID",files:[{index:1,name:"Other file",size:1,video:true}],
        stats:{state:"live",finished:true,total_bytes:1,progress_bytes:1},progress:{}});
      if (lookup) {
        const [, , , ref, file] = pathname.split("/");
        const item = items.find(x => (String(x.id) === ref || x.hash.startsWith(ref)) && file === "1");
        return item ? Response.json({item}) : Response.json({error:"Missing"},{status:404});
      }
      return Response.json({items,requests:[]});
    }
    if (paths && /^\/(watch\/|library$)/.test(pathname)) return asset(publicDir!, "/");
    if (pathname === "/fixture.wav") return new Response(wav,{headers:{"content-type":"audio/wav"}});
    if (!pathname.startsWith("/api/")) return asset(publicDir!,pathname);
  } else if (req.method === "POST") {
    if (pathname === "/api/playback/prewarm") return Response.json({ok:true});
    if (pathname === "/api/torrent/" + hash + "/start") { starts++; paused=false; return Response.json({ok:true}); }
    if (pathname === "/api/playback") {
      const data = await req.json();
      assert.equal(data.hash,hash); assert.equal(data.file,1); prepares++;
      return Response.json({session:"fixture",url:"/fixture.wav",mode:"direct",duration:45});
    }
    if (["/api/progress","/api/playback/fixture/stop","/api/playback/fixture/heartbeat"].includes(pathname)) return Response.json({ok:true});
  }
  unexpected.push(req.method+" "+pathname);
  return Response.json({error:"Outside fixture"},{status:404});
}});
const parent = Bun.serve({hostname:"127.0.0.1",port:0,fetch(req) {
  const {pathname} = new URL(req.url);
  if (req.method !== "GET") { unexpected.push(req.method+" "+pathname); return new Response(null,{status:405}); }
  if (pathname === "/api/applications") return Response.json({applications:[{id:"afterglow",name:"Afterglow",url:child.url.href}]});
  if (pathname === "/api/fleet/nodes") return Response.json({self:{nodeId:"test",name:"Test"},nodes:[]});
  if (pathname.startsWith("/api/")) return Response.json({error:"Outside fixture"},{status:404});
  return asset(ui,pathname);
}});
const url = (route:string) => parent.url.href+"#/applications?"+new URLSearchParams({app:"afterglow",route});
const browser = await chromium.launch({args:["--autoplay-policy=no-user-gesture-required"]});
const context=await browser.newContext({serviceWorkers:"block"}), passed:string[]=[];
context.setDefaultTimeout(10000);
await context.routeWebSocket("**/*",route=>route.close());
await context.route("**/*",route => [parent.url.origin,child.url.origin].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort());
const title = (p:Page, value:string) => p.waitForFunction(t=>document.title===t,value+" · Afterglow · Cyberdeck");
const page=await context.newPage(), frame=page.frameLocator("iframe").first(), errors:string[]=[];
page.on("pageerror",error=>errors.push(error.message));
const direct="watch/"+address+"/1";
try {
  if (paths) {
    await page.goto(url("watch/"+hash+"/1"));
    await title(page,"Fixture film · Download paused");
    assert.equal(page.url(),url(direct));
    assert.equal(starts+prepares,0);
    passed.push("full playback ID opens at the child’s short address");
  }
  await page.goto(url("watch/7/01?unknown=discard")); await title(page,"Fixture film · Download paused");
  const shared=page.url(); assert.equal(shared,url(direct)); assert.equal(starts+prepares,0);
  id=93;
  const fresh=await context.newPage(); await fresh.goto(shared); await title(fresh,"Fixture film · Download paused");
  await fresh.reload(); await title(fresh,"Fixture film · Download paused"); await fresh.close();
  assert.equal(starts+prepares,0); passed.push("legacy ID, canonical replacement, changed ID, reload and fresh open");
  const length=await page.evaluate(()=>history.length);
  await frame.getByRole("button",{name:"Resume download and watch"}).click();
  const video=frame.locator("video#player"); await video.waitFor();
  await video.evaluate(async (el:HTMLVideoElement)=>{el.muted=true;await el.play();});
  const videoTime=await video.evaluate((el:HTMLVideoElement)=>{el.dataset.testOwner="same";return el.currentTime;});
  await page.evaluate(link=>location.hash=new URL(link).hash,url("watch/"+hash.toUpperCase()+"/01?ignored=1"));
  await page.waitForURL(shared);
  await page.getByTestId("nav-controls").click();
  await page.goBack(); await video.waitFor();
  assert.equal(await video.getAttribute("data-test-owner"),"same");
  assert.ok(await video.evaluate((el:HTMLVideoElement)=>!el.paused && el.currentTime>0));
  assert.ok((await video.evaluate((el:HTMLVideoElement)=>el.currentTime))>=videoTime);
  assert.equal(starts,1);assert.equal(prepares,1);
  assert.equal(await page.evaluate(()=>history.length),length+2);
  passed.push("explicit simulated resume, player continuity, parent-only history");
  present=false;await page.reload();await title(page,"Video not found");assert.equal(page.url(),shared);
  libraryError=true;await frame.getByRole("button",{name:"Try again"}).click();await title(page,"Downloads unavailable");
  present=true;paused=true;libraryError=false;await frame.getByRole("button",{name:"Try again"}).click();
  await title(page,"Fixture film · Download paused");assert.equal(page.url(),shared);
  await page.goto(url("watch/9e1/1/junk"));await title(page,"Invalid playback link");
  passed.push("missing and malformed links, unavailable reads, retry");
  // The invalid link leaves the paused player intact. Ask for a distinct
  // route to force a read before moving on.
  holds=true;await page.evaluate(link=>location.hash=new URL(link).hash,url(direct+"?ignored=1"));
  await page.waitForFunction(()=>document.querySelector("iframe")!==null);
  for (let i=0;!held.size && i<300;i++) await Bun.sleep(10);
  assert.ok(held.size);
  await page.evaluate(link=>location.hash=new URL(link).hash,url("watch/bad"));
  await title(page,"Invalid playback link");holds=false;for(const done of held)done();held.clear();
  await page.waitForTimeout(100);assert.equal(page.url(),url("watch/bad"));
  assert.equal(await page.title(),"Invalid playback link · Afterglow · Cyberdeck");
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);assert.equal(starts,1);assert.equal(prepares,1);
  passed.push("late read stays on the new selection");
  const standalone=await context.newPage();
  await standalone.goto(child.url.href+(paths ? "library?tab=downloads" : "#library"));
  const watch=standalone.locator(paths ? `a[href^="/watch/${address}-1"]` : `a[href="#${direct}"]`).first();
  await watch.waitFor(); const before=await standalone.evaluate(()=>history.length);
  await watch.click(); await standalone.getByRole("heading",{name:"Fixture film · Download paused"}).waitFor();
  assert.equal(await standalone.evaluate(()=>history.length),before+1);
  await standalone.goBack(); await watch.waitFor(); await standalone.goForward();
  await standalone.getByRole("button",{name:"Resume download and watch"}).waitFor();
  assert.equal(standalone.url(),child.url.href+(paths ? "watch/"+address+"-1/fixture-film" : "#"+direct));
  assert.equal(starts,1);assert.equal(prepares,1);await standalone.close();assert.deepEqual(unexpected,[]);
  passed.push("standalone library links and Back/Forward");
  if (paths) {
    const library = (route:string) => parent.url.href+"#/applications?"+new URLSearchParams({app:"afterglow",node:"peer",route});
    const filtered="library?tab=films&q=Am%C3%A9lie+%26+Friends";
    const second=library(filtered+"&page=2");
    await page.goto(library("library?page=02&tab=films&q=Am%C3%A9lie%20%26%20Friends&tab=shows"));
    await title(page,"Films · Search: Amélie & Friends · Page 2 · Library");
    await frame.getByText("25–48 of 49").waitFor();
    assert.equal(page.url(),second);
    const before=await page.evaluate(()=>history.length);
    await frame.getByRole("link",{name:/Next →/}).click();
    await title(page,"Films · Search: Amélie & Friends · Page 3 · Library");
    await frame.getByText("49–49 of 49").waitFor();
    assert.equal(page.url(),library(filtered+"&page=3"));
    await page.goBack();await frame.getByText("25–48 of 49").waitFor();
    assert.equal(page.url(),second);
    await page.goForward();await frame.getByText("49–49 of 49").waitFor();
    assert.equal(await page.evaluate(()=>history.length),before+1);
    await page.reload();await frame.getByText("49–49 of 49").waitFor();
    const tab=await context.newPage();await tab.goto(second);
    await tab.frameLocator("iframe").first().getByText("25–48 of 49").waitFor();
    await title(tab,"Films · Search: Amélie & Friends · Page 2 · Library");
    await tab.close();
    passed.push("Library filters, page, selected node, history, reload and fresh tab");
    const length=await page.evaluate(()=>history.length);
    const filter=frame.getByRole("searchbox",{name:/^Filter (?:the library )?by name$/});
    await filter.fill("Friends");
    await filter.pressSequentially(" 49");
    await title(page,"Films · Search: Friends 49 · Library");
    assert.equal(page.url(),library("library?tab=films&q=Friends+49"));
    assert.equal(await page.evaluate(()=>history.length),length+1);
    await page.goBack();await frame.getByText("49–49 of 49").waitFor();
    await page.goForward();await title(page,"Films · Search: Friends 49 · Library");
    assert.equal(await filter.inputValue(),"Friends 49");
    passed.push("one undoable filter edit retains the previous page");
    const season = (n:number) => library("library/show/abc12345?files=1&season="+n);
    await page.goto(season(2));
    await title(page,"Fixture show · Season 2");
    await frame.getByText("Episode in season 2").waitFor();
    await frame.getByRole("link",{name:"Season 1",exact:true}).click();
    await title(page,"Fixture show · Season 1");
    assert.equal(page.url(),season(1));
    await page.goBack();await title(page,"Fixture show · Season 2");
    await page.reload();await frame.getByText("Episode in season 2").waitFor();
    assert.equal(page.url(),season(2));
    passed.push("Library show seasons retain their title through Back and reload");
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  }
  console.log(JSON.stringify({passed,fixtureStarts:starts,fixturePreparations:prepares,unexpectedRequests:unexpected.length}));
} catch (error) {
  console.error({passed, errors, unexpected, parent:page.url(), title:await page.title(), child:page.frames()[1]?.url()});
  throw error;
} finally {holds=false;for(const done of held)done();await browser.close();parent.stop(true);child.stop(true);}
