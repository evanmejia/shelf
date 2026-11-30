/// <reference path="../pb_data/types.d.ts" />

// Continuous monitoring: the checker (pb_hooks/link-checker.pb.js) sweeps the
// library and records what it found on each bookmark. "moved" is in the list
// for a later phase (PocketBase's client follows redirects, so the v1 sweep
// only ever writes ok and dead), and lastChecked doubles as the work-queue
// cursor: it is the field the sweep orders by
migrate((app) => {
  const collection = app.findCollectionByNameOrId("bookmarks")
  collection.fields.add(new Field({
    type: "select",
    name: "status",
    maxSelect: 1,
    values: ["ok", "moved", "dead"],
  }))
  collection.fields.add(new Field({
    type: "text",
    name: "lastChecked",
    max: 40,
  }))
  collection.fields.add(new Field({
    type: "text",
    name: "finalUrl",
    max: 500,
  }))
  app.save(collection)
}, (app) => {
  const collection = app.findCollectionByNameOrId("bookmarks")
  collection.fields.remove("status")
  collection.fields.remove("lastChecked")
  collection.fields.remove("finalUrl")
  app.save(collection)
})
