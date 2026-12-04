import type { APIRoute } from 'astro';
import { isProdEnvironment, requireAdmin } from '@/lib/adminAuth';
import {
  formatSeminovoNumber,
  formatSeminovoPreco,
  seminovoInputSchema,
  type SeminovoFoto,
} from '@/lib/seminovosSchema';
import { createSeminovo, listAllSeminovos } from '@/lib/seminovosDb';
import { verifyStoredSeminovoPhoto } from '@/lib/seminovosStorage';
import { jsonResponse, readJsonBody, verifySameOrigin } from '@/lib/security';

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  const auth = requireAdmin(request, 'seminovos');
  if (auth instanceof Response) return auth;

  try {
    const seminovos = await listAllSeminovos();
    return jsonResponse({ ok: true, seminovos }, 200, { 'Cache-Control': 'private, no-store' });
  } catch (err) {
    console.error('[admin/seminovos GET]', err);
    return jsonResponse(
      { ok: false, message: 'Erro ao listar equipamentos seminovos.' },
      500,
      { 'Cache-Control': 'private, no-store' }
    );
  }
};

export const POST: APIRoute = async ({ request }) => {
  if (!verifySameOrigin(request, { requireOrigin: true })) {
    return jsonResponse(
      { ok: false, message: 'Origem da requisição não autorizada.' },
      403,
      { 'Cache-Control': 'private, no-store' }
    );
  }

  const auth = requireAdmin(request, 'seminovos');
  if (auth instanceof Response) return auth;

  const bodyResult = await readJsonBody(request, 65_536);
  if (!bodyResult.ok) {
    return jsonResponse(
      { ok: false, message: bodyResult.message },
      bodyResult.status,
      { 'Cache-Control': 'private, no-store' }
    );
  }

  const parsed = seminovoInputSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'geral');
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return jsonResponse(
      {
        ok: false,
        message: 'Revise os campos obrigatórios do equipamento seminovo.',
        fieldErrors,
      },
      400,
      { 'Cache-Control': 'private, no-store' }
    );
  }

  const isProd = isProdEnvironment();
  const verifiedFotos: SeminovoFoto[] = [];
  for (let i = 0; i < parsed.data.fotos.length; i++) {
    const check = await verifyStoredSeminovoPhoto(parsed.data.fotos[i], { isProd });
    if (!check.ok) {
      return jsonResponse(
        {
          ok: false,
          message: check.message,
          fieldErrors: { fotos: check.message },
        },
        400,
        { 'Cache-Control': 'private, no-store' }
      );
    }
    verifiedFotos.push({ ...check.foto, ordem: i });
  }

  try {
    const seminovo = await createSeminovo({
      ...parsed.data,
      preco: formatSeminovoPreco(parsed.data.preco),
      horimetroKm: formatSeminovoNumber(parsed.data.horimetroKm),
      fotos: verifiedFotos,
    });
    return jsonResponse({ ok: true, seminovo }, 201, { 'Cache-Control': 'private, no-store' });
  } catch (err) {
    console.error('[admin/seminovos POST]', err);
    return jsonResponse(
      { ok: false, message: 'Erro ao cadastrar equipamento seminovo.' },
      500,
      { 'Cache-Control': 'private, no-store' }
    );
  }
};
