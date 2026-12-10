import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const SEASON_START = Math.floor(Date.parse("2026-07-29T12:00:00+09:00") / 1000);
const SEASON_KEY = "2026-S3";
const QUEUE_ID = 420;

class AppError extends Error {
  code: string;
  status: number;
  stage?: string;
  riotStatus?: number;
  constructor(code: string, status = 400, stage?: string, riotStatus?: number) {
    super(code);
    this.code = code;
    this.status = status;
    this.stage = stage;
    this.riotStatus = riotStatus;
  }
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: corsHeaders });
}

async function riotJson(url: string, apiKey: string, stage: string) {
  const response = await fetch(url, { headers: { "X-Riot-Token": apiKey } });
  if (response.status === 403) throw new AppError("riot_forbidden", 502, stage, 403);
  if (response.status === 401) throw new AppError("riot_unauthorized", 502, stage, 401);
  if (response.status === 429) throw new AppError("riot_rate_limited", 429, stage, 429);
  if (response.status === 404) throw new AppError("riot_resource_not_found", 404, stage, 404);
  if (!response.ok) throw new AppError("riot_api_unavailable", 502, stage, response.status);
  return await response.json();
}

async function getCurrentSoloGames(puuid: string, apiKey: string) {
  let total = 0;
  const pageSize = 100;
  const maxPages = 50;
  for (let page = 0; page < maxPages; page++) {
    const start = page * pageSize;
    const url = new URL(`https://asia.api.riotgames.com/lol/match/v5/matches/by-puuid/${encodeURIComponent(puuid)}/ids`);
    url.searchParams.set("startTime", String(SEASON_START));
    url.searchParams.set("queue", String(QUEUE_ID));
    url.searchParams.set("start", String(start));
    url.searchParams.set("count", String(pageSize));
    const ids = await riotJson(url.toString(), apiKey, "match_history_lookup");
    if (!Array.isArray(ids)) throw new AppError("riot_api_unavailable", 502);
    total += ids.length;
    if (ids.length < pageSize) return total;
  }
  throw new AppError("too_many_matches_to_count", 422);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ ok: false, error: "unauthorized" }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const riotKey = Deno.env.get("RIOT_API_KEY");
  if (!riotKey) return json({ ok: false, error: "riot_api_key_missing" }, 503);
  if (!supabaseUrl || !anonKey || !serviceKey) return json({ ok: false, error: "server_configuration_error" }, 500);

  try {
    const authResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: authorization },
    });
    if (!authResponse.ok) return json({ ok: false, error: "unauthorized" }, 401);
    const user = await authResponse.json();
    const userId = user?.id;
    if (!userId) return json({ ok: false, error: "unauthorized" }, 401);

    const body = await req.json().catch(() => ({}));
    const eventId = String(body?.eventId ?? "").trim();
    const inputRiotId = String(body?.riotId ?? "").trim();
    const splitAt = inputRiotId.lastIndexOf("#");
    if (!eventId) return json({ ok: false, error: "event_required" }, 400);
    if (splitAt < 1 || splitAt === inputRiotId.length - 1) {
      return json({ ok: false, error: "riot_id_invalid" }, 400);
    }
    const gameName = inputRiotId.slice(0, splitAt).trim();
    const tagLine = inputRiotId.slice(splitAt + 1).trim();
    if (!gameName || !tagLine || gameName.length > 64 || tagLine.length > 16) {
      return json({ ok: false, error: "riot_id_invalid" }, 400);
    }

    const dbHeaders = {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
    };
    const eventUrl = new URL(`${supabaseUrl}/rest/v1/lol_destruction_events`);
    eventUrl.searchParams.set("id", `eq.${eventId}`);
    eventUrl.searchParams.set("select", "id,status");
    eventUrl.searchParams.set("limit", "1");
    const eventResponse = await fetch(eventUrl, { headers: dbHeaders });
    if (!eventResponse.ok) throw new AppError("database_unavailable", 500);
    const events = await eventResponse.json();
    if (!events?.length || events[0].status !== "recruiting") {
      return json({ ok: false, error: "event_not_open" }, 409);
    }

    const existingUrl = new URL(`${supabaseUrl}/rest/v1/lol_destruction_registrations`);
    existingUrl.searchParams.set("event_id", `eq.${eventId}`);
    existingUrl.searchParams.set("user_id", `eq.${userId}`);
    existingUrl.searchParams.set("select", "id");
    existingUrl.searchParams.set("limit", "1");
    const existingResponse = await fetch(existingUrl, { headers: dbHeaders });
    if (!existingResponse.ok) throw new AppError("database_unavailable", 500);
    if ((await existingResponse.json()).length) {
      return json({ ok: false, error: "registration_exists" }, 409);
    }

    let account: any;
    try {
      account = await riotJson(
        `https://asia.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`,
        riotKey,
        "account_lookup",
      );
    } catch (error) {
      if (error instanceof AppError && error.code === "riot_resource_not_found") {
        return json({ ok: false, error: "riot_account_not_found" }, 404);
      }
      throw error;
    }

    const summoner = await riotJson(
      `https://kr.api.riotgames.com/lol/summoner/v4/summoners/by-puuid/${encodeURIComponent(account.puuid)}`,
      riotKey,
      "summoner_lookup",
    );

    let leagueEntries: any[] = [];
    try {
      const entries = await riotJson(
        `https://kr.api.riotgames.com/lol/league/v4/entries/by-summoner/${encodeURIComponent(summoner.id)}`,
        riotKey,
        "league_lookup",
      );
      if (Array.isArray(entries)) leagueEntries = entries;
    } catch (error) {
      if (!(error instanceof AppError && error.code === "riot_resource_not_found")) throw error;
    }

    const soloEntry = leagueEntries.find((entry) => entry.queueType === "RANKED_SOLO_5x5");
    const tierNames: Record<string, string> = {
      IRON: "아이언", BRONZE: "브론즈", SILVER: "실버", GOLD: "골드",
      PLATINUM: "플래티넘", EMERALD: "에메랄드", DIAMOND: "다이아몬드",
      MASTER: "마스터", GRANDMASTER: "그랜드마스터", CHALLENGER: "챌린저",
    };
    const tier = soloEntry
      ? `${tierNames[soloEntry.tier] ?? soloEntry.tier}${soloEntry.rank ? ` ${soloEntry.rank}` : ""}`
      : "언랭크";
    const soloGames = await getCurrentSoloGames(account.puuid, riotKey);

    const registration = {
      event_id: eventId,
      user_id: userId,
      riot_id: `${account.gameName}#${account.tagLine}`,
      tier,
      current_season_solo_games: soloGames,
      verification_status: "pending",
      penalty_points: 0,
      verification_note: "Riot 공개 API 자동 조회 완료. Riot ID 조회이며 계정 소유권은 RSO 연동 전까지 미확인.",
    };
    const insertResponse = await fetch(
      `${supabaseUrl}/rest/v1/lol_destruction_registrations`,
      {
        method: "POST",
        headers: { ...dbHeaders, Prefer: "return=representation" },
        body: JSON.stringify(registration),
      },
    );
    if (insertResponse.status === 409) return json({ ok: false, error: "registration_exists" }, 409);
    if (!insertResponse.ok) throw new AppError("registration_save_failed", 500);
    const savedRows = await insertResponse.json();

    return json({
      ok: true,
      profile: {
        riotId: registration.riot_id,
        tier,
        soloGames,
        wins: soloEntry?.wins ?? 0,
        losses: soloEntry?.losses ?? 0,
        leaguePoints: soloEntry?.leaguePoints ?? 0,
        season: SEASON_KEY,
        seasonStart: new Date(SEASON_START * 1000).toISOString(),
        checkedAt: new Date().toISOString(),
        ownershipVerified: false,
      },
      registration: savedRows?.[0] ?? null,
    });
  } catch (error) {
    if (error instanceof AppError) {
      return json({
        ok: false,
        error: error.code,
        stage: error.stage ?? null,
        riot_status: error.riotStatus ?? null,
      }, error.status);
    }
    return json({ ok: false, error: "riot_api_unavailable" }, 502);
  }
});
