export function routeHash(view: string, params: URLSearchParams | Record<string, string> = {}): string {
  const q = new URLSearchParams(params);
  q.sort();
  return `#/${view}${q.size ? `?${q}` : ""}`;
}
