// Only the synthetic loopback fixture uses these names and values. Keep raw
// headers out of the report, including on failure.
const name = "edenium_fixture_login=";

function loginValues(header) {
  return (header ?? "")
    .split(/;\s*/u)
    .filter((entry) => entry.startsWith(name));
}

export const loginStages = new Map([
  ["seed", { before: null, after: "synthetic" }],
  ["verify1", { before: "synthetic", after: "synthetic" }],
  ["verify2", { before: "synthetic", after: "rotated" }],
  ["verify3", { before: "rotated", after: "rotated" }],
  ["isolate", { before: null, after: null }],
  ["logout", { before: "rotated", after: null }],
  ["cleared", { before: null, after: null }],
]);

export function loginMatches(header, expected) {
  const entries = loginValues(header);
  return expected === null
    ? entries.length === 0
    : entries.length === 1 && entries[0] === name + expected;
}

export function transition(stage, header, path) {
  const flags = `Path=${path}; HttpOnly; SameSite=Lax`;
  switch (stage) {
    case "seed":
      return [
        `${name}synthetic; ${flags}; Max-Age=86400`,
        `edenium_fixture_session=synthetic; ${flags}`,
      ];
    case "verify2":
      // Never replace a missing login with a valid one during a restart.
      return loginMatches(header, "synthetic")
        ? [`${name}rotated; ${flags}; Max-Age=86400`]
        : [];
    case "logout":
      return [
        `${name}; ${flags}; Max-Age=0`,
        `edenium_fixture_session=; ${flags}; Max-Age=0`,
      ];
    default:
      return [];
  }
}
