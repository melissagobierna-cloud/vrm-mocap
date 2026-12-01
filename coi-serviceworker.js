/**
 * coi-serviceworker v0.1.7
 * Inyecta Cross-Origin-Opener-Policy y Cross-Origin-Embedder-Policy
 * en las respuestas del lado del cliente para habilitar SharedArrayBuffer
 * en entornos como GitHub Pages que no permiten configurar headers HTTP.
 *
 * Basado en: https://github.com/gzuidhof/coi-serviceworker
 * Licencia: MIT
 */

const cacheVersion = 'coi-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) =>
  event.waitUntil(self.clients.claim())
);

function createCORSHeaders(headers) {
  const newHeaders = new Headers(headers);
  newHeaders.set('Cross-Origin-Opener-Policy', 'same-origin');
  newHeaders.set('Cross-Origin-Embedder-Policy', 'require-corp');
  newHeaders.set('Cross-Origin-Resource-Policy', 'cross-origin');
  return newHeaders;
}

self.addEventListener('fetch', function (event) {
  const request = event.request;

  // Solo interceptamos GETs del mismo origen + CDN
  if (request.method !== 'GET') return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        // No modificar respuestas opacas (cors sin credenciales a otros orígenes)
        if (response.type === 'opaque') return response;

        const newHeaders = createCORSHeaders(response.headers);

        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers: newHeaders,
        });
      })
      .catch(() => fetch(request))
  );
});
