// LINK — service worker: минимальный офлайн-кэш "оболочки" приложения.
// Сам текст книги никогда не кэшируется здесь — он либо в IndexedDB (см. index.html),
// либо загружается пользователем заново; сервис-воркер отвечает только за то,
// чтобы САМО приложение открывалось без сети.

const CACHE_VERSION = 'link-shell-v33';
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

const NAV_TIMEOUT_MS = 4000;
async function handleNavigate(event) {
    const req = event.request;
    const network = fetch(req).then((res) => {
        // Все адреса глав (?book=&chapter=) — одна и та же страница: храним одну
        // свежую копию, именно её потом и отдаём офлайн
        const path = new URL(req.url).pathname;
        const root = new URL(self.registration.scope).pathname;
        if (res && res.ok && (path === root || path === root + 'index.html')) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put('./index.html', copy));
        }
        return res;
    });
    event.waitUntil(network.catch(() => {}));   // дать воркеру дописать кэш, даже если ответили из кэша
    const cached = await caches.match('./index.html');
    if (!cached) return network;                // кэша нет (первый запуск) — ждём сеть сколько нужно
    const timeout = new Promise((resolve) => setTimeout(() => resolve(null), NAV_TIMEOUT_MS));
    const res = await Promise.race([network.catch(() => null), timeout]);
    return res || cached;
}

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (new URL(req.url).origin !== self.location.origin) return;
    if (req.method !== 'GET') return; // не трогаем POST к api.groq.com и т.п.

    // Сама страница: сеть в приоритете (чтобы видеть свежую версию онлайн), но
    // если кэш есть, а сеть молчит дольше NAV_TIMEOUT_MS (плохой мобильный
    // интернет), открываем из кэша сразу; ответ сети всё равно дойдёт до кэша
    // и будет показан при следующем запуске.
    if (req.mode === 'navigate') {
        event.respondWith(handleNavigate(event));
        return;
    }

    // Всё остальное (иконки, шрифты, манифест) — кэш в приоритете, сеть как дополнение
    event.respondWith(
        caches.match(req).then((cached) => {
            if (cached) return cached;
            return fetch(req).then((res) => {
                if (res && res.status === 200) {
                    const copy = res.clone(); // сразу, пока тело ответа не прочитано
                    caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
                }
                return res;
            }).catch(() => cached || Response.error());
        })
    );
});
