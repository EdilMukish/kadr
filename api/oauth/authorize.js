// Страница входа для Claude: человек вводит свой пароль или код Кадра, и Claude получает доступ.
import { resolveWho } from '../_lib.js';
import { readForm, sign, redirectAllowed, fingerprint, subject } from '../_oauth.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KEEP = ['response_type', 'client_id', 'redirect_uri', 'state', 'code_challenge', 'code_challenge_method', 'scope', 'resource'];

function page(res, params, error = '', status = 200) {
  const host = (() => { try { return new URL(params.redirect_uri).host; } catch { return ''; } })();
  const hidden = KEEP.map((k) => (params[k] != null ? `<input type="hidden" name="${k}" value="${esc(params[k])}">` : '')).join('');
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');
  res.end(`<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Подключить Кадр к Claude</title>
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#111312;color:#f1f3ee;font:500 16px/1.45 -apple-system,system-ui,sans-serif}
  main{width:min(420px,100% - 40px)}
  .mark{font:800 34px/1 system-ui;letter-spacing:.06em;display:flex;gap:6px}.mark i{width:12px;height:12px;background:#c6e84a;display:block;margin-top:3px}
  h1{font-size:20px;margin:22px 0 8px}p{color:#8a918b;margin:0 0 18px;font-size:15px}
  label{display:block;font-size:13px;font-weight:600;color:#8a918b;margin-bottom:6px}
  input[type=password]{width:100%;box-sizing:border-box;background:#191c1a;border:1px solid #2c312d;color:inherit;padding:14px;font:inherit;outline:none;border-radius:0}
  input[type=password]:focus{border-color:#c6e84a}
  .row{display:grid;grid-template-columns:1.4fr 1fr;gap:8px;margin-top:12px}
  button{min-height:52px;font:700 16px system-ui;border:0;cursor:pointer;clip-path:polygon(0 0,calc(100% - 12px) 0,100% 12px,100% 100%,12px 100%,0 calc(100% - 12px))}
  .go{background:#c6e84a;color:#0c0e0d}.no{background:#212522;color:#f1f3ee}
  .err{color:#ff7a59;font-size:14px;margin:10px 0 0}.host{color:#f1f3ee;font-weight:700}
</style></head><body><main>
<div class="mark">КАДР<i></i></div>
<h1>Подключить к Claude</h1>
<p>Claude сможет видеть твои работы в Кадре и создавать новые видео и фото в пределах твоего лимита. Перед каждой тратой он покажет цену. После входа ты вернёшься в <span class="host">${esc(host)}</span>.</p>
<form method="post" autocomplete="off">${hidden}
  <label for="pw">Пароль или код доступа Кадра</label>
  <input id="pw" name="password" type="password" required autofocus>
  ${error ? `<p class="err">${esc(error)}</p>` : ''}
  <div class="row"><button class="go" name="decision" value="allow">Разрешить</button><button class="no" name="decision" value="deny" formnovalidate>Отмена</button></div>
</form></main></body></html>`);
}

function backTo(res, redirectUri, params) {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  res.statusCode = 302;
  res.setHeader('Location', u.toString());
  res.end();
}

export default async function handler(req, res) {
  const params = req.method === 'POST' ? await readForm(req) : Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  const bad = (msg) => page(res, params, msg, 400);

  // Пока адрес возврата не проверен, никуда не перенаправляем.
  if (!redirectAllowed(params.redirect_uri)) return bad('Подключить Кадр можно только из Claude.');
  if (params.response_type !== 'code') return backTo(res, params.redirect_uri, { error: 'unsupported_response_type', state: params.state });
  if (!params.code_challenge || params.code_challenge_method !== 'S256') {
    return backTo(res, params.redirect_uri, { error: 'invalid_request', error_description: 'PKCE S256 required', state: params.state });
  }

  if (req.method !== 'POST') return page(res, params);

  if (params.decision === 'deny') return backTo(res, params.redirect_uri, { error: 'access_denied', state: params.state });

  const who = await resolveWho(params.password);
  if (!who) return page(res, params, 'Неверный пароль или код.', 401);

  const code = sign({
    t: 'c', sub: subject(who), fp: fingerprint(who), cc: params.code_challenge,
    ru: params.redirect_uri, cid: params.client_id, exp: Math.floor(Date.now() / 1000) + 300,
  });
  backTo(res, params.redirect_uri, { code, state: params.state });
}
