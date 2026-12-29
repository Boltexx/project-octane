# Octane Lua API

In a regular profile, open **Settings > Automation**. Choose **Open sites** or **Web search** to try an example. Edit the script, enter optional input and choose **Preview**. Read the output and check each destination before choosing **Open tabs**. Octane keeps Settings in front and opens new tabs in the same profile.

Use **Save .lua** to keep a script on disk and **Load .lua** to open it again. The file contains only source code. Input and output are omitted. Save your changes before leaving the editor or switching profiles. Loading a script never runs it.

## Example

Save [project-search.lua](../examples/automation/project-search.lua) and load it in the editor. Try `tab restore` as input. Each destination will receive the search string if you open the tabs.

```lua
local query = octane.input()
if query == "" then query = "WebView2" end
octane.log("Current tabs: " .. octane.tab_count())
local term = octane.encode(query)
octane.open("https://github.com/Boltexx/project-octane/issues?q=" .. term)
octane.open("https://learn.microsoft.com/en-us/search/?terms=" .. term)
```

## API version 1

| Function | Behavior |
| --- | --- |
| `octane.input()` | Returns the input field as a string, empty by default. |
| `octane.tab_count()` | Returns a snapshot of the active space's tab count at preview time. |
| `octane.encode(text)` | Percent-encodes UTF-8 bytes for a URL component. Use it for query values, leaving the scheme and hostname intact. |
| `octane.open(url)` | Adds one HTTPS destination to the preview. Duplicates are allowed. A single invalid destination rejects the whole preview. |
| `octane.log(value)` | Shows one string, number or boolean in the output panel. A script can log without requesting tabs. |

Scripts use Lua 5.4.9. The environment includes `assert`, `error`, `ipairs`, `next`, `pairs`, `select`, `tonumber`, `tostring`, `type`, `_VERSION`, `table`, `utf8`, `math` without random functions and `string` without binary packing or bytecode dumping. The [Lua manual](https://www.lua.org/manual/5.4/) describes the language.

## Execution and limits

- Each preview starts a fresh process with a 4 MiB Lua allocation limit, a 500,000-instruction budget and a three-second process timeout. Errors discard the entire plan.
- The source must be UTF-8 text up to 32 KiB. Input is limited to 1,024 bytes. Output supports 32 messages of up to 512 bytes each.
- A script can request up to 12 complete HTTPS URLs of up to 2,048 bytes each. Credentials in URLs, internal browser origins, external protocols and local file addresses are rejected.
- The browser validates the destinations and displays their normalized forms. A single-use approval expires after two minutes. Editing the input or source clears the preview. Opening tabs consumes the reviewed list without running the script again. The browser rechecks profile ownership before opening tabs.
- The script API exposes no file access, operating system commands, network requests, cookies, credentials, history, tab URLs or page content. The process boundary limits failures and resource use. It does not provide an operating-system sandbox.

Treat scripts as code and review the destination list independently of the script's log messages. Opening an approved address makes a normal browser navigation with that profile's browsing state. Do not enter passwords, access tokens or other secrets as script input.

## Checking a Windows build

After building the [Windows executable](octane-performance.md#building-the-windows-installer), run `node desktop/windows/test-automation.mjs` from the repository root. This runs the embedded interpreter from the versioned release directory. It checks both editor examples, the project search script, UTF-8 input, invalid requests and execution limits without opening a browser profile or visiting any site.

To check the interface, use a temporary regular profile. Search Settings for `Lua`, preview **Open sites** and verify that no tabs open yet. Edit the script to clear the preview, preview it again and choose **Open tabs**. Settings should stay in front with two new background tabs. Save and reload a local script, then switch profiles and confirm that the draft, input and approval are gone.
