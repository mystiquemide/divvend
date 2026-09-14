// JSON-RPC client with primary/fallback rotation.
// Reads are re-done at build time, never cached.

const PUBLIC_ENDPOINTS = [
  "https://api.mainnet-beta.solana.com",
  "https://solana-rpc.publicnode.com",
  "https://solana.api.onfinality.io/public",
];

export function rpcEndpoints(): string[] {
  const list: string[] = [];
  const primary = process.env.SOLANA_RPC_PRIMARY;
  if (primary && !primary.includes("YOUR_HELIUS_KEY")) list.push(primary);
  if (process.env.SOLANA_RPC_FALLBACK) list.push(process.env.SOLANA_RPC_FALLBACK);
  for (const e of PUBLIC_ENDPOINTS) if (!list.includes(e)) list.push(e);
  return list;
}

export type RpcError = { code: number; message: string };

export class RpcCallError extends Error {
  constructor(
    message: string,
    public readonly rpcError?: RpcError,
  ) {
    super(message);
  }
}

let nextEndpoint = 0;

async function post(endpoint: string, body: unknown): Promise<unknown> {
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  return res.json();
}

// Single call with rotation. Tries each endpoint up to twice.
export async function rpcCall<T = unknown>(method: string, params?: unknown[]): Promise<T> {
  const eps = rpcEndpoints();
  let lastErr: unknown = new Error("no RPC endpoints");
  for (let i = 0; i < eps.length * 2; i++) {
    const ep = eps[(nextEndpoint + i) % eps.length];
    try {
      const json = (await post(ep, { jsonrpc: "2.0", id: 1, method, params })) as {
        result?: T;
        error?: RpcError;
      };
      if (json.error) throw new RpcCallError(json.error.message, json.error);
      nextEndpoint = (nextEndpoint + i) % eps.length;
      return json.result as T;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 800));
    }
  }
  throw lastErr;
}

// Batched call: one POST, per-request error tolerance. Results align with
// request order; a failed entry is { __error } instead of its result.
export async function rpcBatch<T = unknown>(
  reqs: { method: string; params?: unknown[] }[],
): Promise<(T | { __error: string })[]> {
  const eps = rpcEndpoints();
  const payload = reqs.map((r, i) => ({ jsonrpc: "2.0", id: i + 1, ...r }));
  let lastErr: unknown = new Error("no RPC endpoints");
  for (let i = 0; i < eps.length * 2; i++) {
    const ep = eps[(nextEndpoint + i) % eps.length];
    try {
      const json = (await post(ep, payload)) as Array<{
        id: number;
        result?: T;
        error?: RpcError;
      }>;
      if (!Array.isArray(json)) throw new Error("non-batch response");
      const byId = new Map(json.map((r) => [r.id, r]));
      const out = reqs.map((_, i2) => {
        const r = byId.get(i2 + 1);
        if (!r) return { __error: "missing" };
        if (r.error) return { __error: r.error.message };
        return r.result as T;
      });
      const errs = out.filter((o) => typeof o === "object" && o !== null && "__error" in o);
      if (errs.length === out.length) {
        throw new Error(`all ${out.length} failed: ${(errs[0] as { __error: string }).__error}`);
      }
      nextEndpoint = (nextEndpoint + i) % eps.length;
      return out;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 800));
    }
  }
  throw lastErr;
}

export function isRpcErr(v: unknown): v is { __error: string } {
  return typeof v === "object" && v !== null && "__error" in v;
}
