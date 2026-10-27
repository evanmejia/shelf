import {
  pb,
  users,
  fetchLibrary,
  saveBookmark,
  deleteBookmark,
  subscribe,
  listAuthMethods,
  authWithPassword,
  authWithOAuth2,
  signOut,
} from './api.js'
import { ICONS, escapeHtml, hostOf, faviconFor, debounce } from './ui.js'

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
  btnSettings: $('btn-settings'),
  settingsMenu: $('settings-menu'),
  menuEmail: $('menu-email'),
  menuPlan: $('menu-plan-value'),
  btnSignout: $('btn-signout'),
  btnHelp: $('btn-help'),
  btnSidebar: $('btn-sidebar'),
  tabs: $('tabs'),
  categoryList: $('category-list'),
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
  bookmarkError: $('bookmark-error'),
  btnBkDelete: $('btn-bk-delete'),
  btnBkCancel: $('btn-bk-cancel'),
  dialogAbout: $('dialog-about'),
  btnAboutClose: $('btn-about-close'),
}

const state = {
  categories: [],
  bookmarks: [],
  activeSlug: '',
  query: '',
  editingId: '',
}

let inApp = false
let unsubscribes = []

/* ---------- boot & view switching ---------- */

async function boot() {
  wireAuth()
  wireTopbar()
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
  els.menuEmail.textContent = pb.authStore.record?.email ?? ''
  els.menuPlan.textContent = pb.authStore.record?.plan ?? 'free'
  unsubscribes = subscribe(debounce(() => loadLibrary(), 300))
  await loadLibrary()
  applyRoute()
}

function exitApp() {
  if (!inApp) return
  inApp = false
  unsubscribes.forEach((off) => off())
  unsubscribes = []
  state.categories = []
  state.bookmarks = []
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
}

function categoryCounts() {
  const counts = Object.create(null)
  for (const b of state.bookmarks) {
    if (b.category) counts[b.category] = (counts[b.category] ?? 0) + 1
  }
  return counts
}

/* ---------- rendering ---------- */

function renderSidebar() {
  const counts = categoryCounts()
  els.categoryList.innerHTML = state.categories
    .map(
      (c) => `
      <li>
        <a class="cat ${c.slug === state.activeSlug ? 'is-active' : ''}" href="#/c/${c.slug}">
          <span class="cat-name">${escapeHtml(c.name)}</span>
          <span class="cat-count">${counts[c.id] ?? 0}</span>
        </a>
      </li>`,
    )
    .join('')
}

// the tab strip mirrors only the first few categories; the sidebar keeps the full list reachable
function renderTabs() {
  const tabs = state.categories.slice(0, 6)
  els.tabs.innerHTML =
    `<button type="button" class="tab ${state.activeSlug === '' ? 'is-active' : ''}" data-slug="" role="tab">All</button>` +
    tabs
      .map(
        (c) =>
          `<button type="button" class="tab ${c.slug === state.activeSlug ? 'is-active' : ''}" data-slug="${c.slug}" role="tab">${escapeHtml(c.name)}</button>`,
      )
      .join('')
  els.tabs.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      location.hash = tab.dataset.slug ? `#/c/${tab.dataset.slug}` : '#/'
    })
  })
}

function visibleBookmarks() {
  let items = state.bookmarks
  if (state.activeSlug) {
    const cat = state.categories.find((c) => c.slug === state.activeSlug)
    if (cat) items = items.filter((b) => b.category === cat.id)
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
  const items = visibleBookmarks()
  els.count.textContent = `${items.length} bookmark${items.length === 1 ? '' : 's'}`
  els.bookmarkList.innerHTML = items.length
    ? items.map(rowHtml).join('')
    : `<li class="empty">${
        state.query
          ? `No matches for “${escapeHtml(state.query)}”.`
          : 'No bookmarks here yet. Press New to add one.'
      }</li>`
}

function rowHtml(b) {
  const fav = faviconFor(b.url)
  const initial = ((b.title || hostOf(b.url) || '?').trim().charAt(0) || '?').toUpperCase()
  return `
  <li class="bm">
    <a class="bm-open" href="${escapeHtml(b.url)}" target="_blank" rel="noopener" title="${escapeHtml(b.url)}">
      <span class="bm-favicon">${
        fav
          ? `<img src="${fav}" alt="" width="26" height="26" loading="lazy">`
          : `<span class="bm-letter">${escapeHtml(initial)}</span>`
      }</span>
      <span class="bm-title">${escapeHtml(b.title)}</span>
    </a>
    <span class="bm-actions">
      <button class="icon-btn" type="button" data-edit="${b.id}" aria-label="Edit bookmark">${ICONS.pencil}</button>
      <button class="icon-btn icon-btn-danger" type="button" data-del="${b.id}" aria-label="Delete bookmark">${ICONS.trash}</button>
    </span>
  </li>`
}

/* ---------- routing ---------- */

function applyRoute() {
  const slug = (location.hash.match(/^#\/c\/([\w-]+)/) || [])[1] ?? ''
  state.activeSlug = slug && state.categories.some((c) => c.slug === slug) ? slug : ''
  renderSidebar()
  renderTabs()
  renderList()
}

addEventListener('hashchange', applyRoute)

/* ---------- topbar ---------- */

function wireTopbar() {
  els.btnNew.addEventListener('click', () => openBookmarkDialog())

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

  els.btnHelp.addEventListener('click', () => els.dialogAbout.showModal())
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
    const delBtn = e.target.closest('[data-del]')
    if (delBtn) askDeleteBookmark(delBtn.dataset.del)
  })

  // DuckDuckGo 404s unknown hosts, so I swap a broken img for a letter tile
  els.bookmarkList.addEventListener('error', (e) => {
    const img = e.target
    if (!img.matches?.('.bm-favicon img')) return
    const tile = img.closest('.bm-favicon')
    const letter = (tile.parentElement.querySelector('.bm-title')?.textContent || '?').charAt(0).toUpperCase()
    tile.innerHTML = `<span class="bm-letter">${escapeHtml(letter)}</span>`
  }, true)
}

/* ---------- bookmark dialog ---------- */

function categoryOptions(selectedId = '') {
  return (
    `<option value="">None</option>` +
    state.categories
      .map(
        (c) =>
          `<option value="${c.id}" ${c.id === selectedId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`,
      )
      .join('')
  )
}

function openBookmarkDialog(id = '') {
  state.editingId = id
  els.bookmarkError.hidden = true
  els.formBookmark.reset()

  if (id) {
    const b = state.bookmarks.find((x) => x.id === id)
    if (!b) return
    els.dialogTitle.textContent = 'Edit bookmark'
    els.bkUrl.value = b.url
    els.bkTitle.value = b.title
    els.bkDesc.value = b.description ?? ''
    els.bkTags.value = b.tags ?? ''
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

function onBookmarkSubmit(e) {
  e.preventDefault()
  // a title is nice to have, so I derive it from the URL when the user leaves it blank
  const url = els.bkUrl.value.trim()
  const title = els.bkTitle.value.trim() || hostOf(url) || url
  const data = {
    url,
    title,
    description: els.bkDesc.value.trim(),
    tags: els.bkTags.value.trim(),
    category: els.bkCategory.value || null,
  }
  const id = state.editingId
  saveBookmark(data, id)
    .then(() => {
      els.dialogBookmark.close()
      loadLibrary()
    })
    .catch((err) => showFormError(els.bookmarkError, err))
}

function askDeleteBookmark(id) {
  const b = state.bookmarks.find((x) => x.id === id)
  if (!b) return
  if (!confirm(`Delete “${b.title}”?`)) return
  deleteBookmark(id)
    .then(loadLibrary)
    .catch((err) => showFormError(els.bookmarkError, err))
}

function wireDialogs() {
  els.formBookmark.addEventListener('submit', onBookmarkSubmit)
  els.btnBkCancel.addEventListener('click', () => els.dialogBookmark.close())
  els.btnBkDelete.addEventListener('click', () => {
    if (state.editingId) askDeleteBookmark(state.editingId)
    els.dialogBookmark.close()
  })
  els.btnAboutClose.addEventListener('click', () => els.dialogAbout.close())
}

function showFormError(el, err) {
  el.textContent = errorText(err)
  el.hidden = false
}

function errorText(err) {
  return err?.response?.message ?? err?.message ?? 'Something went wrong.'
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
    els.authOauth.innerHTML = ''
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
