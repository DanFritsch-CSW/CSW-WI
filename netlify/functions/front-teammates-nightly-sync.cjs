// Scheduled nightly sync of Front teammates into Supabase (front_teammates).
// Added 2026-07-09 per Dan: as people join/leave/change roles, the @username
// picker in Customer Onboarding needs to stay current without a manual
// re-pull-and-reseed cycle every time.
//
// Runs nightly, same pattern as nightly-b2e-sync — schedule set in
// netlify.toml. Pulls GET /teammates from Front, upserts every row into
// front_teammates by teammate_id.
//
// Upsert + PRUNE (changed 2026-12-18). It used to be upsert-only on the
// theory that stale rows were "harmless", but they aren't: the Settings
// "internal discussion people" pickers (CMM Empty Trailer, JDF Daily Comms,
// Shortage Report, Daily Discussions) read this table, and Front's
// /conversations/{id}/followers endpoint rejects a WHOLE batch if any one
// teammate_id no longer exists. Emileo Mercado was removed from Front around
// 2026-11-11, stayed in this table, stayed checked in the CMM picker, and
// silently broke follower-adding on every send for five weeks.
//
// So after upserting, rows whose teammate_id Front no longer returns are
// deleted. Safety rails, since a bad delete here would empty pickers:
//   - Front's /teammates is paginated (100/page); the old single fetch only
//     saw page 1. We now follow _pagination.next to the end and only prune
//     if EVERY page was read successfully.
//   - No prune if Front returned fewer than 20 teammates, or if the prune
//     would remove more than max(10, 20%) of the existing rows -- that looks
//     like an API problem, not real departures, so it's reported and skipped.
//   - Only front_teammates rows are deleted. notification_recipients rows for
//     a removed teammate are left alone; the pickers drop them on the next
//     Save (save is upsert-then-prune against the chosen set), and the send
//     path tolerates a bad ID anyway (lib/front-followers.cjs).
const NO_CACHE_HEADERS = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' };
const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SUPABASE_KEY = process.env.VITE_SUPABASE_ANON_KEY;
const FRONT_TOKEN = process.env.FRONT_API_TOKEN;

exports.handler = async function () {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    return { statusCode: 500, headers: NO_CACHE_HEADERS, body: JSON.stringify({ error: 'Supabase env not configured' }) };
  }
  if (!FRONT_TOKEN) {
    return { statusCode: 500, headers: NO_CACHE_HEADERS, body: JSON.stringify({ error: 'FRONT_API_TOKEN not set' }) };
  }

  try {
    const teammates = [];
    let nextUrl = 'https://api2.frontapp.com/teammates?limit=100';
    let pages = 0;
    while (nextUrl) {
      const frontRes = await fetch(nextUrl, {
        headers: { Authorization: `Bearer ${FRONT_TOKEN}`, Accept: 'application/json' },
      });
      const frontText = await frontRes.text();
      if (!frontRes.ok) {
        return { statusCode: frontRes.status, headers: NO_CACHE_HEADERS, body: JSON.stringify({ error: 'Front API error', detail: frontText }) };
      }
      const frontData = JSON.parse(frontText);
      teammates.push(...(frontData._results || []));
      nextUrl = frontData._pagination?.next || null;
      if (++pages > 20) throw new Error('Front /teammates pagination did not terminate');
    }

    if (!teammates.length) {
      return { statusCode: 200, headers: NO_CACHE_HEADERS, body: JSON.stringify({ success: true, synced: 0, note: 'Front returned zero teammates — no-op, not treated as a delete signal' }) };
    }

    const rows = teammates.map((t) => ({
      teammate_id: t.id,
      email: t.email || null,
      username: t.username || null,
      first_name: t.first_name || null,
      last_name: t.last_name || null,
      synced_at: new Date().toISOString(),
    }));

    const upsertRes = await fetch(`${SUPABASE_URL}/rest/v1/front_teammates?on_conflict=teammate_id`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify(rows),
    });

    if (!upsertRes.ok) {
      const detail = await upsertRes.text();
      return { statusCode: upsertRes.status, headers: NO_CACHE_HEADERS, body: JSON.stringify({ error: 'Supabase upsert error', detail }) };
    }

    // ── Prune teammates Front no longer returns ──────────────────────────
    const sbHeaders = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` };
    const existingRes = await fetch(`${SUPABASE_URL}/rest/v1/front_teammates?select=teammate_id`, { headers: sbHeaders });
    if (!existingRes.ok) {
      return { statusCode: 200, headers: NO_CACHE_HEADERS, body: JSON.stringify({ success: true, synced: rows.length, pruned: 0, pruneSkipped: 'could not read existing rows' }) };
    }
    const existing = (await existingRes.json()).map((r) => r.teammate_id);
    const live = new Set(rows.map((r) => r.teammate_id));
    const stale = existing.filter((id) => !live.has(id));

    let pruned = 0;
    let pruneSkipped = null;
    if (stale.length) {
      if (rows.length < 20) {
        pruneSkipped = `Front returned only ${rows.length} teammates -- not trusting it as a delete signal`;
      } else if (stale.length > Math.max(10, Math.floor(existing.length * 0.2))) {
        pruneSkipped = `${stale.length} of ${existing.length} rows look stale -- too many to prune automatically`;
      } else {
        const delRes = await fetch(
          `${SUPABASE_URL}/rest/v1/front_teammates?teammate_id=in.(${stale.map((id) => `"${id}"`).join(',')})`,
          { method: 'DELETE', headers: { ...sbHeaders, Prefer: 'return=minimal' } }
        );
        if (delRes.ok) pruned = stale.length;
        else pruneSkipped = `delete failed: ${(await delRes.text()).slice(0, 200)}`;
      }
    }

    return {
      statusCode: 200,
      headers: NO_CACHE_HEADERS,
      body: JSON.stringify({ success: true, synced: rows.length, pruned, staleIds: stale, pruneSkipped }),
    };
  } catch (err) {
    return { statusCode: 502, headers: NO_CACHE_HEADERS, body: JSON.stringify({ error: err.message }) };
  }
};
