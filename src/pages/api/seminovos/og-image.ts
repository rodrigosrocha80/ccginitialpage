import type { APIRoute } from 'astro';
import { getImage } from 'astro:assets';
import heroDefault from '@/assets/hero/hero-obra-aerea.jpg';
import { checkRateLimit, getClientIp, rateLimitHeaders } from '@/lib/security';
import { listPublicSeminovos } from '@/lib/seminovosDb';
import {
  SEMINOVOS_OG_MAX_ITEMS,
  getFirstSafePhotoPathname,
  readSeminovoPhotoBuffer,
  renderSeminovosOgMosaic,
  selectSeminovosForOg,
} from '@/lib/seminovosOg';

export const prerender = false;

async function buildFallbackRedirect(requestUrl: string): Promise<Response> {
  const defaultImg = await getImage({
    src: heroDefault,
    width: 1200,
    format: 'jpeg',
    quality: 80,
  });
  return new Response(null, {
    status: 302,
    headers: {
      Location: new URL(defaultImg.src, requestUrl).toString(),
      'Cache-Control': 'public, max-age=30, s-maxage=60',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function resolveRequestSelection(request: Request) {
  const url = new URL(request.url);
  const itemParam = url.searchParams.get('item')?.trim() || '';
  const vParam = url.searchParams.get('v')?.trim() || '';

  const items = await listPublicSeminovos();
  const sharedItem = itemParam
    ? items.find((s) => s.slug === itemParam || s.id === itemParam)
    : undefined;

  return {
    items,
    selection: selectSeminovosForOg(items, sharedItem),
    vParam,
  };
}

function getCacheControl(vParam: string, selectionVersion: string): string {
  if (vParam && vParam === selectionVersion) {
    return 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800';
  }
  return 'public, max-age=30, s-maxage=60, stale-while-revalidate=120';
}

export const HEAD: APIRoute = async ({ request, clientAddress }) => {
  const ip = getClientIp(request, clientAddress);
  const limit = await checkRateLimit({
    namespace: 'public_seminovos_og',
    key: ip,
    maxRequests: 40,
    windowMs: 60_000,
  });

  if (!limit.allowed) {
    return new Response(null, {
      status: 429,
      headers: rateLimitHeaders(limit.retryAfterSeconds),
    });
  }

  try {
    const { selection, vParam } = await resolveRequestSelection(request);
    if (selection.mode === 'fallback') {
      return await buildFallbackRedirect(request.url);
    }

    return new Response(null, {
      status: 200,
      headers: {
        'Content-Type': 'image/jpeg',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': getCacheControl(vParam, selection.version),
      },
    });
  } catch (err) {
    console.error('[api/seminovos/og-image] Erro no HEAD:', err);
    return await buildFallbackRedirect(request.url);
  }
};

export const GET: APIRoute = async ({ request, clientAddress }) => {
  const ip = getClientIp(request, clientAddress);
  const limit = await checkRateLimit({
    namespace: 'public_seminovos_og',
    key: ip,
    maxRequests: 40,
    windowMs: 60_000,
  });

  if (!limit.allowed) {
    return new Response('Muitas requisições em sequência. Aguarde um instante.', {
      status: 429,
      headers: rateLimitHeaders(limit.retryAfterSeconds),
    });
  }

  try {
    const { items, selection, vParam } = await resolveRequestSelection(request);
    if (selection.mode === 'fallback') {
      return await buildFallbackRedirect(request.url);
    }

    const loaded = await Promise.all(
      selection.pathnames.map((pathname) => readSeminovoPhotoBuffer(pathname))
    );
    let jpegBuffer = await renderSeminovosOgMosaic(
      loaded.filter((buf): buf is Buffer => buf !== null)
    );

    if (!jpegBuffer && (selection.mode === 'featured' || selection.mode === 'item')) {
      const tried = new Set(selection.pathnames);
      const fallbackPathnames: string[] = [];
      for (const item of items) {
        if (item.status !== 'disponivel') continue;
        const pathname = getFirstSafePhotoPathname(item);
        if (pathname && !tried.has(pathname)) {
          tried.add(pathname);
          fallbackPathnames.push(pathname);
          if (fallbackPathnames.length >= SEMINOVOS_OG_MAX_ITEMS) break;
        }
      }

      if (fallbackPathnames.length > 0) {
        const fallbackLoaded = await Promise.all(
          fallbackPathnames.map((pathname) => readSeminovoPhotoBuffer(pathname))
        );
        jpegBuffer = await renderSeminovosOgMosaic(
          fallbackLoaded.filter((buf): buf is Buffer => buf !== null)
        );
      }
    }

    if (!jpegBuffer) {
      return await buildFallbackRedirect(request.url);
    }

    return new Response(new Uint8Array(jpegBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'image/jpeg',
        'Content-Length': String(jpegBuffer.byteLength),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': getCacheControl(vParam, selection.version),
      },
    });
  } catch (err) {
    console.error('[api/seminovos/og-image] Erro ao gerar miniatura OG:', err);
    return await buildFallbackRedirect(request.url);
  }
};
