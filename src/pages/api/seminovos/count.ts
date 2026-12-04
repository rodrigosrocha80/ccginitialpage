import type { APIRoute } from 'astro';
import { countPublicSeminovos } from '@/lib/seminovosDb';
import { checkRateLimit, getClientIp, jsonResponse, rateLimitHeaders } from '@/lib/security';

export const prerender = false;

export const GET: APIRoute = async ({ request, clientAddress }) => {
  const ip = getClientIp(request, clientAddress);
  const limit = await checkRateLimit({
    namespace: 'public_seminovos_count',
    key: ip,
    maxRequests: 120,
    windowMs: 60_000,
  });

  if (!limit.allowed) {
    return jsonResponse(
      { ok: false, count: 0 },
      429,
      rateLimitHeaders(limit.retryAfterSeconds)
    );
  }

  try {
    const count = await countPublicSeminovos();
    return new Response(JSON.stringify({ ok: true, count }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=0, s-maxage=10, stale-while-revalidate=30',
      },
    });
  } catch (err) {
    console.error('[api/seminovos/count] Erro ao contar seminovos:', err);
    return jsonResponse({ ok: false, count: 0 }, 500);
  }
};
