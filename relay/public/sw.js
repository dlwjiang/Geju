const CACHE_PREFIX = 'geju-remote-';
const CACHE_NAME = 'geju-remote-v50';
const SHELL_ASSETS = new Set(['/', '/index.html', '/styles.css', '/app.js']);
const CORE_PRECACHE_ASSETS = ['/', '/styles.css', '/app.js'];
const STATIC_ICON_ASSETS = [
  '/manifest.webmanifest',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/icon-512.png',
];
const OPTIONAL_PRECACHE_ASSETS = [
  '/manifest.webmanifest',
  '/icon.svg',
  '/apple-touch-icon.png',
];
const SHELL_ALLOWLIST = new Set([...SHELL_ASSETS, ...STATIC_ICON_ASSETS]);
const HARD_FETCH_TIMEOUT_MS = 15000;
const INSTALL_TIMEOUT_MS = 15000;

function canonicalCacheKey(pathname) {
  return pathname === '/index.html' ? '/' : pathname;
}

function isValidShellResponse(pathname, response) {
  if (!response || !response.ok) return false;
  const ct = (response.headers.get('content-type') || '').toLowerCase();
  const key = canonicalCacheKey(pathname);
  if (key === '/') return ct.includes('text/html');
  if (key === '/styles.css') return ct.includes('text/css');
  if (key === '/app.js') return ct.includes('javascript') || ct.includes('ecmascript');
  if (key === '/manifest.webmanifest') return ct.includes('json') || ct.includes('manifest');
  if (key === '/icon.svg') return ct.includes('image/svg');
  if (key.endsWith('.png')) return ct.includes('image/png');
  return true;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        // Core shell assets (HTML + CSS + JS) must all cache cleanly together;
        // abort install on failure so a partial/unstyled cache never replaces a working SW.
        await Promise.all(
          CORE_PRECACHE_ASSETS.map(async (assetPath) => {
            const res = await fetchWithTimeout(assetPath, INSTALL_TIMEOUT_MS);
            if (!isValidShellResponse(assetPath, res)) {
              throw new Error(
                `Invalid core shell response for ${assetPath}: ${res ? res.status : 'none'}`
              );
            }
            await cache.put(canonicalCacheKey(assetPath), res);
          })
        );
        // Icons and manifest are best-effort so a flaky mobile wakeup never blocks updates.
        await Promise.all(
          OPTIONAL_PRECACHE_ASSETS.map(async (assetPath) => {
            try {
              const res = await fetchWithTimeout(assetPath, INSTALL_TIMEOUT_MS);
              if (isValidShellResponse(assetPath, res)) {
                await cache.put(canonicalCacheKey(assetPath), res);
              }
            } catch {
              // Ignore optional icon/manifest fetch failures during install.
            }
          })
        );
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'relay_skip_waiting') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

function fetchWithTimeout(request, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      if (ac) {
        try {
          ac.abort();
        } catch {
          // ignore
        }
      }
      reject(new Error('SW network timeout'));
    }, timeoutMs);

    const requestUrl =
      typeof request === 'string'
        ? new URL(request, self.location.origin).href
        : request.url;
    const init = {
      cache: 'no-store',
      credentials: 'same-origin',
    };
    if (ac) init.signal = ac.signal;

    fetch(requestUrl, init)
      .then((res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
  });
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (
    url.origin !== self.location.origin ||
    event.request.method !== 'GET' ||
    url.pathname.startsWith('/api/') ||
    !SHELL_ALLOWLIST.has(url.pathname)
  ) {
    return;
  }

  const cacheKey = canonicalCacheKey(url.pathname);

  // The active worker owns one complete shell. A background worker update installs
  // HTML, JS and CSS together. Never overwrite just one file from another release.
  if (SHELL_ASSETS.has(url.pathname)) {
    const version = url.searchParams.get('v');
    const bypass = url.searchParams.has('_v') || (version && CACHE_NAME !== CACHE_PREFIX + version);
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(cacheKey);
        if (cached && !bypass) return cached;
        try {
          const response = await fetchWithTimeout(event.request, HARD_FETCH_TIMEOUT_MS);
          if (isValidShellResponse(url.pathname, response)) {
            if (!bypass) await cache.put(cacheKey, response.clone()).catch(() => {});
            return response;
          }
          if (cached || !response.ok) return cached || response;
        } catch {
          // An explicit refresh can still open the installed version offline.
        }
        return cached || new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
      })
    );
    return;
  }

  // Stale-while-revalidate for icons and manifest.
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(cacheKey);
      const revalidate = fetch(event.request.url, {
        cache: 'no-cache',
        credentials: 'same-origin',
      })
        .then(async (response) => {
          if (isValidShellResponse(url.pathname, response)) {
            await cache.put(cacheKey, response.clone()).catch(() => {});
            return response;
          }
          return null;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(revalidate);
        return cached;
      }

      const fresh = await revalidate;
      if (fresh) return fresh;
      return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
    })
  );
});

self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json() || {};
    } catch {
      try {
        payload = { body: event.data.text() };
      } catch {
        payload = {};
      }
    }
  }

  const title =
    typeof payload.title === 'string' && payload.title.trim() ? payload.title.trim() : 'Relay';
  const body =
    typeof payload.body === 'string' && payload.body.trim()
      ? payload.body.trim()
      : 'An agent is ready.';
  const tag =
    typeof payload.tag === 'string' && payload.tag.trim() ? payload.tag.trim() : 'relay-alert';
  const workspace =
    typeof payload.workspace === 'string' && payload.workspace.trim()
      ? payload.workspace.trim()
      : undefined;
  const surface =
    typeof payload.surface === 'string' && payload.surface.trim()
      ? payload.surface.trim()
      : undefined;
  const badge =
    typeof payload.badge === 'number' && Number.isFinite(payload.badge)
      ? Math.max(0, Math.floor(payload.badge))
      : null;

  const params = new URLSearchParams();
  if (workspace) params.set('workspace', workspace);
  if (surface) params.set('surface', surface);
  const query = params.toString();
  const targetUrl = query ? `/?${query}` : '/';

  const tasks = [];

  if (badge !== null && self.navigator) {
    if (badge > 0 && typeof self.navigator.setAppBadge === 'function') {
      tasks.push(self.navigator.setAppBadge(badge).catch(() => {}));
    } else if (badge === 0 && typeof self.navigator.clearAppBadge === 'function') {
      tasks.push(self.navigator.clearAppBadge().catch(() => {}));
    }
  }

  // Always show a visible notification so iOS Safari keeps the Web Push subscription active
  tasks.push(
    self.registration.showNotification(title, {
      body,
      icon: '/icon-512.png',
      badge: '/icon-512.png',
      tag,
      renotify: true,
      data: {
        workspace,
        surface,
        url: targetUrl,
      },
    })
  );

  event.waitUntil(Promise.all(tasks));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = (event.notification && event.notification.data) || {};
  const workspace = typeof data.workspace === 'string' ? data.workspace : undefined;
  const surface = typeof data.surface === 'string' ? data.surface : undefined;
  const targetUrl = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clientList) => {
      for (const client of clientList) {
        try {
          if (new URL(client.url).origin !== self.location.origin) continue;
        } catch {
          continue;
        }
        if (typeof client.focus === 'function') {
          await client.focus().catch(() => {});
        }
        if (workspace || surface) {
          client.postMessage({
            type: 'relay_open_target',
            workspace,
            surface,
          });
        }
        return;
      }
      if (typeof self.clients.openWindow === 'function') {
        await self.clients.openWindow(targetUrl);
      }
    })
  );
});
