import PocketBase from 'pocketbase'

// I point the client at the same origin so the Vite dev proxy and PocketBase's
// static hosting both work without any configuration
export const pb = new PocketBase()

export const users = pb.collection('users')
export const categories = pb.collection('categories')
export const bookmarks = pb.collection('bookmarks')

export function listAuthMethods() {
  return users.listAuthMethods()
}

export function authWithPassword(email, password) {
  return users.authWithPassword(email, password)
}

// I use the popup-based all-in-one OAuth2 flow, which needs no redirect page
export function authWithOAuth2(provider) {
  return users.authWithOAuth2({ provider })
}

export function signOut() {
  pb.authStore.clear()
}

// I fetch the whole personal library in one request, then filter for category
// and search on the client. If a library ever outgrows that, this becomes a
// server-side `filter` query instead.
export function fetchLibrary() {
  return Promise.all([
    categories.getFullList({ sort: 'sort,name' }),
    bookmarks.getFullList({ sort: '-created' }),
  ]).then(([cats, bms]) => ({ categories: cats, bookmarks: bms }))
}

export function saveBookmark(data, id = '') {
  return id ? bookmarks.update(id, data) : bookmarks.create(data)
}

export function deleteBookmark(id) {
  return bookmarks.delete(id)
}

// "check now" hits a custom PocketBase route, so it goes through the raw
// client instead of the collection helpers. The server rechecks the signed-in
// user's library and the results flow back over realtime
export function checkLinksNow() {
  return pb.send('/api/bookmarks/check', { method: 'POST' })
}

export function subscribe(onChange) {
  // I subscribe with the "*" wildcard so any create/update/delete triggers a refresh;
  // the promise resolves when the realtime socket is up
  return Promise.all([
    bookmarks.subscribe('*', onChange),
    categories.subscribe('*', onChange),
  ])
}
