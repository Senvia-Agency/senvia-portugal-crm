import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Loader2, MailCheck } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { authErrorKind, resendSecondsLeft } from '@/lib/auth-email-link';

const LAST_SENT_KEY = 'senvia_confirmation_resent_at';

/**
 * Reenvia o e-mail de confirmação do registo. A resposta é sempre neutra (não diz se a
 * conta existe) e há uma espera de 60 s entre pedidos, além do limite do próprio Supabase.
 */
export function ResendConfirmation({ initialEmail = '', askEmail = false, intro }: { initialEmail?: string; askEmail?: boolean; intro?: string }) {
  const { t } = useLanguage();
  const [email, setEmail] = useState(initialEmail);
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(() => resendSecondsLeft(Number(localStorage.getItem(LAST_SENT_KEY)) || null, Date.now()));

  useEffect(() => setEmail(initialEmail), [initialEmail]);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const timer = setInterval(() => {
      setSecondsLeft(resendSecondsLeft(Number(localStorage.getItem(LAST_SENT_KEY)) || null, Date.now()));
    }, 1000);
    return () => clearInterval(timer);
  }, [secondsLeft]);

  const resend = async () => {
    const target = email.toLowerCase().trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)) {
      setFeedback({ tone: 'error', text: t('Indique o email com que se registou.') });
      return;
    }
    setSending(true);
    setFeedback(null);
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: target,
      options: { emailRedirectTo: `${window.location.origin}/` },
    });
    setSending(false);
    if (error && authErrorKind(error) === 'rate_limited') {
      setFeedback({ tone: 'error', text: t('Já pedimos um email há pouco. Aguarde um minuto e tente de novo.') });
      return;
    }
    localStorage.setItem(LAST_SENT_KEY, String(Date.now()));
    setSecondsLeft(resendSecondsLeft(Date.now(), Date.now()));
    // Neutro de propósito: a mesma mensagem se a conta não existir ou já estiver confirmada.
    setFeedback({
      tone: 'ok',
      text: t('Se houver uma conta por confirmar com este email, enviámos um novo link. Veja também a pasta de spam. O link é válido durante 24 horas.'),
    });
  };

  return (
    <div className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4" role="status" aria-live="polite">
      <p className="text-sm text-slate-200">
        {intro ?? t('O seu email ainda não está confirmado. Abra o email "Confirma o teu registo" e carregue em Confirmar Email. Se não o encontrar ou o link tiver expirado, peça um novo.')}
      </p>
      {askEmail && (
        <div className="space-y-1.5">
          <Label htmlFor="resend-email" className="text-slate-200">{t('Email')}</Label>
          <Input
            id="resend-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="bg-slate-800/50 border-slate-700 text-white"
          />
        </div>
      )}
      <Button type="button" variant="secondary" className="w-full" onClick={resend} disabled={sending || secondsLeft > 0}>
        {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <MailCheck className="mr-2 h-4 w-4" />}
        {secondsLeft > 0
          ? t('Pode pedir outro email dentro de {{s}} s', { s: secondsLeft })
          : t('Reenviar email de confirmação')}
      </Button>
      {feedback && (
        <p className={`text-sm ${feedback.tone === 'ok' ? 'text-green-400' : 'text-destructive'}`}>{feedback.text}</p>
      )}
    </div>
  );
}
