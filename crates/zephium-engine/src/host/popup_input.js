(() => {
  // Chromium exposes isTrusted on each Event instance.
  const descriptor = Object.getOwnPropertyDescriptor(new Event('click'), 'isTrusted')
    ?? Object.getOwnPropertyDescriptor(Event.prototype, 'isTrusted');
  const add = EventTarget.prototype.addEventListener;
  const apply = Reflect.apply;
  const webview = globalThis.chrome && globalThis.chrome.webview;
  const postMessage = webview && webview.postMessage;
  if (!descriptor || typeof descriptor.get !== 'function' ||
      typeof add !== 'function' || !webview || typeof postMessage !== 'function') return;
  const isTrusted = descriptor.get;
  const token = __TOKEN__;
  const report = event => {
    try {
      if (apply(isTrusted, event, [])) apply(postMessage, webview, [token]);
    } catch (_) {}
  };
  apply(add, window, ['pointerdown', report, true]);
  apply(add, window, ['keydown', report, true]);
})();
