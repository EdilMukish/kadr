// Описание защищённого ресурса (RFC 9728): где Claude входит, чтобы пользоваться /api/mcp.
import { origin } from '../_oauth.js';

export default function handler(req, res) {
  const o = origin(req);
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify({
    resource: `${o}/api/mcp`,
    authorization_servers: [o],
    scopes_supported: ['kadr'],
    bearer_methods_supported: ['header'],
    resource_name: 'Кадр',
  }));
}
