local query = octane.input()
if query == "" then query = "WebView2" end
octane.log("Current tabs: " .. octane.tab_count())
local term = octane.encode(query)
octane.open("https://github.com/Boltexx/project-octane/issues?q=" .. term)
octane.open("https://learn.microsoft.com/en-us/search/?terms=" .. term)
