import type { APIRoute } from 'astro';
import { listPublicSeminovos } from '@/lib/seminovosDb';
import { checkRateLimit, getClientIp, jsonResponse, rateLimitHeaders } from '@/lib/security';

export const prerender = false;

export const GET: APIRoute = async ({ request, clientAddress }) => {
  const ip = getClientIp(request, clientAddress);
  const limit = await checkRateLimit({
    namespace: 'public_seminovos',
    key: ip,
    maxRequests: 60,
    windowMs: 60_000,
  });

  if (!limit.allowed) {
    return jsonResponse(
      { ok: false, message: 'Muitas requisições em sequência. Aguarde um instante.', seminovos: [] },
      429,
      rateLimitHeaders(limit.retryAfterSeconds)
    );
  }

  try {
    const seminovos = await listPublicSeminovos();

    return new Response(
      JSON.stringify({
        ok: true,
        seminovos,
        count: seminovos.length,
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=10, s-maxage=30, stale-while-revalidate=60',
        },
      }
    );
  } catch (err) {
    console.error('[api/seminovos] Erro ao listar seminovos:', err);
    return jsonResponse(
      {
        ok: false,
        message: 'Não foi possível carregar os equipamentos seminovos no momento.',
        seminovos: [],
      },
      500
    );
  }
};
