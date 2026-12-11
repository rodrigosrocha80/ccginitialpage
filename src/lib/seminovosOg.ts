import { createHash } from 'node:crypto';
import sharp, { type Sharp } from 'sharp';
import { isSafeSeminovoPhotoPathname } from './security';
import type { Seminovo } from './seminovosSchema';
import { readSeminovoPhotoForDisplay } from './seminovosStorage';

export const SEMINOVOS_OG_WIDTH = 1200;
export const SEMINOVOS_OG_HEIGHT = 630;
export const SEMINOVOS_OG_MAX_ITEMS = 4;

const SEMINOVOS_OG_GAP = 6;
const SEMINOVOS_OG_BG = { r: 15, g: 28, b: 20, alpha: 1 } as const;
const MAX_OG_JPEG_BYTES = 280 * 1024;

export type SeminovosOgMode = 'item' | 'featured' | 'available' | 'fallback';

export interface SeminovosOgSelection {
  mode: SeminovosOgMode;
  items: Seminovo[];
  pathnames: string[];
  version: string;
  alt: string;
}

interface OgTile {
  left: number;
  top: number;
  width: number;
  height: number;
}

const TILE_LAYOUTS: Record<1 | 2 | 3 | 4, OgTile[]> = {
  1: [{ left: 0, top: 0, width: SEMINOVOS_OG_WIDTH, height: SEMINOVOS_OG_HEIGHT }],
  2: [
    { left: 0, top: 0, width: 597, height: SEMINOVOS_OG_HEIGHT },
    { left: 597 + SEMINOVOS_OG_GAP, top: 0, width: 597, height: SEMINOVOS_OG_HEIGHT },
  ],
  3: [
    { left: 0, top: 0, width: 730, height: SEMINOVOS_OG_HEIGHT },
    { left: 730 + SEMINOVOS_OG_GAP, top: 0, width: 464, height: 312 },
    { left: 730 + SEMINOVOS_OG_GAP, top: 312 + SEMINOVOS_OG_GAP, width: 464, height: 312 },
  ],
  4: [
    { left: 0, top: 0, width: 597, height: 312 },
    { left: 597 + SEMINOVOS_OG_GAP, top: 0, width: 597, height: 312 },
    { left: 0, top: 312 + SEMINOVOS_OG_GAP, width: 597, height: 312 },
    { left: 597 + SEMINOVOS_OG_GAP, top: 312 + SEMINOVOS_OG_GAP, width: 597, height: 312 },
  ],
};

export function getFirstSafePhotoPathname(item: Seminovo): string | null {
  if (!Array.isArray(item.fotos) || item.fotos.length === 0) {
    return null;
  }
  const ordered = [...item.fotos].sort((a, b) => a.ordem - b.ordem);
  for (const foto of ordered) {
    if (foto?.pathname && isSafeSeminovoPhotoPathname(foto.pathname)) {
      return foto.pathname;
    }
  }
  return null;
}

export function computeSelectionVersion(mode: SeminovosOgMode, pathnames: string[]): string {
  return createHash('sha256')
    .update(`${mode}:${pathnames.join('|')}`)
    .digest('hex')
    .slice(0, 12);
}

export function selectSeminovosForOg(
  items: Seminovo[],
  sharedItem?: Seminovo
): SeminovosOgSelection {
  if (sharedItem && sharedItem.status === 'disponivel') {
    const sharedPhoto = getFirstSafePhotoPathname(sharedItem);
    if (sharedPhoto) {
      const pathnames = [sharedPhoto];
      return {
        mode: 'item',
        items: [sharedItem],
        pathnames,
        version: computeSelectionVersion('item', pathnames),
        alt: `${sharedItem.titulo} (${sharedItem.marca} ${sharedItem.modelo}, ${sharedItem.anoFabricacao}) — Seminovo à venda na CCG Locações`,
      };
    }
  }

  const availableWithPhoto: { item: Seminovo; pathname: string }[] = [];
  for (const item of items) {
    if (item.status !== 'disponivel') continue;
    const pathname = getFirstSafePhotoPathname(item);
    if (pathname) {
      availableWithPhoto.push({ item, pathname });
    }
  }

  const featured = availableWithPhoto.filter((entry) => entry.item.destaque);
  if (featured.length > 0) {
    const chosen = featured.slice(0, SEMINOVOS_OG_MAX_ITEMS);
    const selectedItems = chosen.map((c) => c.item);
    const pathnames = chosen.map((c) => c.pathname);
    const alt =
      selectedItems.length === 1
        ? `${selectedItems[0].titulo} em destaque — Equipamentos Seminovos à Venda | CCG Locações`
        : `Equipamentos seminovos em destaque à venda na CCG Locações: ${selectedItems.map((i) => i.titulo).join(', ')}`;
    return {
      mode: 'featured',
      items: selectedItems,
      pathnames,
      version: computeSelectionVersion('featured', pathnames),
      alt,
    };
  }

  if (availableWithPhoto.length > 0) {
    const chosen = availableWithPhoto.slice(0, SEMINOVOS_OG_MAX_ITEMS);
    const selectedItems = chosen.map((c) => c.item);
    const pathnames = chosen.map((c) => c.pathname);
    const alt =
      selectedItems.length === 1
        ? `${selectedItems[0].titulo} — Equipamentos Seminovos à Venda | CCG Locações`
        : `Equipamentos seminovos à venda na CCG Locações: ${selectedItems.map((i) => i.titulo).join(', ')}`;
    return {
      mode: 'available',
      items: selectedItems,
      pathnames,
      version: computeSelectionVersion('available', pathnames),
      alt,
    };
  }

  return {
    mode: 'fallback',
    items: [],
    pathnames: [],
    version: '',
    alt: 'Equipamentos Seminovos à Venda | CCG Locações',
  };
}

export function buildSeminovosOgImageUrl(
  selection: SeminovosOgSelection,
  sharedItemSlug?: string
): string | undefined {
  if (selection.mode === 'fallback' || !selection.version) {
    return undefined;
  }
  if (selection.mode === 'item' && sharedItemSlug) {
    return `/api/seminovos/og-image?item=${encodeURIComponent(sharedItemSlug)}&v=${selection.version}`;
  }
  return `/api/seminovos/og-image?v=${selection.version}`;
}

export async function readSeminovoPhotoBuffer(pathname: string): Promise<Buffer | null> {
  try {
    const file = await readSeminovoPhotoForDisplay(pathname);
    if (!file) return null;
    if (Buffer.isBuffer(file.body)) {
      return file.body.byteLength > 0 ? file.body : null;
    }
    const arrayBuf = await new Response(file.body).arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    return buf.byteLength > 0 ? buf : null;
  } catch {
    return null;
  }
}

async function encodeOgJpeg(pipeline: Sharp): Promise<Buffer> {
  const highQuality = await pipeline
    .clone()
    .jpeg({ quality: 80, mozjpeg: true, progressive: false })
    .toBuffer();

  if (highQuality.byteLength <= MAX_OG_JPEG_BYTES) {
    return highQuality;
  }

  return pipeline
    .jpeg({ quality: 68, mozjpeg: true, progressive: false })
    .toBuffer();
}

export async function renderSeminovosOgMosaic(buffers: Buffer[]): Promise<Buffer | null> {
  const validBuffers: Buffer[] = [];
  for (const buf of buffers) {
    if (validBuffers.length >= SEMINOVOS_OG_MAX_ITEMS) break;
    if (!buf || buf.byteLength === 0) continue;
    try {
      const meta = await sharp(buf).metadata();
      if (meta.width && meta.height) {
        validBuffers.push(buf);
      }
    } catch {
      // Ignora imagem corrompida ou ilegível para tentar as demais
    }
  }

  if (validBuffers.length === 0) {
    return null;
  }

  const count = validBuffers.length as 1 | 2 | 3 | 4;
  const tiles = TILE_LAYOUTS[count];

  if (count === 1) {
    const tile = tiles[0];
    const single = sharp(validBuffers[0])
      .rotate()
      .resize(tile.width, tile.height, { fit: 'cover', position: 'centre' });
    return encodeOgJpeg(single);
  }

  const composites = await Promise.all(
    validBuffers.map(async (buf, index) => {
      const tile = tiles[index];
      const input = await sharp(buf)
        .rotate()
        .resize(tile.width, tile.height, { fit: 'cover', position: 'centre' })
        .toBuffer();
      return { input, left: tile.left, top: tile.top };
    })
  );

  const canvas = sharp({
    create: {
      width: SEMINOVOS_OG_WIDTH,
      height: SEMINOVOS_OG_HEIGHT,
      channels: 3,
      background: SEMINOVOS_OG_BG,
    },
  }).composite(composites);

  return encodeOgJpeg(canvas);
}
