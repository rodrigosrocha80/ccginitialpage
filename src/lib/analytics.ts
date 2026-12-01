import { track } from '@vercel/analytics';
import { SITE } from '@/lib/site';

type AnalyticsPrimitive = string | number | boolean | null;

function sanitizeProp(value: string | undefined | null, maxLen = 120): string {
  if (!value) return '';
  return value.trim().slice(0, maxLen);
}

function safeTrack(name: string, data: Record<string, AnalyticsPrimitive>): void {
  if (typeof window === 'undefined') return;
  try {
    track(name, data);
  } catch {
    // Nunca interrompe fluxos comerciais ou de candidatura por falha de telemetria
  }
}

export function trackOrcamentoEnviado(params: {
  equipamento?: string;
  emailConfirmado: boolean;
}): void {
  if (typeof window === 'undefined') return;
  safeTrack('orcamento_enviado', {
    pagina: window.location.pathname || '/',
    equipamento: sanitizeProp(params.equipamento) || 'geral',
    email_confirmado: params.emailConfirmado,
  });
}

export function trackCandidaturaEnviada(params: {
  vagaTitulo?: string | null;
  vagaArea?: string | null;
  emailConfirmado: boolean;
}): void {
  const titulo = sanitizeProp(params.vagaTitulo);
  const area = sanitizeProp(params.vagaArea, 80);

  safeTrack('candidatura_enviada', {
    vaga: titulo || 'Banco de Talentos',
    area: area || 'Banco de Talentos',
    tipo: titulo ? 'vaga_especifica' : 'banco_de_talentos',
    email_confirmado: params.emailConfirmado,
  });
}

export function trackWhatsAppClick(params: {
  local: string;
  numero: 'principal' | 'secundario';
  equipamento?: string;
}): void {
  if (typeof window === 'undefined') return;
  const data: Record<string, AnalyticsPrimitive> = {
    pagina: window.location.pathname || '/',
    local: sanitizeProp(params.local, 80) || 'pagina',
    numero: params.numero,
  };
  const equipamento = sanitizeProp(params.equipamento);
  if (equipamento) {
    data.equipamento = equipamento;
  }
  safeTrack('whatsapp_clique', data);
}

const PRIMARY_WA_RE = new RegExp(`^https://wa\\.me/${SITE.whatsappPrimary.e164}(?:[/?#]|$)`);
const SECONDARY_WA_RE = new RegExp(`^https://wa\\.me/${SITE.whatsappSecondary.e164}(?:[/?#]|$)`);

export function initWhatsAppClickTracking(): void {
  if (typeof window === 'undefined') return;
  const w = window as Window & { __ccgWaTrackingBound?: boolean };
  if (w.__ccgWaTrackingBound) return;
  w.__ccgWaTrackingBound = true;

  document.addEventListener('click', (event) => {
    if (window.location.pathname.startsWith('/admin')) return;
    const anchor = (event.target as Element | null)?.closest<HTMLAnchorElement>('a[href]');
    if (!anchor) return;

    let numero: 'principal' | 'secundario' | null = null;
    if (PRIMARY_WA_RE.test(anchor.href)) {
      numero = 'principal';
    } else if (SECONDARY_WA_RE.test(anchor.href)) {
      numero = 'secundario';
    }
    if (!numero) return;

    const local =
      anchor.dataset.waOrigin ||
      (anchor.closest('header')
        ? 'header'
        : anchor.closest('footer')
          ? 'footer'
          : anchor.closest('form')
            ? 'formulario_orcamento'
            : 'pagina');

    trackWhatsAppClick({
      local,
      numero,
      equipamento: anchor.dataset.waEquipment || undefined,
    });
  });
}
