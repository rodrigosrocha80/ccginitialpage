import type { APIRoute } from 'astro';
import { readSeminovoPhotoForDisplay } from '@/lib/seminovosStorage';
import { isSafeSeminovoPhotoPathname } from '@/lib/security';

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  const url = new URL(request.url);
  const pathname = url.searchParams.get('p')?.trim() || '';

  if (!isSafeSeminovoPhotoPathname(pathname)) {
    return new Response('Caminho da imagem inválido.', {
      status: 400,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  try {
    const file = await readSeminovoPhotoForDisplay(pathname);
    if (!file) {
      return new Response('Imagem não encontrada.', {
        status: 404,
        headers: { 'Cache-Control': 'no-store' },
      });
    }

    return new Response(file.body as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': file.contentType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=86400, s-maxage=86400, immutable',
      },
    });
  } catch (err) {
    console.error('[api/seminovos/foto] Erro ao ler imagem:', err);
    return new Response('Erro ao carregar imagem.', {
      status: 500,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
};
