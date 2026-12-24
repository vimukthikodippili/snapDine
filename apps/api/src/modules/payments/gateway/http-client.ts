export interface HttpResponse {
  status: number;
  body: unknown;
}

export interface HttpRequest {
  method: 'GET' | 'POST' | 'PATCH';
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
}

/** The only door to the outside world for gateways — fakeable in tests. */
export interface HttpClient {
  request(req: HttpRequest): Promise<HttpResponse>;
}

/** Thrown when the network itself failed (no HTTP response). */
export class NetworkError extends Error {}

/**
 * fetch with a timeout and one retry on network errors / 5xx. Payment
 * requests are retried only where the gateway is idempotent for the call
 * (order creation carries our receipt id; reads are safe).
 */
export class FetchHttpClient implements HttpClient {
  constructor(
    private readonly timeoutMs = 10_000,
    private readonly retries = 1,
  ) {}

  async request(req: HttpRequest): Promise<HttpResponse> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const res = await fetch(req.url, {
          method: req.method,
          headers: {
            accept: 'application/json',
            ...(req.body ? { 'content-type': 'application/json' } : {}),
            ...req.headers,
          },
          body: req.body ? JSON.stringify(req.body) : undefined,
          signal: controller.signal,
        });
        const text = await res.text();
        let body: unknown = null;
        try {
          body = text ? JSON.parse(text) : null;
        } catch {
          body = { raw: text.slice(0, 500) };
        }
        if (res.status >= 500 && attempt < this.retries) {
          lastError = new Error(`HTTP ${res.status}`);
          continue;
        }
        return { status: res.status, body };
      } catch (error) {
        lastError = error;
        if (attempt >= this.retries) break;
      } finally {
        clearTimeout(timer);
      }
    }
    throw new NetworkError(
      lastError instanceof Error ? lastError.message : 'Network error',
    );
  }
}
