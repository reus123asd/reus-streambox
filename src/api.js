// ─── IPTV Backend API Client ──────────────────────────────────────────────────
// Cambia BACKEND_URL_DEFAULT a la URL de tu backend desplegado.
// El usuario también puede configurarla desde la pantalla de login.
export const BACKEND_URL_DEFAULT = 'https://iptv-backend-ysv2.onrender.com';

const STORAGE_TOKEN_KEY = 'iptv_auth_token';
const STORAGE_URL_KEY = 'iptv_backend_url';
const STORAGE_USER_KEY = 'iptv_auth_user';

// ─── Persistencia ─────────────────────────────────────────────────────────────

export function getBackendUrl() {
    return localStorage.getItem(STORAGE_URL_KEY) || BACKEND_URL_DEFAULT;
}

export function setBackendUrl(url) {
    localStorage.setItem(STORAGE_URL_KEY, url.replace(/\/$/, ''));
}

export function getToken() {
    return localStorage.getItem(STORAGE_TOKEN_KEY);
}

export function getStoredUser() {
    try {
        return JSON.parse(localStorage.getItem(STORAGE_USER_KEY));
    } catch {
        return null;
    }
}

export function saveSession(token, user) {
    localStorage.setItem(STORAGE_TOKEN_KEY, token);
    localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(user));
}

export function clearSession() {
    localStorage.removeItem(STORAGE_TOKEN_KEY);
    localStorage.removeItem(STORAGE_USER_KEY);
}

// Verifica si el JWT guardado aún no expiró (sin llamar al backend)
export function isTokenValid() {
    const token = getToken();
    if (!token) return false;
    try {
        const payload = JSON.parse(atob(token.split('.')[1]));
        return payload.exp * 1000 > Date.now();
    } catch {
        return false;
    }
}

// ─── Request helper ────────────────────────────────────────────────────────────

async function request(path, options = {}) {
    const base = getBackendUrl();
    const token = getToken();

    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (options.headers) Object.assign(headers, options.headers);

    const res = await fetch(`${base}${path}`, {
        ...options,
        headers,
    });

    const data = await res.json().catch(() => ({ ok: false, error: 'Respuesta inválida del servidor' }));

    if (!res.ok) {
        throw new Error(data.error || `Error ${res.status}`);
    }
    return data;
}

// ─── Auth ──────────────────────────────────────────────────────────────────────

export async function login(username, password) {
    const data = await request('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
    });
    saveSession(data.token, { username: data.username, role: data.role });
    return data;
}

export async function register(username, password) {
    const data = await request('/auth/register', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
    });
    saveSession(data.token, { username: data.username, role: data.role });
    return data;
}

// ─── Canales ───────────────────────────────────────────────────────────────────

export async function fetchChannels() {
    const data = await request('/api/channels');
    return data.channels || [];
}

export async function refreshChannels() {
    return request('/api/refresh', { method: 'POST' });
}

export async function checkHealth() {
    return request('/health');
}
