// Выдача токенов: обмен кода (с PKCE) и обновление.
import { readForm, verify, sign, pkceOk, whoFromPayload, fingerprint, subject } from '../_oauth.js';

const DAY = 86400;

function fail(res, code, desc) {
  res.statusCode = 400;
  res.end(JSON.stringify({ error: code, error_description: desc }));
}

function issue(res, who) {
  const now = Math.floor(Date.now() / 1000);
  const base = { sub: subject(who), fp: fingerprint(who) };
  res.statusCode = 200;
  res.end(JSON.stringify({
    access_token: sign({ ...base, t: 'a', exp: now + 30 * DAY }),
    token_type: 'Bearer',
    expires_in: 30 * DAY,
    refresh_token: sign({ ...base, t: 'r', exp: now + 365 * DAY, n: Math.random().toString(36).slice(2) }),
    scope: 'kadr',
  }));
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.statusCode = 405; return res.end('{"error":"invalid_request"}'); }
  const b = await readForm(req);

  if (b.grant_type === 'authorization_code') {
    const p = verify(b.code, 'c');
    if (!p) return fail(res, 'invalid_grant', 'Код устарел или неверный');
    if (b.redirect_uri && b.redirect_uri !== p.ru) return fail(res, 'invalid_grant', 'Другой адрес возврата');
    if (!pkceOk(b.code_verifier, p.cc)) return fail(res, 'invalid_grant', 'Проверка PKCE не прошла');
    const who = await whoFromPayload(p);
    if (!who) return fail(res, 'invalid_grant', 'Доступ отключён');
    return issue(res, who);
  }

  if (b.grant_type === 'refresh_token') {
    const p = verify(b.refresh_token, 'r');
    const who = p && await whoFromPayload(p);
    if (!who) return fail(res, 'invalid_grant', 'Нужно войти заново');
    return issue(res, who);
  }

  fail(res, 'unsupported_grant_type', 'Неизвестный тип запроса');
}
