import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import type { InputMsg } from "../src/daemon/browser";
import { chromium, type Browser, type Page } from "playwright";

const errors: string[] = [];
const childRequests: { method: string; path: string }[] = [];

const fixtureHtml = `<!doctype html>
<html><head><meta charset="utf-8"><title>Afterglow</title></head>
<body>
  <nav>
    <button id="series">Series</button>
    <button id="episode">Episode 1</button>
    <button id="player">Open player</button>
  </nav>
  <h1 id="heading"></h1><output id="route"></output>
  <script>
    (() => {
      const clean = value => typeof value === "string" && value.length <= 4096 && !/[\\u0000-\\u001f]/.test(value)
        ? value.replace(/^#\\/?/, "") || "discover" : "discover";
      const route = () => clean(location.hash);
      let parentOrigin = null;
      try {
        const candidate = new URLSearchParams(location.search).get("cyberdeck");
        if (window.parent !== window && candidate && new URL(candidate).origin === candidate) parentOrigin = candidate;
      } catch {}
      const title = value => value.startsWith("watch/") ? "Playing Episode 2 · Afterglow"
        : value.startsWith("title/series/") ? "Example Show · Season " + (new URLSearchParams(value.split("?")[1]).get("season") || "1") + " · Episode " + (new URLSearchParams(value.split("?")[1]).get("episode") || "1") + " · Afterglow"
        : value === "series" ? "Series · Afterglow" : "Discover · Afterglow";
      const paint = () => {
        const value = route();
        document.querySelector("#route").textContent = value;
        document.querySelector("#heading").textContent = title(value).replace(" · Afterglow", "");
        document.title = title(value);
        if (parentOrigin) parent.postMessage({type:"afterglow:title", route:value, title:document.title}, parentOrigin);
      };
      const go = (value, mode = "push") => {
        value = clean(value);
        history[parentOrigin || mode === "replace" ? "replaceState" : "pushState"](null, "", "#" + value);
        paint();
        if (parentOrigin) parent.postMessage({type:"afterglow:navigation", route:value, title:document.title, mode}, parentOrigin);
      };
      addEventListener("message", event => {
        if (!parentOrigin || event.source !== parent || event.origin !== parentOrigin) return;
        if (event.data?.type === "cyberdeck:reload") return location.reload();
        if (event.data?.type === "cyberdeck:navigate" && typeof event.data.route === "string") {
          if (window.holdParentRoute) { window.pendingParentRoute = event.data.route; return; }
          go(event.data.route, "replace");
        }
      });
      document.querySelector("#series").onclick = () => go("series");
      document.querySelector("#episode").onclick = () => go("title/series/tt999?season=2&episode=1&q=" + encodeURIComponent("A & B? #/ ü"));
      document.querySelector("#player").onclick = () => go("watch/42/3?playlist=evening&entry=episode-2");
      paint();
      if (parentOrigin) parent.postMessage({type:"afterglow:ready", route:route(), title:document.title}, parentOrigin);
    })();
  </script>
</body></html>`;

const otherHtml = `<!doctype html><html><body><h1>Other application</h1></body></html>`;

const child = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const url = new URL(request.url);
    childRequests.push({ method: request.method, path: url.pathname });
    return new Response(url.pathname === "/other" ? otherHtml : fixtureHtml, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  },
});

const hostile = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: () => new Response("<!doctype html><html><body>Wrong origin</body></html>", {
    headers: { "content-type": "text/html; charset=utf-8" },
  }),
});

const parent = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/api/applications") {
      return Response.json({
        applications: [
          { id: "afterglow", name: "Afterglow", description: "Private cinema", url: `${child.url}?relay=fixture` },
          { id: "other", name: "Other", description: "Another app", url: `${child.url}other` },
        ],
      });
    }
    if (path === "/api/fleet/nodes") return Response.json({ self: { nodeId: "test", name: "Test", urls: [] }, nodes: [] });
    if (path.startsWith("/api/")) return Response.json({ error: "Not part of fixture" }, { status: 404 });
    if (process.env.CYBERDECK_TEST_ASSETS) return fetch(new URL(path, process.env.CYBERDECK_TEST_ASSETS));
    const file = Bun.file(join(import.meta.dir, "../dist/ui", path === "/" ? "index.html" : path));
    return (await file.exists()) ? new Response(file) : new Response("Not found", { status: 404 });
  },
});

let browser: Browser;
let page: Page;
const afterglow = () => page.frameLocator('iframe[title="Afterglow"]');
const nestedRoute = "title/series/tt999?season=2&episode=2&q=" + encodeURIComponent("A & B? #/ ü");
const outerUrl = (route: string) => `${parent.url}#/applications?${new URLSearchParams({ app: "afterglow", route })}`;
const currentRoute = () => page.evaluate(() => new URLSearchParams(location.hash.split("?")[1]).get("route"));

beforeAll(async () => {
  browser = await chromium.launch();
});
beforeEach(async () => {
  await page?.close();
  page = await browser.newPage();
  page.on("pageerror", error => errors.push(error.message));
});

afterAll(async () => {
  await browser?.close();
  parent.stop(true);
  child.stop(true);
  hostile.stop(true);
});

test("deep links preserve encoded title state through refresh", async () => {
  await page.goto(outerUrl(nestedRoute));
  await afterglow().getByRole("heading", { name: "Example Show · Season 2 · Episode 2" }).waitFor();
  expect(await currentRoute()).toBe(nestedRoute);
  expect(await afterglow().locator("#route").textContent()).toBe(nestedRoute);
  expect(await page.title()).toBe("Example Show · Season 2 · Episode 2 · Afterglow · Cyberdeck");

  const frameSrc = await page.locator('[data-testid="afterglow-frame"]').getAttribute("src");
  const parsedSrc = new URL(frameSrc!);
  expect(parsedSrc.searchParams.get("relay")).toBe("fixture");
  expect(parsedSrc.searchParams.get("cyberdeck")).toBe(parent.url.origin);
  expect(parsedSrc.hash.slice(1)).toBe(nestedRoute);
  expect(page.url()).not.toContain("relay=fixture");

  await page.reload();
  await afterglow().getByRole("heading", { name: "Example Show · Season 2 · Episode 2" }).waitFor();
  expect(await currentRoute()).toBe(nestedRoute);
});

test("child navigation adds one outer entry and Back/Forward keeps the iframe alive", async () => {
  await page.goto(outerUrl(nestedRoute));
  await afterglow().locator("#route").waitFor();
  const before = await page.evaluate(() => history.length);
  const frame = page.frames().find(candidate => candidate.url().startsWith(child.url.href))!;
  await frame.evaluate(() => ((window as Window & { fixtureIdentity?: string }).fixtureIdentity = "same-document"));

  await afterglow().getByRole("button", { name: "Series" }).click();
  await page.waitForFunction(() => new URLSearchParams(location.hash.split("?")[1]).get("route") === "series");
  expect(await page.evaluate(() => history.length)).toBe(before + 1);

  await page.goBack();
  await afterglow().getByRole("heading", { name: "Example Show · Season 2 · Episode 2" }).waitFor();
  expect(await currentRoute()).toBe(nestedRoute);
  await page.goForward();
  await afterglow().getByRole("heading", { name: "Series" }).waitFor();
  expect(await frame.evaluate(() => (window as Window & { fixtureIdentity?: string }).fixtureIdentity)).toBe("same-document");
});

test("controller Back restores the previous Afterglow route and keeps Forward and the same player frame", async () => {
  await page.goto(outerUrl(nestedRoute));
  const frame = afterglow();
  await frame.locator("#route").waitFor();
  const identity = await frame.locator("body").elementHandle();
  const length = await page.evaluate(() => history.length);
  await frame.getByRole("button", { name: "Series" }).click();
  await page.waitForURL(outerUrl("series"));
  await page.evaluate(() => window.__cyberdeckTV.dispatch("back"));
  await page.waitForURL(outerUrl(nestedRoute));
  await frame.getByRole("heading", { name: "Example Show · Season 2 · Episode 2" }).waitFor();
  await page.waitForFunction(() => document.title === "Example Show · Season 2 · Episode 2 · Afterglow · Cyberdeck");
  expect(await page.evaluate(() => history.length)).toBe(length + 1);
  await page.goForward();
  await frame.getByRole("heading", { name: "Series" }).waitFor();
  await page.waitForFunction(() => document.title === "Series · Afterglow · Cyberdeck");
  expect(await identity!.evaluate(el => el === document.body)).toBe(true);
  expect(await page.evaluate(() => history.length)).toBe(length + 1);
});

test("episode and player routes are history-only and never trigger an action", async () => {
  await page.goto(outerUrl(nestedRoute));
  await afterglow().getByRole("button", { name: "Episode 1" }).click();
  const episode = "title/series/tt999?season=2&episode=1&q=" + encodeURIComponent("A & B? #/ ü");
  await page.waitForFunction(value => new URLSearchParams(location.hash.split("?")[1]).get("route") === value, episode);
  await afterglow().getByRole("button", { name: "Open player" }).click();
  const player = "watch/42/3?playlist=evening&entry=episode-2";
  await page.waitForFunction(value => new URLSearchParams(location.hash.split("?")[1]).get("route") === value, player);
  expect(await page.title()).toBe("Playing Episode 2 · Afterglow · Cyberdeck");

  await page.goBack();
  expect(await currentRoute()).toBe(episode);
  await page.goForward();
  expect(await currentRoute()).toBe(player);
  await page.reload();
  await afterglow().getByRole("heading", { name: "Playing Episode 2" }).waitFor();
  expect(await currentRoute()).toBe(player);
  expect(childRequests.every(request => request.method === "GET")).toBe(true);
});

test("wrapper Reload retains the nested URL and does not add history", async () => {
  await page.goto(outerUrl(nestedRoute));
  await afterglow().locator("#route").waitFor();
  const before = await page.evaluate(() => ({ length: history.length, href: location.href }));
  await page.getByRole("button", { name: "Reload", exact: true }).click();
  await afterglow().getByRole("heading", { name: "Example Show · Season 2 · Episode 2" }).waitFor();
  expect(await page.evaluate(() => ({ length: history.length, href: location.href }))).toEqual(before);
});

test("selecting another app clears nested state and Back restores Afterglow", async () => {
  await page.goto(outerUrl(nestedRoute));
  await afterglow().locator("#route").waitFor();
  await page.getByRole("button", { name: "← Applications", exact: true }).or(page.getByRole("link", { name: "← Applications", exact: true })).click();
  await page.getByRole("heading", { name: "Applications", exact: true }).waitFor();
  await page.getByRole("link", { name: /Open Other/ }).click();
  await page.frameLocator('iframe[title="Other"]').getByRole("heading", { name: "Other application" }).waitFor();
  expect(new URLSearchParams(page.url().split("?")[1]).has("route")).toBe(false);

  await page.goBack();
  await page.getByRole("heading", { name: "Applications", exact: true }).waitFor();
  await page.goBack();
  await afterglow().getByRole("heading", { name: "Example Show · Season 2 · Episode 2" }).waitFor();
  expect(await currentRoute()).toBe(nestedRoute);
  expect(await page.title()).toBe("Example Show · Season 2 · Episode 2 · Afterglow · Cyberdeck");
});

test("wrong source and wrong origin messages cannot change URL or title", async () => {
  await page.goto(outerUrl(nestedRoute));
  await afterglow().locator("#route").waitFor();
  const before = { url: page.url(), title: await page.title() };

  await page.evaluate(() => window.postMessage({ type: "afterglow:navigation", route: "forged", title: "Forged" }, location.origin));
  const sibling = await page.evaluate(origin => {
    const iframe = document.createElement("iframe");
    iframe.src = origin;
    iframe.name = "sibling-forger";
    document.body.append(iframe);
    return iframe.name;
  }, child.url.href);
  await page.waitForFunction(() => Array.from(document.querySelectorAll("iframe")).some(frame => frame.name === "sibling-forger" && frame.contentWindow));
  const siblingFrame = page.frames().find(candidate => candidate.name() === sibling)!;
  await siblingFrame.evaluate(() => parent.postMessage({ type: "afterglow:navigation", route: "forged", title: "Forged" }, "*"));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

  expect(page.url()).toBe(before.url);
  expect(await page.title()).toBe(before.title);

  const realFrame = page.frames().find(candidate => candidate.url().startsWith(child.url.href))!;
  await realFrame.goto(hostile.url.href);
  await realFrame.evaluate(() => parent.postMessage({ type: "afterglow:navigation", route: "forged", title: "Forged" }, "*"));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(page.url()).toBe(before.url);
  expect(await page.title()).toBe(before.title);
  expect(errors).toEqual([]);
});

test("Afterglow survives primary views, other apps and node changes without hidden messages stealing navigation", async () => {
  await page.goto(outerUrl(nestedRoute));
  await afterglow().locator("#route").waitFor();
  const frame = page.frames().find(candidate => candidate.url().startsWith(child.url.href))!;
  await frame.evaluate(() => { (window as any).sessionProof = { ticks: 0 }; setInterval(() => (window as any).sessionProof.ticks++, 10); });
  await page.getByTestId("nav-data").click();
  await page.waitForFunction(() => location.hash === "#/data");
  const ticks = await frame.evaluate(() => (window as any).sessionProof.ticks);
  await frame.evaluate(() => parent.postMessage({type:"afterglow:navigation", route:"series", title:"Hidden child"}, new URLSearchParams(location.search).get("cyberdeck")!));
  await frame.evaluate(() => parent.postMessage({type:"afterglow:title", route:"series", title:"Hidden title"}, new URLSearchParams(location.search).get("cyberdeck")!));
  await page.waitForTimeout(50);
  expect(page.url().endsWith("#/data")).toBe(true);
  expect(await page.title()).toBe("Data · Cyberdeck");
  expect(await frame.evaluate(() => (window as any).sessionProof.ticks)).toBeGreaterThan(ticks);
  await page.goBack();
  await afterglow().getByRole("heading", {name:"Example Show · Season 2 · Episode 2"}).waitFor();
  await page.waitForFunction(() => document.title.startsWith("Example Show"));
  expect(await frame.evaluate(() => !!(window as any).sessionProof)).toBe(true);
  await page.getByRole("button", {name:"← Applications", exact:true}).or(page.getByRole("link", {name:"← Applications", exact:true})).click();
  await page.getByRole("link", {name:/Open Other/}).click();
  await page.frameLocator('iframe[title="Other"]').getByRole("heading").waitFor();
  expect(await page.title()).toBe("Other · Cyberdeck");
  expect(await frame.evaluate(() => !!(window as any).sessionProof)).toBe(true);
  const other = page.frames().find(candidate => candidate.url().endsWith("/other"))!;
  await other.evaluate(() => (window as any).genericProof = "retained");
  await page.goBack(); await page.goBack();
  await afterglow().getByRole("heading", {name:"Example Show · Season 2 · Episode 2"}).waitFor();
  await page.evaluate(() => { const p = new URLSearchParams(location.hash.split("?")[1]); p.set("node","fixture-peer"); location.hash = "/applications?" + p; });
  await page.waitForFunction(() => new URLSearchParams(location.hash.split("?")[1]).get("node") === "fixture-peer");
  expect(await frame.evaluate(() => !!(window as any).sessionProof)).toBe(true);
  expect(await other.evaluate(() => (window as any).genericProof)).toBe("retained");
  expect(childRequests.every(request => request.method === "GET")).toBe(true);
});

test("rapid parent history restoration wins over queued old child events", async () => {
  await page.goto(outerUrl(nestedRoute));
  await afterglow().locator("#route").waitFor();
  const frame = page.frames().find(candidate => candidate.url().startsWith(child.url.href))!;
  await page.evaluate(() => {
    const p = new URLSearchParams({app:"afterglow",route:"series"});
    history.pushState(null,"","#/applications?"+p);
    dispatchEvent(new HashChangeEvent("hashchange"));
  });
  await afterglow().getByRole("heading", {name:"Series",exact:true}).waitFor();
  await page.goBack();
  await afterglow().getByRole("heading", {name:"Example Show · Season 2 · Episode 2"}).waitFor();
  await frame.evaluate(() => parent.postMessage({type:"afterglow:title",route:"series",title:"Stale title"},new URLSearchParams(location.search).get("cyberdeck")!));
  await page.waitForTimeout(30);
  expect(await currentRoute()).toBe(nestedRoute);
  expect(await page.title()).toBe("Example Show · Season 2 · Episode 2 · Afterglow · Cyberdeck");
  expect(errors).toEqual([]);
});


test("a delayed child cannot replace the parent route before acknowledging restoration", async () => {
  await page.goto(outerUrl(nestedRoute));await afterglow().locator("#route").waitFor();
  const frame=page.frames().find(candidate=>candidate.url().startsWith(child.url.href))!;
  await frame.evaluate(()=>(window as any).holdParentRoute=true);
  await page.evaluate(()=>{history.pushState(null,"","#/applications?app=afterglow&route=series");dispatchEvent(new HashChangeEvent("hashchange"));});
  await frame.waitForFunction(()=>(window as any).pendingParentRoute==="series");
  await frame.evaluate(route=>parent.postMessage({type:"afterglow:navigation",route,title:"Old request"},new URLSearchParams(location.search).get("cyberdeck")!),nestedRoute);
  await page.waitForTimeout(30);expect(await currentRoute()).toBe("series");
  await frame.evaluate(()=>{(window as any).holdParentRoute=false;parent.postMessage({type:"afterglow:ready",route:location.hash.slice(1)},new URLSearchParams(location.search).get("cyberdeck")!);});
  await afterglow().getByRole("heading",{name:"Series",exact:true}).waitFor();
  expect(await currentRoute()).toBe("series");
});


test("missing, invalid and legacy Afterglow routes replace to canonical state without remounting", async () => {
  await page.goto(outerUrl(""));await afterglow().getByRole("heading",{name:"Discover",exact:true}).waitFor();
  await page.waitForFunction(()=>new URLSearchParams(location.hash.split("?")[1]).get("route")==="discover");
  const frame=page.frames().find(candidate=>candidate.url().startsWith(child.url.href))!;
  await frame.evaluate(()=>(window as any).canonicalProof="preserved");
  const before=await page.evaluate(()=>history.length);
  await page.evaluate(()=>{history.pushState(null,"","#/applications?app=afterglow&route=%00bad");dispatchEvent(new HashChangeEvent("hashchange"));});
  await page.waitForFunction(()=>new URLSearchParams(location.hash.split("?")[1]).get("route")==="discover");
  expect(await page.evaluate(()=>history.length)).toBe(before+1);
  expect(await frame.evaluate(()=>(window as any).canonicalProof)).toBe("preserved");
  await page.evaluate(()=>location.hash="#/applications?app=afterglow&route=%23%2Fseries");
  await afterglow().getByRole("heading",{name:"Series",exact:true}).waitFor();expect(await currentRoute()).toBe("series");
  await page.reload();await afterglow().getByRole("heading",{name:"Series",exact:true}).waitFor();expect(await currentRoute()).toBe("series");
});

test("rapid child selections keep their own history while parent restoration is delayed", async () => {
  await page.goto(outerUrl(nestedRoute));
  await page.waitForFunction(() => document.title.startsWith("Example Show"));
  const frame = page.frames().find(candidate => candidate.url().startsWith(child.url.href))!;
  await frame.evaluate(() => {
    (window as any).sessionMarker = "same player";
    (window as any).holdParentRoute = true;
  });
  const initialLength = await page.evaluate(() => history.length);
  await afterglow().getByRole("button", { name: "Series" }).click();
  await page.waitForURL(outerUrl("series"));
  await afterglow().getByRole("button", { name: "Open player" }).click();
  const player = "watch/42/3?playlist=evening&entry=episode-2";
  await page.waitForURL(outerUrl(player), { timeout: 5000 });
  expect(await page.title()).toBe("Playing Episode 2 · Afterglow · Cyberdeck");
  expect(await page.evaluate(() => history.length)).toBe(initialLength + 2);
  await frame.evaluate(() => { (window as any).holdParentRoute = false; });
  await page.goBack();
  await afterglow().getByRole("heading", { name: "Series", exact: true }).waitFor();
  await page.goBack();
  await afterglow().getByRole("heading", { name: "Example Show · Season 2 · Episode 2" }).waitFor();
  await page.goForward();
  await page.goForward();
  await afterglow().getByRole("heading", { name: "Playing Episode 2" }).waitFor();
  expect(await frame.evaluate(() => (window as any).sessionMarker)).toBe("same player");
});

test("Afterglow links with spaces and Unicode restore the browser-encoded child route", async () => {
  const raw = "search/Amélie & friends?genre=Comédie?yes";
  const encoded = new URL("#" + raw, child.url).hash.slice(1);
  await page.goto(outerUrl(raw));
  await page.waitForURL(outerUrl(encoded), { timeout: 5000 });
  const length = await page.evaluate(() => history.length);
  const rendered = afterglow().getByText(encoded, { exact: true });
  await rendered.waitFor();
  await afterglow().getByRole("button", { name: "Series" }).click();
  await page.waitForURL(outerUrl("series"));
  await page.goBack();
  await rendered.waitFor();
  expect(await page.evaluate(() => history.length)).toBe(length + 1);
  await page.reload();
  await rendered.waitFor();
  expect(page.url()).toBe(outerUrl(encoded));
});

test("an unanswered Afterglow frame keeps its deep link and recovers when its gateway admits the browser", async () => {
  let admitted=false;
  await page.route(child.url.origin+"/**", async route=>{
    if (!admitted && route.request().resourceType()==="document") {
      await route.fulfill({status:401,contentType:"text/plain",body:"Sign in"});
    } else await route.continue();
  });
  const selected=outerUrl(nestedRoute);
  await page.goto(selected);
  const length=await page.evaluate(()=>history.length);
  const retry=page.getByRole("button",{name:"Retry connection"});
  await retry.waitFor();
  expect(await page.title()).toBe("View unavailable · Afterglow · Cyberdeck");
  const childUrl=new URL((await page.getByRole("link",{name:"Open Afterglow separately"}).getAttribute("href"))!);
  expect(childUrl.origin).toBe(child.url.origin);expect(childUrl.hash.slice(1)).toBe(nestedRoute);
  expect(childUrl.searchParams.has("cyberdeck")).toBe(false);
  admitted=true;await retry.click();
  await afterglow().getByRole("heading",{name:"Example Show · Season 2 · Episode 2"}).waitFor();
  await page.waitForFunction(()=>document.title.startsWith("Example Show"));
  expect(page.url()).toBe(selected);expect(await page.evaluate(()=>history.length)).toBe(length);
  expect(await retry.count()).toBe(0);
});

test("retrying a slow Afterglow acknowledgement preserves the live child and history", async () => {
  await page.goto(outerUrl("series"));
  await afterglow().getByRole("heading",{name:"Series",exact:true}).waitFor();
  const live=page.frames().find(f=>f.url().startsWith(child.url.href))!;
  await live.evaluate(()=>{(window as any).holdParentRoute=true;document.body.dataset.player="retained";});
  await page.evaluate(href=>location.hash=new URL(href).hash,outerUrl("watch/42/3"));
  const retry=page.getByRole("button",{name:"Retry connection"});
  await retry.waitFor();
  const count=await page.evaluate(()=>history.length);
  await live.evaluate(()=>{(window as any).holdParentRoute=false;});
  await retry.click();
  await afterglow().getByRole("heading",{name:"Playing Episode 2"}).waitFor();
  expect(await live.locator("body").getAttribute("data-player")).toBe("retained");
  expect(await page.title()).toBe("Playing Episode 2 · Afterglow · Cyberdeck");
  expect(await page.evaluate(()=>history.length)).toBe(count);
  await page.goBack();await afterglow().getByRole("heading",{name:"Series",exact:true}).waitFor();
});

test("the signed-out Afterglow recovery copies the full portal route without the local credential", async () => {
  await page.addInitScript(()=>Object.defineProperty(navigator,"clipboard",{value:{writeText:async (value:string)=>{(window as any).copied=value;}}}));
  await page.route(parent.url.origin+"/api/applications",route=>route.fulfill({json:{applications:[{id:"afterglow",name:"Afterglow",url:"https://probe.vicenti.net:8444/"}]}}));
  await page.route("https://probe.vicenti.net:8444/**",route=>route.fulfill({status:401,body:"Sign in"}));
  const link=outerUrl(nestedRoute);
  await page.goto(link);await page.getByRole("button",{name:"Copy Probe link"}).click();
  await page.getByRole("button",{name:"Probe link copied"}).waitFor();
  expect(await page.evaluate(()=>(window as any).copied)).toBe("https://probe.vicenti.net/deck/"+new URL(link).hash);
  expect(page.url()).toBe(link);
});

test("Afterglow keeps only the selected tab's state and one node across history and fresh tabs", async () => {
  const films = parent.url.href + "#/applications?app=afterglow&node=peer&route=series";
  await page.goto(films + "&app=other&node=self&route=discover&tab=films&q=wrong&section=connection&unused=1");
  await page.waitForFunction(() => document.title === "Series · Afterglow · Cyberdeck");
  expect(page.url()).toBe(films);
  const live = page.frames().find(f => f.url().startsWith(child.url.href))!;
  await live.evaluate(() => document.body.dataset.player = "retained");
  const length = await page.evaluate(() => history.length);
  const list = "#/applications?node=peer";
  expect(await page.locator("a[data-tv-frame-back]:visible").getAttribute("href")).toBe(list);
  const music = parent.url.href + "#/applications?app=afterglow&node=peer&section=archive&section=connection&tab=music";
  await page.evaluate(() => {
    location.hash = "#/applications?app=afterglow&app=other&tab=music&tab=films&node=peer&node=self&route=series&section=connection&section=archive&section=connection&unused=1";
  });
  await page.getByRole("button", { name: "Connect Spotify", exact: true }).waitFor();
  expect(page.url()).toBe(music);
  expect(await page.title()).toContain("Music archive · Connection details");
  expect(await page.locator("a[data-tv-frame-back]:visible").getAttribute("href")).toBe(list);
  await page.goBack();
  await page.waitForFunction(() => document.title === "Series · Afterglow · Cyberdeck");
  expect(page.url()).toBe(films);
  expect(await live.locator("body").getAttribute("data-player")).toBe("retained");
  await page.goForward();
  await page.getByRole("button", { name: "Connect Spotify", exact: true }).waitFor();
  expect(await page.evaluate(() => history.length)).toBe(length + 1);
  expect(page.url()).toBe(music);
  await page.reload();
  await page.getByRole("button", { name: "Connect Spotify", exact: true }).waitFor();
  expect(page.url()).toBe(music);
  expect(await page.locator("iframe[title=Afterglow]").count()).toBe(0);
  const fresh = await browser.newPage();
  try {
    await fresh.goto(films);
    await fresh.waitForFunction(() => document.title === "Series · Afterglow · Cyberdeck");
    expect(fresh.url()).toBe(films);
    await fresh.getByTestId("afterglow-tab-music").click();
    await fresh.getByRole("button", { name: "Connect Spotify", exact: true }).waitFor();
    expect(fresh.url()).toBe(parent.url.href + "#/applications?app=afterglow&node=peer&tab=music");
    await fresh.getByRole("link", { name: "Films & series", exact: true }).click();
    await fresh.waitForFunction(() => document.title === "Discover · Afterglow · Cyberdeck");
    expect(fresh.url()).toBe(parent.url.href + "#/applications?app=afterglow&node=peer&route=discover");
    const before = await fresh.evaluate(() => history.length);
    await fresh.getByRole("link", { name: "Films & series", exact: true }).click();
    expect(await fresh.evaluate(() => history.length)).toBe(before);
  } finally { await fresh.close(); }
});

test("Afterglow hides an unconfirmed previous view and restores the same player on Back", async () => {
  await page.goto(outerUrl("series"));
  await page.waitForFunction(() => document.title.startsWith("Series"));
  const live = page.frames().find(f => f.url().startsWith(child.url.href))!;
  await live.evaluate(() => { (window as any).holdParentRoute = true; document.body.dataset.player = "retained"; });
  const length = await page.evaluate(() => history.length);
  await page.evaluate(url => location.hash = new URL(url).hash, outerUrl(nestedRoute) + "&node=self");
  await live.waitForFunction(value => (window as any).pendingParentRoute === value, nestedRoute);
  expect(await page.getByTestId("afterglow-frame").isVisible()).toBe(false);
  expect(page.url()).toBe(outerUrl(nestedRoute));
  await page.getByRole("button", { name: "Retry connection" }).waitFor();
  expect(await page.title()).toBe("View unavailable · Afterglow · Cyberdeck");
  expect(await page.getByTestId("afterglow-frame").isVisible()).toBe(false);
  await live.evaluate(() => { (window as any).holdParentRoute = false; });
  await page.goBack();
  await afterglow().getByRole("heading", { name: "Series", exact: true }).waitFor();
  await page.waitForFunction(() => document.title.startsWith("Series"));
  expect(await live.locator("body").getAttribute("data-player")).toBe("retained");
  await page.goForward();
  await afterglow().getByRole("heading", { name: "Example Show · Season 2 · Episode 2" }).waitFor();
  expect(page.url()).toBe(outerUrl(nestedRoute));
  expect(await page.evaluate(() => history.length)).toBe(length + 1);
});

test("Afterglow accepts only the requested file and query when the child shortens an old ID", async () => {
  await page.goto(outerUrl("series"));
  await page.waitForFunction(() => document.title.startsWith("Series"));
  const live = page.frames().find(f => f.url().startsWith(child.url.href))!;
  await live.evaluate(() => { (window as any).holdParentRoute = true; document.body.dataset.player = "retained"; });
  const length = await page.evaluate(() => history.length);
  const id = "ABCDEF1234".repeat(4);
  const full = "watch/" + id + "/3?playlist=a%20b&entry=2";
  const short = "watch/abcdef1234/3?playlist=a+b&entry=2";
  const link = (route: string) => parent.url.href + "#/applications?" + new URLSearchParams({app:"afterglow",node:"peer",route});
  await page.evaluate(url => location.hash = new URL(url).hash, link(full));
  await live.waitForFunction(value => (window as any).pendingParentRoute === value, full);
  const reply = (route: string, title: string) => live.evaluate(({route,title}) => {
    parent.postMessage({type:"afterglow:title", route, title}, new URLSearchParams(location.search).get("cyberdeck")!);
  }, {route,title});
  await reply(short.replace("/3?", "/4?"), "Other file");
  await reply(short.replace("entry=2", "entry=1"), "Previous track");
  await reply(short.replace("abcdef1234", "abcdef123"), "Partial ID");
  await page.waitForTimeout(50);
  expect(page.url()).toBe(link(full));
  expect(await page.getByTestId("afterglow-frame").isVisible()).toBe(false);
  await reply(short, "The film · Afterglow");
  await page.waitForURL(link(short), {timeout:3000});
  expect(await page.title()).toBe("The film · Afterglow · Cyberdeck");
  expect(await page.getByTestId("afterglow-frame").isVisible()).toBe(true);
  expect(await page.evaluate(() => history.length)).toBe(length + 1);
  await live.evaluate(() => { (window as any).holdParentRoute = false; });
  await page.goBack();
  await page.waitForFunction(() => document.title.startsWith("Series"));
  await page.goForward();
  await afterglow().getByText(short, {exact:true}).waitFor();
  expect(await live.locator("body").getAttribute("data-player")).toBe("retained");
  expect(page.url()).toBe(link(short));
});

test("Afterglow never sends malformed playback addresses to a retained or new player", async () => {
  const bad = outerUrl("watch/abcdef1234/2/extra");
  await page.goto(bad);
  const issue = page.getByRole("heading", {name:"Invalid playback link"});
  await issue.waitFor({timeout:3000});
  expect(await page.title()).toBe("Invalid playback link · Afterglow · Cyberdeck");
  expect(await page.getByTestId("afterglow-frame").count()).toBe(0);
  await page.reload();
  await issue.waitFor();
  await page.getByRole("link", {name:"Go to library"}).click();
  await afterglow().getByText("library", {exact:true}).waitFor();
  const live = page.frames().find(f => f.url().startsWith(child.url.href))!;
  await live.evaluate(() => { document.body.dataset.player = "retained"; });
  await page.goBack();
  await issue.waitFor();
  expect(page.url()).toBe(bad);
  expect(await live.locator("#route").textContent()).toBe("library");
  expect(await page.getByTestId("afterglow-frame").isVisible()).toBe(false);
  await page.goForward();
  await afterglow().getByText("library", {exact:true}).waitFor();
  expect(await live.locator("body").getAttribute("data-player")).toBe("retained");
});

test("Afterglow Library filters preserve the node and cannot replace the parent origin or TV settings", async () => {
  const route = "library?tab=films&q=A+B%2BC&page=2";
  const link = parent.url.href + "#/applications?" + new URLSearchParams({app:"afterglow",node:"peer",route});
  await page.goto(outerUrl(route + "&cyberdeck=https%3A%2F%2Fother.invalid&tv=1") + "&node=peer");
  await page.waitForURL(link, {timeout:3000});
  await afterglow().getByText(route, {exact:true}).waitFor();
  const source = new URL((await page.getByTestId("afterglow-frame").getAttribute("src"))!);
  expect(source.hash).toBe("#" + route);
  expect(source.searchParams.get("cyberdeck")).toBe(parent.url.origin);
  await page.waitForFunction(() => document.title === "Films · Search: A B+C · Page 2 · Library · Afterglow · Cyberdeck");
  await afterglow().getByRole("button", {name:"Series"}).click();
  await page.waitForFunction(() => document.title === "Series · Afterglow · Cyberdeck");
  await page.goBack();
  await page.waitForFunction(() => document.title === "Films · Search: A B+C · Page 2 · Library · Afterglow · Cyberdeck");
  expect(page.url()).toBe(link);
});

test("Afterglow credit filters add one history entry per role, preserving the selected person and frame", async () => {
  const person = "person/Q42";
  await page.goto(outerUrl(person + "?role=All&role=Writer&unknown=1"));
  await page.waitForURL(outerUrl(person));
  await afterglow().getByText(person, { exact: true }).waitFor();
  const frame = page.frames().find(f => f.url().startsWith(child.url.href))!;
  const length = await page.evaluate(() => history.length);
  const select = (route: string) => frame.evaluate(route => {
    history.replaceState(null, "", "#" + route);
    parent.postMessage({ type: "afterglow:navigation", mode: "replace", route, title: "Ada · Afterglow" },
      new URLSearchParams(location.search).get("cyberdeck")!);
  }, route);
  await select(person + "?role=Writer");
  await page.waitForFunction(() => document.title === "Ada · Writer · Afterglow · Cyberdeck");
  await select(person + "?role=Writer");
  await select(person + "?role=Director");
  await page.waitForFunction(() => document.title === "Ada · Director · Afterglow · Cyberdeck");
  expect(await page.evaluate(() => history.length)).toBe(length + 2);
  await page.goBack();
  await frame.getByText(person + "?role=Writer", { exact: true }).waitFor();
  await page.goBack();
  await frame.getByText(person, { exact: true }).waitFor();
  await page.goForward();
  await frame.getByText(person + "?role=Writer", { exact: true }).waitFor();
  expect(await currentRoute()).toBe(person + "?role=Writer");
  expect(await page.evaluate(() => history.length)).toBe(length + 2);
  await select("person/Q43?role=invalid");
  await page.waitForURL(outerUrl("person/Q43"));
  await page.goBack();
  await frame.getByText(person, { exact: true }).waitFor();
  expect(await currentRoute()).toBe(person);
});

test("Screen remote shortcuts and history stay on the kiosk and retain its Afterglow player", async () => {
  // Two different browser contexts and origins, just like a paired phone and
  // the screen. Use the actual CDP stream, but only ever target this test page.
  const { createBrowserStreamHandlers } = await import("../src/daemon/browser");
  const { attachInputBridge } = await import("../desktop/input-bridge");
  const bundle = await Bun.build({entrypoints:["desktop/input-entry.ts"], target:"browser", format:"iife"});
  await attachInputBridge(page.context(), { origin: parent.url.origin, load: async () => null, save: async () => {} });
  await page.context().addInitScript({content:await bundle.outputs[0].text()});
  const kiosk = page;
  const manager = { get: async () => ({
    page:kiosk, context:kiosk.context(), name: "kiosk", dir: "", openedAt: 0,
  }) };
  const stream = createBrowserStreamHandlers(manager, "kiosk", { fixedViewport: true });
  const commands: InputMsg[] = [];
  const phone = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    fetch(req, server) {
      const path = new URL(req.url).pathname;
      if (path === "/api/kiosk/stream" && server.upgrade(req)) return;
      if (path === "/api/audio") return Response.json({ available: true, volume: 25, muted: false });
      return fetch(new URL(path, parent.url));
    },
    websocket: {
      open(ws) { void stream.onOpen(null, ws); },
      message(_ws, data) {
        const command = JSON.parse(String(data));
        commands.push(command);
        if (command.t === "nav" && new URL(command.url).origin !== parent.url.origin) return;
        void stream.onMessage({ data });
      },
      close() { void stream.onClose(); },
    },
  });
  const remote = await browser.newPage();
  page.setDefaultTimeout(8000);
  remote.setDefaultTimeout(8000);
  remote.on("pageerror", error => errors.push(error.message));
  const link = phone.url.href + "#/remote?mode=scroll";
  const initial = outerUrl(nestedRoute), home = parent.url.href + "#/fleet";
  const button = (name: string) => remote.getByRole("button", { name, exact: true });
  try {
    await page.goto(initial);
    const player = afterglow().locator("body");
    await afterglow().getByRole("heading", {name:"Example Show · Season 2 · Episode 2"}).waitFor();
    await player.evaluate(el => { el.dataset.session = "original"; });
    // The kiosk streams only every sixth painted frame.
    await page.evaluate(() => {
      const dot = document.createElement("div");
      dot.style.cssText = "position:fixed;inset:0 auto auto 0;width:3px;height:3px;background:white";
      document.body.append(dot);
      dot.animate([{opacity:0}, {opacity:1}], {duration:500, iterations:Infinity});
    });
    const count = await page.evaluate(() => history.length);
    await remote.goto(link);
    await remote.getByText("Connected", { exact: true }).waitFor();
    const remoteCount = await remote.evaluate(() => history.length);
    expect(commands).toEqual([]);
    await button("Home").click();
    await page.waitForURL(home, {timeout:5000});
    expect(commands[0]).toEqual({t:"nav", url:home});
    await button("Back").click();
    await page.waitForURL(initial, {timeout:5000});
    await afterglow().getByRole("heading", {name:"Example Show · Season 2 · Episode 2"}).waitFor();
    expect(await player.getAttribute("data-session")).toBe("original");
    await button("Forward").click();
    await page.waitForURL(home, {timeout:5000});
    await button("Afterglow").dblclick();
    await page.waitForURL(outerUrl("discover"), {timeout:5000});
    await afterglow().getByRole("heading", {name:"Discover"}).waitFor();
    await button("Afterglow").click();
    const canvas = remote.locator("canvas");
    await canvas.focus();
    await remote.keyboard.press("ArrowRight");
    await player.evaluate(el => {
      const dialog = document.createElement("dialog");
      dialog.textContent = "Temporary panel";
      el.append(dialog);
      dialog.showModal();
    });
    await remote.keyboard.press("Escape");
    await afterglow().locator("dialog[open]").waitFor({state:"hidden"});
    await button("Back").click();
    await page.waitForURL(home, {timeout:5000});
    await button("Forward").click();
    await page.waitForURL(outerUrl("discover"), {timeout:5000});
    expect(commands.filter(x => x.t === "nav").map(x => x.url)).toEqual([home, outerUrl("discover")]);
    expect(commands.filter(x => x.t === "key").map(x => [x.type,x.key])).toEqual([
      ["keyDown","ArrowRight"], ["keyUp","ArrowRight"], ["keyDown","Escape"], ["keyUp","Escape"],
    ]);
    expect(await player.getAttribute("data-session")).toBe("original");
    expect(await page.evaluate(() => history.length)).toBe(count + 2);
    expect(remote.url()).toBe(link);
    expect(await remote.title()).toBe("Scroll mode · Screen remote · Cyberdeck");
    expect(await remote.evaluate(() => history.length)).toBe(remoteCount);
    expect(errors).toEqual([]);
  } finally {
    await remote.close();
    phone.stop(true);
  }
}, 30000);
