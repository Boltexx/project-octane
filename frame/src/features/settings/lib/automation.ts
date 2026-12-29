export const examples = {
  sites: `local sites = {
  "https://github.com/Boltexx/project-octane",
  "https://www.lua.org/"
}

for _, url in ipairs(sites) do
  octane.open(url)
end`,
  search: `local query = octane.input()
if query == "" then query = "Lua" end

octane.log(query)
octane.open("https://duckduckgo.com/?q=" .. octane.encode(query))`,
};

const utf8 = new TextEncoder();

export function withinLimits(source: string, input: string) {
  // Avoid allocating an encoded copy of an already oversized paste.
  return (
    source.length <= 32 * 1024 &&
    input.length <= 1024 &&
    utf8.encode(source).length <= 32 * 1024 &&
    utf8.encode(input).length <= 1024
  );
}
