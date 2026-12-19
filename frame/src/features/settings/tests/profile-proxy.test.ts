import { expect, it } from "vitest";
import { profileRoutes, updatedProfileRoutes, validProxyAddress } from "../lib/profile-proxy";

it("accepts bare hosts, IPv4 and bracketed IPv6 with a canonical port", () => {
  for (const address of [
    "host:1",
    "Proxy.Example.com:3128",
    "[2001:db8::5]:65535",
    "127.0.0.1:8080",
    "[::ffff:127.0.0.1]:1080",
  ])
    expect(validProxyAddress(address), address).toBe(true);
});

it("rejects credentials, schemes, switch arguments and malformed addresses", () => {
  for (const address of [
    "one:pass@host:80",
    "http://host:80",
    "host:80 --no-sandbox",
    "host:0",
    "host:080",
    "host:65536",
    "host.123:80",
    "host..test:80",
    "foo-.com:80",
    "127.0.0.01:80",
    "127.1:8080",
    "[123:xy]:80",
    "[::1]:-1",
    "::1:1080",
    "host/path:80",
  ])
    expect(validProxyAddress(address), address).toBe(false);
});

it("keeps the previous projection intact and serializes in native profile order", () => {
  const first = "01J00000000000000000000001";
  const second = "01J00000000000000000000002";
  const routes = new Map([[second, "system"]]);
  const json = updatedProfileRoutes(routes, first, "http localhost:80");
  expect(json).toBe(JSON.stringify({ [first]: "http localhost:80", [second]: "system" }));
  expect(profileRoutes(json)?.get(first)).toBe("http localhost:80");
  expect(routes.has(first)).toBe(false);
  expect(updatedProfileRoutes(routes, second, "inherit")).toBe("{}");
  for (const value of [
    "[]",
    "null",
    "{",
    '{"one":"http host:0"}',
    '{"one":"socks5 host:80 bad"}',
  ]) {
    expect(profileRoutes(value)).toBeNull();
  }
});
