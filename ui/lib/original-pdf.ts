export const sidebars = ["", "pages", "outline", "attachments", "layers"];
export const scrollModes = ["", "horizontal", "wrapped", "page"];
export const spreads = ["", "odd", "even"];
export const findFlags = ["caseSensitive", "entireWord", "highlightAll", "matchDiacritics"] as const;

export function originalControls(params: URLSearchParams) {
  const values = new URLSearchParams();
  for (const [key, allowed] of [["sidebar", sidebars], ["scroll", scrollModes], ["spread", spreads]] as const) {
    const value = params.get(key);
    if (value && allowed.includes(value)) values.set(key, value);
  }
  if (params.get("properties") === "1") values.set("properties", "1");
  if (params.has("find")) {
    values.set("find", params.get("find")!);
    const hit = params.get("hit");
    if (params.get("find") && hit && /^\d+$/.test(hit) && Number.isSafeInteger(Number(hit)) && Number(hit) > 1) {
      values.set("hit", String(Number(hit)));
    }
    for (const flag of findFlags) if (params.get(flag) === "1") values.set(flag, "1");
  }
  return values;
}
