// I keep the shared link-checking logic here so the cron sweep and the manual
// "check now" route use one implementation. JSVM handlers run in isolated
// serialized contexts and cannot see each other's top-level variables, so the
// pb_hooks file that registers them loads this module with require() inside
// the handler (the module registry is shared, so it is only evaluated once).

const BATCH_SIZE = 25
const TIMEOUT_SECONDS = 10
const MANUAL_LIMIT = 100
const USER_AGENT = "Mozilla/5.0 (compatible; Shelf/1.0; link checker)"

module.exports = {
  BATCH_SIZE: BATCH_SIZE,
  MANUAL_LIMIT: MANUAL_LIMIT,
  sweep: sweep,
  checkUserLibrary: checkUserLibrary,
  checkOne: checkOne,
}

// A sweep is one batch of the least recently checked bookmarks:
// never-checked rows first, then the oldest checked ones. Because the queue
// is ordered by lastChecked, a dead link is retried on every sweep and a
// recovered one flips back to ok by itself
function sweep() {
  const result = runChecks(pickBatch(null, BATCH_SIZE))
  console.log(
    "[shelf-link-check] swept " + result.total + " links: " +
    result.ok + " ok, " + result.dead + " dead, " + result.moved + " moved"
  )
  return result
}

// The same queue as the sweep, scoped to one user (the manual trigger)
function checkUserLibrary(userId, limit) {
  // record ids are 15 alphanumeric characters, so the interpolation is safe
  const owner = 'user = "' + userId + '"'
  const unchecked = $app.findRecordsByFilter(
    "bookmarks",
    owner + ' && (lastChecked = null || lastChecked = "")',
    "created,id",
    limit,
    0,
  )
  if (unchecked.length >= limit) return runChecks(unchecked)
  const rest = $app.findRecordsByFilter(
    "bookmarks",
    owner + ' && lastChecked != null && lastChecked != ""',
    "lastChecked,created",
    limit - unchecked.length,
    0,
  )
  return runChecks(unchecked.concat(rest))
}

// One bookmark by id; throws when it is missing or owned by someone else,
// because findRecordById bypasses the collection rules
function checkOne(userId, id) {
  const rec = $app.findRecordById("bookmarks", id)
  if (rec.get("user") !== userId) throw new Error("not found")
  checkRecord(rec)
  return rec.get("status")
}

// never-checked rows (NULL in the database, or "" when the edit dialog reset
// the fields after a URL change), topped up with the oldest checked rows
function pickBatch(ownerFilter, size) {
  const prefix = ownerFilter ? ownerFilter + " && " : ""
  const unchecked = $app.findRecordsByFilter(
    "bookmarks",
    prefix + '(lastChecked = null || lastChecked = "")',
    "created,id",
    size,
    0,
  )
  if (unchecked.length >= size) return unchecked
  const rest = $app.findRecordsByFilter(
    "bookmarks",
    prefix + 'lastChecked != null && lastChecked != ""',
    "lastChecked,created",
    size - unchecked.length,
    0,
  )
  return unchecked.concat(rest)
}

function runChecks(records) {
  const result = { total: records.length, ok: 0, dead: 0, moved: 0 }
  for (let i = 0; i < records.length; i++) {
    const status = checkRecord(records[i])
    result[status] = (result[status] || 0) + 1
  }
  return result
}

// I check and store in one step; the save broadcasts over realtime, so every
// open tab re-renders with the fresh status without any client-side polling
function checkRecord(rec) {
  const result = checkUrl(rec.get("url"))
  rec.set("status", result.status)
  rec.set("lastChecked", new Date().toISOString())
  rec.set("finalUrl", result.finalUrl || "")
  try {
    $app.save(rec)
  } catch (err) {
    // a concurrent delete between pick and save is harmless; the queue moves on
  }
  return result.status
}

// I classify one URL: 2xx is ok, an unfollowed 3xx is moved (rare, since
// PocketBase's client follows redirects), everything else is dead.
// A page that moved and still loads therefore reports ok: it loads in a
// browser too, and the redirect destination is a later phase
function checkUrl(url) {
  if (!urlAllowed(url)) return { status: "dead", finalUrl: "" }
  try {
    const res = $http.send({
      url: url,
      method: "GET",
      timeout: TIMEOUT_SECONDS,
      headers: {
        "user-agent": USER_AGENT,
        accept: "text/html,application/xhtml+xml,*/*",
      },
    })
    if (res.statusCode >= 200 && res.statusCode < 300) return { status: "ok", finalUrl: "" }
    if (res.statusCode >= 300 && res.statusCode < 400) {
      const loc = (res.headers["Location"] || res.headers["location"] || [])[0] || ""
      return { status: "moved", finalUrl: loc }
    }
    return { status: "dead", finalUrl: "" }
  } catch (err) {
    // timeout, DNS failure, TLS error, connection refused: all dead
    return { status: "dead", finalUrl: "" }
  }
}

// The checker fetches URLs the user saved, so it must not become a scanner
// for the host network. I mirror the guard the enricher sidecar uses
// (tools/enrich.mjs), but the JSVM has no DNS resolver, so I check the URL
// string itself rather than the resolved address: a public name that
// resolves to a private IP (DNS rebinding) still passes, which is an
// accepted limitation while Shelf is single-user per instance
function urlAllowed(raw) {
  if (typeof raw !== "string") return false
  const m = raw.match(/^([a-z][a-z0-9+.-]*):\/\/([^/?#\s]+)/i)
  if (!m) return false
  if (m[1].toLowerCase() !== "http" && m[1].toLowerCase() !== "https") return false
  let host = m[2]
  const at = host.lastIndexOf("@")
  if (at !== -1) host = host.slice(at + 1)
  if (host.charAt(0) === "[") {
    // an IPv6 literal, with or without a port
    const close = host.indexOf("]")
    if (close === -1) return false
    host = host.slice(1, close)
  } else {
    const colon = host.indexOf(":")
    if (colon !== -1) host = host.slice(0, colon)
  }
  return !!host && !isBlockedHost(host.toLowerCase())
}

function isBlockedHost(host) {
  if (host === "localhost" || host === "0.0.0.0") return true
  if (host.slice(-5) === ".local" || host.slice(-10) === ".internal" || host.slice(-10) === ".localhost") return true
  if (host.indexOf(":") !== -1) {
    // IPv6: loopback, unspecified, the fc00::/7 ULA range and fe80::/10
    const mapped = host.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i)
    if (mapped) return isBlockedIpv4(mapped[1])
    if (host === "::" || host === "::1") return true
    if (host.charAt(0) === "f" && (host.charAt(1) === "c" || host.charAt(1) === "d")) return true
    if (host.indexOf("fe8") === 0) return true
    return false
  }
  // dotted-quad IPv4 literal
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return isBlockedIpv4(host)
  // a bare numeric host is an IP encoded as decimal, hex or octal
  if (/^[0-9a-f]+$/i.test(host)) {
    let n
    if (/^0x[0-9a-f]+$/i.test(host)) n = parseInt(host.slice(2), 16)
    else if (host.length > 1 && host.charAt(0) === "0") n = parseInt(host.slice(1), 8)
    else if (/^\d+$/.test(host)) n = parseInt(host, 10)
    else n = parseInt(host, 16)
    if (!isNaN(n) && n >= 0 && n <= 4294967295) {
      const ip =
        ((n >>> 24) & 255) + "." + ((n >>> 16) & 255) + "." + ((n >>> 8) & 255) + "." + (n & 255)
      return isBlockedIpv4(ip)
    }
    return true
  }
  return false
}

function isBlockedIpv4(ip) {
  const p = ip.split(".").map(Number)
  if (p.length !== 4) return true
  for (let i = 0; i < 4; i++) if (p[i] < 0 || p[i] > 255) return true
  if (p[0] === 0 || p[0] === 10 || p[0] === 127) return true
  if (p[0] === 169 && p[1] === 254) return true
  if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true
  if (p[0] === 192 && p[1] === 168) return true
  return false
}
