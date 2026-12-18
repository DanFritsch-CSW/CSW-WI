'use strict'

// Shared "add internal teammates as conversation followers" helper for the
// scheduled Front sends (CMM Empty Trailer, JDF Daily Comms, Shortage Report).
//
// Added 2026-12-18. Root cause it fixes: each of those libs used to make ONE
// batch POST to /conversations/{id}/followers and THROW if Front rejected it.
// Front rejects the WHOLE batch when any single teammate_id doesn't exist, so
// one stale ID (Emileo Mercado, removed from Front ~2026-11-11 but still in
// the app's front_teammates picker because the nightly sync was upsert-only)
// silently dropped every follower on every send since, AND -- because the
// throw happened before last_conversation_id was written -- left that
// pointer stuck on the 11/11 thread. The email itself still went out (it's
// sent before this step), which is why nobody saw an error.
//
// Behavior now:
//   1. Try the single batch call (fast path, 1 request).
//   2. If Front rejects it, retry each teammate on their own so one bad ID
//      only costs that one person.
//   3. NEVER throw -- the email/draft is already created at this point, and
//      a follower problem must not abort the rest of the run (pointer write,
//      last_sent_date, discussion comment). Failures come back in the result
//      and are logged, so callers can surface them in the function response.
//
// Returns { added: string[], failed: [{ teammateId, status, detail }] }.

const FRONT_TOKEN = process.env.FRONT_API_TOKEN

async function postFollowers(conversationId, teammateIds) {
  const res = await fetch(`https://api2.frontapp.com/conversations/${conversationId}/followers`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${FRONT_TOKEN}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ teammate_ids: teammateIds }),
  })
  if (res.ok) return { ok: true }
  const detail = (await res.text().catch(() => '')).slice(0, 500)
  return { ok: false, status: res.status, detail }
}

async function addFollowersResilient(conversationId, teammateIds, label = 'followers') {
  const ids = [...new Set((teammateIds || []).filter(Boolean))]
  if (!conversationId || !ids.length) return { added: [], failed: [] }

  try {
    const batch = await postFollowers(conversationId, ids)
    if (batch.ok) return { added: ids, failed: [] }
    console.error(`[${label}] batch add-followers rejected (${batch.status}) for ${conversationId}: ${batch.detail} -- retrying individually`)
  } catch (err) {
    console.error(`[${label}] batch add-followers threw for ${conversationId}: ${err.message} -- retrying individually`)
  }

  const added = []
  const failed = []
  for (const id of ids) {
    try {
      const r = await postFollowers(conversationId, [id])
      if (r.ok) added.push(id)
      else {
        failed.push({ teammateId: id, status: r.status, detail: r.detail })
        console.error(`[${label}] could not add follower ${id} to ${conversationId} (${r.status}): ${r.detail}`)
      }
    } catch (err) {
      failed.push({ teammateId: id, status: null, detail: err.message })
      console.error(`[${label}] could not add follower ${id} to ${conversationId}: ${err.message}`)
    }
  }
  return { added, failed }
}

module.exports = { addFollowersResilient }
