import type { APIRoute } from 'astro';
import { issueSignedToken } from '@vercel/blob';
import {
  handleUpload,
  handleUploadPresigned,
  type HandleUploadBody,
  type HandleUploadPresignedBody,
} from '@vercel/blob/client';
import { requireAdmin } from '@/lib/adminAuth';
import {
  ALLOWED_SEMINOVO_IMAGE_MIME_TYPES,
  MAX_SEMINOVO_IMAGE_BYTES,
} from '@/lib/seminovosSchema';
import { getVercelBlobUploadProtocol, isVercelBlobConfigured } from '@/lib/resumeStorage';
import {
  getEnv,
  isSafeSeminovoPhotoPathname,
  jsonResponse,
  readJsonBody,
  verifySameOrigin,
} from '@/lib/security';

export const prerender = false;

type UploadRouteBody = HandleUploadBody | HandleUploadPresignedBody;

const SAFE_UPLOAD_ERRORS = new Set([
  'Caminho de upload inválido.',
]);

export const POST: APIRoute = async ({ request }) => {
  if (!isVercelBlobConfigured()) {
    return jsonResponse(
      { error: 'Upload de imagens temporariamente indisponível.' },
      503,
      { 'Cache-Control': 'private, no-store' }
    );
  }

  const bodyResult = await readJsonBody<UploadRouteBody>(request, 16_384);
  if (!bodyResult.ok) {
    return jsonResponse(
      { error: bodyResult.message },
      bodyResult.status,
      { 'Cache-Control': 'private, no-store' }
    );
  }

  const body = bodyResult.data;
  const isBrowserUploadInit =
    body?.type === 'blob.generate-client-token' ||
    body?.type === 'blob.generate-presigned-url';

  if (isBrowserUploadInit) {
    if (!verifySameOrigin(request, { requireOrigin: true })) {
      return jsonResponse(
        { error: 'Origem da requisição não autorizada.' },
        403,
        { 'Cache-Control': 'private, no-store' }
      );
    }

    const auth = requireAdmin(request, 'seminovos');
    if (auth instanceof Response) return auth;
  }

  const usePresigned =
    body?.type === 'blob.generate-presigned-url' ||
    (body?.type === 'blob.upload-completed' && getVercelBlobUploadProtocol() === 'presigned');

  try {
    const jsonResult = usePresigned
      ? await handleUploadPresigned({
          body: body as HandleUploadPresignedBody,
          request,
          webhookPublicKey: getEnv('BLOB_WEBHOOK_PUBLIC_KEY')?.trim() || undefined,
          getSignedToken: async (pathname) => {
            if (!isSafeSeminovoPhotoPathname(pathname)) {
              throw new Error('Caminho de upload inválido.');
            }

            const validUntil = Date.now() + 10 * 60 * 1000;
            const storeId = getEnv('BLOB_STORE_ID')?.trim();
            const token = await issueSignedToken({
              pathname,
              operations: ['put'],
              allowedContentTypes: [...ALLOWED_SEMINOVO_IMAGE_MIME_TYPES],
              maximumSizeInBytes: MAX_SEMINOVO_IMAGE_BYTES,
              validUntil,
              ...(storeId ? { storeId } : {}),
            });

            return {
              token,
              urlOptions: {
                validUntil,
                allowedContentTypes: [...ALLOWED_SEMINOVO_IMAGE_MIME_TYPES],
                maximumSizeInBytes: MAX_SEMINOVO_IMAGE_BYTES,
                addRandomSuffix: true,
                allowOverwrite: false,
              },
            };
          },
          onUploadCompleted: async ({ blob }) => {
            console.info('[admin/seminovos/upload] Foto armazenada:', blob.pathname);
          },
        })
      : await handleUpload({
          body: body as HandleUploadBody,
          request,
          onBeforeGenerateToken: async (pathname) => {
            if (!isSafeSeminovoPhotoPathname(pathname)) {
              throw new Error('Caminho de upload inválido.');
            }

            return {
              allowedContentTypes: [...ALLOWED_SEMINOVO_IMAGE_MIME_TYPES],
              maximumSizeInBytes: MAX_SEMINOVO_IMAGE_BYTES,
              addRandomSuffix: true,
              allowOverwrite: false,
              validUntil: Date.now() + 10 * 60 * 1000,
            };
          },
          onUploadCompleted: async ({ blob }) => {
            console.info('[admin/seminovos/upload] Foto armazenada:', blob.pathname);
          },
        });

    return jsonResponse(jsonResult, 200, { 'Cache-Control': 'private, no-store' });
  } catch (err) {
    console.error('[admin/seminovos/upload] Erro:', err);
    const rawMsg = err instanceof Error ? err.message : '';
    const safeMsg = SAFE_UPLOAD_ERRORS.has(rawMsg)
      ? rawMsg
      : 'Não foi possível autorizar o envio da imagem.';
    return jsonResponse({ error: safeMsg }, 400, { 'Cache-Control': 'private, no-store' });
  }
};
