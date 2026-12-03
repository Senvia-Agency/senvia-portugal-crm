// Links dos e-mails de conta (confirmação do registo e recuperação da palavra-passe).
//
// Os e-mails apontam para /auth/confirmar?token_hash=...&type=..., e o token só é gasto
// quando a pessoa carrega no botão dessa página (verifyOtp). Antes, o link de um clique
// ({{ .ConfirmationURL }}) gastava o token logo no primeiro GET: os filtros de segurança
// de e-mail das empresas abrem os links antes da pessoa, e ela recebia "link inválido ou
// expirado" (caso de 3/12/2026).

export type AuthLinkType = 'signup' | 'recovery';

/** Lê o token e o tipo do link; null se faltar algo ou o tipo não for um dos nossos. */
export function parseAuthLink(search: string): { tokenHash: string; type: AuthLinkType } | null {
  const params = new URLSearchParams(search);
  const tokenHash = (params.get('token_hash') ?? '').trim();
  const type = params.get('type');
  if (!tokenHash || tokenHash.length > 512 || !/^[A-Za-z0-9_-]+$/.test(tokenHash)) return null;
  if (type !== 'signup' && type !== 'recovery') return null;
  return { tokenHash, type };
}

export type AuthErrorKind = 'email_not_confirmed' | 'link_expired' | 'rate_limited' | 'other';

/** Classifica um erro do Supabase Auth (pelo código e, em versões antigas, pela mensagem). */
export function authErrorKind(error: { code?: string | null; message?: string | null; status?: number | null } | null | undefined): AuthErrorKind {
  if (!error) return 'other';
  const code = (error.code ?? '').toLowerCase();
  const message = (error.message ?? '').toLowerCase();
  if (code === 'email_not_confirmed' || message.includes('email not confirmed')) return 'email_not_confirmed';
  if (code === 'otp_expired' || code === 'flow_state_expired' || message.includes('expired') || message.includes('invalid or has expired')) return 'link_expired';
  if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit' || error.status === 429 || message.includes('rate limit') || message.includes('security purposes')) return 'rate_limited';
  return 'other';
}

/** Erro que o Supabase devolve no próprio endereço (#error_code=otp_expired&...), se houver. */
export function linkErrorFromUrl(hash: string, search: string): AuthErrorKind | null {
  for (const part of [hash.replace(/^#/, ''), search.replace(/^\?/, '')]) {
    const params = new URLSearchParams(part);
    const code = params.get('error_code');
    const description = params.get('error_description');
    if (code || description || params.get('error')) {
      const kind = authErrorKind({ code, message: description });
      return kind === 'other' ? 'link_expired' : kind;
    }
  }
  return null;
}

export const RESEND_COOLDOWN_SECONDS = 60;

/** Segundos que faltam até poder pedir outro e-mail (0 = pode pedir já). */
export function resendSecondsLeft(lastSentAt: number | null, now: number, cooldown = RESEND_COOLDOWN_SECONDS): number {
  if (!lastSentAt || !Number.isFinite(lastSentAt) || lastSentAt > now) return 0;
  return Math.max(0, Math.ceil(cooldown - (now - lastSentAt) / 1000));
}
