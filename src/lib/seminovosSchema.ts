import { z } from 'zod';
import { formatBytes, slugify } from './careersSchema';

export { formatBytes, slugify };

export const MAX_SEMINOVO_FOTOS = 6;
export const MAX_SEMINOVO_IMAGE_BYTES = 12 * 1024 * 1024; // 12 MB

export const ALLOWED_SEMINOVO_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export const ALLOWED_SEMINOVO_IMAGE_EXTENSIONS = [
  '.jpg',
  '.jpeg',
  '.jfif',
  '.png',
  '.webp',
] as const;

export const SEMINOVO_STATUS_OPTIONS = ['disponivel', 'reservado', 'vendido', 'pausado'] as const;
export type SeminovoStatus = (typeof SEMINOVO_STATUS_OPTIONS)[number];

export const SEMINOVO_STATUS_LABELS: Record<SeminovoStatus, string> = {
  disponivel: 'Disponível',
  reservado: 'Reservado',
  vendido: 'Vendido',
  pausado: 'Pausado',
};

export const SEMINOVO_CONDICAO_OPTIONS = ['Revisado', 'Excelente', 'Muito Bom', 'Bom'] as const;
export type SeminovoCondicao = (typeof SEMINOVO_CONDICAO_OPTIONS)[number];

export const SEMINOVO_CATEGORIAS = [
  'Escavadeiras',
  'Carregadeiras',
  'Retroescavadeiras',
  'Tratores e Nivelamento',
  'Compactação',
  'Pavimentação',
  'Caminhões e Logística',
  'Veículos de Apoio',
  'Outros',
] as const;

export interface SeminovoFoto {
  id: string;
  url: string;
  pathname: string;
  nome: string;
  tipo: string;
  tamanho: number;
  storage: 'vercel_blob' | 'local';
  ordem: number;
}

export interface Seminovo {
  id: string;
  slug: string;
  titulo: string;
  categoria: string;
  marca: string;
  modelo: string;
  anoFabricacao: number;
  horimetroKm: string | null;
  localidade: string;
  preco: string | null;
  condicao: SeminovoCondicao;
  resumo: string;
  descricao: string;
  especificacoes: string | null;
  fotos: SeminovoFoto[];
  status: SeminovoStatus;
  destaque: boolean;
  createdAt: string;
  updatedAt: string;
}

export function isAllowedSeminovoImageFile(fileName: string, mimeType?: string): boolean {
  const lower = fileName.trim().toLowerCase();
  const hasValidExt = ALLOWED_SEMINOVO_IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext));
  if (!hasValidExt) return false;
  if (!mimeType || mimeType === 'application/octet-stream') return true;
  const normalized = mimeType.split(';')[0].trim().toLowerCase();
  if (normalized === 'image/pjpeg' || normalized === 'image/jfif') return true;
  return (ALLOWED_SEMINOVO_IMAGE_MIME_TYPES as readonly string[]).includes(normalized);
}

export function buildSeminovoPhotoSrc(pathname: string): string {
  return `/api/seminovos/foto?p=${encodeURIComponent(pathname)}`;
}

const PT_BR_DECIMAL_FMT = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const PT_BR_INT_FMT = new Intl.NumberFormat('pt-BR', {
  maximumFractionDigits: 0,
});

export function parsePtBrNumericValue(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^R\$\s*/i, '');
  if (!cleaned) return null;

  const commaIdx = cleaned.indexOf(',');
  if (commaIdx !== -1) {
    const intDigits = cleaned.slice(0, commaIdx).replace(/\D/g, '').slice(0, 12);
    const decDigits = cleaned
      .slice(commaIdx + 1)
      .replace(/\D/g, '')
      .slice(0, 2)
      .padEnd(2, '0');
    if (!intDigits && decDigits === '00') return null;
    const value = Number(`${intDigits || '0'}.${decDigits}`);
    return Number.isFinite(value) ? value : null;
  }

  const intDigits = cleaned.replace(/\D/g, '').slice(0, 12);
  if (!intDigits) return null;
  const value = Number(intDigits);
  return Number.isFinite(value) ? value : null;
}

export function formatSeminovoNumber(raw: string | null | undefined): string | null {
  const value = parsePtBrNumericValue(raw);
  if (value === null || value < 0) return null;
  return PT_BR_DECIMAL_FMT.format(value);
}

export function formatSeminovoPreco(raw: string | null | undefined): string | null {
  const value = parsePtBrNumericValue(raw);
  if (value === null || value <= 0) return null;
  return `R$ ${PT_BR_DECIMAL_FMT.format(value)}`;
}

export function formatPtBrTypingInput(raw: string): string {
  const cleaned = raw.replace(/^R\$\s*/i, '').replace(/[^\d,]/g, '');
  if (!cleaned) return '';

  const commaIdx = cleaned.indexOf(',');
  if (commaIdx !== -1) {
    const intDigits = cleaned.slice(0, commaIdx).replace(/\D/g, '').slice(0, 12);
    const decDigits = cleaned
      .slice(commaIdx + 1)
      .replace(/\D/g, '')
      .slice(0, 2);
    const formattedInt = intDigits ? PT_BR_INT_FMT.format(Number(intDigits)) : '0';
    return `${formattedInt},${decDigits}`;
  }

  const intDigits = cleaned.replace(/\D/g, '').slice(0, 12);
  if (!intDigits) return '';
  return PT_BR_INT_FMT.format(Number(intDigits));
}

export const seminovoFotoSchema = z.object({
  id: z.string().trim().min(1, 'ID da foto inválido.').max(100),
  url: z.string().trim().min(1, 'URL da foto inválida.').max(2048),
  pathname: z.string().trim().min(1, 'Caminho da foto inválido.').max(255),
  nome: z.string().trim().min(1, 'Nome da foto inválido.').max(255),
  tipo: z.string().trim().min(1, 'Tipo da foto inválido.').max(120),
  tamanho: z
    .number()
    .int()
    .positive('O arquivo de foto está vazio.')
    .max(MAX_SEMINOVO_IMAGE_BYTES, 'Cada foto deve ter no máximo 12 MB.'),
  storage: z.enum(['vercel_blob', 'local']).default('vercel_blob'),
  ordem: z.number().int().min(0).max(MAX_SEMINOVO_FOTOS - 1),
});

export const seminovoInputSchema = z.object({
  titulo: z
    .string()
    .trim()
    .min(3, 'Informe o título do equipamento (mínimo 3 caracteres).')
    .max(140, 'Título muito longo (máximo 140 caracteres).'),
  slug: z.string().trim().max(100).optional(),
  categoria: z
    .string()
    .trim()
    .min(2, 'Informe a categoria do equipamento.')
    .max(80, 'Categoria muito longa.'),
  marca: z
    .string()
    .trim()
    .min(2, 'Informe a marca ou fabricante.')
    .max(80, 'Marca muito longa.'),
  modelo: z
    .string()
    .trim()
    .min(1, 'Informe o modelo do equipamento.')
    .max(100, 'Modelo muito longo.'),
  anoFabricacao: z.coerce
    .number()
    .int('Informe um ano válido.')
    .min(1970, 'Ano mínimo permitido: 1970.')
    .max(2035, 'Ano máximo permitido: 2035.'),
  horimetroKm: z.string().trim().max(80, 'Horímetro / Km muito longo.').optional().nullable(),
  localidade: z
    .string()
    .trim()
    .min(2, 'Informe a cidade/estado onde o equipamento se encontra.')
    .max(120, 'Localidade muito longa.'),
  preco: z.string().trim().max(80, 'Preço muito longo.').optional().nullable(),
  condicao: z.enum(SEMINOVO_CONDICAO_OPTIONS).default('Revisado'),
  resumo: z
    .string()
    .trim()
    .min(3, 'Escreva um resumo objetivo do equipamento (mínimo 3 caracteres).')
    .max(400, 'Resumo muito longo (máximo 400 caracteres).'),
  descricao: z
    .string()
    .trim()
    .min(5, 'Descreva o histórico, revisões e condições gerais (mínimo 5 caracteres).')
    .max(5000, 'Descrição excedeu 5000 caracteres.'),
  especificacoes: z
    .string()
    .trim()
    .max(3000, 'Especificações excederam 3000 caracteres.')
    .optional()
    .nullable(),
  fotos: z
    .array(seminovoFotoSchema)
    .min(1, 'Envie pelo menos 1 foto do equipamento.')
    .max(MAX_SEMINOVO_FOTOS, 'Limite máximo de 6 fotos por equipamento.'),
  status: z.enum(SEMINOVO_STATUS_OPTIONS).default('disponivel'),
  destaque: z.boolean().default(false),
});

export type SeminovoInput = z.infer<typeof seminovoInputSchema>;
