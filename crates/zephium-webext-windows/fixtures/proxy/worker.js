// Only this fixture's own popup can choose a local listener. The special
// bypass rule includes loopback in the test so no external host is needed.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (
    sender.id !== chrome.runtime.id ||
    sender.url !== chrome.runtime.getURL("popup.html")
  )
    return;
  const port = message?.port;
  (async () => {
    const settings = chrome.proxy.settings;
    if (port === null) {
      await settings.clear({ scope: "regular" });
      return (
        (await settings.get({})).levelOfControl ===
        "controllable_by_this_extension"
      );
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
    await settings.set({
      scope: "regular",
      value: {
        mode: "fixed_servers",
        rules: {
          singleProxy: { scheme: "http", host: "127.0.0.1", port },
          bypassList: ["<-loopback>"],
        },
      },
    });
    const state = await settings.get({});
    return (
      state.levelOfControl === "controlled_by_this_extension" &&
      state.value.rules.singleProxy.port === port
    );
  })().then(reply, () => reply(false));
  return true;
});
