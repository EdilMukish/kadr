// Все шаги входа для Claude в одной функции (на бесплатном Vercel не больше 12 функций).
// Адреса /api/oauth/<шаг> и /.well-known/... сюда ведут через rewrites в vercel.json.
import resource from './_oauth_resource.js';
import metadata from './_oauth_metadata.js';
import register from './_oauth_register.js';
import authorize from './_oauth_authorize.js';
import token from './_oauth_token.js';

const STEPS = { resource, metadata, register, authorize, token };

export default function handler(req, res) {
  const step = new URL(req.url, 'http://x').searchParams.get('step');
  const fn = STEPS[step];
  if (!fn) { res.statusCode = 404; return res.end(); }
  return fn(req, res);
}
