import { useCallback, useEffect, useMemo, useRef, useState, type SyntheticEvent } from 'react';
import { upload, uploadPresigned } from '@vercel/blob/client';
import { ShareBadge } from '@/components/ShareBadge';
import {
  ALLOWED_SEMINOVO_IMAGE_EXTENSIONS,
  MAX_SEMINOVO_FOTOS,
  MAX_SEMINOVO_IMAGE_BYTES,
  SEMINOVO_CATEGORIAS,
  SEMINOVO_CONDICAO_OPTIONS,
  SEMINOVO_STATUS_LABELS,
  SEMINOVO_STATUS_OPTIONS,
  buildSeminovoPhotoSrc,
  formatBytes,
  formatPtBrTypingInput,
  formatSeminovoNumber,
  formatSeminovoPreco,
  isAllowedSeminovoImageFile,
  type Seminovo,
  type SeminovoCondicao,
  type SeminovoFoto,
  type SeminovoStatus,
} from '@/lib/seminovosSchema';
import { buildSeminovoShareData } from '@/lib/share';
import { showToast } from '@/lib/toast';
import type { AdminRole } from '@/lib/adminAuth';

interface EnvStatus {
  postgresConfigured: boolean;
  blobConfigured: boolean;
  localFallback: boolean;
}

interface AdminSeminovosManagerProps {
  initialUser?: string;
  initialRole?: AdminRole;
  uploadMode: 'vercel_blob_presigned' | 'vercel_blob' | 'local' | 'unconfigured';
  blobAccess: 'private' | 'public';
}

interface SeminovoFormState {
  id?: string;
  titulo: string;
  categoria: string;
  marca: string;
  modelo: string;
  anoFabricacao: string;
  horimetroKm: string;
  localidade: string;
  preco: string;
  condicao: SeminovoCondicao;
  resumo: string;
  descricao: string;
  especificacoes: string;
  fotos: SeminovoFoto[];
  status: SeminovoStatus;
  destaque: boolean;
}

const CURRENT_YEAR = new Date().getFullYear();

const EMPTY_SEMINOVO_FORM: SeminovoFormState = {
  titulo: '',
  categoria: 'Escavadeiras',
  marca: '',
  modelo: '',
  anoFabricacao: String(CURRENT_YEAR - 3),
  horimetroKm: '',
  localidade: 'São Luís - MA',
  preco: '',
  condicao: 'Revisado',
  resumo: '',
  descricao: '',
  especificacoes: '',
  fotos: [],
  status: 'disponivel',
  destaque: false,
};

function sanitizePhotoSlugName(name: string): string {
  const baseName = name.split(/[\\/]/).pop() || 'foto.jpg';
  const extMatch = baseName.match(/\.(jpe?g|jfif|png|webp)$/i);
  const rawExt = extMatch ? `.${extMatch[1].toLowerCase()}` : '.jpg';
  const ext = rawExt === '.jfif' ? '.jpg' : rawExt;
  const stem = baseName
    .replace(/\.[^.]+$/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${stem || 'foto'}${ext}`;
}

function formatDateBr(iso: string): string {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function AdminSeminovosManager({
  initialUser = '',
  initialRole = 'comercial',
  uploadMode,
  blobAccess,
}: AdminSeminovosManagerProps) {
  const [adminUser, setAdminUser] = useState(initialUser);
  const [role, setRole] = useState<AdminRole>(initialRole);
  const [envStatus, setEnvStatus] = useState<EnvStatus | null>(null);
  const [items, setItems] = useState<Seminovo[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [globalError, setGlobalError] = useState('');

  // Filtros
  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState('');

  // Modal de cadastro/edição
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<SeminovoFormState>(EMPTY_SEMINOVO_FORM);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [modalError, setModalError] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const modalContentRef = useRef<HTMLDivElement | null>(null);

  const notifySuccess = (msg: string) => {
    showToast({
      variant: 'success',
      title: msg,
      durationMs: 4500,
    });
  };

  const loadData = useCallback(async () => {
    setLoadingData(true);
    setGlobalError('');
    try {
      const res = await fetch('/api/admin/seminovos');
      if (res.status === 401) {
        window.location.reload();
        return;
      }
      const json = (await res.json()) as {
        ok?: boolean;
        seminovos?: Seminovo[];
        message?: string;
      };
      if (!res.ok || !json.ok) {
        setGlobalError(json.message || 'Erro ao carregar equipamentos seminovos.');
      } else {
        setItems(json.seminovos || []);
      }
    } catch {
      setGlobalError('Falha de rede ao consultar o servidor.');
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    const checkSessionAndLoad = async () => {
      try {
        const res = await fetch('/api/admin/me');
        const json = (await res.json()) as {
          authenticated?: boolean;
          user?: string | null;
          role?: AdminRole;
          environment?: EnvStatus;
        };
        if (!json.authenticated) {
          window.location.reload();
          return;
        }
        if (json.user) setAdminUser(json.user);
        if (json.role) setRole(json.role);
        if (json.environment) setEnvStatus(json.environment);
        await loadData();
      } catch {
        setGlobalError('Falha de rede ao consultar o servidor.');
      }
    };
    void checkSessionAndLoad();
  }, [loadData]);

  const handleLogout = async () => {
    await fetch('/api/admin/logout', { method: 'POST' });
    window.location.reload();
  };

  const openNewForm = () => {
    setForm(EMPTY_SEMINOVO_FORM);
    setFormErrors({});
    setModalError('');
    setShowForm(true);
  };

  const openEditForm = (item: Seminovo) => {
    setForm({
      id: item.id,
      titulo: item.titulo,
      categoria: item.categoria,
      marca: item.marca,
      modelo: item.modelo,
      anoFabricacao: String(item.anoFabricacao),
      horimetroKm: formatSeminovoNumber(item.horimetroKm) || '',
      localidade: item.localidade,
      preco: formatSeminovoNumber(item.preco) || '',
      condicao: item.condicao,
      resumo: item.resumo,
      descricao: item.descricao,
      especificacoes: item.especificacoes || '',
      fotos: [...item.fotos].sort((a, b) => a.ordem - b.ordem),
      status: item.status,
      destaque: item.destaque,
    });
    setFormErrors({});
    setModalError('');
    setShowForm(true);
  };

  const uploadSinglePhoto = async (file: File, orderIndex: number): Promise<SeminovoFoto> => {
    if (uploadMode === 'unconfigured') {
      throw new Error('Armazenamento de imagens não configurado no servidor.');
    }

    if (uploadMode === 'local') {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/admin/seminovos/upload-local', {
        method: 'POST',
        body: fd,
      });
      if (res.status === 401) {
        window.location.reload();
        throw new Error('Sessão expirada. Faça login novamente.');
      }
      const raw = await res.text();
      let json: { ok?: boolean; message?: string; foto?: SeminovoFoto } = {};
      try {
        json = JSON.parse(raw) as typeof json;
      } catch {
        throw new Error(raw || `Falha HTTP ${res.status} ao enviar imagem.`);
      }
      if (!res.ok || !json.ok || !json.foto) {
        throw new Error(json.message || `Falha ao enviar imagem (HTTP ${res.status}).`);
      }
      return { ...json.foto, ordem: orderIndex };
    }

    const pathname = `seminovos/${Date.now()}-${sanitizePhotoSlugName(file.name)}`;
    const uploader = uploadMode === 'vercel_blob_presigned' ? uploadPresigned : upload;
    const blob = await uploader(pathname, file, {
      access: blobAccess,
      handleUploadUrl: '/api/admin/seminovos/upload',
    });

    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      url: blob.url,
      pathname: blob.pathname,
      nome: file.name,
      tipo: blob.contentType || file.type || 'image/jpeg',
      tamanho: file.size,
      storage: 'vercel_blob',
      ordem: orderIndex,
    };
  };

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;

    const remainingSlots = MAX_SEMINOVO_FOTOS - form.fotos.length;
    if (remainingSlots <= 0) {
      showToast({
        variant: 'warning',
        title: `Limite de ${MAX_SEMINOVO_FOTOS} fotos atingido`,
        description: 'Remova uma das fotos antes de enviar novas imagens.',
      });
      return;
    }

    const selected = Array.from(fileList).slice(0, remainingSlots);
    if (fileList.length > remainingSlots) {
      showToast({
        variant: 'warning',
        title: `Apenas ${remainingSlots} vaga(s) de foto restante(s)`,
        description: `Cada equipamento suporta até ${MAX_SEMINOVO_FOTOS} fotos. As primeiras ${remainingSlots} serão enviadas.`,
      });
    }

    const validFiles: File[] = [];
    for (const file of selected) {
      if (!isAllowedSeminovoImageFile(file.name, file.type)) {
        showToast({
          variant: 'error',
          title: `Formato inválido: ${file.name}`,
          description: `Envie apenas imagens ${ALLOWED_SEMINOVO_IMAGE_EXTENSIONS.join(', ').toUpperCase()}.`,
        });
        continue;
      }
      if (file.size <= 0 || file.size > MAX_SEMINOVO_IMAGE_BYTES) {
        showToast({
          variant: 'error',
          title: `Imagem muito grande: ${file.name}`,
          description: `O tamanho (${formatBytes(file.size)}) excede o limite de 12 MB por foto.`,
        });
        continue;
      }
      validFiles.push(file);
    }

    if (validFiles.length === 0) return;

    setUploadingCount((c) => c + validFiles.length);
    setModalError('');
    setFormErrors((prev) => {
      const next = { ...prev };
      delete next.fotos;
      return next;
    });

    try {
      const uploaded: SeminovoFoto[] = [];
      let baseOrder = form.fotos.length;
      for (const file of validFiles) {
        try {
          const foto = await uploadSinglePhoto(file, baseOrder++);
          uploaded.push(foto);
        } catch (err) {
          const msg = err instanceof Error ? err.message : `Falha ao enviar ${file.name}`;
          setModalError(`Erro ao enviar "${file.name}": ${msg}`);
          showToast({
            variant: 'error',
            title: `Erro no upload de ${file.name}`,
            description: msg,
          });
        }
      }

      if (uploaded.length > 0) {
        setForm((prev) => ({
          ...prev,
          fotos: [...prev.fotos, ...uploaded]
            .slice(0, MAX_SEMINOVO_FOTOS)
            .map((f, idx) => ({ ...f, ordem: idx })),
        }));
        notifySuccess(
          uploaded.length === 1
            ? 'Foto adicionada com sucesso!'
            : `${uploaded.length} fotos adicionadas com sucesso!`
        );
      }
    } finally {
      setUploadingCount((c) => Math.max(0, c - validFiles.length));
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleRemovePhoto = (index: number) => {
    setForm((prev) => ({
      ...prev,
      fotos: prev.fotos
        .filter((_, idx) => idx !== index)
        .map((f, idx) => ({ ...f, ordem: idx })),
    }));
  };

  const handleMovePhoto = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= form.fotos.length) return;
    setForm((prev) => {
      const next = [...prev.fotos];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return {
        ...prev,
        fotos: next.map((f, idx) => ({ ...f, ordem: idx })),
      };
    });
  };

  const handleSetCoverPhoto = (index: number) => {
    if (index === 0 || index >= form.fotos.length) return;
    setForm((prev) => {
      const next = [...prev.fotos];
      const [chosen] = next.splice(index, 1);
      next.unshift(chosen);
      return {
        ...prev,
        fotos: next.map((f, idx) => ({ ...f, ordem: idx })),
      };
    });
  };

  const handleSave = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (uploadingCount > 0) return;

    if (form.fotos.length === 0) {
      const msg = 'Envie pelo menos 1 foto do equipamento antes de publicar.';
      setFormErrors({ fotos: 'Envie pelo menos 1 foto do equipamento (máximo 6 fotos).' });
      setModalError(msg);
      showToast({
        variant: 'error',
        title: 'Foto obrigatória',
        description: msg,
      });
      modalContentRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setSaving(true);
    setFormErrors({});
    setModalError('');
    setGlobalError('');
    try {
      const isEdit = Boolean(form.id);
      const endpoint = isEdit ? `/api/admin/seminovos/${form.id}` : '/api/admin/seminovos';
      const method = isEdit ? 'PUT' : 'POST';

      const res = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          titulo: form.titulo,
          categoria: form.categoria,
          marca: form.marca,
          modelo: form.modelo,
          anoFabricacao: Number(form.anoFabricacao),
          horimetroKm: formatSeminovoNumber(form.horimetroKm),
          localidade: form.localidade,
          preco: formatSeminovoPreco(form.preco),
          condicao: form.condicao,
          resumo: form.resumo,
          descricao: form.descricao,
          especificacoes: form.especificacoes || null,
          fotos: form.fotos.map((f, idx) => ({ ...f, ordem: idx })),
          status: form.status,
          destaque: form.destaque,
        }),
      });

      if (res.status === 401) {
        window.location.reload();
        return;
      }

      const raw = await res.text();
      let json: {
        ok?: boolean;
        message?: string;
        fieldErrors?: Record<string, string>;
      } = {};
      try {
        json = JSON.parse(raw) as typeof json;
      } catch {
        const msg = raw || `Resposta inesperada do servidor (HTTP ${res.status}).`;
        setModalError(msg);
        showToast({
          variant: 'error',
          title: 'Não foi possível publicar',
          description: msg,
        });
        return;
      }

      if (!res.ok || !json.ok) {
        if (json.fieldErrors) setFormErrors(json.fieldErrors);
        const firstFieldMsg = json.fieldErrors ? Object.values(json.fieldErrors)[0] : '';
        const baseMsg = json.message || 'Não foi possível salvar o equipamento seminovo.';
        const combinedMsg =
          firstFieldMsg && !baseMsg.includes(firstFieldMsg)
            ? `${baseMsg} ${firstFieldMsg}`
            : baseMsg;
        setModalError(combinedMsg);
        showToast({
          variant: 'error',
          title: 'Não foi possível publicar',
          description: combinedMsg,
          durationMs: 7000,
        });
        return;
      }

      setShowForm(false);
      notifySuccess(
        isEdit ? 'Equipamento seminovo atualizado!' : 'Equipamento seminovo cadastrado com sucesso!'
      );
      await loadData();
    } catch {
      const msg = 'Erro de conexão ao salvar o equipamento seminovo.';
      setModalError(msg);
      showToast({
        variant: 'error',
        title: 'Erro de conexão',
        description: `${msg} Tente novamente.`,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleQuickStatus = async (item: Seminovo, status: SeminovoStatus) => {
    const res = await fetch(`/api/admin/seminovos/${item.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    if (res.status === 401) {
      window.location.reload();
      return;
    }
    if (res.ok) {
      setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, status } : it)));
      notifySuccess(`Status atualizado para "${SEMINOVO_STATUS_LABELS[status]}".`);
    }
  };

  const handleDelete = async (item: Seminovo) => {
    const ok = window.confirm(
      `Deseja realmente excluir "${item.titulo}"? As ${item.fotos.length} fotos associadas também serão removidas.`
    );
    if (!ok) return;
    const res = await fetch(`/api/admin/seminovos/${item.id}`, { method: 'DELETE' });
    if (res.status === 401) {
      window.location.reload();
      return;
    }
    if (res.ok) {
      setItems((prev) => prev.filter((it) => it.id !== item.id));
      notifySuccess('Equipamento seminovo excluído.');
    }
  };

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (filterStatus && item.status !== filterStatus) return false;
      if (!q) return true;
      return (
        item.titulo.toLowerCase().includes(q) ||
        item.marca.toLowerCase().includes(q) ||
        item.modelo.toLowerCase().includes(q) ||
        item.categoria.toLowerCase().includes(q) ||
        item.localidade.toLowerCase().includes(q)
      );
    });
  }, [items, searchQuery, filterStatus]);

  const metrics = useMemo(() => {
    return {
      disponiveis: items.filter((i) => i.status === 'disponivel').length,
      reservados: items.filter((i) => i.status === 'reservado').length,
      vendidos: items.filter((i) => i.status === 'vendido').length,
      total: items.length,
    };
  }, [items]);

  return (
    <div className="space-y-6">
      {/* Barra superior do painel */}
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-border-subtle bg-white p-5 shadow-xs sm:flex-row sm:items-center">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-ccg-green-800">
            Painel Administrativo • Logado como {adminUser} (
            {role === 'admin' ? 'Administrador' : 'Comercial'})
          </p>
          <h2 className="font-display text-2xl font-extrabold text-ink-primary">
            Gestor de Seminovos à Venda
          </h2>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {role === 'admin' && (
              <a
                href="/admin/vagas"
                className="inline-flex min-h-[34px] items-center rounded-lg border border-border-subtle bg-surface-canvas px-3 text-xs font-semibold text-ink-secondary hover:bg-ccg-green-50 hover:text-ccg-green-900"
              >
                Vagas e Currículos
              </a>
            )}
            <a
              href="/admin/seminovos"
              aria-current="page"
              className="inline-flex min-h-[34px] items-center rounded-lg bg-ccg-green-800 px-3 text-xs font-bold text-white"
            >
              Gestor de Seminovos
            </a>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <a
            href="/equipamentos/seminovos"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[42px] items-center rounded-xl border border-border-subtle bg-surface-canvas px-4 text-sm font-semibold text-ink-primary hover:bg-surface-muted"
          >
            Ver página Seminovos ↗
          </a>
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex min-h-[42px] cursor-pointer items-center rounded-xl border border-border-subtle bg-white px-4 text-sm font-semibold text-ink-primary hover:bg-surface-muted"
          >
            Atualizar
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex min-h-[42px] cursor-pointer items-center rounded-xl border border-red-200 bg-red-50 px-4 text-sm font-semibold text-red-800 hover:bg-red-100"
          >
            Sair
          </button>
        </div>
      </div>

      {/* Avisos de ambiente */}
      {envStatus?.localFallback && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs leading-relaxed text-amber-950">
          Ambiente de desenvolvimento local ativo (dados em <code>.local-data/seminovos.json</code>{' '}
          e fotos em <code>.local-data/seminovos/</code>).
        </div>
      )}

      {/* Status da notificação no menu superior */}
      <div className="flex flex-col justify-between gap-3 rounded-2xl border border-border-subtle bg-white p-4 shadow-xs sm:flex-row sm:items-center">
        <div className="flex items-center gap-3">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-extrabold ${
              metrics.disponiveis > 0
                ? 'bg-ccg-yellow-400 text-ink-primary'
                : 'bg-surface-muted text-ink-muted'
            }`}
          >
            {metrics.disponiveis > 0
              ? `Badge ativo no menu: ${metrics.disponiveis} à venda`
              : 'Badge oculto no menu superior'}
          </span>
          <p className="text-xs text-ink-secondary">
            {metrics.disponiveis > 0
              ? 'O menu superior "Equipamentos" exibe automaticamente o selo de notificação para visitantes.'
              : 'Cadastre ou marque um equipamento como "Disponível" para ativar o selo no menu "Equipamentos".'}
          </p>
        </div>
      </div>

      {globalError && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-800 ring-1 ring-red-600/30"
        >
          {globalError}
        </div>
      )}

      {/* Métricas */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-border-subtle bg-white p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Disponíveis à venda
          </p>
          <p className="mt-1 font-display text-3xl font-extrabold text-ccg-green-800">
            {metrics.disponiveis}
          </p>
        </div>
        <div className="rounded-2xl border border-border-subtle bg-white p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Total cadastrados
          </p>
          <p className="mt-1 font-display text-3xl font-extrabold text-ink-primary">
            {metrics.total}
          </p>
        </div>
        <div className="rounded-2xl border border-border-subtle bg-white p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Reservados
          </p>
          <p className="mt-1 font-display text-3xl font-extrabold text-ccg-yellow-600">
            {metrics.reservados}
          </p>
        </div>
        <div className="rounded-2xl border border-border-subtle bg-white p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Vendidos
          </p>
          <p className="mt-1 font-display text-3xl font-extrabold text-ink-secondary">
            {metrics.vendidos}
          </p>
        </div>
      </div>

      {/* Barra de filtros + botão cadastrar */}
      <div className="flex flex-col justify-between gap-3 rounded-2xl border border-border-subtle bg-white p-4 sm:flex-row sm:items-center">
        <div className="flex flex-1 flex-col gap-3 sm:flex-row">
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar por título, marca, modelo ou cidade..."
            className="min-h-[42px] flex-1 rounded-lg border border-border-subtle bg-surface-canvas px-3.5 text-sm text-ink-primary focus:border-ccg-green-700 focus:bg-white focus:outline-none"
          />
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="min-h-[42px] rounded-lg border border-border-subtle bg-surface-canvas px-3 text-sm text-ink-primary sm:w-48"
          >
            <option value="">Todos os status</option>
            {SEMINOVO_STATUS_OPTIONS.map((st) => (
              <option key={st} value={st}>
                {SEMINOVO_STATUS_LABELS[st]}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={openNewForm}
          className="min-h-[44px] shrink-0 cursor-pointer rounded-xl bg-ccg-yellow-400 px-5 text-sm font-extrabold text-ink-primary shadow-xs hover:bg-ccg-yellow-500"
        >
          + Cadastrar seminovo
        </button>
      </div>

      {/* Lista de equipamentos */}
      <div className="space-y-4">
        {loadingData && items.length === 0 ? (
          <div className="rounded-2xl border border-border-subtle bg-white p-8 text-center text-sm text-ink-secondary">
            Carregando equipamentos seminovos...
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border-subtle bg-white p-10 text-center">
            <p className="font-display text-lg font-bold text-ink-primary">
              {items.length === 0
                ? 'Nenhum equipamento seminovo cadastrado ainda'
                : 'Nenhum equipamento encontrado para o filtro aplicado'}
            </p>
            <p className="mt-1 text-sm text-ink-secondary">
              {items.length === 0
                ? 'Clique em "Cadastrar seminovo", adicione até 6 fotos e publique na subseção Seminovos.'
                : 'Limpe os filtros para visualizar todos os itens cadastrados.'}
            </p>
            {items.length === 0 && (
              <button
                type="button"
                onClick={openNewForm}
                className="mt-4 min-h-[44px] cursor-pointer rounded-xl bg-ccg-green-800 px-6 text-sm font-bold text-white hover:bg-ccg-green-900"
              >
                + Cadastrar primeiro seminovo
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4">
            {filteredItems.map((item) => {
              const cover = item.fotos[0];
              return (
                <div
                  key={item.id}
                  className="relative flex flex-col justify-between gap-4 rounded-2xl border border-border-subtle bg-white p-5 shadow-xs has-[[aria-expanded=true]]:z-30 lg:flex-row lg:items-center"
                >
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                    <div className="h-24 w-32 shrink-0 overflow-hidden rounded-xl border border-border-subtle bg-surface-canvas">
                      {cover ? (
                        <img
                          src={buildSeminovoPhotoSrc(cover.pathname)}
                          alt={item.titulo}
                          className="h-full w-full object-cover"
                          loading="lazy"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-xs text-ink-muted">
                          Sem foto
                        </div>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            item.status === 'disponivel'
                              ? 'bg-ccg-green-100 text-ccg-green-900'
                              : item.status === 'reservado'
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-surface-muted text-ink-muted'
                          }`}
                        >
                          {SEMINOVO_STATUS_LABELS[item.status]}
                        </span>
                        {item.destaque && (
                          <span className="rounded-full bg-ccg-yellow-400 px-2.5 py-0.5 text-xs font-extrabold text-ink-primary">
                            Destaque
                          </span>
                        )}
                        <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold text-ink-secondary">
                          {item.fotos.length}/{MAX_SEMINOVO_FOTOS} fotos
                        </span>
                        <span className="text-xs font-semibold text-ink-muted">
                          {item.categoria}
                        </span>
                      </div>

                      <h3 className="font-display text-xl font-extrabold text-ink-primary">
                        {item.titulo}
                      </h3>

                      <p className="text-xs text-ink-secondary">
                        {item.marca} {item.modelo} • Ano {item.anoFabricacao}
                        {formatSeminovoNumber(item.horimetroKm)
                          ? ` • ${formatSeminovoNumber(item.horimetroKm)}`
                          : ''}{' '}
                        • 📍 {item.localidade} •{' '}
                        <strong className="text-ccg-green-900">
                          {formatSeminovoPreco(item.preco) || 'Valor sob consulta'}
                        </strong>
                      </p>
                      <p className="text-[11px] text-ink-muted">
                        Atualizado em {formatDateBr(item.updatedAt)}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <ShareBadge
                      {...buildSeminovoShareData(item)}
                      variant="admin"
                      align="left"
                      disabled={item.status !== 'disponivel'}
                      disabledTitle="Altere o status para Disponível para compartilhar o link público"
                      ariaLabel={`Compartilhar ${item.titulo}`}
                      onCopied={() =>
                        notifySuccess(
                          `Link de "${item.titulo}" copiado para a área de transferência!`
                        )
                      }
                    />

                    <select
                      aria-label={`Alterar status de ${item.titulo}`}
                      value={item.status}
                      onChange={(e) =>
                        void handleQuickStatus(item, e.target.value as SeminovoStatus)
                      }
                      className="min-h-[40px] rounded-lg border border-border-subtle bg-surface-canvas px-2.5 text-xs font-semibold text-ink-primary"
                    >
                      {SEMINOVO_STATUS_OPTIONS.map((st) => (
                        <option key={st} value={st}>
                          {SEMINOVO_STATUS_LABELS[st]}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={() => openEditForm(item)}
                      className="min-h-[40px] cursor-pointer rounded-lg border border-border-subtle px-3.5 text-xs font-semibold text-ink-primary hover:bg-surface-muted"
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(item)}
                      className="min-h-[40px] cursor-pointer rounded-lg border border-red-200 px-3.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                    >
                      Excluir
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* MODAL DE CADASTRO / EDIÇÃO */}
      {showForm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="seminovo-form-title"
        >
          <div
            ref={modalContentRef}
            className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl sm:p-8"
          >
            <div className="flex items-center justify-between border-b border-border-subtle pb-4">
              <h3
                id="seminovo-form-title"
                className="font-display text-2xl font-extrabold text-ink-primary"
              >
                {form.id ? 'Editar Equipamento Seminovo' : 'Cadastrar Seminovo à Venda'}
              </h3>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                aria-label="Fechar formulário"
                className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg border border-border-subtle text-ink-secondary hover:bg-surface-muted"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSave} className="mt-5 space-y-5">
              {/* Gerenciador das 6 fotos */}
              <div className="rounded-2xl border border-border-subtle bg-surface-canvas p-4 sm:p-5">
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  <div>
                    <p className="text-sm font-extrabold text-ink-primary">
                      Fotos do equipamento ({form.fotos.length}/{MAX_SEMINOVO_FOTOS}) *
                    </p>
                    <p className="text-xs text-ink-secondary">
                      Envie até 6 fotos (JPG, PNG ou WEBP, máx. 12 MB cada). A primeira foto será a
                      capa.
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.jfif,.png,.webp"
                      multiple
                      disabled={
                        uploadingCount > 0 || form.fotos.length >= MAX_SEMINOVO_FOTOS
                      }
                      onChange={(e) => void handleFilesSelected(e.target.files)}
                      className="hidden"
                      id="seminovo-fotos-input"
                    />
                    <label
                      htmlFor="seminovo-fotos-input"
                      className={`inline-flex min-h-[40px] items-center rounded-xl px-4 text-xs font-extrabold transition-colors ${
                        uploadingCount > 0 || form.fotos.length >= MAX_SEMINOVO_FOTOS
                          ? 'cursor-not-allowed bg-surface-muted text-ink-muted'
                          : 'cursor-pointer bg-ccg-green-800 text-white hover:bg-ccg-green-900'
                      }`}
                    >
                      {uploadingCount > 0
                        ? `Enviando (${uploadingCount})...`
                        : `+ Adicionar fotos`}
                    </label>
                  </div>
                </div>

                {uploadMode === 'unconfigured' && (
                  <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-medium text-amber-950">
                    O armazenamento de imagens (Vercel Blob) não está configurado neste ambiente de
                    produção. Defina <code>BLOB_READ_WRITE_TOKEN</code> ou conecte uma Blob Store
                    na Vercel para publicar fotos.
                  </div>
                )}

                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {Array.from({ length: MAX_SEMINOVO_FOTOS }).map((_, slotIdx) => {
                    const foto = form.fotos[slotIdx];
                    if (!foto) {
                      return (
                        <button
                          key={`empty-${slotIdx}`}
                          type="button"
                          disabled={uploadingCount > 0}
                          onClick={() => fileInputRef.current?.click()}
                          className="flex aspect-[4/3] cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-border-subtle bg-white p-3 text-center text-xs font-semibold text-ink-muted transition-colors hover:border-ccg-green-700 hover:text-ccg-green-900 disabled:cursor-wait"
                        >
                          <span className="text-lg leading-none">+</span>
                          <span className="mt-1">
                            {slotIdx === 0 ? 'Foto 1 (Capa)' : `Foto ${slotIdx + 1}`}
                          </span>
                        </button>
                      );
                    }

                    return (
                      <div
                        key={foto.id || foto.pathname}
                        className="group relative flex flex-col overflow-hidden rounded-xl border border-border-subtle bg-white"
                      >
                        <div className="relative aspect-[4/3] bg-surface-muted">
                          <img
                            src={buildSeminovoPhotoSrc(foto.pathname)}
                            alt={foto.nome}
                            className="h-full w-full object-cover"
                          />
                          <span
                            className={`absolute left-2 top-2 rounded-md px-2 py-0.5 text-[10px] font-extrabold ${
                              slotIdx === 0
                                ? 'bg-ccg-yellow-400 text-ink-primary'
                                : 'bg-black/70 text-white'
                            }`}
                          >
                            {slotIdx === 0 ? 'Capa' : `Foto ${slotIdx + 1}`}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemovePhoto(slotIdx)}
                            aria-label={`Remover foto ${slotIdx + 1}`}
                            className="absolute right-2 top-2 inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-red-600 text-xs font-bold text-white shadow-xs hover:bg-red-700"
                          >
                            ✕
                          </button>
                        </div>

                        <div className="flex items-center justify-between gap-1 border-t border-border-subtle px-2 py-1.5 text-[11px]">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={slotIdx === 0}
                              onClick={() => handleMovePhoto(slotIdx, -1)}
                              title="Mover para esquerda"
                              className="cursor-pointer rounded border border-border-subtle px-1.5 py-0.5 font-bold text-ink-secondary hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              ←
                            </button>
                            <button
                              type="button"
                              disabled={slotIdx === form.fotos.length - 1}
                              onClick={() => handleMovePhoto(slotIdx, 1)}
                              title="Mover para direita"
                              className="cursor-pointer rounded border border-border-subtle px-1.5 py-0.5 font-bold text-ink-secondary hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              →
                            </button>
                          </div>
                          {slotIdx > 0 && (
                            <button
                              type="button"
                              onClick={() => handleSetCoverPhoto(slotIdx)}
                              className="cursor-pointer font-bold text-ccg-green-800 hover:underline"
                            >
                              Tornar capa
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {formErrors.fotos && (
                  <p className="mt-2 text-xs font-semibold text-red-700" role="alert">
                    {formErrors.fotos}
                  </p>
                )}
              </div>

              {/* Campos do equipamento */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-sm font-semibold text-ink-primary">
                    Título do anúncio *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.titulo}
                    onChange={(e) => setForm({ ...form, titulo: e.target.value })}
                    placeholder="Ex.: Escavadeira Hidráulica Hyundai R220LC-9S"
                    className="min-h-[44px] w-full rounded-lg border border-border-subtle bg-surface-canvas px-3.5 text-sm text-ink-primary"
                  />
                  {formErrors.titulo && (
                    <p className="mt-1 text-xs text-red-700">{formErrors.titulo}</p>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-sm font-semibold text-ink-primary">
                    Categoria *
                  </label>
                  <select
                    value={form.categoria}
                    onChange={(e) => setForm({ ...form, categoria: e.target.value })}
                    className="min-h-[44px] w-full rounded-lg border border-border-subtle bg-surface-canvas px-3 text-sm text-ink-primary"
                  >
                    {SEMINOVO_CATEGORIAS.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                  {formErrors.categoria && (
                    <p className="mt-1 text-xs text-red-700">{formErrors.categoria}</p>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-sm font-semibold text-ink-primary">
                    Marca / Fabricante *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.marca}
                    onChange={(e) => setForm({ ...form, marca: e.target.value })}
                    placeholder="Ex.: Hyundai, Caterpillar, Volvo, Mercedes-Benz"
                    className="min-h-[44px] w-full rounded-lg border border-border-subtle bg-surface-canvas px-3.5 text-sm text-ink-primary"
                  />
                  {formErrors.marca && (
                    <p className="mt-1 text-xs text-red-700">{formErrors.marca}</p>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-sm font-semibold text-ink-primary">
                    Modelo *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.modelo}
                    onChange={(e) => setForm({ ...form, modelo: e.target.value })}
                    placeholder="Ex.: R220LC-9S"
                    className="min-h-[44px] w-full rounded-lg border border-border-subtle bg-surface-canvas px-3.5 text-sm text-ink-primary"
                  />
                  {formErrors.modelo && (
                    <p className="mt-1 text-xs text-red-700">{formErrors.modelo}</p>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-sm font-semibold text-ink-primary">
                    Ano de fabricação *
                  </label>
                  <input
                    type="number"
                    min={1970}
                    max={2035}
                    required
                    value={form.anoFabricacao}
                    onChange={(e) =>
                      setForm({ ...form, anoFabricacao: e.target.value })
                    }
                    className="min-h-[44px] w-full rounded-lg border border-border-subtle bg-surface-canvas px-3.5 text-sm text-ink-primary"
                  />
                  {formErrors.anoFabricacao && (
                    <p className="mt-1 text-xs text-red-700">{formErrors.anoFabricacao}</p>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-sm font-semibold text-ink-primary">
                    Horímetro / Quilometragem{' '}
                    <span className="font-normal text-ink-muted">(opcional)</span>
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={form.horimetroKm}
                    onChange={(e) =>
                      setForm({ ...form, horimetroKm: formatPtBrTypingInput(e.target.value) })
                    }
                    onBlur={() =>
                      setForm((prev) => ({
                        ...prev,
                        horimetroKm: formatSeminovoNumber(prev.horimetroKm) || '',
                      }))
                    }
                    placeholder="00.000,00"
                    className="min-h-[44px] w-full rounded-lg border border-border-subtle bg-surface-canvas px-3.5 text-sm text-ink-primary"
                  />
                  {formErrors.horimetroKm && (
                    <p className="mt-1 text-xs text-red-700">{formErrors.horimetroKm}</p>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-sm font-semibold text-ink-primary">
                    Localização (Pátio / Cidade) *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.localidade}
                    onChange={(e) => setForm({ ...form, localidade: e.target.value })}
                    placeholder="Ex.: São Luís - MA (Pátio Pedrinhas)"
                    className="min-h-[44px] w-full rounded-lg border border-border-subtle bg-surface-canvas px-3.5 text-sm text-ink-primary"
                  />
                  {formErrors.localidade && (
                    <p className="mt-1 text-xs text-red-700">{formErrors.localidade}</p>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-sm font-semibold text-ink-primary">
                    Valor de venda{' '}
                    <span className="font-normal text-ink-muted">(vazio = Sob consulta)</span>
                  </label>
                  <div className="flex min-h-[44px] items-center overflow-hidden rounded-lg border border-border-subtle bg-surface-canvas focus-within:border-ccg-green-700 focus-within:bg-white">
                    <span className="inline-flex h-full min-h-[44px] items-center border-r border-border-subtle bg-surface-muted px-3 text-sm font-bold text-ink-secondary">
                      R$
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={form.preco}
                      onChange={(e) =>
                        setForm({ ...form, preco: formatPtBrTypingInput(e.target.value) })
                      }
                      onBlur={() =>
                        setForm((prev) => ({
                          ...prev,
                          preco: formatSeminovoNumber(prev.preco) || '',
                        }))
                      }
                      placeholder="0,00"
                      className="min-h-[44px] w-full bg-transparent px-3 text-sm text-ink-primary focus:outline-none"
                    />
                  </div>
                  {formErrors.preco && (
                    <p className="mt-1 text-xs text-red-700">{formErrors.preco}</p>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-sm font-semibold text-ink-primary">
                    Estado de conservação *
                  </label>
                  <select
                    value={form.condicao}
                    onChange={(e) =>
                      setForm({ ...form, condicao: e.target.value as SeminovoCondicao })
                    }
                    className="min-h-[44px] w-full rounded-lg border border-border-subtle bg-surface-canvas px-3 text-sm text-ink-primary"
                  >
                    {SEMINOVO_CONDICAO_OPTIONS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-sm font-semibold text-ink-primary">
                    Status do anúncio *
                  </label>
                  <select
                    value={form.status}
                    onChange={(e) =>
                      setForm({ ...form, status: e.target.value as SeminovoStatus })
                    }
                    className="min-h-[44px] w-full rounded-lg border border-border-subtle bg-surface-canvas px-3 text-sm text-ink-primary"
                  >
                    {SEMINOVO_STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {SEMINOVO_STATUS_LABELS[st]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="mb-1 block text-sm font-semibold text-ink-primary">
                    Resumo curto (exibido no card) *
                  </label>
                  <textarea
                    rows={2}
                    required
                    value={form.resumo}
                    onChange={(e) => setForm({ ...form, resumo: e.target.value })}
                    placeholder="Ex.: Único dono, manutenção preventiva em dia na oficina CCG, pronto para trabalho imediato."
                    className="w-full rounded-lg border border-border-subtle bg-surface-canvas p-3 text-sm text-ink-primary"
                  />
                  {formErrors.resumo && (
                    <p className="mt-1 text-xs text-red-700">{formErrors.resumo}</p>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label className="mb-1 block text-sm font-semibold text-ink-primary">
                    Descrição detalhada e histórico *
                  </label>
                  <textarea
                    rows={4}
                    required
                    value={form.descricao}
                    onChange={(e) => setForm({ ...form, descricao: e.target.value })}
                    placeholder="Descreva histórico de revisões, procedência, condições de pneus/material rodante, documentação e disponibilidade para vistoria."
                    className="w-full rounded-lg border border-border-subtle bg-surface-canvas p-3 text-sm text-ink-primary"
                  />
                  {formErrors.descricao && (
                    <p className="mt-1 text-xs text-red-700">{formErrors.descricao}</p>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label className="mb-1 block text-sm font-semibold text-ink-primary">
                    Especificações técnicas e itens inclusos{' '}
                    <span className="font-normal text-ink-muted">(opcional, um item por linha)</span>
                  </label>
                  <textarea
                    rows={3}
                    value={form.especificacoes}
                    onChange={(e) => setForm({ ...form, especificacoes: e.target.value })}
                    placeholder={'Peso operacional: 22.100 kg\nCaçamba: 1,20 m³\nAr-condicionado funcionando\nNota fiscal de origem'}
                    className="w-full rounded-lg border border-border-subtle bg-surface-canvas p-3 text-sm text-ink-primary"
                  />
                  {formErrors.especificacoes && (
                    <p className="mt-1 text-xs text-red-700">{formErrors.especificacoes}</p>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-ink-primary">
                    <input
                      type="checkbox"
                      checked={form.destaque}
                      onChange={(e) => setForm({ ...form, destaque: e.target.checked })}
                      className="h-4 w-4 rounded border-border-subtle text-ccg-green-800"
                    />
                    Destacar este equipamento no topo da lista de seminovos
                  </label>
                </div>
              </div>

              {(modalError || Object.keys(formErrors).length > 0) && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900"
                >
                  <p className="font-bold">
                    {modalError || 'Revise os campos obrigatórios antes de publicar:'}
                  </p>
                  {Object.keys(formErrors).length > 0 && (
                    <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-xs">
                      {Object.entries(formErrors).map(([field, msg]) => (
                        <li key={field}>{msg}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-3 border-t border-border-subtle pt-4">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="min-h-[44px] cursor-pointer rounded-xl border border-border-subtle px-5 text-sm font-semibold text-ink-primary hover:bg-surface-muted"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving || uploadingCount > 0}
                  className="min-h-[44px] cursor-pointer rounded-xl bg-ccg-green-800 px-6 text-sm font-bold text-white hover:bg-ccg-green-900 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {saving
                    ? 'Salvando...'
                    : uploadingCount > 0
                      ? 'Aguarde o upload das fotos...'
                      : form.id
                        ? 'Salvar alterações'
                        : 'Publicar equipamento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
