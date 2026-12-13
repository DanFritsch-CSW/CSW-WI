'use strict'

// Shared Datex SmartUp token client + MotherDuck query helper.
//
// Extracted 2026-12-12 from the retired lib/dpi-monthly-shared.cjs when the DPI Monthly
// Process was removed. Only the generic pieces the live order agent
// (lib/order-agent-common.cjs and its adapters) still needs live here:
//   - getSmartUpToken / isConfigured: Azure AD client-credentials token for the SmartUp API
//     (csw-smartup-api.wavelength.host — a DIFFERENT host than datex-push-shared.cjs's
//     FootPrint API). Looks for DATEX_SMARTUP_* env vars first, falling back to the generic
//     DATEX_* vars.
//   - runMotherDuckQuery: read-only query against production_db (material catalog etc.).
//     MotherDuck lags Datex by roughly 30 minutes, so never use it to verify a just-written
//     order or line.
// Code below is moved verbatim; only the log prefix changed.

const DATEX_SMARTUP_TENANT_ID     = process.env.DATEX_SMARTUP_TENANT_ID     || process.env.DATEX_TENANT_ID
const DATEX_SMARTUP_CLIENT_ID     = process.env.DATEX_SMARTUP_CLIENT_ID     || process.env.DATEX_CLIENT_ID
const DATEX_SMARTUP_CLIENT_SECRET = process.env.DATEX_SMARTUP_CLIENT_SECRET || process.env.DATEX_CLIENT_SECRET
const DATEX_SMARTUP_SCOPE         = process.env.DATEX_SMARTUP_SCOPE         || process.env.DATEX_SCOPE

// Mirrors the AIOrderCreator Cloudflare Worker's `dryRun = !env.DATEX_CLIENT_ID`
// pattern — lets the push function simulate instead of failing when
// credentials aren't set up yet (blocked on Azure app registration access
// as of 2026-09-06 — Ethan, expected ~2026-09-09).
function isConfigured() {
  return Boolean(
    DATEX_SMARTUP_TENANT_ID && DATEX_SMARTUP_CLIENT_ID &&
    DATEX_SMARTUP_CLIENT_SECRET && DATEX_SMARTUP_SCOPE
  )
}

// ── Azure AD token cache (module-level; cold starts just re-fetch) ─────────

let _tokenCache = null

async function getSmartUpToken() {
  const now = Date.now()
  const minRemaining = 10 * 60 * 1000

  if (_tokenCache && _tokenCache.expiresAt > now + minRemaining) {
    return _tokenCache.token
  }

  if (!DATEX_SMARTUP_TENANT_ID || !DATEX_SMARTUP_CLIENT_ID || !DATEX_SMARTUP_CLIENT_SECRET || !DATEX_SMARTUP_SCOPE) {
    throw new Error(
      'SmartUp API credentials not configured. Set DATEX_SMARTUP_TENANT_ID / DATEX_SMARTUP_CLIENT_ID / ' +
      'DATEX_SMARTUP_CLIENT_SECRET / DATEX_SMARTUP_SCOPE in Netlify env vars. These are NOT assumed to be ' +
      'the same as the FootPrint API credentials — verify with Dan before assuming reuse.'
    )
  }

  const params = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: DATEX_SMARTUP_CLIENT_ID,
    client_secret: DATEX_SMARTUP_CLIENT_SECRET,
    scope: DATEX_SMARTUP_SCOPE,
  })

  const abort = new AbortController()
  const timeout = setTimeout(() => abort.abort(), 30_000)
  let res
  try {
    res = await fetch(`https://login.microsoftonline.com/${DATEX_SMARTUP_TENANT_ID}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      signal: abort.signal,
    })
  } finally {
    clearTimeout(timeout)
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`SmartUp Azure token fetch failed (${res.status}): ${text.slice(0, 300)}`)
  }

  const json = await res.json()
  if (!json.access_token) throw new Error('SmartUp Azure token response missing access_token')

  const expiresIn = json.expires_in || 3600
  _tokenCache = { token: json.access_token, expiresAt: now + expiresIn * 1000 }
  return _tokenCache.token
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// ── MotherDuck query helper ─────────────────────────────────────────────
async function runMotherDuckQuery(sql, { retries = 2 } = {}) {
  const TOKEN = process.env.MOTHERDUCK_TOKEN
  if (!TOKEN) {
    throw new Error('MOTHERDUCK_TOKEN not configured — cannot query MotherDuck')
  }
  process.env.HOME = '/tmp'
  process.env.motherduck_token = TOKEN

  let lastErr
  for (let attempt = 1; attempt <= retries; attempt++) {
    const duckdb = require('duckdb')
    const db = new duckdb.Database(':memory:')
    const conn = db.connect()
    const exec = (s) => new Promise((resolve, reject) => conn.run(s, (err) => (err ? reject(err) : resolve())))
    const runQuery = (s) => new Promise((resolve, reject) => conn.all(s, (err, rows) => (err ? reject(err) : resolve(rows))))
    try {
      await exec("SET home_directory='/tmp'")
      await exec('INSTALL motherduck')
      await exec('LOAD motherduck')
      await exec(`ATTACH 'md:production_db'`)
      const rows = await runQuery(sql)
      return rows
    } catch (err) {
      lastErr = err
      console.error(`[smartup-shared] MotherDuck query attempt ${attempt}/${retries} failed: ${err.message}`)
      if (attempt < retries) await sleep(2000)
    } finally {
      try { conn.close(); db.close() } catch (_) { /* best effort cleanup */ }
    }
  }
  throw new Error(`MotherDuck query failed after ${retries} attempts: ${lastErr.message}`)
}

module.exports = {
  isConfigured,
  getSmartUpToken,
  runMotherDuckQuery,
}
