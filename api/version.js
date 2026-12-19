// GET /api/version — какая сборка сейчас работает (без секретов).
import { send, VERSION } from './_lib.js';

export default function handler(req, res) {
  send(res, 200, {
    version: VERSION,
    commit: (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7) || null,
    env: process.env.VERCEL_ENV || null,
  });
}
