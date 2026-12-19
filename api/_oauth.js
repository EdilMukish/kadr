// Вход для Claude (OAuth): подписанные токены без отдельной базы.
// Ключ подписи берётся из уже заданных секретов, новых настроек в Vercel не нужно.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { adminPassword, sbRest } from './_lib.js';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const sha = (s) => createHash('sha256').update(s).digest();

function key() {
  const a = process.env.SUPABASE_SECRET_KEY || process.env.supabase_secret_key || '';
  return sha(`kadr-oauth-v1|${a}|${adminPassword()}`);
}

export function sign(payload) {
  const body = b64u(JSON.stringify(payload));
  return `${body}.${b64u(createHmac('sha256', key()).update(body).digest())}`;
}

export function verify(token, type) {
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig) return null;
  const want = createHmac('sha256', key()).update(body).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  let p;
  try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
  if (p.t !== type || !p.exp || p.exp < Date.now() / 1000) return null;
  return p;
}

// «Отпечаток» входа: сменишь пароль или код — старые токены перестанут работать.
export function fingerprint(who) {
  return who.role === 'admin'
    ? sha(`admin|${adminPassword()}`).toString('hex').slice(0, 16)
    : String(who.member.code_hash).slice(0, 16);
}

export function subject(who) {
  return who.role === 'admin' ? 'admin' : who.id;
}

export async function whoFromPayload(p) {
  if (p.sub === 'admin') {
    const who = { role: 'admin', id: null, name: 'Админ' };
    return p.fp === fingerprint(who) ? who : null;
  }
  try {
    const rows = await sbRest(`members?id=eq.${encodeURIComponent(p.sub)}&active=is.true&select=*`);
    const m = rows[0];
    if (!m) return null;
    const who = { role: 'member', id: m.id, name: m.name, member: m };
    return p.fp === fingerprint(who) ? who : null;
  } catch {
    return null;
  }
}

export function pkceOk(verifier, challenge) {
  return !!verifier && b64u(sha(verifier)) === challenge;
}

// Куда можно вернуть пользователя после входа: только Claude.
export function redirectAllowed(uri) {
  if (uri === 'https://claude.ai/api/mcp/auth_callback' || uri === 'https://claude.com/api/mcp/auth_callback') return true;
  try {
    const u = new URL(uri);
    return u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname) && u.pathname === '/callback';
  } catch {
    return false;
  }
}

export function origin(req) {
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const proto = req.headers['x-forwarded-proto'] || (/^(localhost|127\.)/.test(host) ? 'http' : 'https');
  return `${proto}://${host}`;
}

export async function readForm(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  let raw = typeof req.body === 'string' ? req.body : '';
  if (!raw) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    raw = Buffer.concat(chunks).toString('utf8');
  }
  if (/^\s*\{/.test(raw)) { try { return JSON.parse(raw); } catch { return {}; } }
  return Object.fromEntries(new URLSearchParams(raw));
}
