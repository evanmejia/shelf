/// <reference path="../pb_data/types.d.ts" />

// Since PocketBase 0.23 the created/updated timestamps are optional autodate
// fields instead of built-in system fields, and the init migration never added
// them - yet the app sorts the library newest-first, so I add them here
migrate((app) => {
  for (const name of ["bookmarks", "categories"]) {
    const collection = app.findCollectionByNameOrId(name)
    collection.fields.add(new Field({
      type: "autodate",
      name: "created",
      onCreate: true,
    }))
    collection.fields.add(new Field({
      type: "autodate",
      name: "updated",
      onCreate: true,
      onUpdate: true,
    }))
    app.save(collection)
  }
}, (app) => {
  for (const name of ["bookmarks", "categories"]) {
    const collection = app.findCollectionByNameOrId(name)
    collection.fields.remove("created")
    collection.fields.remove("updated")
    app.save(collection)
  }
})
