import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import pino from 'pino';
import { createCloudRouter } from '../../../packages/api-client/src/cloudRouter';
import {
  getEdgeRustWasmStatus,
  initEdgeRustWasmFromBytes,
} from '../../../packages/api-client/src/edgeWasmAccelerator';
import { createDrTechCaresApiApp } from './app';
import { ClinicalDatabase } from './db';

export { createDrTechCaresApiApp } from './app';
export * from './db';

function loadDotEnvIfPresent(): void {
  try {
    const envPath = path.resolve(process.cwd(), '.env');
    if (!fs.existsSync(envPath)) return;
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key && process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch {
    // Best-effort .env loader
  }
}

const isDirectRun =
  process.env.API_DIRECT_RUN === '1' ||
  (typeof process !== 'undefined' &&
    process.argv[1] &&
    (process.argv[1].includes('apps\\api\\src\\index') || process.argv[1].includes('apps/api/src/index')));

if (isDirectRun) {
  loadDotEnvIfPresent();
  const logger = pino({ name: 'drtechcares-api' });
  const port = Number(process.env.PORT ?? 8787);
  const wasmPath = path.resolve(process.cwd(), 'public', 'wasm', 'drtech_face_wasm.wasm');
  if (fs.existsSync(wasmPath)) {
    void initEdgeRustWasmFromBytes(fs.readFileSync(wasmPath)).then((ok) => {
      if (ok) {
        logger.info(
          { edgeRustWasm: getEdgeRustWasmStatus() },
          'Rust SIMD128 Edge WASM Biometric Accelerator active on API server',
        );
      }
    });
  }
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
  const viteSupabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY || '';
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const authTokenSecret = process.env.AUTH_TOKEN_SECRET || '';
  const appEnv = process.env.APP_ENV || process.env.NODE_ENV || '';
  const MAX_REQUEST_BODY_BYTES = 4 * 1024 * 1024;

  if (supabaseUrl && (supabaseServiceKey || supabaseAnonKey)) {
    const cloudRouter = createCloudRouter({
      supabaseUrl,
      supabaseAnonKey,
      viteSupabaseAnonKey,
      supabaseServiceKey,
      authTokenSecret,
      appEnv,
    });
    const server = http.createServer(async (req, res) => {
      try {
        const origin = `http://${req.headers.host || `localhost:${port}`}`;
        const url = new URL(req.url || '/', origin);
        const method = (req.method || 'GET').toUpperCase();
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
          if (typeof v === 'string') headers.set(k, v);
          else if (Array.isArray(v)) headers.set(k, v.join(', '));
        }
        const rawContentLen = Number(req.headers['content-length']);
        if (Number.isFinite(rawContentLen) && rawContentLen > MAX_REQUEST_BODY_BYTES) {
          res.statusCode = 413;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              error: 'PAYLOAD_TOO_LARGE',
              message: `Request body exceeds maximum size of ${MAX_REQUEST_BODY_BYTES} bytes`,
            }),
          );
          req.resume();
          return;
        }
        let bodyBuf: Buffer | undefined;
        if (method !== 'GET' && method !== 'HEAD') {
          const chunks: Buffer[] = [];
          let totalBytes = 0;
          let exceededLimit = false;
          for await (const chunk of req) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            totalBytes += buf.length;
            if (totalBytes > MAX_REQUEST_BODY_BYTES) {
              exceededLimit = true;
              break;
            }
            chunks.push(buf);
          }
          if (exceededLimit) {
            res.statusCode = 413;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
                error: 'PAYLOAD_TOO_LARGE',
                message: `Request body exceeds maximum size of ${MAX_REQUEST_BODY_BYTES} bytes`,
              }),
            );
            req.resume();
            return;
          }
          bodyBuf = Buffer.concat(chunks);
        }
        const webReq = new Request(url.toString(), {
          method,
          headers,
          body: bodyBuf && bodyBuf.length > 0 ? new Uint8Array(bodyBuf) : undefined,
        });
        const webRes = await cloudRouter(webReq, {
          waitUntil: (p: Promise<unknown>) => {
            void p.catch(() => {});
          },
        });
        res.statusCode = webRes.status;
        webRes.headers.forEach((val, key) => {
          res.setHeader(key, val);
        });
        const ab = await webRes.arrayBuffer();
        res.end(Buffer.from(ab));
      } catch (err) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(
          JSON.stringify({
            error: 'LOCAL_API_BRIDGE_ERROR',
            message: err instanceof Error ? err.message : String(err),
          }),
        );
      }
    });
    server.listen(port, () => {
      logger.info(
        { port, mode: 'supabase-cloud-router-parity' },
        'DRTECHCARES Production API server listening (Direct Supabase Cloud Sync Active)',
      );
    });
  } else {
    const db = new ClinicalDatabase({ persistToDisk: true });
    const app = createDrTechCaresApiApp(db);
    app.listen(port, () => {
      logger.info({ port, mode: 'local-json-db' }, 'DRTECHCARES Production API server listening');
    });
  }
}
