import { useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Loader2, MailCheck, KeyRound, AlertCircle, CheckCircle2 } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { authErrorKind, parseAuthLink } from '@/lib/auth-email-link';
import { ResendConfirmation } from '@/components/auth/ResendConfirmation';

/**
 * Destino dos links dos e-mails de conta. O token só é usado quando a pessoa carrega no
 * botão: os filtros de segurança de e-mail que abrem o link sozinhos já não o gastam.
 */
export default function AuthConfirm() {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const link = useMemo(() => parseAuthLink(location.search), [location.search]);
  const [state, setState] = useState<'idle' | 'working' | 'done' | 'failed'>('idle');

  const confirm = async () => {
    if (!link) return;
    setState('working');
    const { error } = await supabase.auth.verifyOtp({ token_hash: link.tokenHash, type: link.type });
    if (error) {
      console.warn('[auth-confirm] verifyOtp falhou', authErrorKind(error));
      setState('failed');
      return;
    }
    if (link.type === 'recovery') {
      navigate('/reset-password', { replace: true });
      return;
    }
    setState('done');
    // Com a sessão criada, o painel trata do resto (incluindo acabar o registo da empresa).
    setTimeout(() => window.location.assign('/dashboard'), 1200);
  };

  const isRecovery = link?.type === 'recovery';
  const failed = !link || state === 'failed';

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 p-4">
      <Card className="max-w-md w-full bg-slate-900/50 border-slate-800">
        <CardHeader className="text-center">
          <div className={`mx-auto mb-4 w-12 h-12 rounded-full flex items-center justify-center ${failed ? 'bg-destructive/10' : state === 'done' ? 'bg-green-500/10' : 'bg-primary/10'}`}>
            {failed ? <AlertCircle className="h-6 w-6 text-destructive" />
              : state === 'done' ? <CheckCircle2 className="h-6 w-6 text-green-500" />
              : isRecovery ? <KeyRound className="h-6 w-6 text-primary" />
              : <MailCheck className="h-6 w-6 text-primary" />}
          </div>
          <CardTitle className="text-white">
            {failed
              ? t('Este link já não é válido')
              : state === 'done'
                ? t('Email confirmado')
                : isRecovery ? t('Redefinir a palavra-passe') : t('Confirmar o seu email')}
          </CardTitle>
          <CardDescription>
            {failed
              ? isRecovery
                ? t('O link expirou ou já foi usado. Peça um novo em "Esqueceu a palavra-passe?" no ecrã de entrada.')
                : t('O link expirou ou já foi usado. Peça abaixo um novo email de confirmação ou tente entrar: se o email já estiver confirmado, entra normalmente.')
              : state === 'done'
                ? t('Tudo certo. A abrir o SENVIA OS...')
                : isRecovery
                  ? t('Carregue no botão para continuar e escolher uma nova palavra-passe.')
                  : t('Carregue no botão para confirmar o seu email e terminar o registo.')}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!failed && state !== 'done' && (
            <Button className="w-full" onClick={confirm} disabled={state === 'working'}>
              {state === 'working' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {isRecovery ? t('Continuar') : t('Confirmar email')}
            </Button>
          )}
          {failed && !isRecovery && <ResendConfirmation askEmail intro={t('Se ainda não confirmou o email, indique-o abaixo e enviamos um novo link.')} />}
          {(failed || state === 'idle') && (
            <Button variant="ghost" className="w-full text-slate-300" onClick={() => navigate('/')}>
              {t('Voltar ao ecrã de entrada')}
            </Button>
          )}
          {state === 'done' && <Loader2 className="h-5 w-5 animate-spin mx-auto text-muted-foreground" />}
        </CardContent>
      </Card>
    </div>
  );
}
