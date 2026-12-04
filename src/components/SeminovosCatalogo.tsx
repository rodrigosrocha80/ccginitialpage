import { useEffect, useMemo, useState } from 'react';
import { MotionConfig, motion, AnimatePresence } from 'motion/react';
import { ShareBadge } from '@/components/ShareBadge';
import {
  buildSeminovoPhotoSrc,
  formatSeminovoNumber,
  formatSeminovoPreco,
  type Seminovo,
} from '@/lib/seminovosSchema';
import { buildSeminovoShareData } from '@/lib/share';
import { buildWhatsAppUrl } from '@/lib/site';

interface SeminovosCatalogoProps {
  initialItems?: Seminovo[];
  mode?: 'page' | 'embedded';
}

function splitSpecsLines(text: string | null | undefined): string[] {
  if (!text) return [];
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-•*]\s*/, '').trim())
    .filter(Boolean);
}

function formatEquipmentContactLabel(item: Seminovo): string {
  return `[Seminovo à venda] ${item.titulo} (${item.marca} ${item.modelo}, ${item.anoFabricacao})`;
}

export function SeminovosCatalogo({
  initialItems = [],
  mode = 'page',
}: SeminovosCatalogoProps) {
  const [items, setItems] = useState<Seminovo[]>(initialItems);
  const [loadedEmbedded, setLoadedEmbedded] = useState(mode === 'page');
  const [selectedCategory, setSelectedCategory] = useState<string>('Todas');
  const [query, setQuery] = useState('');
  const [selectedItem, setSelectedItem] = useState<Seminovo | null>(null);
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [sharedNotFound, setSharedNotFound] = useState(false);

  // Na página estática /equipamentos (mode="embedded"), busca dados vivos para refletir cadastros do admin sem rebuild
  useEffect(() => {
    if (mode !== 'embedded') return;
    let active = true;
    const fetchLive = async () => {
      try {
        const res = await fetch('/api/seminovos');
        if (!res.ok) return;
        const json = (await res.json()) as { ok?: boolean; seminovos?: Seminovo[] };
        if (active && json.ok && Array.isArray(json.seminovos)) {
          setItems(json.seminovos);
        }
      } catch {
        // Silencioso: se falhar, mantém lista vazia sem quebrar o catálogo de locação
      } finally {
        if (active) setLoadedEmbedded(true);
      }
    };
    void fetchLive();
    return () => {
      active = false;
    };
  }, [mode]);

  // Suporte a deep-link ?item=<slug> na página /equipamentos/seminovos
  useEffect(() => {
    if (mode !== 'page') return;
    const params = new URLSearchParams(window.location.search);
    const itemSlug = params.get('item')?.trim();
    if (!itemSlug) return;
    const found = items.find((it) => it.slug === itemSlug || it.id === itemSlug);
    if (found) {
      setSelectedItem(found);
      setActivePhotoIdx(0);
      setSharedNotFound(false);
    } else {
      setSharedNotFound(true);
    }
  }, [items, mode]);

  // Navegação por teclado no modal da galeria de 6 fotos
  useEffect(() => {
    if (!selectedItem) return;
    const total = selectedItem.fotos.length;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (document.querySelector('[aria-haspopup="menu"][aria-expanded="true"]')) return;
        setSelectedItem(null);
      } else if (event.key === 'ArrowRight' && total > 1) {
        setActivePhotoIdx((idx) => (idx + 1) % total);
      } else if (event.key === 'ArrowLeft' && total > 1) {
        setActivePhotoIdx((idx) => (idx - 1 + total) % total);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [selectedItem]);

  const categories = useMemo(() => {
    const unique = Array.from(new Set(items.map((i) => i.categoria))).sort((a, b) =>
      a.localeCompare(b)
    );
    return ['Todas', ...unique];
  }, [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedCategory !== 'Todas' && item.categoria !== selectedCategory) return false;
      if (!q) return true;
      return `${item.titulo} ${item.marca} ${item.modelo} ${item.categoria} ${item.localidade} ${item.resumo} ${item.especificacoes ?? ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [items, selectedCategory, query]);

  const openDetails = (item: Seminovo, photoIndex = 0) => {
    setSelectedItem(item);
    setActivePhotoIdx(photoIndex);
  };

  const handleContactSeller = (item: Seminovo) => {
    const label = formatEquipmentContactLabel(item);
    setSelectedItem(null);

    const target = document.getElementById('orcamento');
    if (target) {
      window.dispatchEvent(
        new CustomEvent('ccg:select-equipment', {
          detail: { equipment: label, intent: 'venda' },
        })
      );
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      window.location.href = `/contato?equipamento=${encodeURIComponent(label)}&tipo=venda#orcamento`;
    }
  };

  // No modo embedded (dentro de /equipamentos), oculta o bloco se ainda está carregando ou se não há seminovos à venda
  if (mode === 'embedded' && (!loadedEmbedded || items.length === 0)) {
    return null;
  }

  const renderCard = (item: Seminovo) => {
    const cover = item.fotos[0];
    const whatsappMsg = `Olá! Tenho interesse no equipamento seminovo à venda: ${item.titulo} (${item.marca} ${item.modelo}, ${item.anoFabricacao}).`;

    return (
      <motion.article
        key={item.id}
        layout="position"
        initial={{ opacity: 0, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.98 }}
        transition={{ duration: 0.2 }}
        className="group relative flex flex-col rounded-2xl border border-border-subtle bg-white shadow-xs transition-shadow hover:shadow-md has-[[aria-expanded=true]]:z-30"
      >
        <div className="relative aspect-[4/3] overflow-hidden rounded-t-2xl bg-surface-muted">
          <button
            type="button"
            onClick={() => openDetails(item, 0)}
            aria-label={`Ver fotos e detalhes de ${item.titulo}`}
            className="block h-full w-full cursor-pointer"
          >
            {cover ? (
              <img
                src={buildSeminovoPhotoSrc(cover.pathname)}
                alt={`${item.titulo} — seminovo à venda na CCG`}
                loading="lazy"
                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-sm text-ink-muted">
                Sem foto
              </div>
            )}
          </button>

          <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="rounded-md bg-ccg-yellow-400 px-2.5 py-1 text-[11px] font-extrabold text-ink-primary shadow-xs">
                À Venda
              </span>
              <span className="truncate rounded-md bg-ccg-forest/85 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-xs">
                {item.categoria}
              </span>
            </div>
            <ShareBadge
              {...buildSeminovoShareData(item)}
              variant="overlay"
              ariaLabel={`Compartilhar ${item.titulo}`}
              className="pointer-events-auto shrink-0"
            />
          </div>

          <button
            type="button"
            onClick={() => openDetails(item, 0)}
            className="absolute bottom-3 right-3 z-20 inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-black/75 px-2.5 py-1 text-xs font-bold text-white backdrop-blur-xs transition-colors hover:bg-black"
          >
            <svg
              aria-hidden="true"
              className="h-3.5 w-3.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
              <circle cx="9" cy="9" r="2" />
              <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
            </svg>
            {item.fotos.length} {item.fotos.length === 1 ? 'foto' : 'fotos'}
          </button>
        </div>

        <div className="flex flex-1 flex-col border-t border-border-subtle p-5">
          <div className="flex items-start justify-between gap-2">
            <span className="rounded-md bg-ccg-green-50 px-2 py-0.5 text-[11px] font-bold text-ccg-green-900 ring-1 ring-ccg-green-800/15">
              {item.condicao}
            </span>
            <span className="font-display text-sm font-extrabold text-ccg-green-900">
              {formatSeminovoPreco(item.preco) || 'Valor sob consulta'}
            </span>
          </div>

          <h3 className="mt-2.5 font-display text-lg font-bold leading-snug text-ink-primary">
            <button
              type="button"
              onClick={() => openDetails(item, 0)}
              className="cursor-pointer text-left transition-colors hover:text-ccg-green-800 hover:underline"
            >
              {item.titulo}
            </button>
          </h3>

          <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-ink-secondary">
            {item.resumo}
          </p>

          <dl className="mt-4 space-y-1.5 rounded-xl bg-surface-canvas p-3 text-xs">
            <div className="flex justify-between gap-2 border-b border-border-subtle/70 pb-1.5">
              <dt className="font-medium text-ink-muted">Marca / Modelo</dt>
              <dd className="text-right font-semibold text-ink-primary">
                {item.marca} {item.modelo}
              </dd>
            </div>
            <div className="flex justify-between gap-2 border-b border-border-subtle/70 pb-1.5">
              <dt className="font-medium text-ink-muted">Ano</dt>
              <dd className="font-semibold text-ink-primary">{item.anoFabricacao}</dd>
            </div>
            {formatSeminovoNumber(item.horimetroKm) && (
              <div className="flex justify-between gap-2 border-b border-border-subtle/70 pb-1.5">
                <dt className="font-medium text-ink-muted">Horímetro / Km</dt>
                <dd className="font-semibold text-ink-primary">
                  {formatSeminovoNumber(item.horimetroKm)}
                </dd>
              </div>
            )}
            <div className="flex justify-between gap-2">
              <dt className="font-medium text-ink-muted">Localização</dt>
              <dd className="text-right font-semibold text-ink-primary">{item.localidade}</dd>
            </div>
          </dl>

          <div className="mt-3">
            <button
              type="button"
              onClick={() => openDetails(item, 0)}
              className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-ccg-green-800 hover:underline"
            >
              Ver todas as {item.fotos.length} fotos e detalhes{' '}
              <span aria-hidden="true">&rarr;</span>
            </button>
          </div>

          <div className="mt-auto flex gap-2 pt-5">
            <button
              type="button"
              onClick={() => handleContactSeller(item)}
              className="min-h-[44px] flex-1 cursor-pointer rounded-lg bg-ccg-green-800 px-3 py-2 text-center text-sm font-bold text-white transition-colors hover:bg-ccg-green-900"
            >
              Falar com vendedor
            </button>
            <a
              href={buildWhatsAppUrl(whatsappMsg)}
              target="_blank"
              rel="noopener noreferrer"
              data-wa-origin="seminovo_card"
              data-wa-equipment={item.titulo}
              aria-label={`Falar com vendedor sobre ${item.titulo} no WhatsApp`}
              title="Falar com vendedor via WhatsApp"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-ccg-green-800/30 bg-ccg-green-50 text-ccg-green-900 transition-colors hover:bg-ccg-green-100"
            >
              <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12.03 2a9.97 9.97 0 0 0-8.6 15.01L2 22l5.13-1.35A9.98 9.98 0 1 0 12.03 2Zm5.82 14.12c-.25.7-1.42 1.34-1.97 1.41-.51.07-1.15.1-1.85-.12-.43-.14-.99-.32-1.7-.63-2.99-1.29-4.94-4.32-5.09-4.52-.15-.2-1.21-1.61-1.21-3.07 0-1.46.76-2.18 1.03-2.48.27-.3.59-.37.79-.37.2 0 .4 0 .57.01.18.01.43-.07.67.51.25.6.85 2.07.92 2.22.07.15.12.33.02.53-.1.2-.15.33-.3.5-.15.18-.32.4-.45.53-.15.15-.31.31-.13.61.18.3.8 1.32 1.72 2.14 1.18 1.05 2.18 1.38 2.48 1.53.3.15.48.12.66-.07.18-.2.76-.88.96-1.18.2-.3.41-.25.69-.15.28.1 1.77.83 2.07.98.3.15.5.23.58.35.07.13.07.73-.18 1.43Z" />
              </svg>
            </a>
          </div>
        </div>
      </motion.article>
    );
  };

  return (
    <MotionConfig reducedMotion="user">
      {mode === 'embedded' ? (
        <div className="rounded-3xl border-2 border-ccg-yellow-400/80 bg-gradient-to-br from-ccg-green-50 via-white to-amber-50/40 p-6 shadow-sm sm:p-8">
          <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <span className="inline-flex items-center gap-2 rounded-full bg-ccg-yellow-400 px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-ink-primary">
                <span className="h-2 w-2 rounded-full bg-ccg-green-900" aria-hidden="true" />
                Oportunidades • {items.length}{' '}
                {items.length === 1 ? 'equipamento à venda' : 'equipamentos à venda'}
              </span>
              <h2 className="mt-2.5 font-display text-2xl font-extrabold text-ink-primary sm:text-3xl">
                Seminovos da Frota CCG à Venda
              </h2>
              <p className="mt-1 max-w-2xl text-sm text-ink-secondary">
                Equipamentos próprios revisados em nossa oficina, com procedência garantida e
                atendimento comercial direto.
              </p>
            </div>
            <a
              href="/equipamentos/seminovos"
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-ccg-green-800 px-5 py-2.5 text-sm font-bold text-white transition-colors hover:bg-ccg-green-900"
            >
              Ver seção Seminovos completa &rarr;
            </a>
          </div>

          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {items.slice(0, 3).map((item) => renderCard(item))}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {sharedNotFound && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-5 py-3.5 text-sm text-amber-950"
            >
              <p>
                O equipamento compartilhado não está mais disponível para venda. Confira os outros
                seminovos disponíveis ou fale com nossa equipe comercial.
              </p>
              <button
                type="button"
                onClick={() => setSharedNotFound(false)}
                className="cursor-pointer text-xs font-bold text-amber-900 underline"
              >
                Dispensar
              </button>
            </div>
          )}

          {/* Barra de filtros */}
          {items.length > 0 && (
            <div className="flex flex-col gap-4 rounded-2xl border border-border-subtle bg-surface-card p-4 shadow-xs lg:flex-row lg:items-center lg:justify-between">
              <div
                className="flex flex-wrap gap-2"
                role="tablist"
                aria-label="Categorias de seminovos"
              >
                {categories.map((cat) => {
                  const active = selectedCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSelectedCategory(cat)}
                      className={`min-h-[42px] cursor-pointer rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors ${
                        active
                          ? 'bg-ccg-green-800 text-white shadow-xs'
                          : 'bg-surface-muted text-ink-secondary hover:bg-ccg-green-100 hover:text-ccg-green-900'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>

              <div className="relative w-full lg:w-72">
                <label htmlFor="busca-seminovos" className="sr-only">
                  Buscar equipamento seminovo
                </label>
                <input
                  id="busca-seminovos"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Buscar marca, modelo, ano..."
                  className="min-h-[42px] w-full rounded-lg border border-border-subtle bg-surface-canvas pl-10 pr-3 text-sm text-ink-primary placeholder:text-ink-muted focus:border-ccg-green-700 focus:bg-white focus:outline-none"
                />
                <svg
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <circle cx="11" cy="11" r="8" />
                  <path d="m21 21-4.3-4.3" />
                </svg>
              </div>
            </div>
          )}

          {/* Lista ou estado vazio */}
          {items.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border-subtle bg-white p-10 text-center">
              <p className="font-display text-xl font-bold text-ink-primary">
                Nenhum equipamento seminovo anunciado no momento
              </p>
              <p className="mx-auto mt-2 max-w-xl text-sm text-ink-secondary">
                Nossa frota é renovada periodicamente. Caso tenha interesse em adquirir máquinas ou
                caminhões seminovos da CCG, deixe seu contato no formulário abaixo ou fale com nossa
                equipe pelo WhatsApp.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-3">
                <a
                  href="#orcamento"
                  className="inline-flex min-h-[44px] items-center rounded-xl bg-ccg-green-800 px-5 text-sm font-bold text-white hover:bg-ccg-green-900"
                >
                  Enviar mensagem ao vendedor
                </a>
                <a
                  href={buildWhatsAppUrl(
                    'Olá! Gostaria de consultar disponibilidade de equipamentos seminovos à venda na CCG.'
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center rounded-xl border border-ccg-green-800 bg-ccg-green-50 px-5 text-sm font-bold text-ccg-green-900 hover:bg-ccg-green-100"
                >
                  Consultar via WhatsApp
                </a>
              </div>
            </div>
          ) : filtered.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border-subtle bg-white p-10 text-center">
              <p className="text-base font-semibold text-ink-primary">
                Nenhum seminovo encontrado para &ldquo;{query}&rdquo;.
              </p>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setSelectedCategory('Todas');
                }}
                className="mt-4 min-h-[44px] cursor-pointer rounded-lg border border-border-subtle px-4 py-2 text-sm font-semibold text-ink-primary hover:bg-surface-muted"
              >
                Limpar filtros
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
              <AnimatePresence mode="popLayout">
                {filtered.map((item) => renderCard(item))}
              </AnimatePresence>
            </div>
          )}
        </div>
      )}

      {/* MODAL DE GALERIA (ATÉ 6 FOTOS) E FICHA COMPLETA */}
      {selectedItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="seminovo-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedItem(null);
          }}
        >
          <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-8">
            <div className="flex items-start justify-between gap-4 border-b border-border-subtle pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-ccg-yellow-400 px-2.5 py-0.5 text-xs font-extrabold text-ink-primary">
                    Seminovo à Venda
                  </span>
                  <span className="rounded-md bg-ccg-green-50 px-2.5 py-0.5 text-xs font-bold text-ccg-green-900">
                    {selectedItem.categoria}
                  </span>
                  <span className="text-xs font-semibold text-ink-muted">
                    {selectedItem.condicao}
                  </span>
                </div>
                <h2
                  id="seminovo-modal-title"
                  className="mt-2 font-display text-2xl font-extrabold text-ink-primary"
                >
                  {selectedItem.titulo}
                </h2>
                <p className="mt-1 text-sm text-ink-secondary">
                  {selectedItem.marca} {selectedItem.modelo} • Ano {selectedItem.anoFabricacao}
                  {formatSeminovoNumber(selectedItem.horimetroKm)
                    ? ` • ${formatSeminovoNumber(selectedItem.horimetroKm)}`
                    : ''}{' '}
                  • 📍 {selectedItem.localidade}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <ShareBadge
                  {...buildSeminovoShareData(selectedItem)}
                  variant="inline"
                  ariaLabel={`Compartilhar ${selectedItem.titulo}`}
                />
                <button
                  type="button"
                  onClick={() => setSelectedItem(null)}
                  aria-label="Fechar detalhes"
                  className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border-subtle text-ink-secondary hover:bg-surface-muted"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Galeria interativa das fotos (até 6) */}
            {selectedItem.fotos.length > 0 && (
              <div className="mt-5 space-y-3">
                <div className="relative overflow-hidden rounded-2xl border border-border-subtle bg-surface-muted">
                  <img
                    src={buildSeminovoPhotoSrc(
                      (selectedItem.fotos[activePhotoIdx] || selectedItem.fotos[0]).pathname
                    )}
                    alt={`${selectedItem.titulo} — foto ${activePhotoIdx + 1} de ${selectedItem.fotos.length}`}
                    className="aspect-[16/10] w-full object-contain bg-neutral-950/90"
                  />

                  <span className="absolute bottom-3 left-3 rounded-lg bg-black/75 px-3 py-1 text-xs font-bold text-white">
                    Foto {activePhotoIdx + 1} de {selectedItem.fotos.length}
                  </span>

                  {selectedItem.fotos.length > 1 && (
                    <>
                      <button
                        type="button"
                        aria-label="Foto anterior"
                        onClick={() =>
                          setActivePhotoIdx(
                            (idx) =>
                              (idx - 1 + selectedItem.fotos.length) %
                              selectedItem.fotos.length
                          )
                        }
                        className="absolute left-3 top-1/2 inline-flex h-10 w-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-white/90 text-lg font-bold text-ink-primary shadow-md hover:bg-white"
                      >
                        ‹
                      </button>
                      <button
                        type="button"
                        aria-label="Próxima foto"
                        onClick={() =>
                          setActivePhotoIdx((idx) => (idx + 1) % selectedItem.fotos.length)
                        }
                        className="absolute right-3 top-1/2 inline-flex h-10 w-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-white/90 text-lg font-bold text-ink-primary shadow-md hover:bg-white"
                      >
                        ›
                      </button>
                    </>
                  )}
                </div>

                {selectedItem.fotos.length > 1 && (
                  <div className="grid grid-cols-6 gap-2">
                    {selectedItem.fotos.map((foto, idx) => (
                      <button
                        key={foto.id || foto.pathname}
                        type="button"
                        onClick={() => setActivePhotoIdx(idx)}
                        aria-label={`Selecionar foto ${idx + 1}`}
                        className={`aspect-[4/3] cursor-pointer overflow-hidden rounded-lg border-2 transition-all ${
                          idx === activePhotoIdx
                            ? 'border-ccg-green-800 ring-2 ring-ccg-green-800/30'
                            : 'border-border-subtle opacity-75 hover:opacity-100'
                        }`}
                      >
                        <img
                          src={buildSeminovoPhotoSrc(foto.pathname)}
                          alt={`Miniatura ${idx + 1}`}
                          className="h-full w-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Preço e informações */}
            <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-7">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-ccg-green-800">
                    Sobre o equipamento
                  </h3>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-ink-secondary">
                    {selectedItem.descricao}
                  </p>
                </div>

                {splitSpecsLines(selectedItem.especificacoes).length > 0 && (
                  <div className="rounded-xl border border-border-subtle bg-surface-canvas p-4">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-ccg-green-800">
                      Especificações e itens inclusos
                    </h3>
                    <ul className="mt-2.5 space-y-1.5 text-sm text-ink-primary">
                      {splitSpecsLines(selectedItem.especificacoes).map((line, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-ccg-green-700" />
                          <span>{line}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <div className="space-y-4 lg:col-span-5">
                <div className="rounded-2xl border border-ccg-green-800/20 bg-ccg-green-50 p-5">
                  <p className="text-xs font-bold uppercase tracking-wider text-ccg-green-900">
                    Valor anunciado
                  </p>
                  <p className="mt-1 font-display text-2xl font-extrabold text-ccg-green-900">
                    {formatSeminovoPreco(selectedItem.preco) || 'Sob consulta'}
                  </p>
                  <p className="mt-2 text-xs text-ink-secondary">
                    Equipamento disponível para inspeção presencial mediante agendamento com nossa
                    equipe comercial.
                  </p>

                  <div className="mt-4 flex flex-col gap-2.5">
                    <button
                      type="button"
                      onClick={() => handleContactSeller(selectedItem)}
                      className="min-h-[46px] w-full cursor-pointer rounded-xl bg-ccg-green-800 px-4 py-2.5 text-sm font-extrabold text-white transition-colors hover:bg-ccg-green-900"
                    >
                      Falar com vendedor (Formulário)
                    </button>
                    <a
                      href={buildWhatsAppUrl(
                        `Olá! Tenho interesse no equipamento seminovo à venda: ${selectedItem.titulo} (${selectedItem.marca} ${selectedItem.modelo}, ${selectedItem.anoFabricacao}).`
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-wa-origin="seminovo_modal"
                      data-wa-equipment={selectedItem.titulo}
                      className="inline-flex min-h-[46px] w-full items-center justify-center rounded-xl border border-ccg-green-800 bg-white px-4 py-2.5 text-sm font-bold text-ccg-green-900 transition-colors hover:bg-ccg-green-100"
                    >
                      Falar no WhatsApp Comercial
                    </a>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </MotionConfig>
  );
}
