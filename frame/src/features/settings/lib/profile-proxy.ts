// Reject malformed drafts before sending them. Rust checks the address again
// and admits only changes to the focused profile.
export function validProxyAddress(address: string): boolean {
  const colon = address.lastIndexOf(":");
  if (colon < 1) return false;
  const host = address.slice(0, colon);
  const port = address.slice(colon + 1);
  if (!/^[1-9][0-9]{0,4}$/u.test(port) || Number(port) > 65535) return false;
  if (/^\[[a-fA-F0-9:.]+\]$/u.test(host)) {
    try {
      return new URL(`http://${host}/`).hostname.startsWith("[");
    } catch {
      return false;
    }
  }
  const parts = host.split(".");
  if (/^[0-9]+$/u.test(parts.at(-1) ?? "")) {
    return (
      parts.length === 4 &&
      parts.every((part) => /^(?:0|[1-9][0-9]{0,2})$/u.test(part) && Number(part) <= 255)
    );
  }
  return (
    host.length <= 253 &&
    parts.every((part) => /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/u.test(part))
  );
}

export function profileRoutes(raw: string): Map<string, string> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const routes = new Map<string, string>();
    for (const [id, route] of Object.entries(parsed)) {
      if (typeof route !== "string") return null;
      if (route !== "system") {
        const [mode, address, extra] = route.split(" ");
        if (
          (mode !== "http" && mode !== "socks5") ||
          !address ||
          extra !== undefined ||
          !validProxyAddress(address)
        )
          return null;
      }
      routes.set(id, route);
    }
    return routes;
  } catch {
    return null;
  }
}

export function updatedProfileRoutes(routes: Map<string, string>, owner: string, value: string) {
  const next = new Map(routes);
  if (value === "inherit") next.delete(owner);
  else next.set(owner, value);
  // Match the native BTreeMap order for exact preference readback.
  return JSON.stringify(
    Object.fromEntries([...next.keys()].sort().map((id) => [id, next.get(id)])),
  );
}
