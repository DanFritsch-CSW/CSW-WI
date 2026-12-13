import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { monthKeys, loadFacility } from '../lib/spaceForecast.js'
import { loadRackBase, rackRows, baselineFor } from '../lib/rackBase.js'

// /spaceforecast/racks — read-only rack baseline for each facility (pallet positions by room, aisle and
// clear opening height) and a check of every /spaceforecast zone's typed capacity against it.
// Copied from the Space Planning artifact's Rack Heights tab (12/13/26). Writes nothing: it only reads
// space_forecast_zones through loadFacility(). Unlisted, no TopNav, same posture as /spaceforecast.

const FACS = [
  ['cal', 'Caledonia'],
  ['mad', 'Madison'],
  ['ken', 'Kenosha'],
  ['wr', 'Wisconsin Rapids'],
  ['ec', 'Eau Claire'],
]
const STACK_MIN = 96 // inches of clear opening at which a position can double stack (artifact default)
const KEYS = monthKeys()

const card = { background: 'var(--bg1, #fff)', border: '1px solid var(--border, #dce2ec)', borderRadius: 'var(--r-lg, 12px)', padding: 12, marginBottom: 12 }
const mono = { fontFamily: "var(--font-mono, 'DM Mono', monospace)" }
const th = (align = 'left') => ({ padding: '8px 8px', textAlign: align, fontWeight: 600, fontSize: 11, whiteSpace: 'nowrap' })
const td = (align = 'left') => ({ padding: '4px 8px', textAlign: align, whiteSpace: 'nowrap' })
const n0 = (n) => Math.round(n || 0).toLocaleString()
const btn = (on) => ({
  padding: '5px 12px', borderRadius: 'var(--r-md, 8px)', cursor: 'pointer', fontSize: 12,
  border: '1px solid ' + (on ? 'var(--blue, #2a72b8)' : 'var(--border, #dce2ec)'),
  background: on ? 'var(--blue, #2a72b8)' : 'transparent', color: on ? '#fff' : 'var(--text-primary, #111827)',
})

const baseCat = (r) => (r.status === 'blocked' ? 'Blocked' : r.bulk ? 'Bulk' : r.ch > 0 ? r.ch : 'No height')
const aisleKey = (a) => {
  const m = String(a).match(/^([A-Za-z]*)(\d*)/)
  return [m[1].length, m[1], +m[2] || 0]
}

export default function SpaceRacks() {
  const [base, setBase] = useState(null)
  const [err, setErr] = useState('')
  const [fac, setFac] = useState('mad')
  const [room, setRoom] = useState('*')
  const [zones, setZones] = useState({})

  useEffect(() => {
    loadRackBase().then(setBase).catch((e) => setErr(e.message || String(e)))
  }, [])

  // typed zone capacities from the plan (Master), read-only
  useEffect(() => {
    if (zones[fac]) return undefined
    let dead = false
    loadFacility(fac, KEYS, null)
      .then((d) => { if (!dead) setZones((z) => ({ ...z, [fac]: d ? d.zones : [] })) })
      .catch(() => { if (!dead) setZones((z) => ({ ...z, [fac]: [] })) })
    return () => { dead = true }
  }, [fac, zones])

  const B = base && base[fac]
  const all = useMemo(() => (base ? rackRows(base, fac) : []), [base, fac])
  const codes = B ? Object.keys(B.rooms) : []
  const sel = room !== '*' && codes.includes(room) ? room : '*'
  const rows = sel === '*' ? all : all.filter((r) => r.room === sel)

  const t = useMemo(() => {
    const racked = rows.filter((r) => !r.bulk && r.status !== 'blocked')
    return {
      total: rows.reduce((s, r) => s + r.pos, 0),
      racked: racked.reduce((s, r) => s + r.pos, 0),
      stackable: rows.filter((r) => !r.bulk && r.ch >= STACK_MIN).reduce((s, r) => s + r.pos, 0),
      single: racked.filter((r) => r.ch > 0 && r.ch < STACK_MIN).reduce((s, r) => s + r.pos, 0),
      noh: racked.filter((r) => !(r.ch > 0)).reduce((s, r) => s + r.pos, 0),
      bulk: rows.filter((r) => r.bulk).reduce((s, r) => s + r.pos, 0),
    }
  }, [rows])

  const table = useMemo(() => {
    const cats = []
    rows.forEach((r) => { const c = baseCat(r); if (r.pos > 0 && !cats.includes(c)) cats.push(c) })
    const cols = cats.filter((c) => typeof c === 'number').sort((a, b) => a - b).concat(['Bulk', 'Blocked', 'No height'].filter((c) => cats.includes(c)))
    const byRoom = sel === '*'
    const groups = {}
    rows.forEach((r) => {
      const k = byRoom ? r.room : r.aisle
      const g = (groups[k] = groups[k] || { pos: {}, tot: 0, tiers: new Set(), deep: {}, zone: r.zone })
      const c = baseCat(r)
      g.pos[c] = (g.pos[c] || 0) + r.pos
      g.tot += r.pos
      if (!r.bulk && r.pos > 0) g.tiers.add(r.tier)
      if (r.deep > 0 && r.pos > 0) g.deep[r.deep] = (g.deep[r.deep] || 0) + r.pos
    })
    const keys = Object.keys(groups).sort(byRoom ? (a, b) => codes.indexOf(a) - codes.indexOf(b) : (a, b) => {
      const x = aisleKey(a), y = aisleKey(b)
      return x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0) || x[2] - y[2]
    })
    return { cols, keys, groups, byRoom }
  }, [rows, sel, codes])

  const zoneRows = (zones[fac] || []).map((z) => {
    const baseline = base ? baselineFor(base, fac, z.name) : 0
    return { z, baseline, delta: z.capacity - baseline }
  })

  return (
    <div style={{ fontFamily: "var(--font-body, 'DM Sans', system-ui, sans-serif)", color: 'var(--text-primary, #111827)', background: 'var(--bg0, #f3f5f8)', padding: 16, minHeight: '100vh' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <h1 style={{ margin: 0, fontFamily: "var(--font-display, 'Syne', sans-serif)", fontSize: 24, fontWeight: 700 }}>Rack baseline</h1>
        <span style={{ fontSize: 12, color: 'var(--text-secondary, #4b5a72)' }}>Pallet positions by room, aisle and opening height. Read-only; copied from the Space Planning artifact.</span>
        <Link to="/spaceforecast" style={{ marginLeft: 'auto', fontSize: 12 }}>Back to space forecast</Link>
      </div>

      {err && <div style={{ ...card, color: 'var(--red, #c0392b)' }}>Couldn't load the rack baseline: {err}</div>}

      <div style={{ ...card, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {FACS.map(([id, name]) => <button key={id} type="button" style={btn(fac === id)} onClick={() => { setFac(id); setRoom('*') }}>{name}</button>)}
      </div>

      {!base && !err && <div style={card}>Loading…</div>}

      {B && (
        <>
          <div style={card}>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>{B.name}</div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary, #4b5a72)', marginBottom: 8 }}>
              Baseline from {B.file || 'the Space Utilization workbook'}{B.asof ? ` (${B.asof})` : ''}. Racked positions are single high; openings of {STACK_MIN}&Prime; and up can double stack on top.
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
              {['*'].concat(codes).map((c) => <button key={c} type="button" style={btn(c === sel)} onClick={() => setRoom(c)}>{c === '*' ? 'All rooms' : B.rooms[c].name}</button>)}
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {[
                [t.total, 'Total pallet positions'],
                [t.racked, 'Racked (single positions)'],
                [t.stackable, `Racked, stack-capable (≥ ${STACK_MIN}″)`],
                [t.single, `Racked, single only (< ${STACK_MIN}″)`],
                [t.noh, 'Racked, no height on record'],
                [t.bulk, 'Bulk (max stacked capacity)'],
              ].map(([v, l]) => (
                <div key={l} style={{ border: '1px solid var(--border, #dce2ec)', borderRadius: 10, padding: '8px 12px', minWidth: 130 }}>
                  <div style={{ ...mono, fontSize: 18, fontWeight: 700 }}>{n0(v)}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary, #4b5a72)' }}>{l}</div>
                </div>
              ))}
            </div>
          </div>

          <div style={{ ...card, overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', fontSize: 12, width: '100%' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border, #dce2ec)' }}>
                  <th style={th()}>{table.byRoom ? 'Room' : 'Aisle'}</th>
                  <th style={th('right')}>Levels</th>
                  <th style={th('right')}>Deep</th>
                  {table.cols.map((c) => <th key={c} style={th('right')}>{typeof c === 'number' ? c + '″' : c}</th>)}
                  <th style={th('right')}>Total</th>
                </tr>
              </thead>
              <tbody>
                {table.keys.map((k) => {
                  const g = table.groups[k]
                  const dp = Object.entries(g.deep).sort((a, b) => b[1] - a[1])[0]
                  return (
                    <tr key={k} style={{ borderBottom: '1px solid var(--border, #eef1f6)' }}>
                      <td style={td()}><b>{table.byRoom ? B.rooms[k].name || k : k}</b>{table.byRoom && g.zone ? <span style={{ fontSize: 11, color: 'var(--text-dim, #9aaabb)', marginLeft: 6 }}>{g.zone}</span> : null}</td>
                      <td style={{ ...td('right'), ...mono }}>{g.tiers.size || '–'}</td>
                      <td style={{ ...td('right'), ...mono }}>{dp ? dp[0] : '–'}</td>
                      {table.cols.map((c) => <td key={c} style={{ ...td('right'), ...mono }}>{g.pos[c] ? n0(g.pos[c]) : '–'}</td>)}
                      <td style={{ ...td('right'), ...mono, fontWeight: 700 }}>{n0(g.tot)}</td>
                    </tr>
                  )
                })}
                <tr style={{ fontWeight: 700 }}>
                  <td style={td()}>Total</td><td /><td />
                  {table.cols.map((c) => <td key={c} style={{ ...td('right'), ...mono }}>{n0(table.keys.reduce((s, k) => s + (table.groups[k].pos[c] || 0), 0))}</td>)}
                  <td style={{ ...td('right'), ...mono }}>{n0(t.total)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {(B.src || []).length > 0 && (
            <details style={card}>
              <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Notes from the workbook</summary>
              <div style={{ marginTop: 8 }}>{B.src.map((s, i) => <p key={i} style={{ margin: '0 0 8px', fontSize: 12 }}>{s}</p>)}</div>
            </details>
          )}

          <div style={{ ...card, overflowX: 'auto' }}>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>Plan zone capacity vs rack baseline</div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary, #4b5a72)', marginBottom: 8 }}>
              Capacity typed on /spaceforecast for each zone, next to what the rack baseline holds for that zone (racked, bulk, cooler or dry by the zone's name). A gap means the typed number may be stale. This page changes nothing.
            </div>
            {zoneRows.length === 0 ? (
              <div style={{ fontSize: 12 }}>{zones[fac] ? 'No zones saved for this facility.' : 'Loading zones…'}</div>
            ) : (
              <table style={{ borderCollapse: 'collapse', fontSize: 12, width: '100%' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border, #dce2ec)' }}>
                    <th style={th()}>Zone</th><th style={th()}>Note</th><th style={th('right')}>Typed capacity</th><th style={th('right')}>Rack baseline</th><th style={th('right')}>Typed minus baseline</th>
                  </tr>
                </thead>
                <tbody>
                  {zoneRows.map(({ z, baseline, delta }) => (
                    <tr key={z.id} style={{ borderBottom: '1px solid var(--border, #eef1f6)' }}>
                      <td style={td()}><b>{z.name}</b></td>
                      <td style={{ ...td(), color: 'var(--text-secondary, #4b5a72)' }}>{z.note}</td>
                      <td style={{ ...td('right'), ...mono }}>{z.capacity ? n0(z.capacity) : '–'}</td>
                      <td style={{ ...td('right'), ...mono }}>{baseline ? n0(baseline) : '–'}</td>
                      <td style={{ ...td('right'), ...mono, color: z.capacity && baseline && Math.abs(delta) > Math.max(25, baseline * 0.02) ? 'var(--red, #c0392b)' : 'inherit' }}>{z.capacity && baseline ? (delta > 0 ? '+' : '') + n0(delta) : '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  )
}
