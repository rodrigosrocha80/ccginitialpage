import type { APIRoute } from 'astro';
import { isProdEnvironment, requireAdmin } from '@/lib/adminAuth';
import { isVercelBlobConfigured } from '@/lib/resumeStorage';
import { saveLocalSeminovoPhoto } from '@/lib/seminovosStorage';
import { jsonResponse, verifySameOrigin } from '@/lib/security';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  if (isProdEnvironment() || isVercelBlobConfigured()) {
    return jsonResponse(
      { ok: false, message: 'Upload local indisponível neste ambiente.' },
      403,
      { 'Cache-Control': 'private, no-store' }
    );
  }

  if (!verifySameOrigin(request, { requireOrigin: true })) {
    return jsonResponse(
      { ok: false, message: 'Origem da requisição não autorizada.' },
      403,
      { 'Cache-Control': 'private, no-store' }
    );
  }

  const auth = requireAdmin(request, 'seminovos');
  if (auth instanceof Response) return auth;

  try {
    const formData = await request.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return jsonResponse(
        { ok: false, message: 'Nenhuma imagem foi enviada.' },
        400,
        { 'Cache-Control': 'private, no-store' }
      );
    }

    const foto = await saveLocalSeminovoPhoto(file);
    return jsonResponse({ ok: true, foto }, 200, { 'Cache-Control': 'private, no-store' });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Falha ao salvar imagem localmente.';
    return jsonResponse({ ok: false, message }, 400, { 'Cache-Control': 'private, no-store' });
  }
};
