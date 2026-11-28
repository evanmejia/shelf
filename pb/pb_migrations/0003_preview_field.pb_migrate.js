/// <reference path="../pb_data/types.d.ts" />

// The card view shows an optional preview image (usually the page's og:image,
// filled in by the enricher sidecar or typed in by hand). It is optional and
// additive: existing records are untouched and the app sends the field only
// when it has a value
migrate((app) => {
  const collection = app.findCollectionByNameOrId("bookmarks")
  collection.fields.add(new Field({
    type: "text",
    name: "preview",
    max: 2000,
  }))
  app.save(collection)
}, (app) => {
  const collection = app.findCollectionByNameOrId("bookmarks")
  collection.fields.remove("preview")
  app.save(collection)
})
