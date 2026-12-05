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

export function getSupabaseConfig() {
  const savedUrl = localStorage.getItem(STORAGE_KEYS.URL)?.trim();
  const savedKey = localStorage.getItem(STORAGE_KEYS.KEY)?.trim();

  const url = savedUrl || DEFAULT_SUPABASE_URL;
  const anonKey = savedKey || DEFAULT_SUPABASE_ANON_KEY;

  const isConfigured =
    Boolean(url && anonKey) &&
    !url.includes('YOUR-PROJECT-ID') &&
    !anonKey.includes('YOUR-SUPABASE-ANON-KEY') &&
    /^https:\/\/.+\.supabase\.co$/i.test(url);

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

  if (!cleanUrl || !/^https:\/\/.+\.supabase\.co$/i.test(cleanUrl)) {
    throw new Error('URL Supabase harus berformat https://<project-id>.supabase.co');
  }
  if (!cleanKey || cleanKey.length < 20) {
    throw new Error('Anon Key Supabase tidak valid.');
  }

  localStorage.setItem(STORAGE_KEYS.URL, cleanUrl);
  localStorage.setItem(STORAGE_KEYS.KEY, cleanKey);
}

export function clearSavedSupabaseConfig() {
  localStorage.removeItem(STORAGE_KEYS.URL);
  localStorage.removeItem(STORAGE_KEYS.KEY);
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
