import "jsr:@supabase/functions-js/edge-runtime.d.ts";

Deno.serve(async (req: Request) => {
  if (req.method !== "GET") {
    return new Response(JSON.stringify({ ok: false, error: "method_not_allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json", "Allow": "GET" },
    });
  }

  const riotKey = Deno.env.get("RIOT_API_KEY");
  if (!riotKey) {
    return Response.json({ ok: false, error: "riot_api_key_missing" }, { status: 503 });
  }

  try {
    const response = await fetch("https://kr.api.riotgames.com/lol/status/v4/platform-data", {
      headers: { "X-Riot-Token": riotKey },
    });

    if (!response.ok) {
      return Response.json({
        ok: false,
        error: response.status === 403 ? "riot_key_invalid_or_expired" :
          response.status === 429 ? "riot_rate_limited" : "riot_api_error",
        riot_status: response.status,
      }, { status: response.status === 429 ? 429 : 502 });
    }

    const data = await response.json();
    return Response.json({
      ok: true,
      message: "Riot API key is valid",
      platform: data.name ?? "KR",
      checked_at: new Date().toISOString(),
    });
  } catch {
    return Response.json({ ok: false, error: "riot_api_unreachable" }, { status: 502 });
  }
});