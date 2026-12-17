import faceWasmModule from './drtech_face_wasm.wasm';
import {
  createCloudDelegatedRouter,
  initEdgeRustWasmFromModule,
} from '@drtechcares/api-client';

let cachedRouterKey = '';
let cachedRouter = null;
let edgeWasmReady = false;
let edgeWasmInitPromise = null;

function ensureEdgeWasmReady() {
  if (edgeWasmReady) return Promise.resolve(true);
  if (!edgeWasmInitPromise) {
    edgeWasmInitPromise = Promise.resolve(initEdgeRustWasmFromModule(faceWasmModule))
      .then((ok) => {
        edgeWasmReady = Boolean(ok);
        if (!edgeWasmReady) {
          edgeWasmInitPromise = null;
        }
        return edgeWasmReady;
      })
      .catch(() => {
        edgeWasmInitPromise = null;
        return false;
      });
  }
  return edgeWasmInitPromise;
}

// Reuses only pure in-memory router closure; createCloudDelegatedRouter never shares pending
// I/O Promises (such as hydrationPromise) across separate Cloudflare Worker fetch invocations.
function getOrCreateRouter(env) {
  const supabaseUrl = env.SUPABASE_URL || env.VITE_SUPABASE_URL || '';
  const supabaseAnonKey = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '';
  const viteSupabaseAnonKey = env.VITE_SUPABASE_ANON_KEY || '';
  const supabaseServiceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  const authTokenSecret = env.AUTH_TOKEN_SECRET || '';
  const appEnv = env.APP_ENV || '';
  const key = `${supabaseUrl}|${supabaseAnonKey}|${viteSupabaseAnonKey}|${supabaseServiceKey}|${authTokenSecret}|${appEnv}`;

  if (!cachedRouter || cachedRouterKey !== key) {
    cachedRouter = createCloudDelegatedRouter({
      supabaseUrl,
      supabaseAnonKey,
      viteSupabaseAnonKey,
      supabaseServiceKey,
      authTokenSecret,
      appEnv,
    });
    cachedRouterKey = key;
  }
  return cachedRouter;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const pathnameLower = url.pathname.toLowerCase();

    // Dispatch /api/* BEFORE static-file extension blocklists so API IDs/segments never get falsely blocked
    if (url.pathname.startsWith('/api/')) {
      try {
        await ensureEdgeWasmReady();
        const router = getOrCreateRouter(env);
        return await router(request, ctx);
      } catch (err) {
        return new Response(
          JSON.stringify({
            error: 'INTERNAL_WORKER_ERROR',
            message: err instanceof Error ? err.message : String(err),
          }),
          {
            status: 500,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Access-Control-Allow-Origin': '*',
            },
          },
        );
      }
    }

    // Explicitly block probing of source, config, env, git, and sourcemap paths with 404
    const blockedPrefixes = [
      '/src',
      '/packages',
      '/apps',
      '/scripts',
      '/edge-vision',
      '/supabase',
      '/.git',
      '/.env',
      '/.agents',
    ];
    if (
      blockedPrefixes.some((p) => pathnameLower === p || pathnameLower.startsWith(`${p}/`)) ||
      pathnameLower.endsWith('.map') ||
      pathnameLower.endsWith('.ts') ||
      pathnameLower.endsWith('.tsx') ||
      pathnameLower.endsWith('.jsonc') ||
      pathnameLower.endsWith('.py')
    ) {
      return new Response('404 Not Found', {
        status: 404,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow',
        },
      });
    }

    // Serve static assets from Cloudflare ASSETS binding
    if (env.ASSETS) {
      // Fetch direct asset first so non-chunked .wasm/.onnx files avoid redundant .status.json subrequests
      const assetRes = await env.ASSETS.fetch(request);
      if (assetRes.status !== 404) {
        const headers = new Headers(assetRes.headers);
        headers.set('X-Robots-Tag', 'noindex, nofollow');
        headers.set('X-Content-Type-Options', 'nosniff');
        if (pathnameLower.endsWith('.wasm')) {
          headers.set('Content-Type', 'application/wasm');
        }
        if (
          pathnameLower.startsWith('/assets/') ||
          pathnameLower.startsWith('/wasm/') ||
          pathnameLower.startsWith('/models/') ||
          pathnameLower.startsWith('/mediapipe/')
        ) {
          headers.set('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (
          pathnameLower === '/' ||
          pathnameLower === '/index.html'
        ) {
          headers.delete('ETag');
          headers.delete('Last-Modified');
          headers.delete('CF-Cache-Status');
          headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
          headers.set('CDN-Cache-Control', 'no-store');
          headers.set('Cloudflare-CDN-Cache-Control', 'no-store');
          headers.set('Pragma', 'no-cache');
          headers.set('Expires', '0');
        } else if (pathnameLower.startsWith('/mascot/')) {
          headers.set('Cache-Control', 'no-cache, must-revalidate');
        }
        return new Response(assetRes.body, {
          status: assetRes.status,
          statusText: assetRes.statusText,
          headers,
        });
      }

      // Only on 404 for .onnx/.wasm: check chunked >24MiB manifest (.status.json) and stream on demand
      if (
        (request.method === 'GET' || request.method === 'HEAD') &&
        (pathnameLower.endsWith('.onnx') || pathnameLower.endsWith('.wasm'))
      ) {
        const metaUrl = new URL(`${url.pathname}.status.json`, url.origin);
        const metaRes = await env.ASSETS.fetch(new Request(metaUrl.toString()));
        if (metaRes.ok) {
          const meta = await metaRes.json().catch(() => null);
          if (meta && meta.chunked === true && Array.isArray(meta.parts)) {
            const headers = {
              'Content-Type': meta.contentType || 'application/octet-stream',
              'Content-Length': String(meta.sizeBytes),
              'Cache-Control': 'public, max-age=31536000, immutable',
              'X-Robots-Tag': 'noindex, nofollow',
              'X-Content-Type-Options': 'nosniff',
            };
            if (request.method === 'HEAD') {
              return new Response(null, { status: 200, headers });
            }
            const slashIdx = url.pathname.lastIndexOf('/');
            const baseDir = slashIdx >= 0 ? url.pathname.slice(0, slashIdx) : '';
            const origin = url.origin;
            let partIndex = 0;
            let activeReader = null;
            let streamCancelled = false;
            const stream = new ReadableStream({
              async pull(controller) {
                try {
                  while (!streamCancelled) {
                    if (!activeReader) {
                      if (partIndex >= meta.parts.length) {
                        controller.close();
                        return;
                      }
                      const partName = meta.parts[partIndex];
                      partIndex += 1;
                      const partUrl = new URL(`${baseDir}/${partName}`, origin);
                      const partRes = await env.ASSETS.fetch(new Request(partUrl.toString()));
                      if (!partRes.ok || !partRes.body) {
                        throw new Error(`Missing model chunk ${partName} (${partRes.status})`);
                      }
                      activeReader = partRes.body.getReader();
                    }
                    const { done, value } = await activeReader.read();
                    if (done) {
                      activeReader.releaseLock();
                      activeReader = null;
                      continue;
                    }
                    if (value && value.byteLength > 0) {
                      controller.enqueue(value);
                      return;
                    }
                  }
                } catch (err) {
                  if (activeReader) {
                    try {
                      await activeReader.cancel();
                    } catch {
                      // Ignore reader cancel errors
                    }
                    activeReader = null;
                  }
                  if (!streamCancelled) {
                    controller.error(err);
                  }
                }
              },
              async cancel() {
                streamCancelled = true;
                if (activeReader) {
                  try {
                    await activeReader.cancel();
                  } catch {
                    // Ignore reader cancel errors
                  }
                  activeReader = null;
                }
              },
            });
            return new Response(stream, { status: 200, headers });
          }
        }
      }

      // SPA fallback for /, /kiosk, /login, /pt, /admin, /patient (GET/HEAD only)
      const spaRoutes = ['/', '/kiosk', '/login', '/pt', '/admin', '/patient'];
      if (
        (request.method === 'GET' || request.method === 'HEAD') &&
        spaRoutes.some((prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`))
      ) {
        const indexUrl = new URL('/index.html', url.origin);
        const spaRes = await env.ASSETS.fetch(new Request(indexUrl.toString(), { method: 'GET' }));
        const headers = new Headers(spaRes.headers);
        headers.delete('ETag');
        headers.delete('Last-Modified');
        headers.delete('CF-Cache-Status');
        headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
        headers.set('CDN-Cache-Control', 'no-store');
        headers.set('Cloudflare-CDN-Cache-Control', 'no-store');
        headers.set('Pragma', 'no-cache');
        headers.set('Expires', '0');
        headers.set('X-Robots-Tag', 'noindex, nofollow');
        headers.set('X-Content-Type-Options', 'nosniff');
        return new Response(request.method === 'HEAD' ? null : spaRes.body, {
          status: spaRes.status,
          statusText: spaRes.statusText,
          headers,
        });
      }
      return new Response('404 Not Found', { status: 404 });
    }

    return new Response('DRTECHCARES Worker Online', { status: 200 });
  },
};
