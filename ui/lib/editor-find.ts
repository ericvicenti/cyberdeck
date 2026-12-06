import { Transaction } from "@codemirror/state";
import { closeSearchPanel, getSearchQuery, openSearchPanel, searchPanelOpen, SearchQuery, setSearchQuery } from "@codemirror/search";
import { EditorView, type ViewUpdate } from "@codemirror/view";
import { updateParams } from "./navigation";

/** Only published search controls participate in browser history. Replacement
 * text, ordinary cursors, selections for editing, and document edits stay local. */
export function publishEditorFind(update: ViewUpdate, params: URLSearchParams) {
  const open = searchPanelOpen(update.state);
  const toggled = open !== searchPanelOpen(update.startState);
  if (!open) {
    if (toggled) updateParams({ panel: null, q: null, case: null, regex: null, word: null, match: null });
    return;
  }
  const query = getSearchQuery(update.state), prior = getSearchQuery(update.startState);
  const optionsChanged = query.caseSensitive !== prior.caseSensitive || query.regexp !== prior.regexp || query.wholeWord !== prior.wholeWord;
  if (toggled || optionsChanged || query.search !== prior.search) {
    updateParams({ panel: "find", q: query.search, case: query.caseSensitive ? "1" : null,
      regex: query.regexp ? "1" : null, word: query.wholeWord ? "1" : null, match: null },
      toggled || optionsChanged ? "push" : "edit");
  } else if (update.transactions.some(tr => tr.annotation(Transaction.userEvent) === "select.search")) {
    updateParams({ match: String(update.state.selection.main.from) });
  } else if ((update.docChanged || update.selectionSet) && params.has("match")) {
    updateParams({ match: null }, "replace");
  }
}


/** Apply a parent route to the existing editor without replacing its buffer or
 * undo history. Use the same matcher that powers the visible Find controls. */
export function applyEditorFind(view: EditorView, params: URLSearchParams): string {
  const open = searchPanelOpen(view.state);
  if (params.get("panel") !== "find") {
    if (open) closeSearchPanel(view);
    return "";
  }
  const previous = getSearchQuery(view.state);
  if (!open) openSearchPanel(view);
  const query = new SearchQuery({
    search: params.get("q") || "", caseSensitive: params.has("case"), regexp: params.has("regex"),
    wholeWord: params.has("word"), replace: previous.replace,
  });
  if (!getSearchQuery(view.state).eq(query)) view.dispatch({ effects: setSearchQuery.of(query) });
  if (query.search && !query.valid) return "Invalid search expression";
  const offset = params.get("match");
  if (offset !== null && query.valid) {
    const from = Number(offset);
    const hit = from <= view.state.doc.length && query.getCursor(view.state, from).next();
    if (!hit || hit.done || hit.value.from !== from) return "Search match not found";
    const { to } = hit.value;
    const selected = view.state.selection.main;
    if (selected.from !== from || selected.to !== to)
      view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: "center" }) });
  }
  return "";
}
