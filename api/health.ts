import type { IncomingMessage, ServerResponse } from 'node:http';
import { processHealthRequest } from './_rfqHealth.js';

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        ok: false,
        code: 'METHOD_NOT_ALLOWED',
        error: 'Method not allowed.',
      })
    );
    return;
  }

  const parsedUrl = new URL(req.url || '/api/health', 'http://localhost');
  const result = await processHealthRequest({
    storefront: parsedUrl.searchParams.get('storefront') ?? undefined,
    mode: parsedUrl.searchParams.get('mode') ?? undefined,
  });

  res.statusCode = result.httpStatus;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(result.body));
}
