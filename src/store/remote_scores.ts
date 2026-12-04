/**
 * Remote scores — an online high-score board on the shared games Supabase project, through its REST API.
 *
 * Purpose
 *   Loads the top scores and adds new ones. Game-agnostic and dependency-free, so the same
 *   file drops into any of the games: each game has its own schema (db/high_scores.sql) on the
 *   same project, and passes that schema's name here.
 *
 * Operations
 *   - scoreboard(schema, limit = 10): the board for one game; `limit` is how many rows it shows.
 *   - board.enabled: false unless VITE_SUPABASE_URL (an http(s) URL) and VITE_SUPABASE_ANON_KEY
 *     are both filled in (local dev, forks); then top() gives [] and submit() does nothing, with
 *     no request made, so the game plays on offline.
 *   - board.top(): the best `limit` rows, highest first, ties to whoever got there first.
 *   - board.qualifies(score, rows): whether a score makes the board `rows` came from.
 *   - board.submit(username, score, level?): adds a row (the server stamps played_at). `level` is
 *     the game's own text for how far the player got ("Wave 7"), stored as level_reached.
 *
 * Highlights
 *   - The key goes in `apikey` only: Supabase then uses the anon role, and newer publishable keys
 *     (sb_publishable_…) aren't JWTs, so an `Authorization: Bearer` header with one is refused.
 *   - Accept-Profile / Content-Profile pick the game's schema; it must be in the project's
 *     exposed schemas, or every request answers 406.
 *   - The anon key is public (it is in the built JavaScript); db/high_scores.sql lets it read
 *     and insert only. Requests fail with an Error after 8 s; callers decide what to show.
 *
 * See also: db/high_scores.sql; main.ts (game over, the Hall of fame sheet); store/local_scores.ts
 *   (this device's High scores, the same ScoreRow); the family-tree project's src/data/source.ts
 *   (same REST conventions).
 */
export interface ScoreRow {
    username: string;
    score: number;
    /** ISO 8601, UTC. */
    played_at: string;
    /** The game's text for how far the run got ("Wave 7"); null if it didn't say. */
    level_reached: string | null;
}

/** Matches the username check in db/high_scores.sql. */
export const NAME_MAX = 16;
/** Matches the level_reached check in db/high_scores.sql. */
const LEVEL_MAX = 64;

/**
 * The REST endpoint, or "" (offline) unless both settings are filled in: missing, blank, or a URL
 * that isn't http(s) (a placeholder left from .env.example) all mean no requests at all.
 */
function endpointFor(url: string, key: string) {
    if (!url || !key) return "";
    try {
        const u = new URL(url);
        return /^https?:$/.test(u.protocol) ? `${u.origin}/rest/v1/high_scores` : "";
    } catch {
        return "";
    }
}

export function scoreboard(schema: string, limit = 10) {
    // `?.` so the file also loads outside Vite (Node checks), where import.meta.env is undefined.
    const key = String(import.meta.env?.VITE_SUPABASE_ANON_KEY ?? "").trim();
    const endpoint = endpointFor(String(import.meta.env?.VITE_SUPABASE_URL ?? "").trim(), key);

    async function call(query: string, init: RequestInit = {}) {
        const res = await fetch(endpoint + query, {
            ...init,
            signal: AbortSignal.timeout(8000),
            headers: { apikey: key, "Accept-Profile": schema, "Content-Profile": schema, ...init.headers },
        });
        if (!res.ok) throw new Error(`High scores: ${res.status} ${res.statusText} ${await res.text()}`.trim());
        return res;
    }

    return {
        enabled: !!endpoint,
        limit,

        async top(): Promise<ScoreRow[]> {
            if (!endpoint) return [];
            const res = await call(
                `?select=username,score,level_reached,played_at&order=score.desc,played_at.asc&limit=${limit}`
            );
            return res.json();
        },

        qualifies: (score: number, rows: ScoreRow[]) =>
            score > 0 && (rows.length < limit || score > rows[rows.length - 1].score),

        async submit(username: string, score: number, level?: string) {
            const name = username.trim().slice(0, NAME_MAX);
            if (!endpoint || !name) return;
            await call("", {
                method: "POST",
                headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
                body: JSON.stringify({
                    username: name,
                    score: Math.max(0, Math.round(score)),
                    level_reached: level?.trim().slice(0, LEVEL_MAX) || null,
                }),
            });
        },
    };
}
