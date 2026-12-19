// cargo build --locked -p zephium-webext-windows --features lab --bin webext-lab-windows
// node --test crates/zephium-webext/tests/windows-popup.native.mjs
// A synthetic per-tab fill exercises WebView2 using a local extension and disposable profiles.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const lab = join(root, 'target/debug/webext-lab-windows.exe');
const fill = `
  const current = chrome.windows.WINDOW_ID_CURRENT;
  const query = {active: true, windowId: current};
  const [tab] = await chrome.tabs.query(query);
  const [callbackTab] = await new Promise(resolve => chrome.tabs.query(query, resolve));
  const win = await chrome.windows.getCurrent({populate: true});
  const byId = await chrome.windows.get(current);
  if (!tab || tab.url !== '$ORIGIN/first' || tab.windowId !== $HUMAN_WINDOW ||
      tab.id !== callbackTab?.id || win.id !== tab.windowId || win.tabs[0]?.id !== tab.id ||
      byId.id !== win.id) throw new Error('Wrong popup target');
  const [run] = await chrome.scripting.executeScript({
    target: {tabId: tab.id},
    func: () => {
      const field = document.querySelector('textarea');
      field.value = 'octane-fixture';
      return field.value;
    }
  });
  return {id: tab.id, value: run.result};
`;
const read = `return {
  filled: document.querySelector('textarea').value === 'octane-fixture',
  injected: !!document.documentElement.dataset.zephiumExtension
}`;
const scenario = [
  {load: 'crates/zephium-webext-windows/fixtures/diagnostic', label: 'extension'},
  {navigate: '$ORIGIN/first'},
  {view: 'tab2'}, {in: 'tab2', navigate: '$ORIGIN/second'},
  {view: 'other', profile: 'LabSecond'}, {in: 'other', navigate: '$ORIGIN/first'},
  {view: 'manager'}, {in: 'manager', popup: true}, {sleep: 1200},
  {in: 'manager', capture_human: true, label: 'binding'},
  {view: 'popup', target_human: true}, {in: 'popup', popup: true}, {sleep: 800},
  {in: 'popup', eval: fill, label: 'fill'},
  {in: 'other', list: true, label: 'other extensions'},
  ...['tab1', 'tab2', 'other'].map(tab => ({in: tab, eval: read, label: tab}))
];

test('WebView2 maps popup requests to the bound tab and keeps a second profile isolated',
  {skip: process.platform !== 'win32'}, () => {
    const dir = mkdtempSync(join(root, 'target/popup-'));
    const path = join(dir, 'scenario.json');
    writeFileSync(path, JSON.stringify(scenario));
    const log = execFileSync(lab, [path, join(dir, 'lab')], {
      cwd: root, encoding: 'utf8', windowsHide: true, timeout: 90000
    });
    writeFileSync(join(dir, 'result.jsonl'), log);
    const events = log.trim().split(/\r?\n/).map(line => JSON.parse(line));
    const steps = events.filter(event => event.kind === 'step').map(event => event.value);
    assert.equal(steps.length, scenario.length);
    for (const step of steps) assert.ok(step.ok, step.error);
    const result = label => steps.find(step => step.label === label).result;
    const value = label => result(label).result.value;
    assert.deepEqual(value('fill'), {id: result('binding').tabId, value: 'octane-fixture'});
    assert.deepEqual(value('tab1'), {filled: true, injected: true});
    assert.deepEqual(value('tab2'), {filled: false, injected: true});
    assert.deepEqual(value('other'), {filled: false, injected: false});
    assert.ok(!result('other extensions').some(item => item.id === result('extension').id));
  });
