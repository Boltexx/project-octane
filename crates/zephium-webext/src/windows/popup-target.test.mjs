import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('./popup-target.js', import.meta.url), 'utf8');
const extensionId = 'a'.repeat(32);
const owner = {id: 15, windowId: 7, active: true};
const popup = {id: 18, windowId: 8, active: true};
const binding = {extensionId, tabId: owner.id, windowId: owner.windowId};

function fixture({protocol = 'chrome-extension:', host = extensionId, id = extensionId, target = binding} = {}) {
  const state = {queries: [], results: [owner], error: null};
  const runtime = {id};
  const windows = {
    WINDOW_ID_CURRENT: -2,
    getCurrent: async () => ({id: popup.windowId}),
    get(id, options, callback) {
      assert.equal(this, windows);
      if (typeof options === 'function') callback = options;
      const result = {id: id === -2 ? popup.windowId : id};
      if (options?.populate) result.tabs = [owner];
      if (callback) return callback(result);
      return Promise.resolve(result);
    }
  };
  const tabs = {
    query(query, callback) {
      state.queries.push(query);
      if (state.error) {
        if (!callback) return Promise.reject(state.error);
        runtime.lastError = state.error;
        try { callback(); } finally { delete runtime.lastError; }
        return;
      }
      const results = query.windowId === owner.windowId ? state.results : [popup];
      if (callback) { callback(results); return; }
      return Promise.resolve(results);
    }
  };
  const chrome = {runtime, windows, tabs};
  const nativeQuery = tabs.query, nativeCurrent = windows.getCurrent;
  vm.runInNewContext(source.replace('__ZEPHIUM_BINDING__', JSON.stringify(target)),
    {location: {protocol, host}, chrome});
  return {state, tabs, windows, runtime, nativeQuery, nativeCurrent};
}

test('active page, current window and current-window sentinel resolve to the page behind the popup', async () => {
  const {tabs, windows, state} = fixture();
  for (const selector of [{active: true}, {currentWindow: true}, {lastFocusedWindow: true},
    {windowId: windows.WINDOW_ID_CURRENT}, {windowId: owner.windowId}]) {
    const query = Object.freeze({active: true, url: 'https://example.test/*', ...selector});
    assert.deepEqual(await tabs.query(query), [owner]);
    let response;
    assert.equal(tabs.query(query, result => { response = result; }), undefined);
    assert.deepEqual(response, [owner]);
    assert.deepEqual({...state.queries.at(-1)}, {active: true, windowId: owner.windowId, url: query.url});
  }
  assert.deepEqual(await tabs.query({currentWindow: true}), [owner]);
  assert.deepEqual(await windows.getCurrent({populate: true}), {id: owner.windowId, tabs: [owner]});
  assert.equal((await windows.get(windows.WINDOW_ID_CURRENT)).id, owner.windowId);
  let callbackId;
  windows.getCurrent(win => { callbackId = win.id; });
  assert.equal(callbackId, owner.windowId);
  assert.equal((await windows.get(82)).id, 82);
});

test('stale or ambiguous targets return no match and native failures remain visible', async () => {
  const {state, tabs, runtime} = fixture();
  for (const results of [[], [popup], [owner, popup], [{...owner, id: 21}], [{...owner, windowId: 21}]]) {
    state.results = results;
    assert.equal((await tabs.query({active: true})).length, 0);
    let count;
    tabs.query({active: true}, values => { count = values.length; });
    assert.equal(count, 0);
  }
  state.error = new Error('No such window');
  await assert.rejects(tabs.query({active: true}), state.error);
  let error;
  tabs.query({active: true}, values => {
    assert.equal(values, undefined);
    error = runtime.lastError;
  });
  assert.equal(error, state.error);
  assert.equal(runtime.lastError, undefined);
});

test('unscoped, excluded and other window queries stay native', async () => {
  const {tabs, state} = fixture();
  for (const query of [{}, {active: false}, {active: true, windowId: 123},
    {active: true, currentWindow: false}, {active: true, lastFocusedWindow: false}]) {
    await tabs.query(query);
    assert.equal(state.queries.at(-1), query);
  }
});

test('unrelated origins, foreign extension contexts and invalid controller ids are ignored', () => {
  for (const args of [{protocol: 'https:'}, {host: 'other'}, {id: 'other'},
    {target: {...binding, tabId: -1}}, {target: {...binding, windowId: -2}}]) {
    const {tabs, windows, nativeQuery, nativeCurrent} = fixture(args);
    assert.equal(tabs.query, nativeQuery);
    assert.equal(windows.getCurrent, nativeCurrent);
  }
});
