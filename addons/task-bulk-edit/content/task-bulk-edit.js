/* Bulk task controls extracted from CalDAV Assistant 0.4.6. */
(() => {
  const win = globalThis;
  if (win.__taskBulkEditCleanup || win.__taskfixAddonState) return;

  const chinese = /^zh(?:-|$)/i.test(document.documentElement.lang || navigator.language);
  const label = (english, chineseText) => chinese ? chineseText : english;
  const state = {
    installed: false,
    observer: null,
    timer: null,
    originals: {},
    contextTree: null,
    contextPopup: null,
    categorySession: null,
  };

  function treeTasks(tree) {
    if (!tree) return [];
    try { return Array.from(tree.selectedTasks ?? []).filter(Boolean); }
    catch (e) {
      console.warn("[Task Bulk Edit] Could not read selectedTasks", e);
      return [];
    }
  }

  const TREE_SELECTOR = "#calendar-task-tree, #unifinder-todo-tree, .calendar-task-tree";

  function isTreeVisible(tree) {
    if (!tree || tree.hidden || tree.collapsed) return false;
    const {width, height} = tree.getBoundingClientRect();
    return width > 0 && height > 0;
  }

  function selectedTasks() {
    if (state.contextTree) return treeTasks(state.contextTree);
    const focusedTree = document.activeElement?.closest?.(TREE_SELECTOR);
    if (isTreeVisible(focusedTree)) return treeTasks(focusedTree);

    const treeIds = document.documentElement.getAttribute("mode") === "calendar"
      ? ["unifinder-todo-tree", "calendar-task-tree"]
      : ["calendar-task-tree", "unifinder-todo-tree"];
    for (const id of treeIds) {
      const tree = document.getElementById(id);
      if (isTreeVisible(tree)) return treeTasks(tree);
    }
    return [];
  }

  function ready() {
    return typeof startBatchTransaction === "function" &&
      typeof endBatchTransaction === "function" &&
      typeof doTransaction === "function" &&
      typeof win.contextChangeTaskProgress === "function" &&
      typeof win.contextChangeTaskPriority === "function" &&
      win.taskDetailsView &&
      document.getElementById("task-actions-toolbar");
  }

  function modifyTasks(mutator, selection = selectedTasks()) {
    const tasks = new Map();
    for (const task of selection) {
      const key = JSON.stringify([task.calendar.id, task.id, task.recurrenceId?.icalString]);
      tasks.set(key, task);
    }
    if (!tasks.size) return 0;

    const parents = new Map();
    const modifications = [];
    for (const task of tasks.values()) {
      const calendar = task.calendar;
      if (calendar.readOnly || calendar.getProperty("disabled") ||
          cal.acl?.isCalendarWritable?.(calendar) === false ||
          cal.acl?.userCanModifyItem?.(task) === false) {
        win.alert(label(
          "Some selected tasks cannot be edited. No changes were made.",
          "所选任务中有无法编辑的项目，本次未写入任何更改。"
        ));
        return 0;
      }

      const parent = task.parentItem;
      if (task.recurrenceId && parent?.recurrenceInfo) {
        const key = JSON.stringify([calendar.id, parent.id]);
        let group = parents.get(key);
        if (!group) {
          group = {parent, occurrences: []};
          parents.set(key, group);
        }
        group.occurrences.push(task);
      } else {
        const modified = task.clone().QueryInterface(Ci.calITodo);
        mutator(modified, task);
        modifications.push([modified, task]);
      }
    }

    // Stage clones before dispatching writes, and combine occurrences of a
    // series into a single parent modification.
    for (const {parent, occurrences} of parents.values()) {
      const modified = parent.clone().QueryInterface(Ci.calITodo);
      for (const task of occurrences) {
        const occurrence = modified.recurrenceInfo
          .getOccurrenceFor(task.recurrenceId).QueryInterface(Ci.calITodo);
        mutator(occurrence, task);
        modified.recurrenceInfo.modifyException(occurrence, true);
      }
      modifications.push([modified, parent]);
    }

    startBatchTransaction();
    try {
      for (const [modified, original] of modifications) {
        doTransaction("modify", modified, modified.calendar, original, null);
      }
    } finally {
      endBatchTransaction();
    }
    return tasks.size;
  }

  function patchedProgress(...args) {
    if (typeof gTabmail !== "undefined" && gTabmail?.currentTabInfo?.mode?.type === "calendarTask") {
      return state.originals.contextChangeTaskProgress.apply(this, args);
    }
    const progress = args.at(-1);
    modifyTasks(newTask => {
      newTask.percentComplete = progress;
      switch (progress) {
        case 0:
          newTask.isCompleted = false;
          break;
        case 100:
          newTask.isCompleted = true;
          break;
        default:
          newTask.status = "IN-PROCESS";
          newTask.completedDate = null;
      }
    });
  }

  function patchedPriority(...args) {
    const tabType = typeof gTabmail === "undefined" ? null : gTabmail?.currentTabInfo?.mode?.type;
    if (tabType == "calendarTask" || tabType == "calendarEvent") {
      return state.originals.contextChangeTaskPriority.apply(this, args);
    }
    const priority = args.at(-1);
    modifyTasks(newTask => {
      newTask.priority = priority;
    });
  }

  function changeStatus(status, selection) {
    modifyTasks(newTask => {
      const previousPercent = newTask.percentComplete;
      if (status === "COMPLETED") {
        newTask.isCompleted = true;
        return;
      }

      newTask.isCompleted = false;
      newTask.completedDate = null;

      if (status === null) {
        newTask.deleteProperty("STATUS");
        newTask.percentComplete = 0;
        return;
      }

      newTask.status = status;
      if (status === "NEEDS-ACTION") {
        newTask.percentComplete = 0;
      } else if (status === "IN-PROCESS") {
        newTask.percentComplete =
          previousPercent > 0 && previousPercent < 100 ? previousPercent : 0;
      }
    }, selection);
  }

  const STATUS_ITEMS = [
    [label("Not specified", "未指定"), null],
    [null, "__sep__"],
    [label("Needs Action", "待处理"), "NEEDS-ACTION"],
    [label("In Progress", "进行中"), "IN-PROCESS"],
    [label("Completed", "已完成"), "COMPLETED"],
    [label("Cancelled", "已取消"), "CANCELLED"],
  ];

  function fillStatusPopup(popup, prefix, getSelection) {
    for (const [label, value] of STATUS_ITEMS) {
      if (value === "__sep__") {
        popup.appendChild(document.createXULElement("menuseparator"));
        continue;
      }
      const item = document.createXULElement("menuitem");
      item.id = `${prefix}-${value ?? "NONE"}`;
      item.setAttribute("label", label);
      item.setAttribute("type", "radio");
      item.setAttribute("name", prefix);
      item.dataset.taskBulkStatus = value ?? "";
      item.addEventListener("command", () => changeStatus(value, getSelection()));
      popup.appendChild(item);
    }
    popup.addEventListener("popupshowing", () => {
      const values = getSelection().map(task => task.getProperty("STATUS") || null);
      const uniform = values.length > 0 && values.every(value => value === values[0]);
      for (const item of popup.querySelectorAll("menuitem[data-task-bulk-status]")) {
        const value = item.dataset.taskBulkStatus || null;
        item.toggleAttribute("checked", uniform && value === values[0]);
        item.toggleAttribute("disabled", values.length === 0);
      }
    });
  }

  function addToolbarStatusMenu() {
    let button = document.getElementById("task-bulk-edit-toolbar-status");
    if (button) return true;

    const toolbar = document.getElementById("task-actions-toolbar");
    if (!toolbar) return false;
    const completed = document.getElementById("task-actions-markcompleted");

    button = document.createXULElement("toolbarbutton");
    button.id = "task-bulk-edit-toolbar-status";
    button.setAttribute("type", "menu");
    button.setAttribute("wantdropmarker", "true");
    button.setAttribute("tabindex", "0");
    button.setAttribute("label", label("Status", "状态"));
    button.setAttribute("tooltiptext", label("Set status for all selected tasks", "设置所选任务的状态"));
    button.setAttribute("class", "toolbarbutton-1 message-header-view-button");

    const popup = document.createXULElement("menupopup");
    popup.id = "task-bulk-edit-toolbar-status-popup";
    fillStatusPopup(popup, "task-bulk-edit-toolbar-item",
      () => treeTasks(document.getElementById("calendar-task-tree")));
    button.appendChild(popup);
    if (completed?.parentNode) {
      completed.parentNode.insertBefore(button, completed);
    } else {
      toolbar.appendChild(button);
    }
    return true;
  }

  function addContextStatusMenu() {
    const context = document.getElementById("taskitem-context-menu");
    if (document.getElementById("task-bulk-edit-context-status")) return true;
    if (!context) return false;

    const menu = document.createXULElement("menu");
    menu.id = "task-bulk-edit-context-status";
    menu.setAttribute("label", label("Status", "状态"));
    menu.setAttribute("tooltiptext", label("Set status for all selected tasks", "设置所选任务的状态"));

    const popup = document.createXULElement("menupopup");
    popup.id = "task-bulk-edit-context-status-popup";
    fillStatusPopup(popup, "task-bulk-edit-context-item", selectedTasks);
    menu.appendChild(popup);

    const progress = document.getElementById("task-context-menu-progress");
    const priority = document.getElementById("task-context-menu-priority");
    context.insertBefore(menu, [progress, priority].find(node => node?.parentNode === context) ?? null);
    return true;
  }

  function onContextShowing(event) {
    const popup = state.contextPopup;
    if (event.target !== popup) return;
    state.contextTree = popup.triggerNode?.closest?.(TREE_SELECTOR) ?? null;
  }

  function onContextHiding(event) {
    if (event.target !== state.contextPopup) return;
    const tree = state.contextTree;
    // XUL may start closing the menu before dispatching its command.
    win.setTimeout(() => {
      if (state.contextTree === tree && state.contextPopup?.state !== "open") {
        state.contextTree = null;
      }
    }, 0);
  }

  function installContextSelectionTracking() {
    const popup = document.getElementById("taskitem-context-menu");
    if (state.contextPopup === popup) return;
    state.contextPopup?.removeEventListener("popupshowing", onContextShowing, true);
    state.contextPopup?.removeEventListener("popuphiding", onContextHiding, true);
    state.contextPopup = popup;
    state.contextTree = null;
    popup?.addEventListener("popupshowing", onContextShowing, true);
    popup?.addEventListener("popuphiding", onContextHiding, true);
  }

  function loadCategories() {
    const popup = document.getElementById("task-actions-category-popup");
    const selected = treeTasks(document.getElementById("calendar-task-tree"));
    state.categorySession = null;
    if (selected.length === 1) return state.originals.loadCategories.call(this);
    while (popup.childElementCount > 2) popup.lastChild.remove();
    if (!selected.length) return;
    const changes = new Map();
    state.categorySession = {selected, changes};
    const categories = [...new Set([
      ...cal.category.fromPrefs(),
      ...selected.flatMap(task => task.getCategories()),
    ])].sort(new Intl.Collator().compare);

    for (const category of categories) {
      const count = selected.filter(task => task.getCategories().includes(category)).length;
      const mi = document.createXULElement("menuitem");
      mi.setAttribute("class", "calendar-category");
      mi.setAttribute("label", category);
      mi.setAttribute("value", category);
      mi.setAttribute("type", "checkbox");
      if (count === selected.length) mi.toggleAttribute("checked", true);
      else if (count > 0) mi.setAttribute("tooltiptext",
        label("Some selected tasks have this category", "部分所选任务已有此分类"));
      const cssSafeId = cal.view.formatStringForCSSRule(category);
      mi.style.setProperty("--item-color", `var(--category-${cssSafeId}-color)`);
      mi.addEventListener("command", () => changes.set(category, mi.hasAttribute("checked")));
      popup.appendChild(mi);
    }
  }

  function applyCategories({selected, changes}) {
    return modifyTasks(newItem => {
      let categories = [...newItem.getCategories()];
      const maxCount = newItem.calendar.getProperty("capabilities.categories.maxCount");
      for (const [category, shouldHave] of changes) {
        const has = categories.includes(category);
        if (shouldHave && !has) {
          if (maxCount === 1) categories = [category];
          else if (maxCount == null || categories.length < maxCount) categories.push(category);
        } else if (!shouldHave && has) {
          categories = categories.filter(value => value !== category);
        }
      }
      newItem.setCategories(categories);
    }, selected);
  }

  function saveCategories() {
    const session = state.categorySession;
    state.categorySession = null;
    if (!session) {
      const current = document.getElementById("calendar-task-tree")?.currentTask;
      return current ? state.originals.saveCategories.call(this) : true;
    }
    return !session.changes.size || !applyCategories(session);
  }

  function categoryKeypress(event) {
    const session = state.categorySession;
    if (!session) return state.originals.categoryTextboxKeypress.call(this, event);

    let category = event.target.value;
    const popup = document.getElementById("task-actions-category-popup");

    switch (event.key) {
      case " ": {
        const start = event.target.selectionStart;
        event.target.value = category.substring(0, start) + " " +
          category.substring(event.target.selectionEnd);
        event.target.selectionStart = event.target.selectionEnd = start + 1;
        return;
      }
      case "Tab":
      case "ArrowDown":
      case "ArrowUp": {
        event.target.blur();
        event.preventDefault();
        const key = event.key == "ArrowUp" ? "ArrowUp" : "ArrowDown";
        popup.dispatchEvent(new KeyboardEvent("keydown", {key}));
        popup.dispatchEvent(new KeyboardEvent("keyup", {key}));
        return;
      }
      case "Escape":
        if (category) event.target.value = "";
        else popup.hidePopup();
        event.preventDefault();
        return;
      case "Enter":
        category = category.trim();
        if (!category) return;
        break;
      default:
        return;
    }

    event.preventDefault();
    session.changes.set(category, true);
    if (applyCategories(session)) {
      session.changes.clear();
      event.target.value = "";
      popup.hidePopup();
    }
  }

  function refresh() {
    if (!state.installed) {
      if (!ready()) return;
      state.originals = {
        contextChangeTaskProgress: win.contextChangeTaskProgress,
        contextChangeTaskPriority: win.contextChangeTaskPriority,
        loadCategories: win.taskDetailsView.loadCategories,
        saveCategories: win.taskDetailsView.saveCategories,
        categoryTextboxKeypress: win.taskDetailsView.categoryTextboxKeypress,
      };
      win.contextChangeTaskProgress = patchedProgress;
      win.contextChangeTaskPriority = patchedPriority;
      win.taskDetailsView.loadCategories = loadCategories;
      win.taskDetailsView.saveCategories = saveCategories;
      win.taskDetailsView.categoryTextboxKeypress = categoryKeypress;
      state.installed = true;
      if (state.timer !== null) {
        clearInterval(state.timer);
        state.timer = null;
      }
    }
    installContextSelectionTracking();
    addToolbarStatusMenu();
    addContextStatusMenu();
  }

  win.__taskBulkEditCleanup = () => {
    if (state.timer !== null) clearInterval(state.timer);
    state.observer?.disconnect();
    state.contextPopup?.removeEventListener("popupshowing", onContextShowing, true);
    state.contextPopup?.removeEventListener("popuphiding", onContextHiding, true);
    document.getElementById("task-bulk-edit-toolbar-status")?.remove();
    document.getElementById("task-bulk-edit-context-status")?.remove();

    if (state.installed) {
      const popup = document.getElementById("task-actions-category-popup");
      if (state.categorySession) {
        state.categorySession.changes.clear();
        popup?.hidePopup();
        while (popup?.childElementCount > 2) popup.lastChild.remove();
      }
      if (win.contextChangeTaskProgress === patchedProgress) {
        win.contextChangeTaskProgress = state.originals.contextChangeTaskProgress;
      }
      if (win.contextChangeTaskPriority === patchedPriority) {
        win.contextChangeTaskPriority = state.originals.contextChangeTaskPriority;
      }
      const details = win.taskDetailsView;
      if (details.loadCategories === loadCategories) details.loadCategories = state.originals.loadCategories;
      if (details.saveCategories === saveCategories) details.saveCategories = state.originals.saveCategories;
      if (details.categoryTextboxKeypress === categoryKeypress) {
        details.categoryTextboxKeypress = state.originals.categoryTextboxKeypress;
      }
    }
    delete win.__taskBulkEditCleanup;
  };

  refresh();
  state.observer = new MutationObserver(refresh);
  state.observer.observe(document.documentElement, { childList: true, subtree: true });
  if (!state.installed) {
    state.timer = setInterval(refresh, 100);
  }
})();
