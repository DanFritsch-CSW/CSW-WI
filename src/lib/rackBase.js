// Rack baseline for the five facilities (positions by room / aisle / tier), copied once from the
// Space Planning artifact on 12/13/26. Source workbooks: Madison 11/13/26, Wisconsin Rapids 11/19/26,
// plus the Eau Claire, Kenosha and Caledonia baselines. Row format:
//   [aisle, tier, status, clearIn, maxPalletIn, deep, stackHigh, type, zone, locations, positions]
// Wisconsin Rapids: Freezer 1 = aisles A and B, Freezer 2 = aisles C through P, no bulk, aisle C counts one
// pallet per location (Dan, 12/4/26). Stored gzip+base64 so the page ships one small string, not ~60 KB of JSON.
const B64 = [
  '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',
  'BNpf/w9omeNqEPYAAA=='
].join('')

let cache = null

export async function loadRackBase() {
  if (cache) return cache
  const bin = Uint8Array.from(atob(B64), (c) => c.charCodeAt(0))
  const text = await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
  cache = JSON.parse(text)
  return cache
}

export const isBulk = (r) => r[2] === 'bulk' || /floor|bulk/i.test(r[2])

// every row of a facility as an object
export function rackRows(base, fac) {
  const B = base[fac]
  const out = []
  if (!B) return out
  for (const [room, rm] of Object.entries(B.rooms)) {
    for (const r of rm.rows) {
      out.push({ room, aisle: r[0], tier: r[1], status: r[2], ch: r[3], ph: r[4], deep: r[5], high: r[6], type: r[7], zone: r[8], locs: r[9], pos: r[10], bulk: isBulk(r) })
    }
  }
  return out
}

// Capacity (positions) a plan zone should have, from the baseline. Zone names on /spaceforecast are free text,
// so match on the words: racked / bulk / cooler / dry; anything else is every freezer position.
export function baselineFor(base, fac, zoneName) {
  const rows = rackRows(base, fac)
  const n = String(zoneName || '').toLowerCase()
  const temp = /cool/.test(n) ? 'Cooler' : /dry/.test(n) ? 'Dry' : 'Freezer'
  let sum = 0
  for (const r of rows) {
    if (r.zone !== temp) continue
    if (/racked/.test(n)) sum += r.bulk ? 0 : r.pos
    else if (/bulk/.test(n)) sum += r.bulk ? r.pos : 0
    else sum += r.pos
  }
  return sum
}
