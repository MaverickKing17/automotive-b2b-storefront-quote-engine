import type { IncomingMessage, ServerResponse } from 'node:http';
import { processTestEvidenceGet } from '../_rfqTestEvidence.js';

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Method not allowed.' }));
    return;
  }

  const parsedUrl = new URL(req.url || '/api/rfq/test-evidence', 'http://localhost');
  const result = await processTestEvidenceGet({
    authorizationHeader: req.headers.authorization,
    idempotencyKeyFilter: parsedUrl.searchParams.get('idempotencyKey') ?? undefined,
  });

  res.statusCode = result.httpStatus;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(result.body));
}
