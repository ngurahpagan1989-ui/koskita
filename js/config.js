/**
 * Konfigurasi Supabase Client — Sistem Manajemen Kos All-in-One
 *
 * Cara Setup:
 * 1. Buka Supabase Dashboard -> Project Settings -> API.
 * 2. Salin "Project URL" ke SUPABASE_URL di bawah ini.
 * 3. Salin "anon / public key" ke SUPABASE_ANON_KEY di bawah ini.
 *
 * Alternatif: Anda juga bisa mengisi URL & Anon Key langsung melalui
 * tombol "Konfigurasi Koneksi" di layar Login (tersimpan di localStorage browser).
 */

const DEFAULT_SUPABASE_URL = 'https://YOUR-PROJECT-ID.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'YOUR-SUPABASE-ANON-KEY';

const STORAGE_KEYS = {
  URL: 'kosapp_supabase_url',
  KEY: 'kosapp_supabase_anon_key',
};

function readStorageItem(key) {
  try {
    return localStorage.getItem(key)?.trim() || '';
  } catch {
    return '';
  }
}

function isValidSupabaseUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:') return Boolean(parsed.hostname);
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function getSupabaseConfig() {
  const savedUrl = readStorageItem(STORAGE_KEYS.URL).replace(/\/+$/, '');
  const savedKey = readStorageItem(STORAGE_KEYS.KEY);

  const defaultUrl = String(DEFAULT_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const defaultKey = String(DEFAULT_SUPABASE_ANON_KEY || '').trim();

  const url = savedUrl || defaultUrl;
  const anonKey = savedKey || defaultKey;

  const isConfigured =
    Boolean(url && anonKey) &&
    !url.includes('YOUR-PROJECT-ID') &&
    !anonKey.includes('YOUR-SUPABASE-ANON-KEY') &&
    isValidSupabaseUrl(url);

  return {
    url,
    anonKey,
    isConfigured,
    source: savedUrl && savedKey ? 'localStorage' : 'config.js',
  };
}

export function saveSupabaseConfig(url, anonKey) {
  const cleanUrl = (url || '').trim().replace(/\/+$/, '');
  const cleanKey = (anonKey || '').trim();

  if (!cleanUrl || !isValidSupabaseUrl(cleanUrl)) {
    throw new Error('URL Supabase harus berupa URL HTTPS yang valid (contoh: https://<project-id>.supabase.co).');
  }
  if (!cleanKey || cleanKey.length < 20) {
    throw new Error('Anon Key Supabase tidak valid.');
  }

  try {
    localStorage.setItem(STORAGE_KEYS.URL, cleanUrl);
    localStorage.setItem(STORAGE_KEYS.KEY, cleanKey);
  } catch {
    throw new Error('Browser tidak mengizinkan penyimpanan konfigurasi ke localStorage.');
  }
}

export function clearSavedSupabaseConfig() {
  try {
    localStorage.removeItem(STORAGE_KEYS.URL);
    localStorage.removeItem(STORAGE_KEYS.KEY);
  } catch {
    // Abaikan jika storage diblokir browser
  }
}

export function createSupabaseClient() {
  const { url, anonKey, isConfigured } = getSupabaseConfig();

  if (!isConfigured) {
    return null;
  }

  if (!window.supabase || typeof window.supabase.createClient !== 'function') {
    throw new Error(
      'Supabase JS SDK belum termuat. Periksa koneksi internet Anda karena SDK dimuat melalui CDN.'
    );
  }

  return window.supabase.createClient(url, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
}

// Default instance untuk diimpor langsung oleh app.js
export let supabase = createSupabaseClient();

export function reinitSupabaseClient() {
  supabase = createSupabaseClient();
  return supabase;
}
