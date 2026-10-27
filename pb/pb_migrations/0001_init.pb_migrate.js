/// <reference path="../pb_data/types.d.ts" />

// I keep the whole initial schema in one migration so a fresh checkout
// can boot with a single `migrate up`.
migrate((app) => {
  // I reserve a plan field on users for the free/pro gating Stripe will use later
  const users = app.findCollectionByNameOrId("users")
  users.fields.add(new Field({
    type: "select",
    name: "plan",
    maxSelect: 1,
    values: ["free", "pro"],
  }))
  app.save(users)

  const categories = new Collection({
    type: "base",
    name: "categories",
    listRule: "user = @request.auth.id",
    viewRule: "user = @request.auth.id",
    createRule: "user = @request.auth.id",
    updateRule: "user = @request.auth.id",
    deleteRule: "user = @request.auth.id",
    fields: [
      { type: "text", name: "name", required: true, max: 100 },
      { type: "text", name: "slug", required: true, max: 100 },
      { type: "number", name: "sort" },
      {
        // I use the flat relation keys because the JSVM mapper flattens field options
        type: "relation",
        name: "user",
        required: true,
        maxSelect: 1,
        collectionId: users.id,
        cascadeDelete: true,
      },
    ],
    indexes: [
      'CREATE UNIQUE INDEX idx_categories_user_slug ON "categories"("user", "slug")',
    ],
  })
  app.save(categories)

  // I re-fetch the saved collection to reference its id from the next one
  const categoryCollection = app.findCollectionByNameOrId("categories")

  const bookmarks = new Collection({
    type: "base",
    name: "bookmarks",
    listRule: "user = @request.auth.id",
    viewRule: "user = @request.auth.id",
    createRule: "user = @request.auth.id",
    updateRule: "user = @request.auth.id",
    deleteRule: "user = @request.auth.id",
    fields: [
      { type: "text", name: "title", required: true, max: 300 },
      { type: "url", name: "url", required: true },
      { type: "text", name: "description", max: 1000 },
      { type: "text", name: "tags", max: 500 },
      {
        type: "relation",
        name: "category",
        maxSelect: 1,
        collectionId: categoryCollection.id,
      },
      {
        type: "relation",
        name: "user",
        required: true,
        maxSelect: 1,
        collectionId: users.id,
        cascadeDelete: true,
      },
    ],
    indexes: [
      'CREATE UNIQUE INDEX idx_bookmarks_user_url ON "bookmarks"("user", "url")',
      'CREATE INDEX idx_bookmarks_user ON "bookmarks"("user")',
      'CREATE INDEX idx_bookmarks_category ON "bookmarks"("category")',
    ],
  })
  app.save(bookmarks)
}, (app) => {
  const bookmarks = app.findCollectionByNameOrId("bookmarks")
  app.delete(bookmarks)
  const categories = app.findCollectionByNameOrId("categories")
  app.delete(categories)
  const users = app.findCollectionByNameOrId("users")
  users.fields.remove("plan")
  app.save(users)
})
