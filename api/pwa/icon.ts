import { generateEventIconPng } from '../_pwaHelper.js';

interface ServerlessRequest {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
}

interface ServerlessResponse {
  status: (code: number) => ServerlessResponse;
  send: (body: any) => void;
  setHeader: (name: string, value: string) => void;
}

export default async function handler(req: ServerlessRequest, res: ServerlessResponse) {
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).send('Method Not Allowed');
  }

  const rawSize = Array.isArray(req.query?.size) ? req.query?.size[0] : req.query?.size;
  const rawPurpose = Array.isArray(req.query?.purpose) ? req.query?.purpose[0] : req.query?.purpose;
  const hasVersion = Boolean(req.query?.v);

  const { buffer } = await generateEventIconPng(rawSize, rawPurpose);
  res.setHeader('Content-Type', 'image/png');
  res.setHeader(
    'Cache-Control',
    hasVersion ? 'public, max-age=86400, stale-while-revalidate=604800' : 'public, max-age=60, must-revalidate'
  );
  return res.status(200).send(buffer);
}
