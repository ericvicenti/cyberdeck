import { routeHash } from "./navigation";

export type MarkdownSource = { path: string; node?: string };

/** Resolve a link in a file-backed Markdown document on the machine that supplied it. */
export function documentLink(href: string, source?: MarkdownSource): string {
  if (!source?.path.startsWith("/") || !href || href.startsWith("#/") || href.startsWith("//") ||
      /^[a-z][a-z0-9+.-]*:/i.test(href)) return href;
  try {
    const base = new URL("file:///");
    base.pathname = source.path.split("/").map(encodeURIComponent).join("/");
    const homeRelative = href.startsWith("~/");
    const link = new URL(homeRelative ? href.slice(1) : href, base);
    if (link.protocol !== "file:" || link.host || link.search) return href;
    const path = (homeRelative ? "~" : "") + decodeURIComponent(link.pathname);
    const directory = path.endsWith("/");
    const anchor = decodeURIComponent(link.hash.slice(1));
    return routeHash(directory ? "files" : "edit", {
      path: directory ? path.replace(/\/$/, "") || "/" : path,
      ...(source.node ? { node: source.node } : {}),
      ...(!directory && anchor ? { anchor } : {}),
    });
  } catch {
    return href;
  }
}
