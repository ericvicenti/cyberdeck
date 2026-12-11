import { language } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";

export type EditorAnchor = { from: number; to: number; label: string };

export function locateEditorAnchor(state: EditorState, path: string, anchor: string): EditorAnchor | undefined {
  const lines = /^L([1-9]\d*)(?:-L?([1-9]\d*))?$/i.exec(anchor);
  if (lines) {
    const first = Number(lines[1]), last = Number(lines[2] || lines[1]);
    if (first > last || last > state.doc.lines) return;
    return { from: state.doc.line(first).from, to: state.doc.line(last).to,
      label: first === last ? `Line ${first}` : `Lines ${first}–${last}` };
  }
  if (!/\.(?:md|markdown)$/i.test(path)) return;
  const parser = state.facet(language)?.parser;
  if (!parser) return;
  // Ask the document's own Markdown parser so fenced examples and other
  // non-heading blocks never take part in duplicate heading numbering.
  const used = new Set<string>();
  let found: EditorAnchor | undefined;
  parser.parse(state.doc.toString()).iterate({enter(node) {
    if (found) return false;
    if (!/^(ATX|Setext)Heading[1-6]$/.test(node.name)) return;
    const heading = state.doc.sliceString(node.from,node.to)
      .replace(/^\s{0,3}#{1,6}\s+/, "").replace(/\n[=-]+\s*$/, "").replace(/\s+#+\s*$/, "")
      .replace(/!?\[([^\]]*)\]\([^)]+\)/g, "$1").replace(/<[^>]+>/g, "").trim();
    const slug = heading.toLowerCase().replace(/[^\p{L}\p{N}\p{M}_\s-]/gu, "").replace(/\s/g, "-");
    let id = slug;
    for (let i=1; used.has(id); i++) id = slug + "-" + i;
    used.add(id);
    if (id === anchor) found = { from: node.from, to: node.to, label: heading };
    return false;
  }});
  return found;
}
