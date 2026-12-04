import type { APIRoute } from 'astro';
import { isProdEnvironment, requireAdmin } from '@/lib/adminAuth';
import {
  formatSeminovoNumber,
  formatSeminovoPreco,
  seminovoInputSchema,
  type SeminovoFoto,
} from '@/lib/seminovosSchema';
import { deleteSeminovo, getSeminovoById, updateSeminovo } from '@/lib/seminovosDb';
import { deleteStoredSeminovoPhoto, verifyStoredSeminovoPhoto } from '@/lib/seminovosStorage';
import { isValidUuid, jsonResponse, readJsonBody, verifySameOrigin } from '@/lib/security';

export const prerender = false;

export const PUT: APIRoute = async ({ request, params }) => {
  if (!verifySameOrigin(request, { requireOrigin: true })) {
    return jsonResponse(
      { ok: false, message: 'Origem da requisição não autorizada.' },
      403,
      { 'Cache-Control': 'private, no-store' }
    );
  }

  const auth = requireAdmin(request, 'seminovos');
  if (auth instanceof Response) return auth;

  const id = params.id;
  if (!isValidUuid(id)) {
    return jsonResponse(
      { ok: false, message: 'ID do equipamento inválido.' },
      400,
      { 'Cache-Control': 'private, no-store' }
    );
  }

  const bodyResult = await readJsonBody(request, 65_536);
  if (!bodyResult.ok) {
    return jsonResponse(
      { ok: false, message: bodyResult.message },
      bodyResult.status,
      { 'Cache-Control': 'private, no-store' }
    );
  }

  const parsed = seminovoInputSchema.partial().safeParse(bodyResult.data);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'geral');
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return jsonResponse(
      {
        ok: false,
        message: 'Revise os campos do equipamento seminovo.',
        fieldErrors,
      },
      400,
      { 'Cache-Control': 'private, no-store' }
    );
  }

  try {
    const existing = await getSeminovoById(id!);
    if (!existing) {
      return jsonResponse(
        { ok: false, message: 'Equipamento seminovo não encontrado.' },
        404,
        { 'Cache-Control': 'private, no-store' }
      );
    }

    let verifiedFotos: SeminovoFoto[] | undefined;
    if (parsed.data.fotos) {
      const existingPathnames = new Set(existing.fotos.map((f) => f.pathname));
      const isProd = isProdEnvironment();
      verifiedFotos = [];
      for (let i = 0; i < parsed.data.fotos.length; i++) {
        const check = await verifyStoredSeminovoPhoto(parsed.data.fotos[i], {
          isProd,
          existingPathnames,
        });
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
    }

    const result = await updateSeminovo(id!, {
      ...parsed.data,
      ...(parsed.data.preco !== undefined
        ? { preco: formatSeminovoPreco(parsed.data.preco) }
        : {}),
      ...(parsed.data.horimetroKm !== undefined
        ? { horimetroKm: formatSeminovoNumber(parsed.data.horimetroKm) }
        : {}),
      ...(verifiedFotos ? { fotos: verifiedFotos } : {}),
    });

    if (!result) {
      return jsonResponse(
        { ok: false, message: 'Equipamento seminovo não encontrado.' },
        404,
        { 'Cache-Control': 'private, no-store' }
      );
    }

    if (result.removedFotos.length > 0) {
      await Promise.allSettled(result.removedFotos.map((f) => deleteStoredSeminovoPhoto(f)));
    }

    return jsonResponse(
      { ok: true, seminovo: result.updated },
      200,
      { 'Cache-Control': 'private, no-store' }
    );
  } catch (err) {
    console.error('[admin/seminovos PUT]', err);
    return jsonResponse(
      { ok: false, message: 'Erro ao atualizar equipamento seminovo.' },
      500,
      { 'Cache-Control': 'private, no-store' }
    );
  }
};

export const PATCH = PUT;

export const DELETE: APIRoute = async ({ request, params }) => {
  if (!verifySameOrigin(request, { requireOrigin: true })) {
    return jsonResponse(
      { ok: false, message: 'Origem da requisição não autorizada.' },
      403,
      { 'Cache-Control': 'private, no-store' }
    );
  }

  const auth = requireAdmin(request, 'seminovos');
  if (auth instanceof Response) return auth;

  const id = params.id;
  if (!isValidUuid(id)) {
    return jsonResponse(
      { ok: false, message: 'ID do equipamento inválido.' },
      400,
      { 'Cache-Control': 'private, no-store' }
    );
  }

  try {
    const deleted = await deleteSeminovo(id!);
    if (!deleted) {
      return jsonResponse(
        { ok: false, message: 'Equipamento seminovo não encontrado.' },
        404,
        { 'Cache-Control': 'private, no-store' }
      );
    }

    if (deleted.fotos.length > 0) {
      await Promise.allSettled(deleted.fotos.map((f) => deleteStoredSeminovoPhoto(f)));
    }

    return jsonResponse({ ok: true }, 200, { 'Cache-Control': 'private, no-store' });
  } catch (err) {
    console.error('[admin/seminovos DELETE]', err);
    return jsonResponse(
      { ok: false, message: 'Erro ao excluir equipamento seminovo.' },
      500,
      { 'Cache-Control': 'private, no-store' }
    );
  }
};
