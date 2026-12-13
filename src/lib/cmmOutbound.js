// Front channel helpers (front_channels table, synced nightly by front-channels-sync.cjs).
// Used by the shared Front channel picker in Settings and shortageReportEmail.js.
// (The CMM Outbound Appts feature that originally lived here was removed.)

import { supabase } from './supabase.js'

export async function fetchFrontChannels() {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('front_channels')
    .select('channel_id, name, address, channel_type')
    .order('name')
  if (error) { console.error('fetchFrontChannels:', error); return [] }
  return data ?? []
}

export async function triggerFrontChannelsSync() {
  const res = await fetch('/.netlify/functions/front-channels-sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`)
  return json
}
