const vm = require("node:vm");
const fs = require("node:fs");
const assert = require("node:assert/strict");

class Element {
  constructor() {
    this.children = [];
    this.attributes = new Map();
    this.events = new Map();
    this.dataset = {};
    this.style = {setProperty() {}};
  }
  get childElementCount() { return this.children.length; }
  get lastChild() { return this.children.at(-1); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  getAttribute(name) { return this.attributes.get(name); }
  hasAttribute(name) { return this.attributes.has(name); }
  toggleAttribute(name, value) {
    if (value) this.attributes.set(name, "true");
    else this.attributes.delete(name);
  }
  addEventListener(name, fn) { this.events.set(name, fn); }
  removeEventListener(name) { this.events.delete(name); }
  appendChild(node) { this.insertBefore(node, null); }
  insertBefore(node, before) {
    const index = before ? this.children.indexOf(before) : this.children.length;
    assert.ok(index >= 0);
    node.parentNode = this;
    this.children.splice(index, 0, node);
  }
  remove() { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); }
  getBoundingClientRect() { return {width: 100, height: 100}; }
  find(id) {
    if (this.id === id) return this;
    for (const child of this.children) {
      const node = child.find(id);
      if (node) return node;
    }
    return null;
  }
}
const root = new Element();
const byId = id => root.find(id);
function element(id, parent = root) {
  const node = new Element();
  node.id = id;
  parent.appendChild(node);
  return node;
}
const tree = element("calendar-task-tree");
const today = element("unifinder-todo-tree");
const bar = element("task-actions-toolbar");
element("task-actions-markcompleted", bar);
const menu = element("taskitem-context-menu");
element("task-context-menu-priority", menu);
const categoryPopup = element("task-actions-category-popup", bar);
element("separator", categoryPopup);
element("textbox", categoryPopup);
const document = {
  documentElement: root,
  getElementById: byId,
  createXULElement: () => new Element(),
};
const calendar = {id: "calendar", getProperty: () => null};
function task(id, categories = [], recurrenceId = null) {
  const obj = {
    id, recurrenceId, calendar, categories, completedDate: null, percentComplete: 0,
    getCategories() { return this.categories; },
    setCategories(value) { this.categories = value; },
    getProperty() { return this.status; },
    deleteProperty() { delete this.status; },
    QueryInterface() { return this; },
    clone() { return {...this, categories: [...this.categories]}; },
  };
  obj.parentItem = obj;
  return obj;
}
const normal = task("A", ["keep"]);
tree.selectedTasks = [normal, task("B", ["existing"])];
today.selectedTasks = [task("unrelated")];
today.hidden = true;
const transactions = [];
const notices = [];
const originalProgress = (...args) => args;
const originalPriority = (...args) => args;
const nativeCategories = () => "native";
const context = {
  console, document, navigator: {language: "zh-CN"}, Ci: {calITodo: {}},
  cal: {
    category: {fromPrefs: () => ["existing"]},
    view: {formatStringForCSSRule: name => name},
    acl: {userCanModifyItem: item => !item.locked},
  },
  gTabmail: {currentTabInfo: {mode: {type: "tasks"}}},
  taskDetailsView: {loadCategories: nativeCategories, saveCategories() {}, categoryTextboxKeypress() {}},
  MutationObserver: class {observe() {} disconnect() {}},
  contextChangeTaskProgress: originalProgress,
  contextChangeTaskPriority: originalPriority,
  startBatchTransaction() { transactions.push("start"); },
  endBatchTransaction() { transactions.push("end"); },
  doTransaction(action, item, cal, original) { transactions.push({action, item, cal, original}); },
  alert(msg) { notices.push(msg); },
  setTimeout, clearTimeout, setInterval, clearInterval,
};
const code = fs.readFileSync(__dirname + "/content/task-bulk-edit.js", "utf-8");
vm.createContext(context);
vm.runInContext(code, context);
vm.runInContext(code, context);
assert.equal(byId("task-bulk-edit-toolbar-status").getAttribute("label"), "状态");
assert.equal(bar.children.filter(node => node.id === "task-bulk-edit-toolbar-status").length, 1);

context.contextChangeTaskProgress(50);
assert.deepEqual(transactions.map(x => x.item ? [x.item.id, x.item.percentComplete, x.item.status] : x),
  ["start", ["A", 50, "IN-PROCESS"], ["B", 50, "IN-PROCESS"], "end"]);
transactions.length = 0;

today.hidden = false;
menu.triggerNode = {closest: () => today};
menu.events.get("popupshowing")({target: menu});
context.contextChangeTaskPriority(null, 1);
assert.equal(transactions[1].item.id, "unrelated");
assert.equal(transactions[1].item.priority, 1);
transactions.length = 0;

byId("task-bulk-edit-toolbar-item-CANCELLED").events.get("command")();
assert.equal(transactions[1].item.id, "A");
assert.equal(transactions[1].item.status, "CANCELLED");
assert.equal(transactions[2].item.status, "CANCELLED");
transactions.length = 0;
byId("task-bulk-edit-toolbar-item-NONE").events.get("command")();
assert.equal(transactions[1].item.getProperty("STATUS"), undefined);
assert.equal(transactions[2].item.getProperty("STATUS"), undefined);
transactions.length = 0;

context.taskDetailsView.loadCategories();
const check = categoryPopup.children.find(node => node.getAttribute("value") === "existing");
check.toggleAttribute("checked", true);
check.events.get("command")();
context.taskDetailsView.saveCategories();
assert.deepEqual(Array.from(transactions[1].item.getCategories()), ["keep", "existing"]);
assert.deepEqual(Array.from(transactions[2].item.getCategories()), ["existing"]);
transactions.length = 0;
tree.selectedTasks[1].locked = true;
byId("task-bulk-edit-toolbar-item-COMPLETED").events.get("command")();
assert.equal(transactions.length, 0);
assert.equal(notices.length, 1);

const parent = task("series");
const occurrences = [task("series", [], {icalString: "20261204"}), task("series", [], {icalString: "20261205"})];
for (const occurrence of occurrences) occurrence.parentItem = parent;
parent.recurrenceInfo = {};
parent.clone = () => {
  const exceptions = [];
  return {
    ...parent,
    recurrenceInfo: {
      getOccurrenceFor(date) { return occurrences.find(x => x.recurrenceId === date).clone(); },
      modifyException(item) { exceptions.push(item); },
    },
    exceptions,
  };
};
tree.selectedTasks = occurrences;
byId("task-bulk-edit-toolbar-item-IN-PROCESS").events.get("command")();
assert.equal(transactions.length, 3);
assert.equal(transactions[1].original, parent);
assert.equal(transactions[1].item.exceptions.length, 2);
assert.ok(transactions[1].item.exceptions.every(x => x.status === "IN-PROCESS"));
context.gTabmail.currentTabInfo.mode.type = "calendarTask";
assert.deepEqual(context.contextChangeTaskPriority(null, 5), [null, 5]);

context.__taskBulkEditCleanup();
assert.equal(byId("task-bulk-edit-toolbar-status"), null);
assert.equal(byId("task-bulk-edit-context-status"), null);
assert.equal(context.contextChangeTaskPriority, originalPriority);
assert.equal(context.taskDetailsView.loadCategories, nativeCategories);
assert.equal(menu.events.size, 0);
console.log("PASS: native menu injection, multi-selection, source tree, cancellation and unspecified status, category merge, ACL, recurring series, editor forwarding, cleanup");
