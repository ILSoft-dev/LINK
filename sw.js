// LINK — service worker: минимальный офлайн-кэш "оболочки" приложения.
// Сам текст книги никогда не кэшируется здесь — он либо в IndexedDB (см. index.html),
// либо загружается пользователем заново; сервис-воркер отвечает только за то,
// чтобы САМО приложение открывалось без сети.

const CACHE_VERSION = 'link-shell-v36';
// Ядро: без него приложение не запустится — ставим «всё или ничего».
const APP_CORE = [
    './',
    './index.html',
    './manifest.json',
    './jszip.min.js',
    './fonts.css',
];
// Остальное (шрифты, иконки, PDF-библиотека): один недоступный файл не должен
// ронять установку воркера целиком — кэшируем что получится.
const APP_OPTIONAL = [
    './pdf.min.mjs',
    './pdf.worker.min.mjs',
    './fonts/pt-serif-latin-400-normal.woff2',
    './fonts/pt-serif-cyrillic-400-normal.woff2',
    './fonts/pt-serif-cyrillic-ext-400-normal.woff2',
    './fonts/pt-serif-latin-700-normal.woff2',
    './fonts/pt-serif-cyrillic-700-normal.woff2',
    './fonts/pt-serif-cyrillic-ext-700-normal.woff2',
    './fonts/pt-serif-latin-400-italic.woff2',
    './fonts/pt-serif-cyrillic-400-italic.woff2',
    './fonts/pt-serif-cyrillic-ext-400-italic.woff2',
    './fonts/pt-serif-latin-700-italic.woff2',
    './fonts/pt-serif-cyrillic-700-italic.woff2',
    './fonts/pt-serif-cyrillic-ext-700-italic.woff2',
    './fonts/lora-latin-600-normal.woff2',
    './fonts/lora-cyrillic-600-normal.woff2',
    './fonts/lora-cyrillic-ext-600-normal.woff2',
    './fonts/lora-latin-700-normal.woff2',
    './fonts/lora-cyrillic-700-normal.woff2',
    './fonts/lora-cyrillic-ext-700-normal.woff2',
    './fonts/inter-latin-400-normal.woff2',
    './fonts/inter-cyrillic-400-normal.woff2',
    './fonts/inter-cyrillic-ext-400-normal.woff2',
    './fonts/inter-latin-500-normal.woff2',
    './fonts/inter-cyrillic-500-normal.woff2',
    './fonts/inter-cyrillic-ext-500-normal.woff2',
    './fonts/inter-latin-600-normal.woff2',
    './fonts/inter-cyrillic-600-normal.woff2',
    './fonts/inter-cyrillic-ext-600-normal.woff2',
    './icons/icon-192.png',
    './icons/icon-512.png',
    './icons/icon-maskable-512.png',
    './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_VERSION)
            .then((cache) => cache.addAll(APP_CORE)
                .then(() => Promise.allSettled(APP_OPTIONAL.map((url) => cache.add(url)))))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(
                keys.filter((key) => key.startsWith('link-shell-') && key !== CACHE_VERSION).map((key) => caches.delete(key))
            ))
            .then(() => self.clients.claim())
    );
});

const NAV_TIMEOUT_MS = 1500;
async function handleNavigate(event) {
    const req = event.request;
    const response = fetch(req);
    const path = new URL(req.url).pathname;
    const root = new URL(self.registration.scope).pathname;
    // Регистрируем запись до первого await, включая случай медленной сети.
    event.waitUntil(response.then(res => {
        if (!res.ok || (path !== root && path !== root+'index.html')) return;
        const copy = res.clone();
        return caches.open(CACHE_VERSION).then(cache=>cache.put('./index.html',copy));
    }).catch(()=>{}));
    const cached = await (await caches.open(CACHE_VERSION)).match('./index.html');
    if (!cached) return response;
    const timeout = new Promise(resolve=>setTimeout(()=>resolve(null),NAV_TIMEOUT_MS));
    const fresh = await Promise.race([response.catch(()=>null),timeout]);
    return fresh?.ok ? fresh : cached;
}

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (new URL(req.url).origin !== self.location.origin) return;
    if (req.method !== 'GET') return; // не трогаем POST к api и т.п.

    // Сама страница: сеть в приоритете (чтобы видеть свежую версию онлайн), но
    // если кэш есть, а сеть молчит дольше NAV_TIMEOUT_MS (плохой мобильный
    // интернет), открываем из кэша сразу; ответ сети всё равно дойдёт до кэша
    // и будет показан при следующем запуске.
    if (req.mode === 'navigate') {
        event.respondWith(handleNavigate(event));
        return;
    }

    // Всё остальное (иконки, шрифты, манифест) — кэш в приоритете, сеть как дополнение
    const cache = caches.open(CACHE_VERSION);
    const result = cache.then(async store => {
        const cached = await store.match(req);
        if (cached) return {response:cached};
        const response = await fetch(req);
        const copy = response.status===200 ? response.clone() : null;
        return {response,copy};
    });
    event.waitUntil(result.then(async ({copy})=>{
        if (copy) await (await cache).put(req,copy);
    }).catch(()=>{}));
    event.respondWith(result.then(({response})=>response));
});
