import { del, get, head } from '@vercel/blob';
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  ALLOWED_SEMINOVO_IMAGE_MIME_TYPES,
  MAX_SEMINOVO_IMAGE_BYTES,
  isAllowedSeminovoImageFile,
  type SeminovoFoto,
} from './seminovosSchema';
import {
  getBlobAccessMode,
  isVercelBlobConfigured,
  isVercelBlobReadWriteTokenConfigured,
} from './resumeStorage';
import {
  detectImageFormat,
  getEnv,
  isAllowedBlobUrl,
  isSafeSeminovoPhotoPathname,
} from './security';

const MAX_PHOTO_BLOB_AGE_MS = 2 * 60 * 60 * 1000; // 2 horas para concluir o cadastro no painel

function getBlobAuthOptions(): { storeId?: string } {
  if (!isVercelBlobReadWriteTokenConfigured()) {
    const storeId = getEnv('BLOB_STORE_ID')?.trim();
    if (storeId) return { storeId };
  }
  return {};
}

export function getLocalSeminovosDir(): string {
  return path.join(process.cwd(), '.local-data', 'seminovos');
}

function sanitizeImageFileName(name: string, detectedExt: '.jpg' | '.png' | '.webp'): string {
  const rawBase = path.basename(name);
  const rawStem = rawBase.replace(/\.[^.]+$/, '');
  const cleanStem = rawStem
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70);
  return `${cleanStem || 'foto'}${detectedExt}`;
}

function imageMimeFromExtension(pathname: string): string {
  const lower = pathname.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

function whitelistImageContentType(rawType: string | undefined, pathname: string): string {
  const normalized = (rawType || '').split(';')[0].trim().toLowerCase();
  if ((ALLOWED_SEMINOVO_IMAGE_MIME_TYPES as readonly string[]).includes(normalized)) {
    return normalized;
  }
  return imageMimeFromExtension(pathname);
}

export async function saveLocalSeminovoPhoto(file: File): Promise<SeminovoFoto> {
  if (!isAllowedSeminovoImageFile(file.name, file.type)) {
    throw new Error('Formato não suportado. Envie apenas JPG, JPEG, JFIF, PNG ou WEBP.');
  }
  if (file.size <= 0 || file.size > MAX_SEMINOVO_IMAGE_BYTES) {
    throw new Error('Cada imagem deve ter entre 1 byte e 12 MB.');
  }

  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  const detected = detectImageFormat(bytes);
  if (!detected) {
    throw new Error('O conteúdo do arquivo não corresponde a uma imagem JPG, PNG ou WEBP válida.');
  }

  const dir = getLocalSeminovosDir();
  await mkdir(dir, { recursive: true });

  const safeName = sanitizeImageFileName(file.name, detected.ext);
  const storedName = `${Date.now()}-${randomUUID().slice(0, 8)}-${safeName}`;
  const fullPath = path.join(dir, storedName);
  await writeFile(fullPath, Buffer.from(bytes));

  const pathname = `seminovos/${storedName}`;
  return {
    id: randomUUID(),
    url: `local://${pathname}`,
    pathname,
    nome: file.name,
    tipo: detected.mime,
    tamanho: file.size,
    storage: 'local',
    ordem: 0,
  };
}

export async function verifyStoredSeminovoPhoto(
  foto: SeminovoFoto,
  opts: { isProd: boolean; existingPathnames?: Set<string> }
): Promise<{ ok: true; foto: SeminovoFoto } | { ok: false; message: string }> {
  if (!isSafeSeminovoPhotoPathname(foto.pathname)) {
    return { ok: false, message: 'Caminho de imagem inválido.' };
  }

  const isExisting = Boolean(opts.existingPathnames?.has(foto.pathname));

  if (isVercelBlobConfigured() || opts.isProd) {
    if (foto.storage !== 'vercel_blob') {
      return { ok: false, message: 'Tipo de armazenamento de imagem inválido para este ambiente.' };
    }
    if (!isVercelBlobConfigured()) {
      return { ok: false, message: 'Armazenamento de imagens indisponível.' };
    }

    if (isExisting) {
      return {
        ok: true,
        foto: {
          ...foto,
          tipo: whitelistImageContentType(foto.tipo, foto.pathname),
          storage: 'vercel_blob',
        },
      };
    }

    try {
      const meta = await head(foto.pathname, getBlobAuthOptions());
      if (!meta || !isSafeSeminovoPhotoPathname(meta.pathname)) {
        return { ok: false, message: 'Uma das imagens enviadas não foi encontrada no armazenamento.' };
      }
      if (!Number.isFinite(meta.size) || meta.size <= 0 || meta.size > MAX_SEMINOVO_IMAGE_BYTES) {
        return { ok: false, message: 'Tamanho de imagem inválido (máximo 12 MB).' };
      }
      if (Date.now() - meta.uploadedAt.getTime() > MAX_PHOTO_BLOB_AGE_MS) {
        return {
          ok: false,
          message: 'O upload de uma das imagens expirou. Envie a foto novamente.',
        };
      }

      const rawMetaType = (meta.contentType || '').split(';')[0].trim().toLowerCase();
      if (
        rawMetaType &&
        rawMetaType !== 'application/octet-stream' &&
        !(ALLOWED_SEMINOVO_IMAGE_MIME_TYPES as readonly string[]).includes(rawMetaType)
      ) {
        return { ok: false, message: 'Tipo de arquivo de imagem não permitido.' };
      }

      return {
        ok: true,
        foto: {
          ...foto,
          url: meta.url,
          pathname: meta.pathname,
          tipo: whitelistImageContentType(meta.contentType || foto.tipo, meta.pathname),
          tamanho: meta.size,
          storage: 'vercel_blob',
        },
      };
    } catch {
      return {
        ok: false,
        message: 'Não foi possível validar uma das imagens enviadas. Faça o upload novamente.',
      };
    }
  }

  if (foto.storage !== 'local') {
    return { ok: false, message: 'Tipo de armazenamento de imagem inválido.' };
  }

  const fileName = path.basename(foto.pathname);
  const fullPath = path.join(getLocalSeminovosDir(), fileName);
  try {
    const st = await stat(fullPath);
    if (!st.isFile() || st.size <= 0 || st.size > MAX_SEMINOVO_IMAGE_BYTES) {
      return { ok: false, message: 'Arquivo de imagem inválido.' };
    }
    return {
      ok: true,
      foto: {
        ...foto,
        url: `local://${foto.pathname}`,
        pathname: foto.pathname,
        tipo: whitelistImageContentType(foto.tipo, foto.pathname),
        tamanho: st.size,
        storage: 'local',
      },
    };
  } catch {
    return { ok: false, message: 'Imagem não encontrada no disco. Envie a foto novamente.' };
  }
}

export async function readSeminovoPhotoForDisplay(
  pathname: string
): Promise<{ body: ReadableStream<Uint8Array> | Buffer; contentType: string } | null> {
  if (!isSafeSeminovoPhotoPathname(pathname)) {
    return null;
  }

  if (isVercelBlobConfigured()) {
    try {
      const access = getBlobAccessMode();
      const result = await get(pathname, { access, ...getBlobAuthOptions() });
      if (!result || result.statusCode !== 200 || !result.stream) {
        return null;
      }
      return {
        body: result.stream,
        contentType: whitelistImageContentType(result.blob.contentType, pathname),
      };
    } catch {
      return null;
    }
  }

  const fileName = path.basename(pathname);
  const fullPath = path.join(getLocalSeminovosDir(), fileName);
  try {
    const buf = await readFile(fullPath);
    return {
      body: buf,
      contentType: imageMimeFromExtension(pathname),
    };
  } catch {
    return null;
  }
}

export async function deleteStoredSeminovoPhoto(foto: {
  storage: 'vercel_blob' | 'local';
  url: string;
  pathname: string;
}): Promise<void> {
  if (!isSafeSeminovoPhotoPathname(foto.pathname)) {
    return;
  }

  try {
    if (foto.storage === 'local') {
      const fileName = path.basename(foto.pathname);
      const fullPath = path.join(getLocalSeminovosDir(), fileName);
      await unlink(fullPath);
      return;
    }
    if (isVercelBlobConfigured()) {
      const authOpts = getBlobAuthOptions();
      if (isSafeSeminovoPhotoPathname(foto.pathname)) {
        await del(foto.pathname, authOpts);
      } else if (isAllowedBlobUrl(foto.url)) {
        await del(foto.url, authOpts);
      }
    }
  } catch (err) {
    console.warn('[seminovosStorage] Não foi possível remover a imagem do storage:', err);
  }
}
