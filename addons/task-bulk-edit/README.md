# Thunderbird Task Bulk Edit

Select multiple tasks in Thunderbird's Tasks view to edit their status, progress, priority or categories together.

This standalone add-on was extracted from CalDAV Assistant 0.4.6 and keeps its own add-on ID. The manifest targets Thunderbird 153.0.2 through 153.1.x. In Thunderbird, open **Add-ons and Themes → Install Add-on From File** and select [thunderbird-task-bulk-edit-1.0.0.xpi](thunderbird-task-bulk-edit-1.0.0.xpi).

Run the selection/actions and add-on lifecycle regression checks with Node.js.

```sh
node addons/task-bulk-edit/verify.cjs
node addons/task-bulk-edit/verify-lifecycle.cjs
```

To rebuild, zip `manifest.json`, `api/` and `content/` at the root of the XPI archive.
