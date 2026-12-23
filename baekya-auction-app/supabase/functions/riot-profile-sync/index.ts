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

function tierScore(tier: string) {
  const value = String(tier || "").toUpperCase();
  const keys = ["GRANDMASTER", "CHALLENGER", "MASTER", "DIAMOND", "EMERALD", "PLATINUM", "GOLD", "SILVER", "BRONZE", "IRON"];
  const korean: Record<string, string> = { "그랜드마스터":"GRANDMASTER", "챌린저":"CHALLENGER", "마스터":"MASTER", "다이아몬드":"DIAMOND", "에메랄드":"EMERALD", "플래티넘":"PLATINUM", "골드":"GOLD", "실버":"SILVER", "브론즈":"BRONZE", "아이언":"IRON" };
  const key = keys.find((item) => value.includes(item)) ?? Object.entries(korean).find(([label]) => value.includes(label))?.[1] ?? null;
  if (!key) return 0;
  if (key === "MASTER") return 32;
  if (key === "GRANDMASTER") return 36;
  if (key === "CHALLENGER") return 40;
  const division = value.match(/(?:^|\s)(IV|III|II|I)(?:\s|$)/)?.[1];
  if (!division) return 0;
  const base: Record<string, number> = { IRON: 1, BRONZE: 5, SILVER: 9, GOLD: 13, PLATINUM: 17, EMERALD: 21, DIAMOND: 25 };
  const offset: Record<string, number> = { IV: 0, III: 1, II: 2, I: 3 };
  return base[key] + offset[division];
}

function withPeakRank(profile: Record<string, any>, previousPeak: string | null | undefined, previousSeason: string | null | undefined) {
  const keepPrevious = previousSeason === profile.season && tierScore(previousPeak ?? "") > tierScore(profile.tier);
  return { ...profile, peak_tier: keepPrevious ? previousPeak : profile.tier, peak_season: profile.season };
}

function tierLabel(tier: string, division?: string) {
  const names: Record<string, string> = {
    IRON: "아이언", BRONZE: "브론즈", SILVER: "실버", GOLD: "골드",
    PLATINUM: "플래티넘", EMERALD: "에메랄드", DIAMOND: "다이아몬드",
    MASTER: "마스터", GRANDMASTER: "그랜드마스터", CHALLENGER: "챌린저",
  };
  return `${names[tier] ?? tier}${division ? ` ${division}` : ""}`;
}

async function getCurrentSoloGames(puuid: string, apiKey: string) {
  let total = 0;
  const pageSize = 100;
  const maxPages = 50;
  for (let page = 0; page < maxPages; page++) {
    const url = new URL(`https://asia.api.riotgames.com/lol/match/v5/matches/by-puuid/${encodeURIComponent(puuid)}/ids`);
    url.searchParams.set("startTime", String(SEASON_START));
    url.searchParams.set("queue", String(QUEUE_ID));
    url.searchParams.set("start", String(page * pageSize));
    url.searchParams.set("count", String(pageSize));
    const ids = await riotJson(url.toString(), apiKey, "match_history_lookup");
    if (!Array.isArray(ids)) throw new AppError("riot_api_unavailable", 502);
    total += ids.length;
    if (ids.length < pageSize) return total;
  }
  throw new AppError("too_many_matches_to_count", 422);
}


async function getLifetimeSoloGames(puuid: string, apiKey: string) {
  let total = 0;
  const pageSize = 100;
  const maxPages = 10;
  for (let page = 0; page < maxPages; page++) {
    const url = new URL(`https://asia.api.riotgames.com/lol/match/v5/matches/by-puuid/${encodeURIComponent(puuid)}/ids`);
    url.searchParams.set("queue", String(QUEUE_ID));
    url.searchParams.set("start", String(page * pageSize));
    url.searchParams.set("count", String(pageSize));
    const ids = await riotJson(url.toString(), apiKey, "lifetime_match_history_lookup");
    if (!Array.isArray(ids)) throw new AppError("riot_api_unavailable", 502);
    total += ids.length;
    if (ids.length < pageSize || total >= 1000) return Math.min(total, 1000);
  }
  return 1000;
}
\nasync function getRiotProfileById(riotId: string, apiKey: string) {
  const splitAt = riotId.lastIndexOf("#");
  if (splitAt < 1 || splitAt === riotId.length - 1) throw new AppError("riot_id_invalid");
  const gameName = riotId.slice(0, splitAt).trim();
  const tagLine = riotId.slice(splitAt + 1).trim();
  if (!gameName || !tagLine || gameName.length > 64 || tagLine.length > 16) {
    throw new AppError("riot_id_invalid");
  }
  const account = await riotJson(
    `https://asia.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`,
    apiKey,
    "account_lookup",
  );
  return await getRiotProfileByPuuid(account.puuid, apiKey);
}

async function getRiotProfileByPuuid(puuid: string, apiKey: string) {
  const account = await riotJson(
    `https://asia.api.riotgames.com/riot/account/v1/accounts/by-puuid/${encodeURIComponent(puuid)}`,
    apiKey,
    "account_lookup",
  );
  const entries = await riotJson(
    `https://kr.api.riotgames.com/lol/league/v4/entries/by-puuid/${encodeURIComponent(puuid)}`,
    apiKey,
    "league_lookup",
  );
  const soloEntry = Array.isArray(entries)
    ? entries.find((entry: any) => entry.queueType === "RANKED_SOLO_5x5")
    : null;
  const tier = soloEntry ? tierLabel(soloEntry.tier, soloEntry.rank) : "언랭크";
  const soloGames = await getCurrentSoloGames(puuid, apiKey);\n  const lifetimeSoloGames = await getLifetimeSoloGames(puuid, apiKey);
  return {
    puuid,
    riot_id: `${account.gameName}#${account.tagLine}`,
    tier,
    current_season_solo_games: soloGames,\n    lifetime_solo_games: lifetimeSoloGames,
    wins: soloEntry?.wins ?? 0,
    losses: soloEntry?.losses ?? 0,
    league_points: soloEntry?.leaguePoints ?? 0,
    season: SEASON_KEY,
    last_synced_at: new Date().toISOString(),
  };
}

async function restRows(url: URL, headers: Record<string, string>, stage = "database_lookup") {
  const response = await fetch(url, { headers });
  if (!response.ok) throw new AppError("database_unavailable", 500, stage, response.status);
  return await response.json();
}

function matchmakingRankScore(tier: string, leaguePoints = 0) {
  const normalized = String(tier || "").toUpperCase();
  const tiers = [
    ["IRON", 100], ["아이언", 100], ["BRONZE", 200], ["브론즈", 200],
    ["SILVER", 300], ["실버", 300], ["GOLD", 400], ["골드", 400],
    ["PLATINUM", 500], ["플래티넘", 500], ["EMERALD", 600], ["에메랄드", 600],
    ["DIAMOND", 700], ["다이아몬드", 700], ["MASTER", 800], ["마스터", 800],
    ["GRANDMASTER", 900], ["그랜드마스터", 900], ["CHALLENGER", 1000], ["챌린저", 1000],
  ] as const;
  const base = tiers.find(([key]) => normalized.includes(key))?.[1] ?? 100;
  const division = normalized.match(/(IV|III|II|I)$/)?.[1];
  const divisionBonus = division ? ({ IV: 0, III: 5, II: 10, I: 15 }[division] ?? 0) : Math.min(9, Math.floor(Number(leaguePoints || 0) / 10));
  return base + divisionBonus;
}

function matchmakingGrade(score: number) {
  if (score >= 850) return "GOD";
  if (score >= 700) return "S";
  if (score >= 550) return "A";
  if (score >= 400) return "B";
  if (score >= 250) return "C";
  return "D";
}

function accountPayload(profile: Record<string, any>) {
  return {
    puuid: profile.puuid,
    riot_id: profile.riot_id,
    tier: profile.tier,
    current_season_solo_games: profile.current_season_solo_games,\n         lifetime_solo_games: profile.lifetime_solo_games,\n         lifetime_solo_games: profile.lifetime_solo_games,
    wins: profile.wins,
    losses: profile.losses,
    league_points: profile.league_points,
    last_synced_at: profile.last_synced_at,
    peak_tier: profile.peak_tier ?? profile.tier,
    peak_season: profile.peak_season ?? profile.season,
  };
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

    const dbHeaders = {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
    };
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action ?? "register");
    const isAdminUrl = new URL(`${supabaseUrl}/rest/v1/profiles`);
    isAdminUrl.searchParams.set("id", `eq.${userId}`);
    isAdminUrl.searchParams.set("select", "role");
    isAdminUrl.searchParams.set("limit", "1");
    const callerProfiles = await restRows(isAdminUrl, dbHeaders);
    const callerIsAdmin = callerProfiles?.[0]?.role === "admin";

    if (action === "refresh") {
      const registrationId = String(body?.registrationId ?? "").trim();
      if (!registrationId) return json({ ok: false, error: "registration_required" }, 400);
      const regUrl = new URL(`${supabaseUrl}/rest/v1/lol_destruction_registrations`);
      regUrl.searchParams.set("id", `eq.${registrationId}`);
      regUrl.searchParams.set("select", "id,event_id,user_id,riot_id,tier,puuid,peak_tier,peak_season");
      regUrl.searchParams.set("limit", "1");
      const regs = await restRows(regUrl, dbHeaders);
      const registration = regs?.[0];
      if (!registration) return json({ ok: false, error: "registration_not_found" }, 404);
      if (!callerIsAdmin && registration.user_id !== userId) return json({ ok: false, error: "forbidden" }, 403);

      const accountUrl = new URL(`${supabaseUrl}/rest/v1/lol_destruction_riot_accounts`);
      accountUrl.searchParams.set("user_id", `eq.${registration.user_id}`);
      accountUrl.searchParams.set("select", "user_id,puuid,riot_id,tier,peak_tier,peak_season,lifetime_solo_games");
      accountUrl.searchParams.set("limit", "1");
      const linkedAccounts = await restRows(accountUrl, dbHeaders);
      const linked = linkedAccounts?.[0];
      const puuid = linked?.puuid ?? registration.puuid;
      if (!puuid) return json({ ok: false, error: "riot_account_relink_required" }, 409);
      const profile = withPeakRank(await getRiotProfileByPuuid(puuid, riotKey), linked?.peak_tier ?? registration.peak_tier, linked?.peak_season ?? registration.peak_season);
      const previousTier = linked?.tier ?? registration.tier;
      const changedTier = previousTier !== profile.tier;
      const accountPatch = new URL(`${supabaseUrl}/rest/v1/lol_destruction_riot_accounts`);
      accountPatch.searchParams.set("user_id", `eq.${registration.user_id}`);
      const patchAccount = await fetch(accountPatch, {
        method: "PATCH",
        headers: { ...dbHeaders, Prefer: "return=minimal" },
        body: JSON.stringify({ ...accountPayload(profile), updated_at: new Date().toISOString() }),
      });
      if (!patchAccount.ok) throw new AppError("database_unavailable", 500, "account_update", patchAccount.status);

      const regsPatch = new URL(`${supabaseUrl}/rest/v1/lol_destruction_registrations`);
      regsPatch.searchParams.set("user_id", `eq.${registration.user_id}`);
      const regPatchBody: Record<string, unknown> = {
        riot_id: profile.riot_id,
        puuid: profile.puuid,
        tier: profile.tier,
        peak_tier: profile.peak_tier,
        peak_season: profile.peak_season,
        current_season_solo_games: profile.current_season_solo_games,\n         lifetime_solo_games: profile.lifetime_solo_games,\n         lifetime_solo_games: profile.lifetime_solo_games,
        wins: profile.wins,
        losses: profile.losses,
        league_points: profile.league_points,
        last_synced_at: profile.last_synced_at,
        updated_at: new Date().toISOString(),
      };
      if (changedTier) regPatchBody.tier_changed_at = new Date().toISOString();
      const patchRegs = await fetch(regsPatch, {
        method: "PATCH",
        headers: { ...dbHeaders, Prefer: "return=minimal" },
        body: JSON.stringify(regPatchBody),
      });
      if (!patchRegs.ok) throw new AppError("database_unavailable", 500, "registration_update", patchRegs.status);

      const history = {
        user_id: registration.user_id,
        event_id: registration.event_id,
        changed_by: userId,
        change_type: changedTier ? "tier_changed" : "stats_refreshed",
        before_data: { tier: previousTier },
        after_data: profile,
        note: changedTier ? "Riot API 재조회 중 티어 변경 감지" : "Riot API 참가자 정보 갱신",
      };
      await fetch(`${supabaseUrl}/rest/v1/lol_destruction_participant_history`, {
        method: "POST",
        headers: { ...dbHeaders, Prefer: "return=minimal" },
        body: JSON.stringify(history),
      });
      return json({ ok: true, profile, tierChanged: changedTier, previousTier });
    }

    if (action === "admin_relink") {
      if (!callerIsAdmin) return json({ ok: false, error: "forbidden" }, 403);
      const targetUserId = String(body?.userId ?? "").trim();
      const riotId = String(body?.riotId ?? "").trim();
      if (!targetUserId || !riotId) return json({ ok: false, error: "invalid_relink_request" }, 400);
      const rawProfile = await getRiotProfileById(riotId, riotKey);

      const ownerUrl = new URL(`${supabaseUrl}/rest/v1/lol_destruction_riot_accounts`);
      ownerUrl.searchParams.set("puuid", `eq.${rawProfile.puuid}`);
      ownerUrl.searchParams.set("select", "user_id,riot_id");
      ownerUrl.searchParams.set("limit", "1");
      const owners = await restRows(ownerUrl, dbHeaders);
      if (owners?.[0] && owners[0].user_id !== targetUserId) {
        return json({ ok: false, error: "riot_account_linked_to_other_user" }, 409);
      }

      const oldUrl = new URL(`${supabaseUrl}/rest/v1/lol_destruction_riot_accounts`);
      oldUrl.searchParams.set("user_id", `eq.${targetUserId}`);
      oldUrl.searchParams.set("select", "user_id,puuid,riot_id,tier,peak_tier,peak_season,lifetime_solo_games");
      oldUrl.searchParams.set("limit", "1");
      const oldRows = await restRows(oldUrl, dbHeaders);
      const old = oldRows?.[0];
      const profile = withPeakRank(
        rawProfile,
        old?.puuid === rawProfile.puuid ? old?.peak_tier : null,
        old?.puuid === rawProfile.puuid ? old?.peak_season : null,
      );
      const accountWriteUrl = new URL(`${supabaseUrl}/rest/v1/lol_destruction_riot_accounts`);
      accountWriteUrl.searchParams.set("on_conflict", "user_id");
      const accountWrite = await fetch(accountWriteUrl, {
        method: "POST",
        headers: { ...dbHeaders, Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ user_id: targetUserId, ...accountPayload(profile), updated_at: new Date().toISOString() }),
      });
      if (!accountWrite.ok) {
        if (accountWrite.status === 409) return json({ ok: false, error: "riot_id_already_linked" }, 409);
        throw new AppError("database_unavailable", 500, "account_relink", accountWrite.status);
      }

      const regsPatch = new URL(`${supabaseUrl}/rest/v1/lol_destruction_registrations`);
      regsPatch.searchParams.set("user_id", `eq.${targetUserId}`);
      const patch = await fetch(regsPatch, {
        method: "PATCH",
        headers: { ...dbHeaders, Prefer: "return=minimal" },
        body: JSON.stringify({
          riot_id: profile.riot_id, puuid: profile.puuid, tier: profile.tier,
          peak_tier: profile.peak_tier, peak_season: profile.peak_season,
          current_season_solo_games: profile.current_season_solo_games,\n         lifetime_solo_games: profile.lifetime_solo_games,\n         lifetime_solo_games: profile.lifetime_solo_games,
          wins: profile.wins, losses: profile.losses, league_points: profile.league_points,
          last_synced_at: profile.last_synced_at, updated_at: new Date().toISOString(),
          ...(old?.tier && old.tier !== profile.tier ? { tier_changed_at: new Date().toISOString() } : {}),
        }),
      });
      if (!patch.ok) throw new AppError("database_unavailable", 500, "registration_relink", patch.status);

      await fetch(`${supabaseUrl}/rest/v1/lol_destruction_participant_history`, {
        method: "POST",
        headers: { ...dbHeaders, Prefer: "return=minimal" },
        body: JSON.stringify({
          user_id: targetUserId,
          changed_by: userId,
          change_type: old ? "account_changed" : "account_linked",
          before_data: old ?? {},
          after_data: profile,
          note: old ? "운영진이 참가자의 Riot 계정을 변경함" : "운영진이 참가자의 Riot 계정을 연결함",
        }),
      });
      return json({ ok: true, profile, accountChanged: Boolean(old) });
    }

    if (action === "matchmaking_highlights") {
      const replayId = String(body?.replayId ?? "").trim();
      let matchId = String(body?.matchId ?? "").trim().toUpperCase();
      if (!replayId || (matchId && !/^[A-Z0-9]+_\d+$/.test(matchId))) {
        return json({ ok: false, error: "invalid_highlight_request" }, 400);
      }

      const replayUrl = new URL(`${supabaseUrl}/rest/v1/community_match_replays`);
      replayUrl.searchParams.set("id", `eq.${replayId}`);
      replayUrl.searchParams.set("select", "id,match_room_id,replay_type");
      replayUrl.searchParams.set("limit", "1");
      const replay = (await restRows(replayUrl, dbHeaders))?.[0];
      if (!replay) return json({ ok: false, error: "replay_not_found" }, 404);

      const roomUrl = new URL(`${supabaseUrl}/rest/v1/community_match_rooms`);
      roomUrl.searchParams.set("id", `eq.${replay.match_room_id}`);
      roomUrl.searchParams.set("select", "id,host_user_id,game");
      roomUrl.searchParams.set("limit", "1");
      const room = (await restRows(roomUrl, dbHeaders))?.[0];
      if (!room || room.game !== "리그 오브 레전드") {
        return json({ ok: false, error: "league_of_legends_room_required" }, 400);
      }

      const memberUrl = new URL(`${supabaseUrl}/rest/v1/community_match_members`);
      memberUrl.searchParams.set("match_room_id", `eq.${room.id}`);
      memberUrl.searchParams.set("user_id", `eq.${userId}`);
      memberUrl.searchParams.set("status", "eq.approved");
      memberUrl.searchParams.set("select", "id");
      memberUrl.searchParams.set("limit", "1");
      const membership = (await restRows(memberUrl, dbHeaders))?.[0];
      if (room.host_user_id !== userId && !membership && !callerIsAdmin) {
        return json({ ok: false, error: "forbidden" }, 403);
      }

      const profileUrl = new URL(`${supabaseUrl}/rest/v1/community_match_player_profiles`);
      profileUrl.searchParams.set("user_id", `eq.${userId}`);
      profileUrl.searchParams.set("select", "puuid");
      profileUrl.searchParams.set("limit", "1");
      const linkedProfile = (await restRows(profileUrl, dbHeaders))?.[0];
      if (!linkedProfile?.puuid) return json({ ok: false, error: "riot_profile_required" }, 409);
      if (!matchId) {
        const recentUrl = new URL(`https://asia.api.riotgames.com/lol/match/v5/matches/by-puuid/${encodeURIComponent(linkedProfile.puuid)}/ids`);
        recentUrl.searchParams.set("start", "0");
        recentUrl.searchParams.set("count", "10");
        const recentMatches = await riotJson(recentUrl.toString(), riotKey, "recent_match_lookup");
        matchId = Array.isArray(recentMatches) ? String(recentMatches[0] ?? "") : "";
        if (!matchId) return json({ ok: false, error: "riot_recent_match_not_found" }, 404);
      }

      const match = await riotJson(
        `https://asia.api.riotgames.com/lol/match/v5/matches/${encodeURIComponent(matchId)}`,
        riotKey,
        "match_details",
      );
      const info = match?.info;
      const participants = Array.isArray(info?.participants) ? info.participants : [];
      if (!participants.some((participant: any) => participant.puuid === linkedProfile.puuid)) {
        return json({ ok: false, error: "riot_match_account_mismatch" }, 403);
      }

      const timeline = await riotJson(
        `https://asia.api.riotgames.com/lol/match/v5/matches/${encodeURIComponent(matchId)}/timeline`,
        riotKey,
        "match_timeline",
      );
      const rawEvents = (timeline?.info?.frames ?? []).flatMap((frame: any) => frame.events ?? []);
      const kills = rawEvents
        .filter((event: any) => event.type === "CHAMPION_KILL" && Number.isFinite(event.timestamp))
        .sort((a: any, b: any) => a.timestamp - b.timestamp);
      const objectives = rawEvents.filter((event: any) =>
        ["ELITE_MONSTER_KILL", "BUILDING_KILL"].includes(event.type) && Number.isFinite(event.timestamp)
      );

      const clusters: any[] = [];
      for (const kill of kills) {
        let cluster = clusters[clusters.length - 1];
        if (!cluster || kill.timestamp - cluster.lastTimestamp > 45000) {
          cluster = { firstTimestamp: kill.timestamp, lastTimestamp: kill.timestamp, kills: [], objectives: [] };
          clusters.push(cluster);
        }
        cluster.lastTimestamp = kill.timestamp;
        cluster.kills.push(kill);
      }
      for (const objective of objectives) {
        const nearest = clusters.find((cluster) =>
          objective.timestamp >= cluster.firstTimestamp - 30000 &&
          objective.timestamp <= cluster.lastTimestamp + 30000
        );
        if (nearest) nearest.objectives.push(objective);
        else clusters.push({
          firstTimestamp: objective.timestamp, lastTimestamp: objective.timestamp,
          kills: [], objectives: [objective],
        });
      }

      const killerCounts = (events: any[]) => {
        const timesByKiller = new Map<number, number[]>();
        for (const event of events) {
          const killer = Number(event.killerId || 0);
          if (killer) timesByKiller.set(killer, [...(timesByKiller.get(killer) || []), Number(event.timestamp)]);
        }
        let best = 0;
        for (const times of timesByKiller.values()) {
          let start = 0;
          for (let end = 0; end < times.length; end++) {
            while (times[end] - times[start] > 10000) start++;
            best = Math.max(best, end - start + 1);
          }
        }
        return best;
      };
      const labelObjective = (event: any) => {
        if (event.type === "ELITE_MONSTER_KILL") {
          const monster = String(event.monsterType || "");
          if (monster.includes("BARON")) return "바론 처치";
          if (monster.includes("DRAGON")) return "드래곤 처치";
          if (monster.includes("RIFTHERALD")) return "전령 처치";
          if (monster.includes("ATAKHAN")) return "아타칸 처치";
          return "에픽 몬스터 처치";
        }
        return String(event.buildingType || "").includes("INHIBITOR") ? "억제기 파괴" : "포탑 파괴";
      };

      const candidates = clusters.map((cluster) => {
        const killCount = cluster.kills.length;
        const objectiveCount = cluster.objectives.length;
        const maxStreak = killerCounts(cluster.kills);
        const shutdownCount = cluster.kills.filter((event: any) => Number(event.shutdownBounty ?? 0) >= 300).length;
        const score = killCount * 3 + objectiveCount * 5 + shutdownCount * 2 + (maxStreak >= 3 ? 4 : maxStreak === 2 ? 2 : 0);
        const timestamp = cluster.kills.length
          ? cluster.kills[Math.floor((cluster.kills.length - 1) / 2)].timestamp
          : cluster.firstTimestamp;
        const labels = [];
        if (killCount >= 2) labels.push(`한타 ${killCount}킬`);
        else if (killCount === 1) labels.push("킬 장면");
        if (maxStreak >= 3) labels.push("연속 킬");
        if (maxStreak === 2) labels.push("더블 킬 추정");
        if (shutdownCount > 0) labels.push("현상금 제압");
        for (const objective of cluster.objectives) labels.push(labelObjective(objective));
        return {
          timestamp_ms: timestamp,
          timestamp_seconds: Math.round(timestamp / 1000),
          start_seconds: Math.max(0, Math.floor((cluster.firstTimestamp / 1000) - 12)),
          end_seconds: Math.ceil((cluster.lastTimestamp / 1000) + 18),
          title: labels.join(" · ") || "주요 교전",
          description: `${killCount}킬 · 주요 오브젝트 ${objectiveCount}개`,
          kill_count: killCount,
          objective_count: objectiveCount,
          score,
          event_type: objectiveCount ? "objective" : "teamfight",
        };
      }).filter((event: any) => event.score >= 5)
        .sort((a: any, b: any) => b.score - a.score || a.timestamp_ms - b.timestamp_ms);

      const selected: any[] = [];
      for (const candidate of candidates) {
        if (selected.every((item) => Math.abs(item.timestamp_seconds - candidate.timestamp_seconds) >= 60)) {
          selected.push(candidate);
        }
        if (selected.length >= 10) break;
      }
      selected.sort((a, b) => a.timestamp_seconds - b.timestamp_seconds);
      const patchUrl = new URL(`${supabaseUrl}/rest/v1/community_match_replays`);
      patchUrl.searchParams.set("id", `eq.${replayId}`);
      const patch = await fetch(patchUrl, {
        method: "PATCH",
        headers: { ...dbHeaders, Prefer: "return=minimal" },
        body: JSON.stringify({ riot_match_id: matchId, highlight_events: selected }),
      });
      if (!patch.ok) throw new AppError("database_unavailable", 500, "highlight_save", patch.status);

      return json({
        ok: true,
        matchId,
        gameDuration: Number(info.gameDuration ?? 0),
        highlights: selected,
        analyzedEvents: rawEvents.length,
      });
    }

    if (action === "matchmaking_sync") {
      const riotId = String(body?.riotId ?? "").trim();
      if (!riotId) return json({ ok: false, error: "riot_id_required" }, 400);
      const profile = await getRiotProfileById(riotId, riotKey);
      // Respect the Riot account ownership mapping already used by the League of Legends destruction module.
      const destructionByUserUrl = new URL(`${supabaseUrl}/rest/v1/lol_destruction_riot_accounts`);
      destructionByUserUrl.searchParams.set("user_id", `eq.${userId}`);
      destructionByUserUrl.searchParams.set("select", "user_id,puuid");
      destructionByUserUrl.searchParams.set("limit", "1");
      const destructionByUser = (await restRows(destructionByUserUrl, dbHeaders))?.[0];
      if (destructionByUser?.puuid && destructionByUser.puuid !== profile.puuid) {
        return json({ ok: false, error: "riot_account_change_requires_admin" }, 409);
      }

      const destructionOwnerUrl = new URL(`${supabaseUrl}/rest/v1/lol_destruction_riot_accounts`);
      destructionOwnerUrl.searchParams.set("puuid", `eq.${profile.puuid}`);
      destructionOwnerUrl.searchParams.set("select", "user_id");
      destructionOwnerUrl.searchParams.set("limit", "1");
      const destructionOwner = (await restRows(destructionOwnerUrl, dbHeaders))?.[0];
      if (destructionOwner && destructionOwner.user_id !== userId) {
        return json({ ok: false, error: "riot_account_linked_to_other_user" }, 409);
      }

      const existingUrl = new URL(`${supabaseUrl}/rest/v1/community_match_player_profiles`);
      existingUrl.searchParams.set("user_id", `eq.${userId}`);
      existingUrl.searchParams.set("select", "user_id,puuid,inhouse_games,rank_score");
      existingUrl.searchParams.set("limit", "1");
      const existing = (await restRows(existingUrl, dbHeaders))?.[0];
      if (existing?.puuid && existing.puuid !== profile.puuid) {
        return json({ ok: false, error: "matchmaking_riot_account_change_requires_admin" }, 409);
      }

      const ownerUrl = new URL(`${supabaseUrl}/rest/v1/community_match_player_profiles`);
      ownerUrl.searchParams.set("puuid", `eq.${profile.puuid}`);
      ownerUrl.searchParams.set("select", "user_id");
      ownerUrl.searchParams.set("limit", "1");
      const owner = (await restRows(ownerUrl, dbHeaders))?.[0];
      if (owner && owner.user_id !== userId) {
        return json({ ok: false, error: "riot_account_linked_to_other_user" }, 409);
      }

      const rankScore = matchmakingRankScore(profile.tier, profile.league_points);
      const grade = matchmakingGrade(rankScore);
      const payload = {
        user_id: userId,
        riot_id: profile.riot_id,
        puuid: profile.puuid,
        tier: profile.tier,
        rank_score: rankScore,
        current_season_solo_games: profile.current_season_solo_games,\n         lifetime_solo_games: profile.lifetime_solo_games,\n         lifetime_solo_games: profile.lifetime_solo_games,
        ranked_wins: profile.wins,
        ranked_losses: profile.losses,
        league_points: profile.league_points,
        last_synced_at: profile.last_synced_at,
        updated_at: new Date().toISOString(),
      };
      let writeResponse: Response;
      if (existing) {
        writeResponse = await fetch(`${supabaseUrl}/rest/v1/community_match_player_profiles?user_id=eq.${userId}`, {
          method: "PATCH",
          headers: { ...dbHeaders, Prefer: "return=minimal" },
          body: JSON.stringify({
            ...payload,
            ...(Number(existing.inhouse_games ?? 0) < 5 ? { inhouse_rating: rankScore, grade, grade_source: "tier" } : {}),
          }),
        });
      } else {
        writeResponse = await fetch(`${supabaseUrl}/rest/v1/community_match_player_profiles`, {
          method: "POST",
          headers: { ...dbHeaders, Prefer: "return=minimal" },
          body: JSON.stringify({ ...payload, inhouse_rating: rankScore, grade, grade_source: "tier" }),
        });
      }
      if (!writeResponse.ok) {
        if (writeResponse.status === 409) return json({ ok: false, error: "riot_account_linked_to_other_user" }, 409);
        throw new AppError("database_unavailable", 500, "matchmaking_profile_save", writeResponse.status);
      }
      return json({
        ok: true,
        profile: {
          riotId: profile.riot_id,
          tier: profile.tier,
          rankScore,
          grade: Number(existing?.inhouse_games ?? 0) >= 5 ? undefined : grade,
          soloGames: profile.current_season_solo_games,
          wins: profile.wins,
          losses: profile.losses,
          leaguePoints: profile.league_points,
          season: profile.season,
          checkedAt: profile.last_synced_at,
        },
      });
    }

    if (action !== "register") return json({ ok: false, error: "unsupported_action" }, 400);
    const eventId = String(body?.eventId ?? "").trim();
    const riotId = String(body?.riotId ?? "").trim();
    if (!eventId) return json({ ok: false, error: "event_required" }, 400);

    const eventUrl = new URL(`${supabaseUrl}/rest/v1/lol_destruction_events`);
    eventUrl.searchParams.set("id", `eq.${eventId}`);
    eventUrl.searchParams.set("select", "id,status");
    eventUrl.searchParams.set("limit", "1");
    const events = await restRows(eventUrl, dbHeaders);
    if (!events?.length || events[0].status !== "recruiting") {
      return json({ ok: false, error: "event_not_open" }, 409);
    }

    const existingUrl = new URL(`${supabaseUrl}/rest/v1/lol_destruction_registrations`);
    existingUrl.searchParams.set("event_id", `eq.${eventId}`);
    existingUrl.searchParams.set("user_id", `eq.${userId}`);
    existingUrl.searchParams.set("select", "id");
    existingUrl.searchParams.set("limit", "1");
    if ((await restRows(existingUrl, dbHeaders)).length) {
      return json({ ok: false, error: "registration_exists" }, 409);
    }

    const rawProfile = await getRiotProfileById(riotId, riotKey);
    const linkedByUserUrl = new URL(`${supabaseUrl}/rest/v1/lol_destruction_riot_accounts`);
    linkedByUserUrl.searchParams.set("user_id", `eq.${userId}`);
    linkedByUserUrl.searchParams.set("select", "user_id,puuid,riot_id,tier,peak_tier,peak_season,lifetime_solo_games");
    linkedByUserUrl.searchParams.set("limit", "1");
    const linkedByUser = (await restRows(linkedByUserUrl, dbHeaders))?.[0];
    if (linkedByUser && linkedByUser.puuid !== rawProfile.puuid) {
      return json({ ok: false, error: "riot_account_change_requires_admin" }, 409);
    }

    const profile = withPeakRank(rawProfile, linkedByUser?.peak_tier, linkedByUser?.peak_season);
    const linkedByPuuidUrl = new URL(`${supabaseUrl}/rest/v1/lol_destruction_riot_accounts`);
    linkedByPuuidUrl.searchParams.set("puuid", `eq.${profile.puuid}`);
    linkedByPuuidUrl.searchParams.set("select", "user_id,riot_id");
    linkedByPuuidUrl.searchParams.set("limit", "1");
    const linkedByPuuid = (await restRows(linkedByPuuidUrl, dbHeaders))?.[0];
    if (linkedByPuuid && linkedByPuuid.user_id !== userId) {
      return json({ ok: false, error: "riot_account_linked_to_other_user" }, 409);
    }

    if (!linkedByUser) {
      const accountInsert = await fetch(`${supabaseUrl}/rest/v1/lol_destruction_riot_accounts`, {
        method: "POST",
        headers: { ...dbHeaders, Prefer: "return=minimal" },
        body: JSON.stringify({ user_id: userId, ...accountPayload(profile) }),
      });
      if (!accountInsert.ok) {
        if (accountInsert.status === 409) return json({ ok: false, error: "riot_account_linked_to_other_user" }, 409);
        throw new AppError("database_unavailable", 500, "account_link", accountInsert.status);
      }
      await fetch(`${supabaseUrl}/rest/v1/lol_destruction_participant_history`, {
        method: "POST",
        headers: { ...dbHeaders, Prefer: "return=minimal" },
        body: JSON.stringify({
          user_id: userId, event_id: eventId, changed_by: userId,
          change_type: "account_linked", before_data: {}, after_data: profile,
          note: "참가 신청과 함께 Riot 계정을 Discord 로그인 계정에 연결함",
        }),
      });
    } else {
      const accountPatchUrl = new URL(`${supabaseUrl}/rest/v1/lol_destruction_riot_accounts`);
      accountPatchUrl.searchParams.set("user_id", `eq.${userId}`);
      await fetch(accountPatchUrl, {
        method: "PATCH",
        headers: { ...dbHeaders, Prefer: "return=minimal" },
        body: JSON.stringify({ ...accountPayload(profile), updated_at: new Date().toISOString() }),
      });
    }

    const allowedPositions = ["TOP", "JUNGLE", "MID", "ADC", "SUPPORT"];
    const preferredPositions = Array.isArray(body?.preferredPositions)
      ? [...new Set(body.preferredPositions.map((value: unknown) => String(value).toUpperCase()).filter((value: string) => allowedPositions.includes(value)))].slice(0, 2)
      : [];
    if (!preferredPositions.length) {
      return json({ ok: false, error: "preferred_positions_required" }, 400);
    }

    const registration = {
      event_id: eventId, user_id: userId, riot_id: profile.riot_id, puuid: profile.puuid,
      preferred_positions: preferredPositions,
      tier: profile.tier, tier_at_registration: profile.tier,
      peak_tier: profile.peak_tier, peak_season: profile.peak_season,
      current_season_solo_games: profile.current_season_solo_games,\n         lifetime_solo_games: profile.lifetime_solo_games,\n         lifetime_solo_games: profile.lifetime_solo_games,
      wins: profile.wins, losses: profile.losses, league_points: profile.league_points,
      last_synced_at: profile.last_synced_at,
      verification_status: "pending", penalty_points: 0,
      verification_note: "Riot 공개 API 자동 조회 완료. Riot ID와 Discord 계정을 연결했으며, 본인 소유 여부는 RSO 인증 전까지 미확인.",
    };
    const insertResponse = await fetch(`${supabaseUrl}/rest/v1/lol_destruction_registrations`, {
      method: "POST",
      headers: { ...dbHeaders, Prefer: "return=representation" },
      body: JSON.stringify(registration),
    });
    if (!insertResponse.ok) {
      if (insertResponse.status === 409) return json({ ok: false, error: "riot_account_already_registered" }, 409);
      throw new AppError("registration_save_failed", 500, "registration_save", insertResponse.status);
    }
    const savedRows = await insertResponse.json();
    return json({
      ok: true,
      profile: {
        riotId: profile.riot_id, tier: profile.tier,
        soloGames: profile.current_season_solo_games, wins: profile.wins,
        losses: profile.losses, leaguePoints: profile.league_points,
        season: profile.season, checkedAt: profile.last_synced_at,
        ownershipVerified: false,
      },
      registration: savedRows?.[0] ?? null,
    });
  } catch (error) {
    if (error instanceof AppError) {
      return json({ ok: false, error: error.code, stage: error.stage ?? null, riot_status: error.riotStatus ?? null }, error.status);
    }
    return json({ ok: false, error: "riot_api_unavailable" }, 502);
  }
});
