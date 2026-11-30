/// <reference path="../pb_data/types.d.ts" />

// I register the continuous monitoring job and its manual trigger. The
// checking itself lives in linkcheck.js so the cron and the routes share one
// implementation. The require happens inside each handler because JSVM
// handlers run in isolated serialized contexts and cannot see this file's
// top-level variables

// Every 10 minutes I sweep the 25 least recently checked bookmarks across all
// accounts. The job can also be previewed and triggered from
// Dashboard > Settings > Crons
cronAdd("shelf-link-check", "*/10 * * * *", () => {
  require(`${__hooks}/linkcheck.js`).sweep()
})

// POST /api/bookmarks/check        recheck the signed-in user's library (capped)
// POST /api/bookmarks/check/{id}   recheck one of the signed-in user's bookmarks
routerAdd("POST", "/api/bookmarks/check", (e) => {
  const check = require(`${__hooks}/linkcheck.js`)
  return e.json(200, check.checkUserLibrary(e.auth.id, check.MANUAL_LIMIT))
}, $apis.requireAuth())

routerAdd("POST", "/api/bookmarks/check/{id}", (e) => {
  const check = require(`${__hooks}/linkcheck.js`)
  try {
    const status = check.checkOne(e.auth.id, e.request.pathValue("id"))
    return e.json(200, { checked: 1, status })
  } catch (err) {
    return e.json(404, { error: "bookmark not found" })
  }
}, $apis.requireAuth())
