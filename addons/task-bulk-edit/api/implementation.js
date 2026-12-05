"use strict";

var { ExtensionCommon } = ChromeUtils.importESModule(
  "resource://gre/modules/ExtensionCommon.sys.mjs"
);
var { ExtensionSupport } = ChromeUtils.importESModule(
  "resource:///modules/ExtensionSupport.sys.mjs"
);
var { AddonManager } = ChromeUtils.importESModule(
  "resource://gre/modules/AddonManager.sys.mjs"
);
var { setInterval, clearInterval } = ChromeUtils.importESModule(
  "resource://gre/modules/Timer.sys.mjs"
);

const MESSENGER_URL = "chrome://messenger/content/messenger.xhtml";
const ASSISTANT_ID = "ZhouAndrew.thunderbird-taskfix-lab@addons.thunderbird.net";
const scriptLoader = Cc["@mozilla.org/moz/jssubscript-loader;1"].getService(
  Ci.mozIJSSubScriptLoader
);
const windows = Cc["@mozilla.org/appshell/window-mediator;1"].getService(
  Ci.nsIWindowMediator
);
const observers = Cc["@mozilla.org/observer-service;1"].getService(
  Ci.nsIObserverService
);

this.TaskBulkEdit = class extends ExtensionCommon.ExtensionAPI {
  enabled = false;
  stopped = false;
  windowListener = false;
  retry = null;
  revision = 0;

  getAPI() {
    return { TaskBulkEdit: {} };
  }

  onStartup() {
    this.addonListener = {
      onEnabling: addon => {
        if (addon.id !== ASSISTANT_ID) return;
        this.revision++;
        this.setEnabled(false);
      },
      onEnabled: addon => this.refreshFor(addon),
      onDisabled: addon => this.refreshFor(addon),
      onUninstalled: addon => this.refreshFor(addon),
      onOperationCancelled: addon => this.refreshFor(addon),
    };
    AddonManager.addAddonListener(this.addonListener);
    this.refresh();
  }

  refreshFor(addon) {
    if (addon.id === ASSISTANT_ID) this.refresh();
  }

  async refresh() {
    const revision = ++this.revision;
    try {
      const assistant = await AddonManager.getAddonByID(ASSISTANT_ID);
      if (!this.stopped && revision === this.revision) {
        this.setEnabled(!assistant?.isActive);
      }
    } catch (error) {
      console.error("[Task Bulk Edit] Could not inspect CalDAV Assistant state", error);
    }
  }

  inject(window) {
    if (!this.enabled || window.closed || window.location.href !== MESSENGER_URL ||
        window.__taskBulkEditCleanup || window.__taskfixAddonState) {
      return;
    }
    try {
      scriptLoader.loadSubScript(
        this.extension.rootURI.resolve("content/task-bulk-edit.js"), window, "UTF-8"
      );
    } catch (error) {
      console.error("[Task Bulk Edit] Could not initialize Tasks controls", error);
    }
  }

  setEnabled(enabled) {
    if (this.enabled === enabled) return;
    this.enabled = enabled;

    if (!enabled) {
      if (this.retry !== null) clearInterval(this.retry);
      this.retry = null;
      if (this.windowListener) ExtensionSupport.unregisterWindowListener(this.extension.id);
      this.windowListener = false;
      for (const window of windows.getEnumerator("mail:3pane")) {
        window.__taskBulkEditCleanup?.();
      }
      return;
    }

    ExtensionSupport.registerWindowListener(this.extension.id, {
      chromeURLs: [MESSENGER_URL],
      onLoadWindow: window => this.inject(window),
    });
    this.windowListener = true;
    const scan = () => {
      for (const window of windows.getEnumerator(null)) this.inject(window);
    };
    scan();

    // Session restore can open the first 3-pane during registration.
    let scans = 0;
    this.retry = setInterval(() => {
      scan();
      if (++scans === 120) {
        clearInterval(this.retry);
        this.retry = null;
      }
    }, 250);
  }

  onShutdown(isAppShutdown) {
    this.stopped = true;
    AddonManager.removeAddonListener(this.addonListener);
    this.setEnabled(false);
    if (!isAppShutdown) observers.notifyObservers(null, "startupcache-invalidate");
  }
};
