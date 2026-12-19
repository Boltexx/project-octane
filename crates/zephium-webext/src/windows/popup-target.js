(() => {
  const binding = __ZEPHIUM_BINDING__;
  if (location.protocol !== 'chrome-extension:' || location.host !== binding.extensionId ||
      globalThis.chrome?.runtime?.id !== binding.extensionId ||
      !Number.isInteger(binding.tabId) || binding.tabId < 0 ||
      !Number.isInteger(binding.windowId) || binding.windowId < 0) return;

  // WebView2 gives the popup its own native window. A password manager using
  // WINDOW_ID_CURRENT or getCurrent() must still address the page that opened it.
  const {tabs, windows} = chrome;
  const current = windows?.WINDOW_ID_CURRENT;
  const isCurrent = id => Number.isInteger(current) && id === current;
  const get = windows?.get;
  if (typeof get === 'function' && typeof windows.getCurrent === 'function') {
    windows.getCurrent = function (...args) {
      return Reflect.apply(get, windows, [binding.windowId, ...args]);
    };
    windows.get = function (id, ...args) {
      return Reflect.apply(get, windows, [isCurrent(id) ? binding.windowId : id, ...args]);
    };
  }
  const original = tabs?.query;
  if (typeof original !== 'function') return;
  // The host binds one tab per controller. A stale or ambiguous result is
  // never a replacement target. Keep the native error path intact.
  const bound = results => {
    if (!Array.isArray(results)) return results;
    return results.length === 1 && results[0]?.id === binding.tabId &&
      results[0].windowId === binding.windowId ? results : [];
  };
  tabs.query = function (query, ...rest) {
    if (!query || query.currentWindow === false || query.lastFocusedWindow === false ||
        (query.windowId === undefined
          ? query.active !== true && query.currentWindow !== true && query.lastFocusedWindow !== true
          : !isCurrent(query.windowId) && query.windowId !== binding.windowId))
      return Reflect.apply(original, this, [query, ...rest]);
    const target = {...query, windowId: binding.windowId};
    delete target.currentWindow;
    delete target.lastFocusedWindow;
    const callback = rest[0];
    if (typeof callback === 'function') {
      rest[0] = function (results) { return callback(bound(results)); };
      return Reflect.apply(original, this, [target, ...rest]);
    }
    return Reflect.apply(original, this, [target, ...rest]).then(bound);
  };
})();
