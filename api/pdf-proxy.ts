import { handlePdfProxyRequest } from './_pdfProxyHelper.js';

interface ServerlessRequest {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  headers?: Record<string, string | string[] | undefined>;
}

interface ServerlessResponse {
  status: (code: number) => ServerlessResponse;
  setHeader: (name: string, value: string) => void;
  json: (body: any) => void;
  send: (body: any) => void;
  end: () => void;
}

export const config = {
  maxDuration: 60,
};

export default async function handler(req: ServerlessRequest, res: ServerlessResponse) {
  const rawUrl = Array.isArray(req.query?.url) ? req.query?.url[0] || '' : req.query?.url || '';
  const rawRange = Array.isArray(req.headers?.range)
    ? req.headers?.range[0]
    : req.headers?.range;

  await handlePdfProxyRequest({
    rawUrl,
    method: req.method || 'GET',
    rangeHeader: rawRange,
    isServerless: true,
    res,
  });
}
