import {
  pb,
  users,
  categories,
  bookmarks,
  fetchLibrary,
  saveBookmark,
  deleteBookmark,
  subscribe,
  listAuthMethods,
  authWithPassword,
  authWithOAuth2,
  signOut,
  checkLinksNow,
} from './api.js'
import { ICONS, escapeHtml, hostOf, faviconFor, hostHue, debounce, slugify, formatWhen } from './ui.js'

// invoker commands are new, so older browsers need the polyfill. I import it
// dynamically and only when native support is missing
if (!('commandForElement' in HTMLButtonElement.prototype)) {
  import('invokers-polyfill')
}

const $ = (id) => document.getElementById(id)

// I cache every element I touch once; the ids match index.html
const els = {
  viewAuth: $('view-auth'),
  viewApp: $('view-app'),
  authTitle: $('auth-title'),
  formLogin: $('form-login'),
  formRegister: $('form-register'),
  loginEmail: $('login-email'),
  loginPassword: $('login-password'),
  regEmail: $('reg-email'),
  regPassword: $('reg-password'),
  regPasswordConfirm: $('reg-password-confirm'),
  authError: $('auth-error'),
  registerError: $('register-error'),
  authDivider: $('auth-divider'),
  authOauth: $('auth-oauth'),
  authToggle: $('auth-toggle'),
  search: $('search'),
  btnNew: $('btn-new'),
  themeSwitch: $('theme-switch'),
  viewSwitch: $('view-switch'),
  btnSettings: $('btn-settings'),
  settingsMenu: $('settings-menu'),
  menuEmail: $('menu-email'),
  menuPlan: $('menu-plan-value'),
  btnSignout: $('btn-signout'),
  btnCheck: $('btn-check'),
  btnSidebar: $('btn-sidebar'),
  tabs: $('tabs'),
  tagList: $('tag-list'),
  count: $('count'),
  bookmarkList: $('bookmark-list'),
  dialogBookmark: $('dialog-bookmark'),
  formBookmark: $('form-bookmark'),
  dialogTitle: $('dialog-title'),
  bkUrl: $('bk-url'),
  bkTitle: $('bk-title'),
  bkDesc: $('bk-desc'),
  bkCategory: $('bk-category'),
  bkTags: $('bk-tags'),
  bkPreview: $('bk-preview'),
  bkFetchStatus: $('bk-fetch-status'),
  bkNewCat: $('bk-new-cat'),
  newCatWrap: $('new-cat-wrap'),
  bookmarkError: $('bookmark-error'),
  btnBkDelete: $('btn-bk-delete'),
  btnBkCancel: $('btn-bk-cancel'),
  dialogManage: $('dialog-manage'),
  manageCategories: $('manage-categories'),
  manageTags: $('manage-tags'),
  manageError: $('manage-error'),
  btnManage: $('btn-manage'),
}

const state = {
  categories: [],
  bookmarks: [],
  activeSlug: '',
  activeTag: '',
  issuesOnly: false,
  query: '',
  editingId: '',
  confirmDeleteId: '',
  manageConfirm: null,
  // how the list renders; list is the default and the choice persists
  view: localStorage.getItem('shelf-view') === 'grid' || localStorage.getItem('shelf-view') === 'card'
    ? localStorage.getItem('shelf-view')
    : 'list',
}

let inApp = false
let unsubscribes = []
let appSession = 0

/* ---------- boot & view switching ---------- */

async function boot() {
  wireAuth()
  wireTopbar()
  wireTheme()
  wireViews()
  wireSearch()
  wireDialogs()
  wireList()
  renderOAuthButtons()

  // a stored token can go stale; authRefresh either validates it or drops us to the auth view
  if (pb.authStore.isValid) {
    try {
      await users.authRefresh()
    } catch {
      pb.authStore.clear()
    }
  }
  showView()
}

function showView() {
  const authed = pb.authStore.isValid
  els.viewAuth.hidden = authed
  els.viewApp.hidden = !authed
  if (authed) enterApp()
  else exitApp()
}

async function enterApp() {
  if (inApp) return
  inApp = true
  const session = ++appSession
  els.menuEmail.textContent = pb.authStore.record?.email ?? ''
  els.menuPlan.textContent = pb.authStore.record?.plan ?? 'free'
  // the subscription resolves when the realtime socket connects; the first paint must not wait on it
  subscribe(debounce(() => loadLibrary(), 300))
    .then((offs) => {
      // a sign-out in the meantime voids this subscription
      if (session !== appSession) offs.forEach((off) => off())
      else unsubscribes = offs
    })
    .catch(() => {})
  await loadLibrary()
  applyRoute()
}

function exitApp() {
  if (!inApp) return
  inApp = false
  appSession++
  unsubscribes.forEach((off) => off())
  unsubscribes = []
  state.categories = []
  state.bookmarks = []
  state.activeSlug = ''
  state.activeTag = ''
  state.issuesOnly = false
  state.confirmDeleteId = ''
  state.manageConfirm = null
}

/* ---------- data ---------- */

async function loadLibrary() {
  try {
    const { categories, bookmarks } = await fetchLibrary()
    state.categories = categories
    state.bookmarks = bookmarks
  } catch {
    // a transient realtime ping before the token is ready can fail here; the next one wins
    return
  }
  renderSidebar()
  renderTabs()
  renderList()
  // keep an open manage dialog in sync with the library
  if (!els.dialogManage.hidden) renderManage()
}

// how many bookmarks point at each category id
function categoryCounts() {
  const counts = Object.create(null)
  for (const b of state.bookmarks) {
    if (b.category) counts[b.category] = (counts[b.category] ?? 0) + 1
  }
  return counts
}

// tags are comma-separated free text; I match them case-insensitively
function parseTags(text) {
  return String(text ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
}

// one entry per distinct tag, keyed by lowercased name, busiest first
function tagCounts() {
  const counts = Object.create(null)
  for (const b of state.bookmarks) {
    for (const raw of parseTags(b.tags)) {
      const key = raw.toLowerCase()
      counts[key] = counts[key] ?? { name: raw, count: 0 }
      counts[key].count += 1
    }
  }
  return Object.entries(counts).sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
}

/* ---------- rendering ---------- */

function renderSidebar() {
  els.tagList.innerHTML = tagCounts()
    .map(
      ([key, { name, count }]) => `
      <li>
        <a class="cat ${key === state.activeTag ? 'is-active' : ''}" href="#/t/${encodeURIComponent(key)}">
          <span class="cat-name">${escapeHtml(name)}</span>
          <span class="cat-count">${count}</span>
        </a>
      </li>`,
    )
    .join('')
}

// the tab strip carries every category (it scrolls), since the rail now holds
// tags only, and ends with the Issues tab: every link the checker marked
// dead or moved
function renderTabs() {
  const tabs = state.categories
  const issues = state.bookmarks.filter((b) => b.status === 'dead' || b.status === 'moved').length
  els.tabs.innerHTML =
    `<button type="button" class="tab ${!state.issuesOnly && state.activeSlug === '' && state.activeTag === '' ? 'is-active' : ''}" data-slug="" role="tab">All</button>` +
    tabs
      .map(
        (c) =>
          `<button type="button" class="tab ${!state.issuesOnly && c.slug === state.activeSlug ? 'is-active' : ''}" data-slug="${c.slug}" role="tab">${escapeHtml(c.name)}</button>`,
      )
      .join('') +
    `<button type="button" class="tab ${state.issuesOnly ? 'is-active' : ''}" data-issues="1" role="tab">Issues${
      issues ? `<span class="tab-count">${issues}</span>` : ''
    }</button>`
  els.tabs.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      if (tab.dataset.issues) {
        location.hash = state.issuesOnly ? '#/' : '#/i'
      } else {
        location.hash = tab.dataset.slug ? `#/c/${tab.dataset.slug}` : '#/'
      }
    })
  })
}

function visibleBookmarks() {
  let items = state.bookmarks
  if (state.activeSlug) {
    const cat = state.categories.find((c) => c.slug === state.activeSlug)
    if (cat) items = items.filter((b) => b.category === cat.id)
  } else if (state.activeTag) {
    items = items.filter((b) => parseTags(b.tags).some((t) => t.toLowerCase() === state.activeTag))
  }
  // the Issues tab narrows to whatever the checker last marked unreachable
  if (state.issuesOnly) {
    items = items.filter((b) => b.status === 'dead' || b.status === 'moved')
  }
  const q = state.query.trim().toLowerCase()
  if (q) {
    // I match across every text field so the box feels like one search
    items = items.filter((b) =>
      [b.title, b.description, b.url, b.tags].some((v) =>
        (v ?? '').toLowerCase().includes(q),
      ),
    )
  }
  return items
}

function renderList() {
  const paint = () => {
    const items = visibleBookmarks()
    els.count.textContent = `${items.length} bookmark${items.length === 1 ? '' : 's'}`
    // the container class picks the layout; each view has its own item markup
    els.bookmarkList.className = `bookmark-list view-${state.view}`
    els.bookmarkList.innerHTML = items.length
      ? items.map(itemHtml).join('')
      : emptyStateHtml()
  }
  // I animate row changes when the browser can, plain swap otherwise
  if (document.startViewTransition) {
    const vt = document.startViewTransition(paint)
    // rapid re-renders (loadLibrary + applyRoute at boot, debounced realtime
    // pings) abort in-flight transitions; those AbortErrors are expected
    vt.ready.catch(() => {})
    vt.finished.catch(() => {})
  } else paint()
}

// I give each empty case its own message and an action out of it
function emptyStateHtml() {
  if (state.query) {
    return `
    <li class="empty">
      <span class="empty-icon" aria-hidden="true">${ICONS.search}</span>
      <p class="empty-title">No matches for “${escapeHtml(state.query)}”</p>
      <button class="btn" type="button" data-empty-clear>Clear search</button>
    </li>`
  }
  if (!state.bookmarks.length) {
    return `
    <li class="empty">
      <span class="empty-icon" aria-hidden="true">${ICONS.bookmark}</span>
      <p class="empty-title">No bookmarks yet</p>
      <p class="empty-sub">Add your first link to get started.</p>
      <button class="btn btn-primary" type="button" data-empty-add>New bookmark</button>
    </li>`
  }
  if (state.issuesOnly) {
    return `
    <li class="empty">
      <span class="empty-icon" aria-hidden="true">${ICONS.checkCircle}</span>
      <p class="empty-title">All links are reachable</p>
      <p class="empty-sub">Shelf checks your links automatically. If one stops loading, it will show up here.</p>
      <button class="btn" type="button" data-empty-check>Check now</button>
    </li>`
  }
  return `
  <li class="empty">
    <span class="empty-icon" aria-hidden="true">${ICONS.bookmark}</span>
    <p class="empty-title">Nothing in this view yet</p>
    <p class="empty-sub">Bookmarks you save will show up here.</p>
  </li>`
}

function itemHtml(b) {
  if (state.view === 'grid') return gridItemHtml(b)
  if (state.view === 'card') return cardItemHtml(b)
  return rowHtml(b)
}

// the checker's verdict for a link: dead gets a red dot and a struck-through
// title, moved an amber dot that opens the new location. ok and never-checked
// render nothing; the tooltip always carries the last check time
function statusDotHtml(b) {
  if (b.status === 'dead') {
    return `<span class="bm-status bm-status-dead" title="Not reachable · checked ${formatWhen(b.lastChecked)}"></span>`
  }
  if (b.status === 'moved' && b.finalUrl) {
    return `<a class="bm-status bm-status-moved" href="${escapeHtml(b.finalUrl)}" target="_blank" rel="noopener" title="Moved to ${escapeHtml(b.finalUrl)} · checked ${formatWhen(b.lastChecked)}"></a>`
  }
  return ''
}

// the favicon, or a letter tile when the host has none; every view uses it
function faviconTileHtml(b) {
  const initial = ((b.title || hostOf(b.url) || '?').trim().charAt(0) || '?').toUpperCase()
  const fav = faviconFor(b.url)
  return `<span class="bm-favicon">${
    fav
      ? `<img src="${fav}" alt="" width="26" height="26" loading="lazy">`
      : `<span class="bm-letter" style="--tile-h: ${hostHue(b.url)}">${escapeHtml(initial)}</span>`
  }</span>`
}

function itemActionsHtml(b) {
  return `
    <span class="bm-actions">
      <button class="icon-btn" type="button" data-edit="${b.id}" aria-label="Edit bookmark">${ICONS.pencil}</button>
      <button class="icon-btn icon-btn-danger" type="button" data-del="${b.id}" aria-label="Delete bookmark">${ICONS.trash}</button>
    </span>`
}

// the grid & card tiles are small, so a pending delete covers the tile instead
// of morphing it into a bar
function confirmOverlayHtml(b) {
  return `
    <span class="bm-confirm-overlay">
      <span class="confirm-msg">Delete “${escapeHtml(b.title)}”?</span>
      <span class="confirm-actions">
        <button class="btn" type="button" data-cancel-del>Cancel</button>
        <button class="btn btn-danger" type="button" data-confirm-del="${b.id}">Delete</button>
      </span>
    </span>`
}

function rowHtml(b) {
  // the pending-delete row morphs into an inline confirm bar
  if (b.id === state.confirmDeleteId) {
    return `
    <li class="bm is-confirm" data-id="${b.id}" style="view-transition-name: bm-${b.id}">
      <span class="confirm-bar">
        <span class="confirm-msg">Delete “${escapeHtml(b.title)}”?</span>
        <span class="confirm-actions">
          <button class="btn" type="button" data-cancel-del>Cancel</button>
          <button class="btn btn-danger" type="button" data-confirm-del="${b.id}">Delete</button>
        </span>
      </span>
    </li>`
  }
  return `
  <li class="bm" data-id="${b.id}" style="view-transition-name: bm-${b.id}">
    <a class="bm-open" href="${escapeHtml(b.url)}" target="_blank" rel="noopener" title="${escapeHtml(b.url)}">
      ${faviconTileHtml(b)}
      <span class="bm-title ${b.status === 'dead' ? 'is-dead' : ''}">${escapeHtml(b.title)}</span>
      ${statusDotHtml(b)}
    </a>
    ${itemActionsHtml(b)}
  </li>`
}

function gridItemHtml(b) {
  return `
  <li class="bm bm-grid-item" data-id="${b.id}" style="view-transition-name: bm-${b.id}">
    <a class="bm-open" href="${escapeHtml(b.url)}" target="_blank" rel="noopener" title="${escapeHtml(b.url)}">
      ${faviconTileHtml(b)}
      <span class="bm-title ${b.status === 'dead' ? 'is-dead' : ''}">${escapeHtml(b.title)}</span>
      ${statusDotHtml(b)}
    </a>
    ${itemActionsHtml(b)}
    ${b.id === state.confirmDeleteId ? confirmOverlayHtml(b) : ''}
  </li>`
}

function cardItemHtml(b) {
  const cat = b.category ? state.categories.find((c) => c.id === b.category) : null
  const badge = cat ? `<span class="bm-card-badge">${escapeHtml(cat.name)}</span>` : ''
  const header = b.preview
    ? `<img src="${escapeHtml(b.preview)}" alt="" loading="lazy">`
    : `<span class="bm-preview-fallback" style="--tile-h: ${hostHue(b.url)}">${faviconTileHtml(b)}</span>`
  return `
  <li class="bm bm-card" data-id="${b.id}" style="view-transition-name: bm-${b.id}">
    <a class="bm-preview" href="${escapeHtml(b.url)}" target="_blank" rel="noopener" title="${escapeHtml(b.url)}">
      ${header}${badge}
    </a>
    <span class="bm-card-body">
      <span class="bm-card-title-wrap">
        <a class="bm-card-title ${b.status === 'dead' ? 'is-dead' : ''}" href="${escapeHtml(b.url)}" target="_blank" rel="noopener">${escapeHtml(b.title)}</a>
        ${statusDotHtml(b)}
      </span>
      ${b.description ? `<span class="bm-card-desc">${escapeHtml(b.description)}</span>` : ''}
    </span>
    ${itemActionsHtml(b)}
    ${b.id === state.confirmDeleteId ? confirmOverlayHtml(b) : ''}
  </li>`
}

/* ---------- routing ---------- */

function applyRoute() {
  const slug = (location.hash.match(/^#\/c\/([\w-]+)/) || [])[1] ?? ''
  const tag = ((location.hash.match(/^#\/t\/(.+)$/) || [])[1] ?? '').toLowerCase()
  state.activeSlug = slug && state.categories.some((c) => c.slug === slug) ? slug : ''
  state.activeTag = tag && tagCounts().some(([key]) => key === tag) ? tag : ''
  // #/i is the Issues tab; it and the category/tag routes are mutually
  // exclusive, so the regexes above already clear the other two
  state.issuesOnly = location.hash === '#/i'
  renderSidebar()
  renderTabs()
  renderList()
}

addEventListener('hashchange', applyRoute)

/* ---------- topbar ---------- */

function wireTopbar() {
  els.btnNew.addEventListener('click', () => openBookmarkDialog())

  // "Check now" rechecks the signed-in user's library through the backend;
  // each result is saved server-side, so the list updates over realtime
  els.btnCheck.addEventListener('click', () => checkNow())

  els.btnSidebar.addEventListener('click', () => {
    document.body.classList.toggle('sidebar-hidden')
  })
  if (matchMedia('(max-width: 900px)').matches) {
    // on small screens the sidebar starts collapsed
    document.body.classList.add('sidebar-hidden')
  }

  els.btnSettings.addEventListener('click', (e) => {
    e.stopPropagation()
    const open = els.settingsMenu.hidden
    els.settingsMenu.hidden = !open
    els.btnSettings.setAttribute('aria-expanded', String(open))
  })
  document.addEventListener('click', (e) => {
    if (!els.settingsMenu.hidden && !e.target.closest('.menu-wrap')) {
      els.settingsMenu.hidden = true
      els.btnSettings.setAttribute('aria-expanded', 'false')
    }
  })

  els.btnSignout.addEventListener('click', () => {
    signOut()
    els.search.value = ''
    state.query = ''
    if (location.hash !== '#/') location.hash = '#/'
    showView()
  })
}

// the icon spins for the whole round trip; a failed request leaves the last
// known statuses in place and just stops the spin
let checking = false
function checkNow() {
  if (checking) return
  checking = true
  els.btnCheck.classList.add('is-checking')
  checkLinksNow()
    .catch(() => {})
    .finally(() => {
      checking = false
      els.btnCheck.classList.remove('is-checking')
    })
}

/* ---------- theme ---------- */

// System (no stored choice) follows the OS preference; an explicit choice
// wins and persists in localStorage, where the <head> script reads it pre-paint
const THEME_KEY = 'shelf-theme'
const THEME_ORDER = ['light', 'system', 'dark']

function themeChoice() {
  const stored = localStorage.getItem(THEME_KEY)
  return stored === 'light' || stored === 'dark' ? stored : 'system'
}

function applyTheme() {
  const choice = themeChoice()
  const theme =
    choice === 'system'
      ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
      : choice
  document.documentElement.dataset.theme = theme
  // the checked option on the switch is the state we are in
  els.themeSwitch.querySelectorAll('.theme-opt').forEach((opt) => {
    opt.setAttribute('aria-checked', String(opt.dataset.choice === choice))
  })
}

function setThemeChoice(choice) {
  if (choice === 'system') localStorage.removeItem(THEME_KEY)
  else localStorage.setItem(THEME_KEY, choice)
  applyTheme()
}

function wireTheme() {
  wireSegGroup(els.themeSwitch, THEME_ORDER, themeChoice, setThemeChoice)
  // in system mode I follow the OS if it flips while the app is open
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    if (themeChoice() === 'system') applyTheme()
  })
  // sync the switch to the state the <head> script already applied
  applyTheme()
}

/* ---------- list views ---------- */

const VIEWS = ['list', 'grid', 'card']

function applyView() {
  // the checked option on the switch is the view we are rendering
  els.viewSwitch.querySelectorAll('.seg-opt').forEach((opt) => {
    opt.setAttribute('aria-checked', String(opt.dataset.value === state.view))
  })
}

function wireViews() {
  wireSegGroup(els.viewSwitch, VIEWS, () => state.view, (view) => {
    state.view = view
    localStorage.setItem('shelf-view', view)
    applyView()
    renderList()
  })
  applyView()
}

/* ---------- segmented switches (theme + view) ---------- */

// the shared radiogroup behavior for the pill switches: a click selects,
// the arrows move and select with focus following, Home/End jump to the ends
function wireSegGroup(group, order, current, onSelect) {
  const pick = (val) => {
    if (order.includes(val) && val !== current()) onSelect(val)
  }
  group.addEventListener('click', (e) => {
    const opt = e.target.closest('.seg-opt')
    if (opt) pick(opt.dataset.value)
  })
  group.addEventListener('keydown', (e) => {
    const delta =
      e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 :
      e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!delta && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    const opts = [...group.querySelectorAll('.seg-opt')]
    const idx =
      e.key === 'Home' ? 0 :
      e.key === 'End' ? opts.length - 1 :
      (order.indexOf(current()) + delta + opts.length) % order.length
    const opt = opts[idx]
    pick(opt.dataset.value)
    opt.focus()
  })
}

/* ---------- search ---------- */

function wireSearch() {
  els.search.addEventListener('input', debounce(() => {
    state.query = els.search.value
    renderList()
  }, 150))

  addEventListener('keydown', (e) => {
    // Ctrl+K jumps to search from anywhere, as the mock implies
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      els.search.focus()
      els.search.select()
    }
    if (e.key === 'Escape' && document.activeElement === els.search) {
      els.search.value = ''
      state.query = ''
      renderList()
      els.search.blur()
    }
  })
}

/* ---------- bookmark list events ---------- */

function wireList() {
  // I delegate so re-rendering the list never needs to re-bind handlers
  els.bookmarkList.addEventListener('click', (e) => {
    const editBtn = e.target.closest('[data-edit]')
    if (editBtn) {
      openBookmarkDialog(editBtn.dataset.edit)
      return
    }
    if (e.target.closest('[data-cancel-del]')) {
      state.confirmDeleteId = ''
      return renderList()
    }
    const confirmDelBtn = e.target.closest('[data-confirm-del]')
    if (confirmDelBtn) return confirmDeleteBookmark(confirmDelBtn.dataset.confirmDel)
    const delBtn = e.target.closest('[data-del]')
    if (delBtn) askDeleteBookmark(delBtn.dataset.del)
    if (e.target.closest('[data-empty-clear]')) {
      els.search.value = ''
      state.query = ''
      return renderList()
    }
    if (e.target.closest('[data-empty-add]')) return openBookmarkDialog()
    if (e.target.closest('[data-empty-check]')) return checkNow()
  })

  // images fail to load (DuckDuckGo 404s unknown hosts, a saved preview 404s
  // when the site changes), so I swap a broken img for the letter-tile fallback
  els.bookmarkList.addEventListener('error', (e) => {
    const img = e.target
    if (!img.matches?.('.bm-favicon img, .bm-preview img')) return
    const li = img.closest('li[data-id]')
    const b = state.bookmarks.find((x) => x.id === li?.dataset.id)
    if (!b) return
    if (img.matches('.bm-preview img')) {
      const wrap = img.closest('.bm-preview')
      const badge = wrap.querySelector('.bm-card-badge')?.outerHTML ?? ''
      wrap.innerHTML = `<span class="bm-preview-fallback" style="--tile-h: ${hostHue(b.url)}">${faviconTileHtml(b)}</span>${badge}`
      return
    }
    const tile = img.closest('.bm-favicon')
    const letter = ((b.title || '?').trim().charAt(0) || '?').toUpperCase()
    tile.innerHTML = `<span class="bm-letter" style="--tile-h: ${hostHue(b.url)}">${escapeHtml(letter)}</span>`
  }, true)
}

/* ---------- bookmark dialog ---------- */

// the sentinel the "＋ New category…" option carries
const NEW_CATEGORY = '__new__'

function categoryOptions(selectedId = '') {
  return (
    `<option value="">None</option>` +
    state.categories
      .map(
        (c) =>
          `<option value="${c.id}" ${c.id === selectedId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`,
      )
      .join('') +
    `<option value="${NEW_CATEGORY}">＋ New category…</option>`
  )
}

// a matching slug is reused so "Tools" and "tools" never create duplicates
async function ensureCategory(name) {
  const slug = slugify(name)
  const existing = state.categories.find((c) => c.slug === slug)
  if (existing) return existing.id
  const sort = state.categories.reduce((m, c) => Math.max(m, Number(c.sort) || 0), 0) + 1
  return (await categories.create({ name, slug, sort, user: pb.authStore.record.id })).id
}

function openBookmarkDialog(id = '') {
  state.editingId = id
  els.bookmarkError.hidden = true
  enrichStatus('')
  els.formBookmark.reset()
  els.newCatWrap.hidden = true
  els.bkNewCat.value = ''

  if (id) {
    const b = state.bookmarks.find((x) => x.id === id)
    if (!b) return
    els.dialogTitle.textContent = 'Edit bookmark'
    els.bkUrl.value = b.url
    els.bkTitle.value = b.title
    els.bkDesc.value = b.description ?? ''
    els.bkTags.value = b.tags ?? ''
    els.bkPreview.value = b.preview ?? ''
    els.bkCategory.innerHTML = categoryOptions(b.category)
    els.btnBkDelete.hidden = false
  } else {
    els.dialogTitle.textContent = 'New bookmark'
    els.bkCategory.innerHTML = categoryOptions()
    els.btnBkDelete.hidden = true
  }

  els.dialogBookmark.showModal()
  els.bkUrl.focus()
}

async function onBookmarkSubmit(e) {
  e.preventDefault()
  // a title is nice to have, so I derive it from the URL when the user leaves it blank
  const url = els.bkUrl.value.trim()
  const title = els.bkTitle.value.trim() || hostOf(url) || url
  let category = els.bkCategory.value || null
  if (category === NEW_CATEGORY) {
    const name = els.bkNewCat.value.trim()
    // a blank name just means "no category" rather than a second round of errors
    category = name ? await ensureCategory(name) : null
  }
  // the create rule requires the row's owner, so I pin it to the signed-in user
  const data = {
    url,
    title,
    description: els.bkDesc.value.trim(),
    tags: els.bkTags.value.trim(),
    preview: els.bkPreview.value.trim(),
    category,
    user: pb.authStore.record.id,
  }
  const id = state.editingId
  // a changed URL invalidates the previous verdict; I clear the check fields
  // so the next sweep re-checks the new destination instead of showing a
  // stale dot
  const previous = id ? state.bookmarks.find((x) => x.id === id) : null
  if (previous && previous.url !== url) {
    data.status = null
    data.lastChecked = ''
    data.finalUrl = ''
  }
  try {
    await saveBookmark(data, id)
    els.dialogBookmark.close()
    loadLibrary()
  } catch (err) {
    showFormError(els.bookmarkError, err)
  }
}

// deletions confirm inline rather than via the native confirm(), which some
// browsers don't reliably show
function askDeleteBookmark(id) {
  const b = state.bookmarks.find((x) => x.id === id)
  if (!b) return
  state.confirmDeleteId = id
  renderList()
}

function confirmDeleteBookmark(id) {
  const b = state.bookmarks.find((x) => x.id === id)
  if (!b) return
  state.confirmDeleteId = ''
  deleteBookmark(id)
    .then(loadLibrary)
    .catch((err) => showFormError(els.bookmarkError, err))
}

function wireDialogs() {
  els.formBookmark.addEventListener('submit', onBookmarkSubmit)
  // while the URL sits still for a moment, I ask the enricher sidecar to fill
  // the empty fields; a closed dialog voids whatever is still in flight
  els.bkUrl.addEventListener('input', debounce(() => {
    const url = els.bkUrl.value.trim()
    if (/^https?:\/\//i.test(url)) fetchDetails(url)
  }, 800))
  els.dialogBookmark.addEventListener('close', () => {
    enrichSeq++
    enrichStatus('')
  })
  els.bkCategory.addEventListener('change', () => {
    els.newCatWrap.hidden = els.bkCategory.value !== NEW_CATEGORY
    if (!els.newCatWrap.hidden) els.bkNewCat.focus()
  })
  els.btnBkCancel.addEventListener('click', () => els.dialogBookmark.close())
  els.btnBkDelete.addEventListener('click', () => {
    const id = state.editingId
    els.dialogBookmark.close()
    if (id) askDeleteBookmark(id)
  })
  els.btnManage.addEventListener('click', () => {
    els.settingsMenu.hidden = true
    els.btnSettings.setAttribute('aria-expanded', 'false')
    openManageDialog()
  })
  // rows re-render after every change, so I delegate on the dialog
  els.dialogManage.addEventListener('click', (e) => {
    if (e.target.closest('[data-cancel]')) {
      state.manageConfirm = null
      return renderManage()
    }
    if (e.target.closest('[data-delete]')) return doManageDelete()
    const renameBtn = e.target.closest('[data-rename]')
    if (renameBtn) return beginRename(renameBtn)
    const delBtn = e.target.closest('[data-del]')
    if (delBtn) askManageDelete(delBtn)
  })
  // Esc first cancels a pending delete, and only closes the dialog on the next
  // press. I listen on the document because after the row morphs, focus can
  // sit on <body>, which never bubbles through the dialog element itself.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && els.dialogManage.open && state.manageConfirm) {
      e.preventDefault() // without this the native Esc would close the whole dialog
      state.manageConfirm = null
      renderManage()
    }
  })
  // a closed dialog never keeps a stale armed delete around
  els.dialogManage.addEventListener('close', () => {
    state.manageConfirm = null
  })
}

/* ---------- auto-enrich (sidecar) ---------- */

// the enricher (npm run enrich) scrapes the page's title, description and
// og:image so the dialog can fill details as you type. It only fills fields
// that are still empty, never overwrites typing, and when the sidecar is not
// running everything works exactly as before
const enrichEndpoint = () => `${location.protocol}//${location.hostname}:8091/enrich`

let enrichSeq = 0

function enrichStatus(text) {
  els.bkFetchStatus.textContent = text
  els.bkFetchStatus.hidden = !text
}

async function fetchDetails(url) {
  const seq = ++enrichSeq
  enrichStatus('Fetching details…')
  try {
    const res = await fetch(enrichEndpoint(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(10000),
    })
    const data = await res.json()
    if (seq !== enrichSeq) return // a newer URL took over
    if (!res.ok || (!data.title && !data.description && !data.preview)) {
      enrichStatus(`Couldn't fetch details${data.error ? ` (${data.error})` : ''}`)
      return
    }
    // only empty fields get filled, so manual entry always wins
    let filled = 0
    if (!els.bkTitle.value.trim() && data.title) { els.bkTitle.value = data.title; filled++ }
    if (!els.bkDesc.value.trim() && data.description) { els.bkDesc.value = data.description; filled++ }
    if (!els.bkPreview.value.trim() && data.preview) { els.bkPreview.value = data.preview; filled++ }
    enrichStatus(filled ? 'Fetched details from the page' : 'Page had nothing new to add')
  } catch (err) {
    if (seq !== enrichSeq) return
    enrichStatus(
      err?.name === 'TimeoutError'
        ? "Couldn't fetch details (timed out)"
        : "Couldn't fetch details (is the enricher running?)",
    )
  }
}

function showFormError(el, err) {
  el.textContent = errorText(err)
  el.hidden = false
}

function errorText(err) {
  return err?.response?.message ?? err?.message ?? 'Something went wrong.'
}

/* ---------- manage categories & tags ---------- */

function openManageDialog() {
  els.manageError.hidden = true
  renderManage()
  els.dialogManage.showModal()
}

// the pending-delete row renders as an inline confirm bar
function manageConfirmBar(message, note) {
  return `
    <li class="manage-row is-confirm">
      <span class="confirm-bar">
        <span class="confirm-msg">${message}${note ? ` <span class="confirm-note">${note}</span>` : ''}</span>
        <span class="confirm-actions">
          <button class="btn" type="button" data-cancel>Cancel</button>
          <button class="btn btn-danger" type="button" data-delete>Delete</button>
        </span>
      </span>
    </li>`
}

function renderManage() {
  const counts = categoryCounts()
  els.manageCategories.innerHTML = state.categories.length
    ? state.categories
        .map((c) => {
          const n = counts[c.id] ?? 0
          if (state.manageConfirm?.kind === 'cat' && state.manageConfirm.id === c.id) {
            return manageConfirmBar(
              `Delete “${escapeHtml(c.name)}”?`,
              n ? `${n} bookmark${n === 1 ? '' : 's'} will be moved to None.` : '',
            )
          }
          return `
      <li class="manage-row" data-id="${c.id}">
        <span class="manage-name">${escapeHtml(c.name)}</span>
        <span class="manage-count">${n}</span>
        <span class="manage-actions">
          <button class="icon-btn" type="button" data-rename="cat" aria-label="Rename category">${ICONS.pencil}</button>
          <button class="icon-btn icon-btn-danger" type="button" data-del="cat" aria-label="Delete category">${ICONS.trash}</button>
        </span>
      </li>`
        })
        .join('')
    : '<li class="empty">No categories yet. Create one from the New bookmark form.</li>'

  els.manageTags.innerHTML = tagCounts().length
    ? tagCounts()
        .map(([key, { name, count }]) => {
          if (state.manageConfirm?.kind === 'tag' && state.manageConfirm.key === key) {
            return manageConfirmBar(
              `Delete the tag “${escapeHtml(name)}”?`,
              `Removed from ${count} bookmark${count === 1 ? '' : 's'}.`,
            )
          }
          return `
      <li class="manage-row" data-key="${escapeHtml(key)}">
        <span class="manage-name">${escapeHtml(name)}</span>
        <span class="manage-count">${count}</span>
        <span class="manage-actions">
          <button class="icon-btn" type="button" data-rename="tag" aria-label="Rename tag">${ICONS.pencil}</button>
          <button class="icon-btn icon-btn-danger" type="button" data-del="tag" aria-label="Delete tag">${ICONS.trash}</button>
        </span>
      </li>`
        })
        .join('')
    : '<li class="empty">No tags yet. Add some in the New bookmark form.</li>'
}

// swap a row's name for an input; Enter or blur saves, Esc cancels
function beginRename(btn) {
  const row = btn.closest('.manage-row')
  const kind = btn.dataset.rename
  const nameEl = row.querySelector('.manage-name')
  const input = document.createElement('input')
  input.type = 'text'
  input.className = 'manage-rename'
  input.value = nameEl.textContent
  input.maxLength = 100
  input.setAttribute('aria-label', `New ${kind} name`)
  nameEl.replaceWith(input)
  input.focus()
  input.select()

  let done = false
  const finish = (commit) => {
    if (done) return
    done = true
    const value = input.value.trim()
    if (commit && value && value.toLowerCase() !== nameEl.textContent.trim().toLowerCase()) {
      saveRename(kind, row.dataset, value).catch((err) => {
        showFormError(els.manageError, err)
        renderManage() // an error must not strand the row in rename mode
      })
    } else {
      renderManage()
    }
  }
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      // Enter during IME composition confirms the candidate, not the rename
      if (e.isComposing || e.keyCode === 229) return
      finish(true)
    }
    if (e.key === 'Escape') {
      // stop the native dialog from closing too; Esc just cancels the rename
      e.preventDefault()
      e.stopPropagation()
      finish(false)
    }
  })
  input.addEventListener('blur', () => finish(true))
}

// a renamed category gets a slug that never collides with a sibling's
function uniqueSlug(name, selfId = '') {
  const base = slugify(name) || 'category'
  let slug = base
  let i = 2
  while (state.categories.some((c) => c.id !== selfId && c.slug === slug)) {
    slug = `${base}-${i++}`
  }
  return slug
}

async function saveRename(kind, rowData, newName) {
  if (kind === 'cat') {
    const cat = state.categories.find((c) => c.id === rowData.id)
    if (!cat) return
    const slug = uniqueSlug(newName, cat.id)
    await categories.update(cat.id, { name: newName, slug })
    // follow the renamed category if it is the one on screen
    if (state.activeSlug === cat.slug) location.hash = `#/c/${slug}`
  } else {
    const oldKey = rowData.key
    // tags live inside each bookmark's text, so a rename rewrites every hit
    const affected = state.bookmarks.filter((b) =>
      parseTags(b.tags).some((t) => t.toLowerCase() === oldKey),
    )
    for (const b of affected) {
      const seen = new Set()
      const next = []
      for (const t of parseTags(b.tags).map((t) => (t.toLowerCase() === oldKey ? newName : t))) {
        const k = t.toLowerCase()
        if (seen.has(k)) continue // a rename can collide with a case variant; merge it
        seen.add(k)
        next.push(t)
      }
      await bookmarks.update(b.id, { tags: next.join(', ') })
    }
    if (state.activeTag === oldKey) location.hash = `#/t/${encodeURIComponent(newName.toLowerCase())}`
  }
  await loadLibrary()
  renderManage()
}

// the trash icon arms the inline confirm bar on the row
function askManageDelete(btn) {
  const row = btn.closest('.manage-row')
  state.manageConfirm = { kind: btn.dataset.del, id: row.dataset.id, key: row.dataset.key }
  renderManage()
}

function doManageDelete() {
  const mc = state.manageConfirm
  if (!mc) return
  state.manageConfirm = null
  if (mc.kind === 'cat') {
    const cat = state.categories.find((c) => c.id === mc.id)
    if (!cat) return
    deleteCategory(cat).catch((err) => showFormError(els.manageError, err))
  } else {
    const found = tagCounts().find(([key]) => key === mc.key)
    if (!found) return
    deleteTag(mc.key).catch((err) => showFormError(els.manageError, err))
  }
}

async function deleteCategory(cat) {
  // unfile the bookmarks first so the row's owner data never dangles
  for (const b of state.bookmarks.filter((b) => b.category === cat.id)) {
    await bookmarks.update(b.id, { category: null })
  }
  await categories.delete(cat.id)
  if (state.activeSlug === cat.slug) location.hash = '#/'
  await loadLibrary()
  renderManage()
}

async function deleteTag(key) {
  for (const b of state.bookmarks.filter((b) =>
    parseTags(b.tags).some((t) => t.toLowerCase() === key),
  )) {
    const next = parseTags(b.tags).filter((t) => t.toLowerCase() !== key)
    await bookmarks.update(b.id, { tags: next.join(', ') })
  }
  if (state.activeTag === key) location.hash = '#/'
  await loadLibrary()
  renderManage()
}

/* ---------- auth ---------- */

function wireAuth() {
  els.formLogin.addEventListener('submit', async (e) => {
    e.preventDefault()
    els.authError.hidden = true
    try {
      await authWithPassword(els.loginEmail.value, els.loginPassword.value)
      showView()
    } catch {
      showAuthError('Wrong email or password.')
    }
  })

  els.formRegister.addEventListener('submit', async (e) => {
    e.preventDefault()
    els.registerError.hidden = true
    try {
      await users.create({
        email: els.regEmail.value,
        password: els.regPassword.value,
        passwordConfirm: els.regPasswordConfirm.value,
      })
      // create() hands back the record but not a session, so I sign the new account in right away
      await authWithPassword(els.regEmail.value, els.regPassword.value)
      showView()
    } catch (err) {
      els.registerError.textContent = errorText(err)
      els.registerError.hidden = false
    }
  })

  els.authToggle.addEventListener('click', (e) => {
    e.preventDefault()
    const toRegister = els.formLogin.hidden
    els.formLogin.hidden = toRegister
    els.formRegister.hidden = !toRegister
    els.authTitle.textContent = toRegister ? 'Create account' : 'Sign in'
    els.authToggle.textContent = toRegister ? 'Sign in instead' : 'Create an account'
  })
}

async function renderOAuthButtons() {
  let providers = []
  try {
    const methods = await listAuthMethods()
    providers = methods?.oauth2?.providers ?? []
  } catch {
    // the server may not be up yet in dev; password auth still works
  }
  if (!providers.length) {
    els.authOauth.replaceChildren()
    els.authDivider.hidden = true
    return
  }
  els.authDivider.hidden = false
  els.authOauth.innerHTML = providers
    .map((p) => `<button type="button" class="btn btn-block" data-provider="${escapeHtml(p.name)}">Continue with ${escapeHtml(p.displayName || p.name)}</button>`)
    .join('')
  els.authOauth.querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => {
      // I keep this handler synchronous on purpose: Safari blocks the OAuth
      // popup when the click handler is async
      authWithOAuth2(btn.dataset.provider)
        .then(() => showView())
        .catch(() => showAuthError('OAuth sign-in failed. The provider may not be configured yet.'))
    })
  })
}

function showAuthError(message) {
  els.authError.textContent = message
  els.authError.hidden = false
}

boot()
