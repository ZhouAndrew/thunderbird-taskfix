const vm = require("node:vm");
const fs = require("node:fs");
const assert = require("node:assert/strict");

const old = {isActive: false, id: "ZhouAndrew.thunderbird-taskfix-lab@addons.thunderbird.net"};
const win = {location: {href: "chrome://messenger/content/messenger.xhtml"}};
let registered = null;
let listener = null;
let installs = 0;
let removals = 0;
const addonManager = {
  async getAddonByID() { return old; },
  addAddonListener(value) { listener = value; },
  removeAddonListener(value) { assert.equal(listener, value); listener = null; },
};
const services = {
  "@mozilla.org/moz/jssubscript-loader;1": {
    loadSubScript(url, window) {
      assert.equal(url, "local/content/task-bulk-edit.js");
      installs++;
      window.__taskBulkEditCleanup = () => {
        removals++;
        delete window.__taskBulkEditCleanup;
      };
    },
  },
  "@mozilla.org/appshell/window-mediator;1": {getEnumerator: () => [win]},
  "@mozilla.org/observer-service;1": {
    notifyObservers(subject, name) { assert.equal(name, "startupcache-invalidate"); },
  },
};
const modules = {
  "ExtensionCommon.sys.mjs": {
    ExtensionCommon: {ExtensionAPI: class {
      extension = {id: "test", rootURI: {resolve: value => "local/" + value}};
    }},
  },
  "ExtensionSupport.sys.mjs": {
    ExtensionSupport: {
      registerWindowListener(id, value) { assert.equal(registered, null); registered = value; },
      unregisterWindowListener() { registered = null; },
    },
  },
  "AddonManager.sys.mjs": {AddonManager: addonManager},
  "Timer.sys.mjs": {setInterval, clearInterval},
};
const context = {
  console,
  ChromeUtils: {importESModule: uri => modules[uri.split("/").at(-1)]},
  Cc: Object.fromEntries(Object.entries(services).map(([k,v]) => [k, {getService: () => v}])),
  Ci: {},
};
vm.createContext(context);
vm.runInContext(fs.readFileSync(__dirname + "/api/implementation.js", "utf8"), context);
(async () => {
  const api = new context.TaskBulkEdit();
  api.onStartup();
  await new Promise(setImmediate);
  assert.equal(installs, 1);
  registered.onLoadWindow(win);
  assert.equal(installs, 1);
  listener.onEnabling(old);
  assert.equal(removals, 1);
  old.isActive = true;
  listener.onEnabled(old);
  await new Promise(setImmediate);
  assert.equal(installs, 1);
  old.isActive = false;
  listener.onDisabled(old);
  await new Promise(setImmediate);
  assert.equal(installs, 2);
  api.onShutdown(false);
  assert.equal(removals, 2);
  assert.equal(listener, null);
  assert.equal(registered, null);
  console.log("PASS: startup, repeated window load, coexistence, reactivation and shutdown");
})().catch(error => { console.error(error); process.exit(1); });
