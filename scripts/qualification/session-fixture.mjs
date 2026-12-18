import { createServer } from "node:http";
import { loginStages, loginMatches, transition } from "./session-cookies.mjs";

export function sessionFixture(key) {
  const basePath = `/${key}`;
  const reports = new Map();
  const arrivalChecks = new Map();
  const consumedMutations = new Set();

  const page = `<!doctype html><meta charset="utf-8"><title>Octane Browser session fixture</title>
<h1>Octane Browser session fixture</h1><p id="status">Working…</p>
<script src="${basePath}/check.js"></script>`;
  const script = `
const stage = location.pathname.split("/").at(-1);
const mutation = stage === "seed" ? "set" : stage === "logout" ? "clear" : "read";
async function indexedState() {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("session-fixture", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("test");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("test", mutation === "read" ? "readonly" : "readwrite");
      const store = tx.objectStore("test");
      if (mutation === "set") store.put("seeded", "state");
      if (mutation === "clear") store.delete("state");
      const read = store.get("state");
      tx.oncomplete = () => resolve(read.result === "seeded");
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}
async function check() {
  if (mutation === "set") localStorage.setItem("fixture-state", "seeded");
  if (mutation === "clear") localStorage.removeItem("fixture-state");
  const local = localStorage.getItem("fixture-state") === "seeded";
  const indexed = await indexedState();
  await fetch(location.pathname + "/report", {
    method: "POST",
    body: JSON.stringify({ local, indexed }),
  });
  document.querySelector("#status").textContent = "Recorded";
}
check().catch(() => { document.querySelector("#status").textContent = "Storage failed"; });
`;

  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "GET" && req.url === `${basePath}/check.js`) {
      res.setHeader("Content-Type", "text/javascript; charset=utf-8");
      res.end(script);
      return;
    }
    if (req.method === "GET" && req.url === `${basePath}/login`) {
      res.writeHead(303, { Location: `${basePath}/seed` }).end();
      return;
    }
    const [empty, pathKey, stage, report, extra] = req.url.split("/");
    const login = loginStages.get(stage);
    if (empty !== "" || pathKey !== key || !login || extra !== undefined) {
      res.writeHead(404).end();
      return;
    }
    if (req.method === "POST" && report === "report") {
      try {
        let raw = "";
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > 200) break;
        }
        const { local, indexed } = JSON.parse(raw);
        if (typeof local !== "boolean" || typeof indexed !== "boolean")
          throw new Error();
        const cookies = new Set((req.headers.cookie ?? "").split(/;\s*/u));
        if (!reports.has(stage))
          reports.set(stage, {
            persistent: !loginMatches(req.headers.cookie, null),
            loginMatches: loginMatches(req.headers.cookie, login.after),
            arrivalMatches: arrivalChecks.get(stage) === true,
            sessionOnly: cookies.has("edenium_fixture_session=synthetic"),
            local,
            indexed,
          });
        res.writeHead(204).end();
      } catch {
        res.writeHead(400).end();
      }
      return;
    }
    if (req.method !== "GET" || report !== undefined) {
      res.writeHead(404).end();
      return;
    }
    // Inspect the first navigation too. A successful report cannot hide a
    // missing cookie on the request that originally loaded the page.
    if (!arrivalChecks.has(stage)) {
      arrivalChecks.set(stage, loginMatches(req.headers.cookie, login.before));
    }
    if (login.before !== login.after) {
      // Octane Browser may restore the old tab before opening the new command-line URL.
      // A restored mutation must never re-log in or re-log out the fixture.
      if (consumedMutations.has(stage)) {
        res.writeHead(410).end("This fixture action already ran.");
        return;
      }
      consumedMutations.add(stage);
      const changes = transition(stage, req.headers.cookie, basePath);
      if (changes.length > 0) res.setHeader("Set-Cookie", changes);
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; frame-ancestors 'none'",
    );
    res.end(page);
  });
  return { server, reports, basePath };
}
