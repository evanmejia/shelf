// I scrape title/description/preview from a page so the bookmark dialog can
// auto-fill details. It runs as a tiny sidecar because the PocketBase binary
// can't host custom code:
//
//   npm run enrich                 # listens on 127.0.0.1:8091
//   ENRICH_PORT=9000 npm run enrich
//
// POST /enrich { "url": "https://example.com" }
//   -> { "title": ..., "description": ..., "preview": ..., "source": ... }
//
// Extraction is best-effort regex over the raw HTML: standard sites give full
// data, JS-rendered SPAs may give little. The caller always falls back to
// manual entry, so a failure here is never fatal.
import http from 'node:http'
import dns from 'node:dns/promises'

const PORT = Number(process.env.ENRICH_PORT ?? 8091)
const FETCH_TIMEOUT = 8000
const MAX_BYTES = 1024 * 1024
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 Shelf/1.0'

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin ?? '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  if (req.method === 'OPTIONS') {
    res.writeHead(204).end()
    return
  }
  if (req.method !== 'POST' || req.url !== '/enrich') {
    json(res, 404, { error: 'not found' })
    return
  }
  let body = ''
  req.on('data', (c) => {
    body += c
    if (body.length > 4096) req.destroy()
  })
  req.on('end', async () => {
    let url = ''
    try {
      url = String(JSON.parse(body || '{}').url ?? '')
    } catch {
      json(res, 400, { error: 'expected { "url": "..." }' })
      return
    }
    try {
      const page = await enrich(url)
      json(res, 200, { ...page, source: url })
    } catch (e) {
      json(res, 502, { error: e.message, title: '', description: '', preview: '', source: url })
    }
  })
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Shelf enricher listening on http://127.0.0.1:${PORT}`)
})

async function enrich(raw) {
  let u
  try {
    u = new URL(raw)
  } catch {
    throw new Error('invalid url')
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('unsupported protocol')

  // I refuse to fetch loopback/private targets so a pasted URL can't probe the LAN
  const host = u.hostname.replace(/^\[|\]$/g, '')
  let address
  if (host.includes('.')) {
    address = /^\d+$/.test(host.split('.')[0]) ? host : await dnsLookup(host)
  } else {
    address = await dnsLookup(host)
  }
  if (isPrivateIP(address)) throw new Error('address not allowed')

  const res = await fetch(u, {
    redirect: 'follow',
    signal: AbortSignal.timeout(FETCH_TIMEOUT),
    headers: { 'User-Agent': UA, accept: 'text/html,application/xhtml+xml' },
  }).catch((e) => {
    throw new Error(e.name === 'TimeoutError' ? 'timed out' : e.message)
  })
  if (!res.ok) throw new Error(`site returned ${res.status}`)

  const html = await cappedText(res, MAX_BYTES)
  const description = meta(html, 'description') || og(html, 'description')
  let preview = og(html, 'image') || meta(html, 'twitter:image')
  if (preview) {
    try {
      const abs = new URL(preview, u).href
      if (!/^https?:$/.test(new URL(abs).protocol)) preview = ''
      else preview = abs
    } catch {
      preview = ''
    }
  }
  return {
    title: og(html, 'title') || titleOf(html) || '',
    description: description.replace(/\s+/g, ' ').trim().slice(0, 1000),
    preview,
  }
}

async function dnsLookup(host) {
  try {
    const { address } = await dns.lookup(host)
    return address
  } catch {
    throw new Error('could not resolve host')
  }
}

function isPrivateIP(ip) {
  if (ip === '::1' || ip === '0.0.0.0') return true
  if (/^f[cd]/i.test(ip) || /^fe8/i.test(ip)) return true
  if (ip.includes(':')) return ip === '::'
  const p = ip.split('.').map(Number)
  if (p.length !== 4 || p.some((n) => Number.isNaN(n))) return false
  if (p[0] === 127 || p[0] === 10 || p[0] === 0) return true
  if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true
  if (p[0] === 192 && p[1] === 168) return true
  if (p[0] === 169 && p[1] === 254) return true
  return false
}

async function cappedText(res, max) {
  const reader = res.body.getReader()
  const chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel()
      throw new Error('page too large')
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function titleOf(html) {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  return m ? decodeEntities(m[1].replace(/\s+/g, ' ').trim()) : ''
}

// I try both attribute orders and both quote styles, since real-world <meta>
// tags are messier than a parser would like
function meta(html, prop) {
  const escaped = prop.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const patterns = [
    new RegExp(`<meta[^>]+(?:name|property)=["']?${escaped}["']?[^>]+content=["']([^"']*)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:name|property)=["']?${escaped}["']?`, 'i'),
  ]
  for (const re of patterns) {
    const m = html.match(re)
    if (m) return decodeEntities(m[1].trim())
  }
  return ''
}

function og(html, prop) {
  return meta(html, `og:${prop}`)
}

function decodeEntities(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => safeCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => safeCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
}

function safeCodePoint(n) {
  try {
    return String.fromCodePoint(n)
  } catch {
    return ''
  }
}

function json(res, status, obj) {
  const body = JSON.stringify(obj)
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(body)
}
