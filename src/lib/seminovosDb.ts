import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getPostgresPool, isUsingLocalFallback } from './careersDb';
import {
  slugify,
  type Seminovo,
  type SeminovoCondicao,
  type SeminovoFoto,
  type SeminovoInput,
  type SeminovoStatus,
} from './seminovosSchema';

let _seminovosSchemaReady = false;

async function ensureSeminovosSchema() {
  const pool = getPostgresPool();
  if (_seminovosSchemaReady) return pool;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS seminovos (
      id UUID PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      titulo TEXT NOT NULL,
      categoria TEXT NOT NULL,
      marca TEXT NOT NULL,
      modelo TEXT NOT NULL,
      ano_fabricacao INTEGER NOT NULL,
      horimetro_km TEXT,
      localidade TEXT NOT NULL,
      preco TEXT,
      condicao TEXT NOT NULL DEFAULT 'Revisado',
      resumo TEXT NOT NULL,
      descricao TEXT NOT NULL,
      especificacoes TEXT,
      fotos JSONB NOT NULL DEFAULT '[]'::jsonb,
      status TEXT NOT NULL DEFAULT 'disponivel',
      destaque BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`CREATE INDEX IF NOT EXISTS idx_seminovos_status ON seminovos(status)`);
  await pool.query(
    `CREATE INDEX IF NOT EXISTS idx_seminovos_created_at ON seminovos(created_at DESC)`
  );

  _seminovosSchemaReady = true;
  return pool;
}

// ---------- Fallback local JSON (apenas desenvolvimento sem DATABASE_URL) ----------

function getLocalSeminovosPath(): string {
  return path.join(process.cwd(), '.local-data', 'seminovos.json');
}

async function readLocalSeminovos(): Promise<Seminovo[]> {
  try {
    const raw = await readFile(getLocalSeminovosPath(), 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as Seminovo[]) : [];
  } catch {
    return [];
  }
}

async function writeLocalSeminovos(items: Seminovo[]): Promise<void> {
  const filePath = getLocalSeminovosPath();
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(items, null, 2), 'utf8');
}

function normalizeFotosOrder(fotos: SeminovoFoto[]): SeminovoFoto[] {
  return fotos.slice(0, 6).map((f, index) => ({
    ...f,
    ordem: index,
  }));
}

function parseFotosColumn(raw: unknown): SeminovoFoto[] {
  if (Array.isArray(raw)) {
    return normalizeFotosOrder(raw as SeminovoFoto[]);
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return normalizeFotosOrder(parsed as SeminovoFoto[]);
      }
    } catch {
      return [];
    }
  }
  return [];
}

function mapSeminovoRow(row: Record<string, unknown>): Seminovo {
  return {
    id: String(row.id),
    slug: String(row.slug),
    titulo: String(row.titulo),
    categoria: String(row.categoria),
    marca: String(row.marca),
    modelo: String(row.modelo),
    anoFabricacao: Number(row.ano_fabricacao),
    horimetroKm: row.horimetro_km ? String(row.horimetro_km) : null,
    localidade: String(row.localidade),
    preco: row.preco ? String(row.preco) : null,
    condicao: String(row.condicao || 'Revisado') as SeminovoCondicao,
    resumo: String(row.resumo),
    descricao: String(row.descricao),
    especificacoes: row.especificacoes ? String(row.especificacoes) : null,
    fotos: parseFotosColumn(row.fotos),
    status: String(row.status || 'disponivel') as SeminovoStatus,
    destaque: Boolean(row.destaque),
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

// ---------- CRUD ----------

export async function listPublicSeminovos(): Promise<Seminovo[]> {
  if (isUsingLocalFallback()) {
    const items = await readLocalSeminovos();
    return items
      .filter((s) => s.status === 'disponivel')
      .sort((a, b) => Number(b.destaque) - Number(a.destaque) || b.createdAt.localeCompare(a.createdAt));
  }

  const pool = await ensureSeminovosSchema();
  const { rows } = await pool.query(`
    SELECT * FROM seminovos
    WHERE status = 'disponivel'
    ORDER BY destaque DESC, created_at DESC
  `);
  return rows.map((r) => mapSeminovoRow(r as Record<string, unknown>));
}

export async function countPublicSeminovos(): Promise<number> {
  if (isUsingLocalFallback()) {
    const items = await readLocalSeminovos();
    return items.filter((s) => s.status === 'disponivel').length;
  }

  const pool = await ensureSeminovosSchema();
  const { rows } = await pool.query<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM seminovos WHERE status = 'disponivel'`
  );
  return Number(rows[0]?.total ?? 0);
}

export async function listAllSeminovos(): Promise<Seminovo[]> {
  if (isUsingLocalFallback()) {
    const items = await readLocalSeminovos();
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  const pool = await ensureSeminovosSchema();
  const { rows } = await pool.query(`
    SELECT * FROM seminovos
    ORDER BY created_at DESC
  `);
  return rows.map((r) => mapSeminovoRow(r as Record<string, unknown>));
}

export async function getSeminovoById(id: string): Promise<Seminovo | null> {
  if (isUsingLocalFallback()) {
    const items = await readLocalSeminovos();
    return items.find((s) => s.id === id) || null;
  }

  const pool = await ensureSeminovosSchema();
  const { rows } = await pool.query(`SELECT * FROM seminovos WHERE id = $1::uuid LIMIT 1`, [id]);
  return rows[0] ? mapSeminovoRow(rows[0] as Record<string, unknown>) : null;
}

export async function createSeminovo(input: SeminovoInput): Promise<Seminovo> {
  const id = randomUUID();
  const baseSlug = slugify(input.slug || input.titulo) || `seminovo-${Date.now()}`;
  const uniqueSlug = `${baseSlug}-${id.slice(0, 6)}`;
  const fotos = normalizeFotosOrder(input.fotos);

  if (isUsingLocalFallback()) {
    const items = await readLocalSeminovos();
    const now = new Date().toISOString();
    const record: Seminovo = {
      id,
      slug: uniqueSlug,
      titulo: input.titulo,
      categoria: input.categoria,
      marca: input.marca,
      modelo: input.modelo,
      anoFabricacao: input.anoFabricacao,
      horimetroKm: input.horimetroKm || null,
      localidade: input.localidade,
      preco: input.preco || null,
      condicao: input.condicao,
      resumo: input.resumo,
      descricao: input.descricao,
      especificacoes: input.especificacoes || null,
      fotos,
      status: input.status,
      destaque: input.destaque,
      createdAt: now,
      updatedAt: now,
    };
    items.unshift(record);
    await writeLocalSeminovos(items);
    return record;
  }

  const pool = await ensureSeminovosSchema();
  const { rows } = await pool.query(
    `
      INSERT INTO seminovos (
        id, slug, titulo, categoria, marca, modelo, ano_fabricacao,
        horimetro_km, localidade, preco, condicao, resumo, descricao,
        especificacoes, fotos, status, destaque
      )
      VALUES (
        $1::uuid, $2, $3, $4, $5, $6, $7,
        $8, $9, $10, $11, $12, $13,
        $14, $15::jsonb, $16, $17
      )
      RETURNING *
    `,
    [
      id,
      uniqueSlug,
      input.titulo,
      input.categoria,
      input.marca,
      input.modelo,
      input.anoFabricacao,
      input.horimetroKm || null,
      input.localidade,
      input.preco || null,
      input.condicao,
      input.resumo,
      input.descricao,
      input.especificacoes || null,
      JSON.stringify(fotos),
      input.status,
      input.destaque,
    ]
  );
  return mapSeminovoRow(rows[0] as Record<string, unknown>);
}

export async function updateSeminovo(
  id: string,
  input: Partial<SeminovoInput>
): Promise<{ updated: Seminovo; removedFotos: SeminovoFoto[] } | null> {
  const existing = await getSeminovoById(id);
  if (!existing) return null;

  const nextFotos = input.fotos ? normalizeFotosOrder(input.fotos) : existing.fotos;
  const nextPathnames = new Set(nextFotos.map((f) => f.pathname));
  const removedFotos = existing.fotos.filter((f) => !nextPathnames.has(f.pathname));

  const merged: SeminovoInput = {
    titulo: input.titulo ?? existing.titulo,
    slug: input.slug ?? existing.slug,
    categoria: input.categoria ?? existing.categoria,
    marca: input.marca ?? existing.marca,
    modelo: input.modelo ?? existing.modelo,
    anoFabricacao: input.anoFabricacao ?? existing.anoFabricacao,
    horimetroKm: input.horimetroKm !== undefined ? input.horimetroKm : existing.horimetroKm,
    localidade: input.localidade ?? existing.localidade,
    preco: input.preco !== undefined ? input.preco : existing.preco,
    condicao: input.condicao ?? existing.condicao,
    resumo: input.resumo ?? existing.resumo,
    descricao: input.descricao ?? existing.descricao,
    especificacoes:
      input.especificacoes !== undefined ? input.especificacoes : existing.especificacoes,
    fotos: nextFotos,
    status: input.status ?? existing.status,
    destaque: input.destaque ?? existing.destaque,
  };

  if (isUsingLocalFallback()) {
    const items = await readLocalSeminovos();
    const idx = items.findIndex((s) => s.id === id);
    if (idx === -1) return null;
    const updated: Seminovo = {
      ...items[idx],
      ...merged,
      horimetroKm: merged.horimetroKm || null,
      preco: merged.preco || null,
      especificacoes: merged.especificacoes || null,
      fotos: nextFotos,
      updatedAt: new Date().toISOString(),
    };
    items[idx] = updated;
    await writeLocalSeminovos(items);
    return { updated, removedFotos };
  }

  const pool = await ensureSeminovosSchema();
  const { rows } = await pool.query(
    `
      UPDATE seminovos
      SET
        titulo = $1,
        categoria = $2,
        marca = $3,
        modelo = $4,
        ano_fabricacao = $5,
        horimetro_km = $6,
        localidade = $7,
        preco = $8,
        condicao = $9,
        resumo = $10,
        descricao = $11,
        especificacoes = $12,
        fotos = $13::jsonb,
        status = $14,
        destaque = $15,
        updated_at = NOW()
      WHERE id = $16::uuid
      RETURNING *
    `,
    [
      merged.titulo,
      merged.categoria,
      merged.marca,
      merged.modelo,
      merged.anoFabricacao,
      merged.horimetroKm || null,
      merged.localidade,
      merged.preco || null,
      merged.condicao,
      merged.resumo,
      merged.descricao,
      merged.especificacoes || null,
      JSON.stringify(nextFotos),
      merged.status,
      merged.destaque,
      id,
    ]
  );

  return rows[0]
    ? { updated: mapSeminovoRow(rows[0] as Record<string, unknown>), removedFotos }
    : null;
}

export async function deleteSeminovo(id: string): Promise<Seminovo | null> {
  const existing = await getSeminovoById(id);
  if (!existing) return null;

  if (isUsingLocalFallback()) {
    const items = await readLocalSeminovos();
    const filtered = items.filter((s) => s.id !== id);
    if (filtered.length === items.length) return null;
    await writeLocalSeminovos(filtered);
    return existing;
  }

  const pool = await ensureSeminovosSchema();
  const { rows } = await pool.query(`DELETE FROM seminovos WHERE id = $1::uuid RETURNING id`, [id]);
  return rows.length > 0 ? existing : null;
}
