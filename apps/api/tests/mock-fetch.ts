export type MockResult = { status: number; body?: unknown };

export function mockFetch(
  handler: (url: URL, init: RequestInit) => MockResult | Promise<MockResult>,
) {
  const calls: Array<{ url: URL; init: RequestInit }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    const request = init ?? {};
    calls.push({ url, init: request });
    const result = await handler(url, request);
    return new Response(
      result.body === undefined ? null : JSON.stringify(result.body),
      {
        status: result.status,
        headers: { "content-type": "application/json" },
      },
    );
  };
  return { fetchImpl, calls };
}

export function header(init: RequestInit, name: string): string | null {
  const headers = new Headers(init.headers);
  return headers.get(name);
}

export function jsonBody(init: RequestInit): unknown {
  return JSON.parse(String(init.body));
}
