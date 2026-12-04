import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { getEnv } from './security';

export const ADMIN_COOKIE_NAME = 'ccg_admin_session';
const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 horas
let _warnedMissingSessionSecret = false;

export type AdminRole = 'admin' | 'comercial';
export type AdminPermission = 'vagas' | 'seminovos';

export interface AdminAccountConfig {
  user: string;
  password: string;
  role: AdminRole;
  isConfigured: boolean;
}

export function isProdEnvironment(): boolean {
  return Boolean(import.meta.env.PROD || process.env.NODE_ENV === 'production');
}

export function hasPermission(role: AdminRole, permission: AdminPermission): boolean {
  if (role === 'admin') return true;
  if (role === 'comercial') return permission === 'seminovos';
  return false;
}

export function getAdminConfig() {
  const user = (getEnv('ADMIN_USER') || 'admin').trim();
  const configuredPassword = getEnv('ADMIN_PASSWORD')?.trim();
  const isDevFallbackPassword = !configuredPassword && !isProdEnvironment();
  const password = configuredPassword || (isDevFallbackPassword ? 'ccg-admin-dev' : '');

  const comercialUser = (getEnv('COMERCIAL_USER') || 'comercial').trim();
  const configuredComercialPassword = getEnv('COMERCIAL_PASSWORD')?.trim();
  const comercialPassword = configuredComercialPassword || 'Ccg@2026';

  const accounts: AdminAccountConfig[] = [
    {
      user,
      password,
      role: 'admin',
      isConfigured: Boolean(password),
    },
    {
      user: comercialUser,
      password: comercialPassword,
      role: 'comercial',
      isConfigured: Boolean(comercialUser && comercialPassword),
    },
  ];

  const configuredSecret = getEnv('ADMIN_SESSION_SECRET')?.trim();

  if (isProdEnvironment() && !configuredSecret && !_warnedMissingSessionSecret) {
    _warnedMissingSessionSecret = true;
    console.warn(
      '[adminAuth] ADMIN_SESSION_SECRET não definido em produção; defina uma chave aleatória independente.'
    );
  }

  const fallbackSeed = password || comercialPassword;
  const secret =
    configuredSecret ||
    (fallbackSeed
      ? createHmac('sha256', 'ccg-vagas-session-salt').update(fallbackSeed).digest('hex')
      : '');

  return {
    user,
    password,
    secret,
    isConfigured: accounts.some((a) => a.isConfigured),
    isDevFallbackPassword,
    accounts,
  };
}

function safeEqual(a: string, b: string): boolean {
  const digestA = createHash('sha256').update(a).digest();
  const digestB = createHash('sha256').update(b).digest();
  return timingSafeEqual(digestA, digestB);
}

export function verifyAdminCredentials(
  user: string,
  password: string
): { ok: true; user: string; role: AdminRole } | { ok: false; reason: string } {
  const cfg = getAdminConfig();
  if (!cfg.isConfigured) {
    return {
      ok: false,
      reason: 'Autenticação administrativa indisponível neste ambiente.',
    };
  }

  const trimmedUser = user.trim();
  for (const acc of cfg.accounts) {
    if (!acc.isConfigured) continue;
    const validUser = safeEqual(trimmedUser, acc.user);
    const validPass = safeEqual(password, acc.password);
    if (validUser && validPass) {
      return { ok: true, user: acc.user, role: acc.role };
    }
  }

  return { ok: false, reason: 'Usuário ou senha inválidos.' };
}

interface SessionPayload {
  sub: string;
  role?: AdminRole;
  exp: number;
  jti: string;
}

function signPayload(payloadB64: string, secret: string): string {
  return createHmac('sha256', secret).update(payloadB64).digest('base64url');
}

export function createSessionToken(username: string, role: AdminRole = 'admin'): string {
  const cfg = getAdminConfig();
  if (!cfg.secret) {
    throw new Error('Configuração de sessão administrativa ausente.');
  }
  const payload: SessionPayload = {
    sub: username,
    role,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
    jti: randomUUID(),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(payloadB64, cfg.secret);
  return `${payloadB64}.${sig}`;
}

export function verifySessionToken(
  token: string | undefined
): { sub: string; role: AdminRole; exp: number; jti: string } | null {
  if (!token) return null;
  const cfg = getAdminConfig();
  if (!cfg.secret || !cfg.isConfigured) return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expectedSig = signPayload(payloadB64, cfg.secret);
  if (!safeEqual(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as SessionPayload;
    if (!parsed.sub || typeof parsed.exp !== 'number' || typeof parsed.jti !== 'string') {
      return null;
    }
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;

    const matchedAccount = cfg.accounts.find(
      (acc) => acc.isConfigured && safeEqual(parsed.sub, acc.user)
    );
    if (!matchedAccount) return null;

    // Tokens legados sem `role` só são aceitos para a conta admin principal
    const tokenRole: AdminRole | undefined = parsed.role;
    if (tokenRole !== undefined && tokenRole !== matchedAccount.role) {
      return null;
    }
    if (tokenRole === undefined && matchedAccount.role !== 'admin') {
      return null;
    }

    return {
      sub: matchedAccount.user,
      role: matchedAccount.role,
      exp: parsed.exp,
      jti: parsed.jti,
    };
  } catch {
    return null;
  }
}

export function parseCookieHeader(cookieHeader: string | null): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

export function getAdminSession(request: Request): { user: string; role: AdminRole } | null {
  const cookies = parseCookieHeader(request.headers.get('cookie'));
  const token = cookies[ADMIN_COOKIE_NAME];
  const payload = verifySessionToken(token);
  if (!payload) return null;
  return { user: payload.sub, role: payload.role };
}

export function createSessionCookieHeader(
  username: string,
  role: AdminRole,
  request: Request
): string {
  const token = createSessionToken(username, role);
  const url = new URL(request.url);
  const isSecure = url.protocol === 'https:' || isProdEnvironment();
  const attrs = [
    `${ADMIN_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (isSecure) attrs.push('Secure');
  return attrs.join('; ');
}

export function clearSessionCookieHeader(request: Request): string {
  const url = new URL(request.url);
  const isSecure = url.protocol === 'https:' || isProdEnvironment();
  const attrs = [
    `${ADMIN_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isSecure) attrs.push('Secure');
  return attrs.join('; ');
}

export function requireAdmin(
  request: Request,
  requiredPermission: AdminPermission = 'vagas'
): { user: string; role: AdminRole } | Response {
  const session = getAdminSession(request);
  if (!session) {
    return new Response(
      JSON.stringify({ ok: false, message: 'Sessão expirada ou não autenticada.' }),
      {
        status: 401,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'private, no-store',
        },
      }
    );
  }

  if (!hasPermission(session.role, requiredPermission)) {
    return new Response(
      JSON.stringify({
        ok: false,
        message: 'Acesso negado. Seu usuário não possui permissão para este módulo.',
      }),
      {
        status: 403,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'private, no-store',
        },
      }
    );
  }

  return session;
}
