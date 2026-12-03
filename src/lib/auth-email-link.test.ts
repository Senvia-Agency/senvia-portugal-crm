import assert from 'node:assert/strict';
import test from 'node:test';
import { authErrorKind, linkErrorFromUrl, parseAuthLink, resendSecondsLeft } from './auth-email-link.ts';

test('o link do e-mail traz token e tipo; tipos desconhecidos ou tokens estranhos são recusados', () => {
  assert.deepEqual(parseAuthLink('?token_hash=pkce_abc123&type=signup'), { tokenHash: 'pkce_abc123', type: 'signup' });
  assert.deepEqual(parseAuthLink('?type=recovery&token_hash=abc-DEF_9'), { tokenHash: 'abc-DEF_9', type: 'recovery' });
  assert.equal(parseAuthLink('?token_hash=abc&type=email_change'), null);
  assert.equal(parseAuthLink('?token_hash=&type=signup'), null);
  assert.equal(parseAuthLink('?type=signup'), null);
  assert.equal(parseAuthLink('?token_hash=a%20b&type=signup'), null);
  assert.equal(parseAuthLink(`?token_hash=${'a'.repeat(600)}&type=signup`), null);
});

test('regressão 3/12: "Email not confirmed" é reconhecido para oferecer o reenvio', () => {
  assert.equal(authErrorKind({ code: 'email_not_confirmed', message: 'Email not confirmed' }), 'email_not_confirmed');
  assert.equal(authErrorKind({ message: 'Email not confirmed' }), 'email_not_confirmed');
  assert.equal(authErrorKind({ code: 'otp_expired', message: 'Email link is invalid or has expired' }), 'link_expired');
  assert.equal(authErrorKind({ code: 'over_email_send_rate_limit', message: 'x' }), 'rate_limited');
  assert.equal(authErrorKind({ status: 429, message: 'Too many' }), 'rate_limited');
  assert.equal(authErrorKind({ message: 'Invalid login credentials' }), 'other');
  assert.equal(authErrorKind(null), 'other');
});

test('regressão 3/12: o endereço "#error_code=otp_expired" vira mensagem de link expirado', () => {
  assert.equal(linkErrorFromUrl('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired', ''), 'link_expired');
  assert.equal(linkErrorFromUrl('', '?error=access_denied&error_description=qualquer'), 'link_expired');
  assert.equal(linkErrorFromUrl('', '?code=abc'), null);
  assert.equal(linkErrorFromUrl('', ''), null);
});

test('reenvio: espera de 60 s entre pedidos', () => {
  const now = 1_000_000;
  assert.equal(resendSecondsLeft(null, now), 0);
  assert.equal(resendSecondsLeft(now - 10_000, now), 50);
  assert.equal(resendSecondsLeft(now - 60_000, now), 0);
  assert.equal(resendSecondsLeft(now + 5_000, now), 0, 'relógio adiantado não bloqueia');
});
