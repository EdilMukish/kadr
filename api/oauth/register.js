// Регистрация клиента (RFC 7591). Принимаем только адреса возврата Claude.
import { randomUUID } from 'node:crypto';
import { readForm, redirectAllowed } from '../_oauth.js';

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  if (req.method !== 'POST') { res.statusCode = 405; return res.end('{"error":"invalid_request"}'); }
  const b = await readForm(req);
  const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris : [];
  if (!uris.length || !uris.every(redirectAllowed)) {
    res.statusCode = 400;
    return res.end(JSON.stringify({ error: 'invalid_redirect_uri', error_description: 'Разрешён только возврат в Claude' }));
  }
  res.statusCode = 201;
  res.end(JSON.stringify({
    client_id: `kadr-${randomUUID()}`,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: b.client_name || 'Claude',
    redirect_uris: uris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  }));
}
