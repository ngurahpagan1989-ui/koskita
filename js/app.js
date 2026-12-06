/**
 * Sistem Manajemen Kos All-in-One — Fase 1 (MVP Core)
 * Terhubung penuh ke Supabase Auth & PostgreSQL Client SDK.
 */

import {
  supabase as initialSupabase,
  getSupabaseConfig,
  saveSupabaseConfig,
  clearSavedSupabaseConfig,
  reinitSupabaseClient,
} from './config.js';

let supabase = initialSupabase;

// =============================================================================
// APPLICATION STATE
// =============================================================================
const state = {
  user: null,
  authMode: 'login', // 'login' | 'register'
  activeTab: 'ringkasan',
  activeSubtab: 'kontrak',
  selectedPropertyId: 'all',
  overviewMonth: getCurrentMonthValue(),

  // Filters
  roomStatusFilter: 'all',
  roomSearch: '',
  leaseFilter: 'active',
  leaseSearch: '',
  tenantFilter: 'all',
  tenantSearch: '',
  invoiceMonth: getCurrentMonthValue(),
  invoiceShowAllMonths: false,
  invoiceStatusFilter: 'all',
  invoiceSearch: '',

  // Live Database Records (Supabase)
  properties: [],
  rooms: [],
  tenants: [],
  leases: [],
  invoices: [],
  tenantEvents: [],
  localTenantEvents: [],
  tenantEventsTableReady: true,

  // Calendar State
  calendarViewMode: 'monthly', // 'monthly' | 'yearly'
  calendarMonth: getCurrentMonthValue(),
  calendarYear: new Date().getFullYear(),
  calendarSelectedDate: getTodayDateValue(),
  calendarTenantId: 'all',
  calendarRosterSearch: '',
  calendarRosterFilter: 'all',

  // Stay Duration & Prorata Calculator State
  stayCalcMode: 'cycle', // 'cycle' | 'month' | 'custom'
  stayCalcPricingMode: 'half_month', // 'half_month' | 'prorata_exact' | 'daily_custom'
  stayHalfThreshold: 15,
  stayCustomDailyRate: 50000,
  stayCalcInclusive: true,
  staySimEndByTenant: {},
  stayCustomStartByTenant: {},
};

let confirmResolver = null;
let authSubscription = null;

// =============================================================================
// UTILITY & FORMATTING HELPERS
// =============================================================================
const $ = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatRupiah(amount) {
  const num = Number(amount) || 0;
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(num);
}

function formatNumber(val) {
  const num = Number(val) || 0;
  return new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 2,
  }).format(num);
}

function toNonNegativeNumber(val) {
  const num = Number(val);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function getCurrentMonthValue() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function getTodayDateValue() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isValidPeriodMonth(periodStr) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(periodStr || '').trim());
}

function parseLocalDate(dateStr) {
  if (!dateStr) return null;
  const raw = String(dateStr).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const [y, m, d] = raw.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  const dt = new Date(raw);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function toLocalDateKey(dateInput) {
  if (!dateInput) return '';
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim())) {
    return dateInput.trim();
  }
  const dt = dateInput instanceof Date ? dateInput : parseLocalDate(dateInput);
  if (!dt || Number.isNaN(dt.getTime())) return '';
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getDaysInMonth(year, month1Based) {
  return new Date(year, month1Based, 0).getDate();
}

function shiftMonthValue(monthStr, delta) {
  const base = isValidPeriodMonth(monthStr) ? monthStr : getCurrentMonthValue();
  const [y, m] = base.split('-').map(Number);
  const dt = new Date(y, m - 1 + delta, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

function diffDaysBetweenKeys(fromKey, toKey) {
  const a = parseLocalDate(fromKey);
  const b = parseLocalDate(toKey);
  if (!a || !b) return 0;
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

function addDaysToKey(dateKey, deltaDays) {
  const dt = parseLocalDate(dateKey);
  if (!dt) return '';
  dt.setDate(dt.getDate() + deltaDays);
  return toLocalDateKey(dt);
}

function countOccupiedDays(startKey, endKey, inclusive = true) {
  if (!startKey || !endKey || endKey < startKey) return 0;
  const diff = diffDaysBetweenKeys(startKey, endKey);
  return inclusive ? diff + 1 : Math.max(0, diff);
}

function formatDueCountdown(dateKey, todayKey = getTodayDateValue()) {
  const diff = diffDaysBetweenKeys(todayKey, dateKey);
  if (diff === 0) return 'Hari ini';
  if (diff > 0) return `H-${diff}`;
  return `Lewat ${Math.abs(diff)} hr`;
}

function getInvoiceDueDateKey(inv, lease) {
  if (!inv?.period_month || !isValidPeriodMonth(inv.period_month)) return '';
  const [y, m] = inv.period_month.split('-').map(Number);
  const dueDay = Math.min(Math.max(1, Number(lease?.due_day) || 1), getDaysInMonth(y, m));
  return `${inv.period_month}-${String(dueDay).padStart(2, '0')}`;
}

function isInvoiceOverdue(inv, lease, todayKey = getTodayDateValue()) {
  if (!inv || inv.status === 'lunas') return false;
  if (inv.status === 'jatuh_tempo') return true;
  if (inv.status === 'belum_bayar') {
    const dueKey = getInvoiceDueDateKey(inv, lease);
    return Boolean(dueKey && dueKey < todayKey);
  }
  return false;
}

function sanitizeUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return '';
  } catch {
    return '';
  }
}

function formatPeriodMonth(periodStr) {
  if (!periodStr || !isValidPeriodMonth(periodStr)) return periodStr || '-';
  const [year, month] = periodStr.split('-').map(Number);
  const date = new Date(year, month - 1, 1);
  return new Intl.DateTimeFormat('id-ID', {
    month: 'long',
    year: 'numeric',
  }).format(date);
}

function formatDateID(dateStr) {
  if (!dateStr) return '-';
  const date = parseLocalDate(dateStr);
  if (!date) return dateStr;
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

function formatLongDateID(dateStr) {
  if (!dateStr) return '-';
  const date = parseLocalDate(dateStr);
  if (!date) return dateStr;
  return new Intl.DateTimeFormat('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

function normalizeWhatsAppPhone(phone) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) {
    digits = '62' + digits.slice(1);
  } else if (digits.startsWith('8')) {
    digits = '62' + digits;
  }
  return digits.length >= 8 ? digits : '';
}

function getFriendlyError(error) {
  if (!error) return 'Terjadi kesalahan yang tidak diketahui.';
  const code = error.code || '';
  const msg = String(error.message || error.error_description || '');

  if (code === '23505') {
    if (msg.includes('rooms_property_number_unique')) {
      return 'Nomor kamar tersebut sudah terdaftar di properti ini.';
    }
    if (msg.includes('idx_leases_one_active_per_room')) {
      return 'Kamar ini masih memiliki kontrak aktif. Akhiri kontrak lama terlebih dahulu.';
    }
    if (msg.includes('invoices_lease_period_unique')) {
      return 'Tagihan untuk kontrak dan periode bulan tersebut sudah dibuat.';
    }
    return 'Data duplikat terdeteksi di database.';
  }

  if (code === '23503') {
    return 'Data tidak dapat dihapus karena masih terhubung dengan kontrak atau tagihan.';
  }

  if (code === '23514') {
    return 'Format atau nilai input tidak memenuhi aturan validasi database. Periksa kembali isian formulir.';
  }

  if (code === '42P01' || code === 'PGRST205') {
    return 'Tabel database belum ditemukan. Jalankan file schema.sql di SQL Editor Supabase terlebih dahulu.';
  }

  if (
    code === '42501' ||
    msg.toLowerCase().includes('permission denied') ||
    msg.toLowerCase().includes('row-level security')
  ) {
    return 'Izin akses database ditolak (42501). Jalankan ulang file schema.sql terbaru (termasuk bagian GRANT & RLS) di SQL Editor Supabase, lalu muat ulang aplikasi.';
  }

  if (msg.toLowerCase().includes('invalid login credentials')) {
    return 'Email atau kata sandi salah. Periksa kembali kredensial Anda.';
  }
  if (msg.toLowerCase().includes('email not confirmed')) {
    return 'Email belum dikonfirmasi. Cek kotak masuk Anda atau nonaktifkan konfirmasi email di Supabase Auth.';
  }
  if (msg.toLowerCase().includes('user already registered')) {
    return 'Email ini sudah terdaftar. Silakan masuk menggunakan tab Masuk Admin.';
  }

  return msg || 'Gagal memproses permintaan ke Supabase.';
}

function showToast(message, type = 'info', duration = 4200) {
  const container = $('toastContainer');
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `<div class="toast-body">${escapeHtml(message)}</div>`;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(16px)';
    toast.style.transition = 'all 0.22s ease';
    setTimeout(() => toast.remove(), 240);
  }, duration);
}

function setButtonLoading(button, isLoading, loadingText = 'Menyimpan...') {
  if (!button) return;
  if (isLoading) {
    if (!button.dataset.originalHtml) {
      button.dataset.originalHtml = button.innerHTML;
    }
    button.disabled = true;
    button.innerHTML = `<span class="spinner"></span><span>${escapeHtml(loadingText)}</span>`;
  } else {
    button.disabled = false;
    if (button.dataset.originalHtml) {
      button.innerHTML = button.dataset.originalHtml;
      delete button.dataset.originalHtml;
    }
  }
}

// =============================================================================
// MODAL & CONFIRMATION HELPERS
// =============================================================================
function openModal(modalId) {
  const el = $(modalId);
  if (!el) return;
  el.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  const body = el.querySelector ? el.querySelector('.modal-body') : null;
  if (body) body.scrollTop = 0;
}

function closeModal(modalId) {
  const el = $(modalId);
  if (!el) return;
  el.classList.add('hidden');
  const stillOpen = document.querySelector('.modal-backdrop:not(.hidden)');
  if (!stillOpen) {
    document.body.style.overflow = '';
  }
}

function showConfirm({ title = 'Konfirmasi', message = 'Apakah Anda yakin?', okText = 'Ya, Lanjutkan', danger = true }) {
  return new Promise((resolve) => {
    confirmResolver = resolve;
    $('confirmTitle').textContent = title;
    $('confirmMessage').textContent = message;
    const okBtn = $('btnConfirmOk');
    okBtn.textContent = okText;
    okBtn.className = danger ? 'btn btn-danger btn-sm' : 'btn btn-primary btn-sm';
    openModal('modalConfirm');
  });
}

function resolveConfirm(result) {
  closeModal('modalConfirm');
  if (confirmResolver) {
    const fn = confirmResolver;
    confirmResolver = null;
    fn(result);
  }
}

// =============================================================================
// DATA LOOKUP HELPERS
// =============================================================================
function getPropertyById(id) {
  return state.properties.find((p) => p.id === id) || null;
}

function getRoomById(id) {
  return state.rooms.find((r) => r.id === id) || null;
}

function getTenantById(id) {
  return state.tenants.find((t) => t.id === id) || null;
}

function getLeaseById(id) {
  return state.leases.find((l) => l.id === id) || null;
}

function getActiveLeaseForRoom(roomId) {
  return state.leases.find((l) => l.room_id === roomId && l.is_active) || null;
}

function getFilteredRoomsByGlobalProperty() {
  if (state.selectedPropertyId === 'all') return state.rooms;
  return state.rooms.filter((r) => r.property_id === state.selectedPropertyId);
}

function getFilteredLeasesByGlobalProperty() {
  if (state.selectedPropertyId === 'all') return state.leases;
  const roomIds = new Set(getFilteredRoomsByGlobalProperty().map((r) => r.id));
  return state.leases.filter((l) => roomIds.has(l.room_id));
}

function getFilteredInvoicesByGlobalProperty() {
  if (state.selectedPropertyId === 'all') return state.invoices;
  const leaseIds = new Set(getFilteredLeasesByGlobalProperty().map((l) => l.id));
  return state.invoices.filter((i) => leaseIds.has(i.lease_id));
}

// =============================================================================
// STATUS BADGE RENDERERS
// =============================================================================
function renderRoomStatusBadge(status) {
  const map = {
    kosong: ['badge-success', 'Kosong'],
    terisi: ['badge-info', 'Terisi'],
    perbaikan: ['badge-warning', 'Perbaikan'],
  };
  const [cls, label] = map[status] || ['badge-neutral', status];
  return `<span class="badge ${cls}">${escapeHtml(label)}</span>`;
}

function renderTenantStatusBadge(status) {
  const map = {
    aktif: ['badge-success', 'Aktif'],
    waiting_list: ['badge-warning', 'Waiting List'],
    alumni: ['badge-neutral', 'Alumni'],
  };
  const [cls, label] = map[status] || ['badge-neutral', status];
  return `<span class="badge ${cls}">${escapeHtml(label)}</span>`;
}

function renderDepositStatusBadge(status) {
  const map = {
    dipegang: ['badge-info', 'Dipegang'],
    dikembalikan: ['badge-neutral', 'Dikembalikan'],
    dipotong_kerusakan: ['badge-danger', 'Dipotong Kerusakan'],
  };
  const [cls, label] = map[status] || ['badge-neutral', status];
  return `<span class="badge ${cls}">${escapeHtml(label)}</span>`;
}

function renderInvoiceStatusBadge(status) {
  const map = {
    belum_bayar: ['badge-warning', 'Belum Bayar'],
    menunggu_verifikasi: ['badge-info', 'Verifikasi'],
    lunas: ['badge-success', 'Lunas'],
    jatuh_tempo: ['badge-danger', 'Jatuh Tempo'],
  };
  const [cls, label] = map[status] || ['badge-neutral', status];
  return `<span class="badge ${cls}">${escapeHtml(label)}</span>`;
}

// =============================================================================
// SUPABASE CONFIG & AUTHENTICATION
// =============================================================================
function updateConfigStatusUI() {
  const cfg = getSupabaseConfig();
  const warningBox = $('configWarningBox');
  const statusLabel = $('configStatusLabel');

  if (cfg.isConfigured) {
    warningBox.classList.add('hidden');
    const host = cfg.url.replace(/^https?:\/\//, '');
    statusLabel.textContent = `Terhubung: ${host}`;
  } else {
    warningBox.classList.remove('hidden');
    statusLabel.textContent = 'Status: Belum dikonfigurasi';
  }
}

function openConfigModal() {
  const cfg = getSupabaseConfig();
  $('cfgSupabaseUrl').value = cfg.isConfigured ? cfg.url : '';
  $('cfgSupabaseKey').value = cfg.isConfigured ? cfg.anonKey : '';
  openModal('modalConfig');
}

function getLocalEventsStorageKey() {
  const uid = state.user?.id || 'anon';
  return `kosapp_local_tenant_events_${uid}`;
}

function loadLocalTenantEvents() {
  try {
    const raw = localStorage.getItem(getLocalEventsStorageKey());
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalTenantEvents(events) {
  state.localTenantEvents = Array.isArray(events) ? events : [];
  try {
    localStorage.setItem(getLocalEventsStorageKey(), JSON.stringify(state.localTenantEvents));
  } catch {
    // Abaikan jika localStorage tidak tersedia
  }
}

function resetAppDataState() {
  state.properties = [];
  state.rooms = [];
  state.tenants = [];
  state.leases = [];
  state.invoices = [];
  state.tenantEvents = [];
  state.localTenantEvents = [];
  state.tenantEventsTableReady = true;
  state.selectedPropertyId = 'all';
  state.calendarTenantId = 'all';
  state.staySimEndByTenant = {};
  state.stayCustomStartByTenant = {};
}

async function handleConfigSubmit(e) {
  e.preventDefault();
  try {
    saveSupabaseConfig($('cfgSupabaseUrl').value, $('cfgSupabaseKey').value);
    state.user = null;
    resetAppDataState();
    supabase = reinitSupabaseClient();
    updateConfigStatusUI();
    closeModal('modalConfig');
    showToast('Konfigurasi Supabase tersimpan. Menghubungkan sesi...', 'success');
    await initAuthListener();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handleResetConfig() {
  clearSavedSupabaseConfig();
  state.user = null;
  resetAppDataState();
  supabase = reinitSupabaseClient();
  updateConfigStatusUI();
  closeModal('modalConfig');
  showToast('Konfigurasi lokal dihapus. Kembali menggunakan js/config.js.', 'info');
  await initAuthListener();
}

function setAuthMode(mode) {
  state.authMode = mode;
  const isLogin = mode === 'login';
  $('btnAuthTabLogin').classList.toggle('active', isLogin);
  $('btnAuthTabRegister').classList.toggle('active', !isLogin);
  $('btnAuthTabLogin').setAttribute('aria-selected', String(isLogin));
  $('btnAuthTabRegister').setAttribute('aria-selected', String(!isLogin));
  $('btnAuthSubmit').textContent = isLogin ? 'Masuk ke Dashboard' : 'Daftar Akun Admin';
  $('authPassword').autocomplete = isLogin ? 'current-password' : 'new-password';
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  if (!supabase) {
    showToast('Harap isi konfigurasi Supabase terlebih dahulu.', 'warning');
    openConfigModal();
    return;
  }

  const email = $('authEmail').value.trim();
  const password = $('authPassword').value;
  const submitBtn = $('btnAuthSubmit');

  setButtonLoading(submitBtn, true, state.authMode === 'login' ? 'Memproses masuk...' : 'Mendaftarkan akun...');

  let switchToLoginAfterSignUp = false;

  try {
    if (state.authMode === 'login') {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      if (data?.user) {
        showToast('Berhasil masuk ke Dashboard Admin.', 'success');
      }
    } else {
      const { data, error } = await supabase.auth.signUp({ email, password });
      if (error) throw error;
      if (data?.session) {
        showToast('Akun admin berhasil dibuat dan langsung masuk!', 'success');
      } else {
        showToast('Pendaftaran berhasil! Cek email Anda untuk verifikasi sebelum masuk.', 'info', 6000);
        switchToLoginAfterSignUp = true;
      }
    }
  } catch (err) {
    showToast(getFriendlyError(err), 'error', 5500);
  } finally {
    setButtonLoading(submitBtn, false);
    if (switchToLoginAfterSignUp) {
      setAuthMode('login');
    }
  }
}

async function handleLogout() {
  if (!supabase) return;
  const confirmed = await showConfirm({
    title: 'Keluar dari Aplikasi',
    message: 'Anda akan keluar dari sesi Admin KosKita. Lanjutkan?',
    okText: 'Keluar',
    danger: false,
  });
  if (!confirmed) return;

  const { error } = await supabase.auth.signOut();
  if (error) {
    showToast(getFriendlyError(error), 'error');
    return;
  }
  showToast('Anda telah keluar.', 'info');
}

async function initAuthListener() {
  if (authSubscription) {
    authSubscription.unsubscribe();
    authSubscription = null;
  }

  updateConfigStatusUI();

  if (!supabase) {
    state.user = null;
    $('loadingOverlay').classList.add('hidden');
    $('appShell').classList.add('hidden');
    $('authScreen').classList.remove('hidden');
    return;
  }

  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    await handleSessionChange(data.session);

    const { data: subData } = supabase.auth.onAuthStateChange((_event, session) => {
      setTimeout(() => {
        handleSessionChange(session).catch((err) => {
          showToast(getFriendlyError(err), 'error');
        });
      }, 0);
    });
    authSubscription = subData.subscription;
  } catch (err) {
    showToast(getFriendlyError(err), 'error');
    $('loadingOverlay').classList.add('hidden');
    $('authScreen').classList.remove('hidden');
  }
}

async function handleSessionChange(session) {
  const prevUserId = state.user?.id || null;
  state.user = session?.user || null;

  if (state.user) {
    $('authScreen').classList.add('hidden');
    $('appShell').classList.remove('hidden');

    const email = state.user.email || 'Admin';
    $('adminEmailDisplay').textContent = email;
    $('adminAvatar').textContent = email.charAt(0).toUpperCase();

    if (prevUserId !== state.user.id) {
      await loadAllData();
    }
  } else {
    resetAppDataState();
    $('appShell').classList.add('hidden');
    $('authScreen').classList.remove('hidden');
  }

  $('loadingOverlay').classList.add('hidden');
}

// =============================================================================
// LOAD ALL DATA FROM SUPABASE
// =============================================================================
async function loadAllData(showSuccessToast = false) {
  if (!supabase || !state.user) return;

  try {
    const [propRes, roomRes, tenantRes, leaseRes, invoiceRes, eventsRes] = await Promise.all([
      supabase.from('properties').select('*').order('created_at', { ascending: true }),
      supabase.from('rooms').select('*').order('room_number', { ascending: true }),
      supabase.from('tenants').select('*').order('created_at', { ascending: false }),
      supabase.from('leases').select('*').order('created_at', { ascending: false }),
      supabase.from('invoices').select('*').order('period_month', { ascending: false }).order('created_at', { ascending: false }),
      supabase.from('tenant_events').select('*').order('event_date', { ascending: true }).order('created_at', { ascending: true }),
    ]);

    const firstError =
      propRes.error || roomRes.error || tenantRes.error || leaseRes.error || invoiceRes.error;
    if (firstError) throw firstError;

    if (eventsRes.error) {
      if (eventsRes.error.code === '42P01' || eventsRes.error.code === 'PGRST205') {
        state.tenantEvents = [];
        state.tenantEventsTableReady = false;
      } else {
        throw eventsRes.error;
      }
    } else {
      state.tenantEvents = eventsRes.data || [];
      state.tenantEventsTableReady = true;
    }

    state.properties = propRes.data || [];
    state.rooms = roomRes.data || [];
    state.tenants = tenantRes.data || [];
    state.leases = leaseRes.data || [];
    state.invoices = invoiceRes.data || [];

    // Muat agenda lokal fallback & bersihkan agenda lokal untuk penyewa yang sudah dihapus
    const validTenantIds = new Set(state.tenants.map((t) => t.id));
    const localStored = loadLocalTenantEvents().filter((ev) => validTenantIds.has(ev.tenant_id));
    saveLocalTenantEvents(localStored);

    // Pastikan property & tenant filter tetap valid
    if (
      state.selectedPropertyId !== 'all' &&
      !state.properties.some((p) => p.id === state.selectedPropertyId)
    ) {
      state.selectedPropertyId = 'all';
    }
    if (
      state.calendarTenantId !== 'all' &&
      !state.tenants.some((t) => t.id === state.calendarTenantId)
    ) {
      state.calendarTenantId = 'all';
    }

    renderAll();

    if (showSuccessToast) {
      showToast('Data berhasil disinkronkan dari Supabase.', 'success');
    }
  } catch (err) {
    showToast(getFriendlyError(err), 'error', 6500);
  }
}

// =============================================================================
// NAVIGATION & TAB SWITCHING
// =============================================================================
const TAB_META = {
  ringkasan: {
    title: 'Ringkasan',
    subtitle: 'Pantau okupansi, pendapatan sewa, tagihan, dan kas deposit terpisah',
  },
  kamar: {
    title: 'Manajemen Kamar',
    subtitle: 'Kelola unit kamar, tarif listrik/air, fasilitas, dan status ketersediaan',
  },
  penyewa: {
    title: 'Penyewa & Kontrak',
    subtitle: 'Data penghuni, waiting list, kontrak sewa aktif, dan catatan deposit',
  },
  tagihan: {
    title: 'Tagihan & WhatsApp',
    subtitle: 'Kalkulator meteran otomatis dan kirim rincian tagihan 1-klik ke WhatsApp',
  },
  kalender: {
    title: 'Kalender Penghuni',
    subtitle: 'Pantau jatuh tempo sewa, check-in/out, pembayaran, dan agenda setiap penghuni',
  },
};

function switchTab(tabName) {
  if (!TAB_META[tabName]) return;
  state.activeTab = tabName;

  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });

  $('pageTitle').textContent = TAB_META[tabName].title;
  $('pageSubtitle').textContent = TAB_META[tabName].subtitle;

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function switchSubtab(subtabName) {
  state.activeSubtab = subtabName;
  document.querySelectorAll('[data-subtab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.subtab === subtabName);
  });
  $('subtab-kontrak').classList.toggle('hidden', subtabName !== 'kontrak');
  $('subtab-daftar_penyewa').classList.toggle('hidden', subtabName !== 'daftar_penyewa');
}

// =============================================================================
// MASTER RENDERER
// =============================================================================
function renderAll() {
  calendarEventRegistry.clear();
  renderPropertySelector();
  renderSidebarBadges();
  renderOverview();
  renderRooms();
  renderLeases();
  renderTenants();
  renderInvoices();
  renderCalendar();
}

function renderPropertySelector() {
  const select = $('globalPropertySelect');
  const current = state.selectedPropertyId;
  select.innerHTML =
    '<option value="all">Semua Properti</option>' +
    state.properties
      .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`)
      .join('');
  select.value = current;
  if (!select.value) select.value = 'all';
}

function renderSidebarBadges() {
  const rooms = getFilteredRoomsByGlobalProperty();
  const invoices = getFilteredInvoicesByGlobalProperty();
  const unpaidCount = invoices.filter((i) => i.status !== 'lunas').length;

  const currentMonth = getCurrentMonthValue();
  const [yr, mo] = currentMonth.split('-').map(Number);
  // Selalu hitung seluruh penghuni sesuai filter properti agar badge tidak menyusut saat melihat kalender 1 penghuni
  const currentCalEvents = buildCalendarMonthEvents(yr, mo, { tenantId: 'all' });
  const calActionCount = currentCalEvents.filter(
    (ev) =>
      ev.kind === 'due_unpaid' ||
      ev.kind === 'due_overdue' ||
      ev.kind === 'due_pending' ||
      ev.kind === 'due_verify' ||
      (ev.kind === 'agenda' && !ev.isDone)
  ).length;

  $('navBadgeKamar').textContent = String(rooms.length);
  $('navBadgeTagihan').textContent = String(unpaidCount);
  $('navBadgeKalender').textContent = String(calActionCount);
}

// =============================================================================
// TAB 1: RINGKASAN (OVERVIEW)
// =============================================================================
function renderOverview() {
  const rooms = getFilteredRoomsByGlobalProperty();
  const leases = getFilteredLeasesByGlobalProperty();
  const invoices = getFilteredInvoicesByGlobalProperty();
  const month = state.overviewMonth;

  // Onboarding Banner
  const banner = $('onboardingBanner');
  if (state.properties.length === 0) {
    banner.classList.remove('hidden');
    $('onboardingTitle').textContent = 'Langkah 1: Tambahkan Properti Kos Anda';
    $('onboardingDesc').textContent =
      'Buat properti kos pertama lengkap dengan info rekening/QRIS agar Anda bisa mulai menambahkan kamar dan tagihan.';
    $('btnOnboardingAction').textContent = '+ Tambah Properti Kos';
    $('btnOnboardingAction').dataset.action = 'property';
  } else if (state.rooms.length === 0) {
    banner.classList.remove('hidden');
    $('onboardingTitle').textContent = 'Langkah 2: Tambahkan Unit Kamar Pertama';
    $('onboardingDesc').textContent =
      'Properti sudah siap! Sekarang tambahkan unit kamar beserta harga sewa bulanan dan tarif listrik/air.';
    $('btnOnboardingAction').textContent = '+ Tambah Kamar Pertama';
    $('btnOnboardingAction').dataset.action = 'room';
  } else {
    banner.classList.add('hidden');
  }

  // KPI 1: Okupansi Kamar
  const totalRooms = rooms.length;
  const occupiedCount = rooms.filter((r) => r.status === 'terisi').length;
  const emptyCount = rooms.filter((r) => r.status === 'kosong').length;
  const repairCount = rooms.filter((r) => r.status === 'perbaikan').length;
  const occupancyPct = totalRooms > 0 ? Math.round((occupiedCount / totalRooms) * 100) : 0;

  $('kpiOccupancyValue').textContent = `${occupiedCount} / ${totalRooms}`;
  $('kpiOccupancySub').textContent = `${occupancyPct}% terisi · ${emptyCount} kosong · ${repairCount} perbaikan`;

  // KPI 2: Pendapatan Sewa Lunas (Periode Dipilih — TIDAK termasuk deposit)
  const monthInvoices = invoices.filter((i) => i.period_month === month);
  const paidInvoices = monthInvoices.filter((i) => i.status === 'lunas');
  const paidTotal = paidInvoices.reduce((acc, i) => acc + Number(i.total_amount || 0), 0);

  $('kpiRevenueValue').textContent = formatRupiah(paidTotal);
  $('kpiRevenueSub').textContent = `${paidInvoices.length} tagihan lunas (${formatPeriodMonth(month)})`;

  // KPI 3: Tagihan Belum Lunas (semua periode aktif yang belum lunas)
  const unpaidInvoices = invoices
    .filter((i) => i.status !== 'lunas')
    .sort((a, b) => {
      const leaseA = getLeaseById(a.lease_id);
      const leaseB = getLeaseById(b.lease_id);
      const rank = (inv, lease) => {
        if (isInvoiceOverdue(inv, lease)) return 0;
        if (inv.status === 'menunggu_verifikasi') return 1;
        return 2;
      };
      const diff = rank(a, leaseA) - rank(b, leaseB);
      if (diff !== 0) return diff;
      return String(a.period_month || '').localeCompare(String(b.period_month || ''));
    });
  const unpaidTotal = unpaidInvoices.reduce((acc, i) => acc + Number(i.total_amount || 0), 0);

  $('kpiUnpaidValue').textContent = formatRupiah(unpaidTotal);
  $('kpiUnpaidSub').textContent = `${unpaidInvoices.length} tagihan menunggu pembayaran`;

  // KPI 4: Kas Deposit Dipegang (Terpisah dari omzet)
  const heldDeposits = leases.filter((l) => l.deposit_status === 'dipegang');
  const heldDepositTotal = heldDeposits.reduce((acc, l) => acc + Number(l.deposit_amount || 0), 0);

  $('kpiDepositValue').textContent = formatRupiah(heldDepositTotal);
  $('kpiDepositSub').innerHTML = `<span class="tag-pill">Terpisah dari Omzet</span> <span>${heldDeposits.length} kontrak</span>`;

  // List Tagihan Belum Lunas di Ringkasan
  const unpaidEl = $('overviewUnpaidList');
  if (unpaidInvoices.length === 0) {
    unpaidEl.innerHTML = `
      <div class="empty-state" style="padding: 1.8rem 1rem;">
        <h4>Semua tagihan beres!</h4>
        <p>Belum ada tagihan yang menunggu pembayaran saat ini.</p>
      </div>
    `;
  } else {
    unpaidEl.innerHTML = unpaidInvoices
      .slice(0, 6)
      .map((inv) => {
        const lease = getLeaseById(inv.lease_id);
        const room = lease ? getRoomById(lease.room_id) : null;
        const tenant = lease ? getTenantById(lease.tenant_id) : null;
        const overdue = isInvoiceOverdue(inv, lease);
        return `
          <div class="compact-item">
            <div class="compact-item-info">
              <div class="cell-main">
                Kamar ${escapeHtml(room?.room_number || '-')} · ${escapeHtml(tenant?.full_name || 'Penyewa')}
              </div>
              <div class="cell-sub">
                ${escapeHtml(formatPeriodMonth(inv.period_month))} · Jatuh tempo tgl ${escapeHtml(lease?.due_day || '-')}${overdue && inv.status !== 'jatuh_tempo' ? ' · <span class="text-danger fw-semibold">Lewat</span>' : ''}
              </div>
            </div>
            <div style="text-align: right;">
              <div class="fw-bold tabular">${formatRupiah(inv.total_amount)}</div>
              <div class="mt-2" style="margin-top: 0.2rem;">${renderInvoiceStatusBadge(inv.status)}</div>
            </div>
            <div class="action-group">
              ${
                tenant
                  ? `<button type="button" class="btn btn-secondary btn-sm" data-calendar-tenant="${escapeHtml(tenant.id)}" title="Buka Kalender Penghuni">Kalender</button>`
                  : ''
              }
              <button type="button" class="btn btn-wa btn-sm" data-invoice-wa="${escapeHtml(inv.id)}" title="Kirim WA 1-Klik">
                Kirim WA
              </button>
              <button type="button" class="btn btn-success-soft btn-sm" data-invoice-mark-paid="${escapeHtml(inv.id)}" title="Tandai Lunas">
                Lunas
              </button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // Mini Peta Status Kamar
  const miniRoomsEl = $('overviewMiniRooms');
  if (rooms.length === 0) {
    miniRoomsEl.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1; padding: 1.6rem 1rem;">
        <h4>Belum ada unit kamar</h4>
        <p>Tambahkan kamar di tab Kamar untuk melihat peta okupansi.</p>
      </div>
    `;
  } else {
    miniRoomsEl.innerHTML = rooms
      .map((room) => {
        const lease = getActiveLeaseForRoom(room.id);
        const tenant = lease ? getTenantById(lease.tenant_id) : null;
        const label =
          room.status === 'terisi'
            ? tenant?.full_name || 'Terisi'
            : room.status === 'perbaikan'
            ? 'Perbaikan'
            : 'Kosong';
        return `
          <button type="button" class="mini-room-tile status-${escapeHtml(room.status)}" data-edit-room="${escapeHtml(room.id)}" title="Kamar ${escapeHtml(room.room_number)} — ${escapeHtml(label)}">
            <strong>${escapeHtml(room.room_number)}</strong>
            <span>${escapeHtml(label)}</span>
          </button>
        `;
      })
      .join('');
  }

  renderOverviewUpcomingSchedules();
}

function renderOverviewUpcomingSchedules() {
  const container = $('overviewUpcomingList');
  if (!container) return;

  const todayKey = getTodayDateValue();
  const [curY, curM] = getCurrentMonthValue().split('-').map(Number);
  const nextMonthStr = shiftMonthValue(getCurrentMonthValue(), 1);
  const [nextY, nextM] = nextMonthStr.split('-').map(Number);

  const combinedEvents = [
    ...buildCalendarMonthEvents(curY, curM, { tenantId: 'all' }),
    ...buildCalendarMonthEvents(nextY, nextM, { tenantId: 'all' }),
  ];

  // Ambil jadwal yang membutuhkan perhatian dalam rentang -14 hari s/d +10 hari
  const upcoming = combinedEvents
    .filter((ev) => {
      if (ev.kind === 'due_paid' || ev.kind === 'paid' || ev.kind === 'checkout') return false;
      if (ev.kind === 'agenda' && ev.isDone) return false;
      const diff = diffDaysBetweenKeys(todayKey, ev.dateKey);
      if (ev.kind === 'due_overdue') return diff <= 10;
      return diff >= -7 && diff <= 10;
    })
    .sort((a, b) => {
      const aUrgent = a.kind === 'due_overdue' ? 0 : 1;
      const bUrgent = b.kind === 'due_overdue' ? 0 : 1;
      if (aUrgent !== bUrgent) return aUrgent - bUrgent;
      return a.dateKey.localeCompare(b.dateKey);
    })
    .slice(0, 6);

  if (upcoming.length === 0) {
    container.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1; padding: 1.5rem 1rem;">
        <h4>Tidak ada jadwal mendesak dalam 10 hari ke depan</h4>
        <p>Jatuh tempo penghuni, check-in, dan agenda kustom yang mendekat akan otomatis tampil di sini.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = upcoming
    .map((ev) => {
      const countdown = formatDueCountdown(ev.dateKey, todayKey);
      const toneClass = ev.tone === 'danger' ? 'tone-danger' : ev.tone === 'warning' ? 'tone-warning' : ev.tone === 'info' ? 'tone-info' : 'tone-success';
      return `
        <div class="upcoming-schedule-card ${toneClass}">
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 0.4rem;">
            <span class="tag-pill">${escapeHtml(ev.badge)}</span>
            <span class="tabular fw-semibold" style="font-size: 0.76rem; color: var(--text-secondary);">
              ${escapeHtml(formatDateID(ev.dateKey))} · ${escapeHtml(countdown)}
            </span>
          </div>
          <div class="cal-detail-title">${escapeHtml(ev.title)}</div>
          <div class="cal-detail-meta">${escapeHtml(ev.subtitle)}</div>
          <div class="action-group" style="margin-top: auto; padding-top: 0.25rem;">
            ${
              ev.tenantId
                ? `<button type="button" class="btn btn-secondary btn-sm" data-calendar-tenant="${escapeHtml(ev.tenantId)}" data-calendar-month="${escapeHtml(ev.dateKey.slice(0, 7))}">Kalender</button>`
                : ''
            }
            ${
              ev.invoiceId
                ? `<button type="button" class="btn btn-wa btn-sm" data-invoice-wa="${escapeHtml(ev.invoiceId)}">Kirim WA</button>`
                : ev.tenantId && (ev.kind === 'due_pending' || ev.kind === 'agenda')
                ? `<button type="button" class="btn btn-wa btn-sm" data-cal-wa-remind="${escapeHtml(ev.id)}">Ingatkan WA</button>`
                : ''
            }
          </div>
        </div>
      `;
    })
    .join('');
}

// =============================================================================
// TAB 2: MANAJEMEN PROPERTI & KAMAR
// =============================================================================
function renderPropertyListModal() {
  const container = $('propertyListContainer');
  if (state.properties.length === 0) {
    container.innerHTML = `
      <div class="empty-state" style="padding: 1.2rem 0.5rem;">
        <h4>Belum ada properti kos</h4>
        <p>Tambahkan properti kos pertama Anda menggunakan formulir di bawah.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = state.properties
    .map((p) => {
      const roomCount = state.rooms.filter((r) => r.property_id === p.id).length;
      return `
        <div class="property-list-item">
          <div>
            <div class="cell-main">${escapeHtml(p.name)} <span class="tag-pill">${roomCount} kamar</span></div>
            <div class="cell-sub">${escapeHtml(p.address || 'Alamat belum diisi')}</div>
            ${p.bank_info ? `<div class="cell-sub mt-2" style="white-space: pre-line;">Rekening: ${escapeHtml(p.bank_info)}</div>` : ''}
          </div>
          <div class="action-group">
            <button type="button" class="btn btn-secondary btn-sm" data-edit-property="${escapeHtml(p.id)}">Edit</button>
            <button type="button" class="btn btn-danger-soft btn-sm" data-delete-property="${escapeHtml(p.id)}">Hapus</button>
          </div>
        </div>
      `;
    })
    .join('');
}

function resetPropertyForm() {
  $('propertyForm').reset();
  $('propId').value = '';
  $('propFormHeading').textContent = 'Tambah Properti Baru';
  $('btnPropSubmit').textContent = 'Simpan Properti';
  $('btnPropResetForm').classList.add('hidden');
}

function openPropertyModal() {
  resetPropertyForm();
  renderPropertyListModal();
  openModal('modalProperty');
}

function populatePropertyEdit(propId) {
  const prop = getPropertyById(propId);
  if (!prop) return;
  $('propId').value = prop.id;
  $('propName').value = prop.name || '';
  $('propAddress').value = prop.address || '';
  $('propBankInfo').value = prop.bank_info || '';
  $('propQrisUrl').value = prop.qris_image_url || '';
  $('propFormHeading').textContent = `Edit Properti: ${prop.name}`;
  $('btnPropSubmit').textContent = 'Perbarui Properti';
  $('btnPropResetForm').classList.remove('hidden');
  $('propName').focus();
}

async function handlePropertySubmit(e) {
  e.preventDefault();
  const id = $('propId').value.trim();
  const payload = {
    name: $('propName').value.trim(),
    address: $('propAddress').value.trim(),
    bank_info: $('propBankInfo').value.trim(),
    qris_image_url: sanitizeUrl($('propQrisUrl').value) || null,
  };

  if (!payload.name) {
    showToast('Nama properti wajib diisi.', 'warning');
    return;
  }

  const submitBtn = $('btnPropSubmit');
  setButtonLoading(submitBtn, true);

  try {
    if (id) {
      const { error } = await supabase.from('properties').update(payload).eq('id', id);
      if (error) throw error;
      showToast('Data properti berhasil diperbarui.', 'success');
    } else {
      const { error } = await supabase.from('properties').insert([payload]);
      if (error) throw error;
      showToast('Properti kos baru berhasil ditambahkan.', 'success');
    }

    await loadAllData();
    resetPropertyForm();
    renderPropertyListModal();
  } catch (err) {
    showToast(getFriendlyError(err), 'error');
  } finally {
    setButtonLoading(submitBtn, false);
  }
}

async function handleDeleteProperty(propId) {
  const prop = getPropertyById(propId);
  if (!prop) return;
  const roomCount = state.rooms.filter((r) => r.property_id === propId).length;
  const ok = await showConfirm({
    title: 'Hapus Properti Kos',
    message:
      roomCount > 0
        ? `Properti "${prop.name}" memiliki ${roomCount} kamar. Menghapus properti akan ikut menghapus seluruh kamarnya (jika belum pernah terikat kontrak/tagihan). Lanjutkan?`
        : `Hapus properti "${prop.name}" secara permanen?`,
    okText: 'Hapus Properti',
  });
  if (!ok) return;

  try {
    const { error } = await supabase.from('properties').delete().eq('id', propId);
    if (error) throw error;
    if ($('propId').value === propId) {
      resetPropertyForm();
    }
    showToast('Properti berhasil dihapus.', 'success');
    await loadAllData();
    renderPropertyListModal();
  } catch (err) {
    showToast(getFriendlyError(err), 'error');
  }
}

function renderRooms() {
  const grid = $('roomsGrid');
  let list = getFilteredRoomsByGlobalProperty();

  if (state.roomStatusFilter !== 'all') {
    list = list.filter((r) => r.status === state.roomStatusFilter);
  }

  const q = state.roomSearch.trim().toLowerCase();
  if (q) {
    list = list.filter((r) => {
      const propName = getPropertyById(r.property_id)?.name || '';
      const facText = Array.isArray(r.facilities) ? r.facilities.join(' ') : '';
      return (
        String(r.room_number || '').toLowerCase().includes(q) ||
        String(r.room_type || '').toLowerCase().includes(q) ||
        String(r.floor || '').toLowerCase().includes(q) ||
        propName.toLowerCase().includes(q) ||
        facText.toLowerCase().includes(q)
      );
    });
  }

  if (list.length === 0) {
    grid.innerHTML = `
      <div class="section-card glass empty-state" style="grid-column: 1 / -1;">
        <div class="empty-icon">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M3 20v-8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v8"></path>
            <path d="M5 10V6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v4"></path>
          </svg>
        </div>
        <h4>Belum ada kamar ditemukan</h4>
        <p>${
          state.properties.length === 0
            ? 'Tambahkan properti kos terlebih dahulu sebelum menambahkan unit kamar.'
            : 'Tambahkan unit kamar baru atau ubah kata kunci filter Anda.'
        }</p>
        <button type="button" class="btn btn-primary btn-sm" id="btnEmptyAddRoom">
          ${state.properties.length === 0 ? '+ Tambah Properti Kos' : '+ Tambah Kamar Baru'}
        </button>
      </div>
    `;
    const emptyBtn = $('btnEmptyAddRoom');
    if (emptyBtn) {
      emptyBtn.addEventListener('click', () => {
        if (state.properties.length === 0) openPropertyModal();
        else openRoomModal();
      });
    }
    return;
  }

  grid.innerHTML = list
    .map((room) => {
      const prop = getPropertyById(room.property_id);
      const activeLease = getActiveLeaseForRoom(room.id);
      const tenant = activeLease ? getTenantById(activeLease.tenant_id) : null;
      const facilities = Array.isArray(room.facilities) ? room.facilities : [];
      const safePhotoUrl = sanitizeUrl(room.photo_url);

      return `
        <article class="room-card glass">
          <div class="room-media">
            ${
              safePhotoUrl
                ? `<img src="${escapeHtml(safePhotoUrl)}" alt="Foto Kamar ${escapeHtml(room.room_number)}" loading="lazy" data-room-img-fallback="${escapeHtml(room.room_number)}" />`
                : `<div class="room-media-placeholder"><span>${escapeHtml(room.room_number)}</span></div>`
            }
            <span class="room-property-tag">${escapeHtml(prop?.name || 'Properti')}</span>
            <div class="room-media-badge">${renderRoomStatusBadge(room.status)}</div>
          </div>

          <div class="room-body">
            <div class="room-head">
              <div>
                <div class="room-title">Kamar ${escapeHtml(room.room_number)}</div>
                <div class="room-meta">
                  ${escapeHtml([room.floor, room.room_type].filter(Boolean).join(' · ') || 'Unit Standar')}
                </div>
              </div>
              <div class="room-price">
                <strong class="tabular">${formatRupiah(room.price_monthly)}</strong>
                <small>/ bulan</small>
              </div>
            </div>

            <div class="room-rates tabular">
              <span>Listrik: <strong>${formatRupiah(room.electricity_rate)}/kWh</strong></span>
              <span>·</span>
              <span>Air: <strong>${formatRupiah(room.water_rate)}</strong></span>
            </div>

            ${
              tenant
                ? `<div class="room-tenant-banner">
                     <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                       <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
                       <circle cx="12" cy="7" r="4"></circle>
                     </svg>
                     <span>Penghuni: ${escapeHtml(tenant.full_name)}</span>
                   </div>`
                : ''
            }

            ${
              facilities.length > 0
                ? `<div class="room-facilities">
                     ${facilities.map((f) => `<span class="tag-pill">${escapeHtml(f)}</span>`).join('')}
                   </div>`
                : `<div class="text-muted" style="font-size: 0.78rem;">Fasilitas belum ditentukan</div>`
            }

            <div class="room-actions">
              <select class="room-status-select" data-quick-room-status="${escapeHtml(room.id)}" aria-label="Ubah status kamar ${escapeHtml(room.room_number)}">
                <option value="kosong" ${room.status === 'kosong' ? 'selected' : ''}>Kosong</option>
                <option value="terisi" ${room.status === 'terisi' ? 'selected' : ''}>Terisi</option>
                <option value="perbaikan" ${room.status === 'perbaikan' ? 'selected' : ''}>Perbaikan</option>
              </select>
              ${
                tenant
                  ? `<button type="button" class="btn btn-secondary btn-sm" data-calendar-tenant="${escapeHtml(tenant.id)}" title="Kalender Penghuni">Kalender</button>`
                  : ''
              }
              <button type="button" class="btn btn-secondary btn-sm" data-edit-room="${escapeHtml(room.id)}">Edit</button>
              <button type="button" class="btn btn-danger-soft btn-sm" data-delete-room="${escapeHtml(room.id)}">Hapus</button>
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

function openRoomModal(roomId = null) {
  if (state.properties.length === 0) {
    showToast('Tambahkan properti kos terlebih dahulu sebelum membuat kamar.', 'warning');
    openPropertyModal();
    return;
  }

  const form = $('roomForm');
  form.reset();

  // Populate property options
  const propSelect = $('roomPropertyId');
  propSelect.innerHTML = state.properties
    .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`)
    .join('');

  // Uncheck all facilities
  document.querySelectorAll('input[name="roomFacility"]').forEach((cb) => {
    cb.checked = false;
  });

  if (roomId) {
    const room = getRoomById(roomId);
    if (!room) return;
    $('roomModalTitle').textContent = `Edit Kamar ${room.room_number}`;
    $('roomId').value = room.id;
    propSelect.value = room.property_id;
    $('roomNumber').value = room.room_number || '';
    $('roomFloor').value = room.floor || '';
    $('roomType').value = room.room_type || '';
    $('roomStatus').value = room.status || 'kosong';
    $('roomPrice').value = room.price_monthly ?? 0;
    $('roomElecRate').value = room.electricity_rate ?? 0;
    $('roomWaterRate').value = room.water_rate ?? 0;
    $('roomPhotoUrl').value = room.photo_url || '';

    const presetSet = new Set();
    document.querySelectorAll('input[name="roomFacility"]').forEach((cb) => {
      presetSet.add(cb.value);
      cb.checked = Array.isArray(room.facilities) && room.facilities.includes(cb.value);
    });
    const customList = (Array.isArray(room.facilities) ? room.facilities : []).filter(
      (f) => !presetSet.has(f)
    );
    $('roomCustomFacilities').value = customList.join(', ');
  } else {
    $('roomModalTitle').textContent = 'Tambah Unit Kamar';
    $('roomId').value = '';
    if (state.selectedPropertyId !== 'all') {
      propSelect.value = state.selectedPropertyId;
    }
    $('roomStatus').value = 'kosong';
    $('roomElecRate').value = 1500;
    $('roomWaterRate').value = 0;
  }

  openModal('modalRoom');
}

async function handleRoomSubmit(e) {
  e.preventDefault();
  const id = $('roomId').value.trim();

  const checkedFacilities = Array.from(
    document.querySelectorAll('input[name="roomFacility"]:checked')
  ).map((cb) => cb.value);

  const customFacilities = $('roomCustomFacilities')
    .value.split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const facilities = Array.from(new Set([...checkedFacilities, ...customFacilities]));

  const newStatus = $('roomStatus').value;
  if (id && newStatus !== 'terisi' && getActiveLeaseForRoom(id)) {
    showToast(
      'Kamar ini memiliki kontrak aktif. Akhiri kontrak di tab Penyewa & Kontrak sebelum mengubah status ke Kosong/Perbaikan.',
      'warning',
      5500
    );
    return;
  }

  const payload = {
    property_id: $('roomPropertyId').value,
    room_number: $('roomNumber').value.trim(),
    floor: $('roomFloor').value.trim(),
    room_type: $('roomType').value.trim(),
    status: newStatus,
    price_monthly: Math.round(toNonNegativeNumber($('roomPrice').value)),
    electricity_rate: toNonNegativeNumber($('roomElecRate').value),
    water_rate: toNonNegativeNumber($('roomWaterRate').value),
    facilities,
    photo_url: sanitizeUrl($('roomPhotoUrl').value) || null,
  };

  if (!payload.property_id || !payload.room_number) {
    showToast('Properti dan nomor kamar wajib diisi.', 'warning');
    return;
  }

  const submitBtn = $('btnRoomSubmit');
  setButtonLoading(submitBtn, true);

  try {
    if (id) {
      const { error } = await supabase.from('rooms').update(payload).eq('id', id);
      if (error) throw error;
      showToast(`Kamar ${payload.room_number} berhasil diperbarui.`, 'success');
    } else {
      const { error } = await supabase.from('rooms').insert([payload]);
      if (error) throw error;
      showToast(`Kamar ${payload.room_number} berhasil ditambahkan.`, 'success');
    }

    closeModal('modalRoom');
    await loadAllData();
  } catch (err) {
    showToast(getFriendlyError(err), 'error');
  } finally {
    setButtonLoading(submitBtn, false);
  }
}

async function handleQuickRoomStatusChange(roomId, newStatus, selectEl) {
  const room = getRoomById(roomId);
  if (!room || room.status === newStatus) return;

  if (newStatus !== 'terisi' && getActiveLeaseForRoom(roomId)) {
    selectEl.value = room.status;
    showToast(
      'Kamar ini sedang memiliki kontrak aktif. Gunakan tombol Akhiri Kontrak pada tab Penyewa & Kontrak.',
      'warning',
      5500
    );
    return;
  }

  try {
    const { error } = await supabase.from('rooms').update({ status: newStatus }).eq('id', roomId);
    if (error) throw error;
    showToast(`Status kamar ${room.room_number} diubah menjadi ${newStatus}.`, 'success');
    await loadAllData();
  } catch (err) {
    selectEl.value = room.status;
    showToast(getFriendlyError(err), 'error');
  }
}

async function handleDeleteRoom(roomId) {
  const room = getRoomById(roomId);
  if (!room) return;
  if (getActiveLeaseForRoom(roomId)) {
    showToast('Tidak dapat menghapus kamar yang masih memiliki kontrak aktif.', 'warning');
    return;
  }

  const ok = await showConfirm({
    title: 'Hapus Unit Kamar',
    message: `Apakah Anda yakin ingin menghapus Kamar ${room.room_number}?`,
    okText: 'Hapus Kamar',
  });
  if (!ok) return;

  try {
    const { error } = await supabase.from('rooms').delete().eq('id', roomId);
    if (error) throw error;
    showToast(`Kamar ${room.room_number} dihapus.`, 'success');
    await loadAllData();
  } catch (err) {
    showToast(getFriendlyError(err), 'error');
  }
}

// =============================================================================
// TAB 3: PENYEWA, WAITING LIST, KONTRAK & DEPOSIT
// =============================================================================
function renderTenants() {
  const tbody = $('tenantsTableBody');
  let list = [...state.tenants];

  if (state.selectedPropertyId !== 'all') {
    const propRoomIds = new Set(getFilteredRoomsByGlobalProperty().map((r) => r.id));
    const tenantIdsWithLease = new Set(state.leases.map((l) => l.tenant_id));
    const propTenantIds = new Set(
      state.leases.filter((l) => propRoomIds.has(l.room_id)).map((l) => l.tenant_id)
    );
    list = list.filter((t) => propTenantIds.has(t.id) || !tenantIdsWithLease.has(t.id));
  }

  if (state.tenantFilter !== 'all') {
    list = list.filter((t) => t.status === state.tenantFilter);
  }

  const q = state.tenantSearch.trim().toLowerCase();
  if (q) {
    list = list.filter(
      (t) =>
        String(t.full_name || '').toLowerCase().includes(q) ||
        String(t.nik || '').toLowerCase().includes(q) ||
        String(t.phone_wa || '').toLowerCase().includes(q) ||
        String(t.occupation || '').toLowerCase().includes(q)
    );
  }

  if (list.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5">
          <div class="empty-state">
            <h4>Belum ada data penyewa</h4>
            <p>Daftarkan penghuni aktif atau calon penghuni (Waiting List) di sini.</p>
          </div>
        </td>
      </tr>
    `;
    return;
  }

  const currentMonth = getCurrentMonthValue();

  tbody.innerHTML = list
    .map((t) => {
      const normalizedWa = normalizeWhatsAppPhone(t.phone_wa);
      const activeLease = state.leases.find((l) => l.tenant_id === t.id && l.is_active);
      const activeRoom = activeLease ? getRoomById(activeLease.room_id) : null;
      const activeProp = activeRoom ? getPropertyById(activeRoom.property_id) : null;
      const calSummary = getTenantCalendarSummary(t.id, currentMonth);

      return `
        <tr>
          <td>
            <div class="cell-main">${escapeHtml(t.full_name)}</div>
            <div class="cell-sub tabular">NIK: ${escapeHtml(t.nik || '-')}</div>
            ${
              activeRoom
                ? `<div class="cell-sub text-primary fw-semibold">Menghuni Kamar ${escapeHtml(activeRoom.room_number)}${activeProp ? ` · ${escapeHtml(activeProp.name)}` : ''}</div>`
                : ''
            }
          </td>
          <td>
            <div class="cell-main tabular">${escapeHtml(t.phone_wa)}</div>
            <div class="cell-sub">Darurat: ${escapeHtml(t.emergency_contact || '-')}</div>
          </td>
          <td>
            <div class="cell-main">${escapeHtml(t.occupation || '-')}</div>
            <div class="cell-sub">${escapeHtml(t.origin_address || 'Alamat belum diisi')}</div>
            ${
              t.status === 'waiting_list' && (t.planned_move_in || t.notes)
                ? `<div class="cell-sub text-primary">Rencana masuk: ${escapeHtml(formatDateID(t.planned_move_in))}${t.notes ? ` · ${escapeHtml(t.notes)}` : ''}</div>`
                : ''
            }
          </td>
          <td>
            ${renderTenantStatusBadge(t.status)}
            ${
              calSummary.label
                ? `<div class="cell-sub" style="margin-top: 0.25rem; color: var(--${calSummary.tone === 'danger' ? 'danger-text' : calSummary.tone === 'warning' ? 'warning-text' : calSummary.tone === 'success' ? 'success-text' : calSummary.tone === 'info' ? 'info-text' : 'text-muted'}); font-weight: 600;">${escapeHtml(calSummary.label)}</div>`
                : ''
            }
          </td>
          <td>
            <div class="action-group">
              ${
                normalizedWa
                  ? `<a class="btn btn-wa btn-sm" href="https://wa.me/${escapeHtml(normalizedWa)}" target="_blank" rel="noopener noreferrer">Chat WA</a>`
                  : ''
              }
              <button type="button" class="btn btn-secondary btn-sm" data-calendar-tenant="${escapeHtml(t.id)}" title="Lihat Kalender Penghuni">Kalender</button>
              <button type="button" class="btn btn-secondary btn-sm" data-lease-for-tenant="${escapeHtml(t.id)}">+ Kontrak</button>
              <button type="button" class="btn btn-secondary btn-sm" data-edit-tenant="${escapeHtml(t.id)}">Edit</button>
              <button type="button" class="btn btn-danger-soft btn-sm" data-delete-tenant="${escapeHtml(t.id)}">Hapus</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
}

function openTenantModal(tenantId = null) {
  $('tenantForm').reset();

  if (tenantId) {
    const t = getTenantById(tenantId);
    if (!t) return;
    $('tenantModalTitle').textContent = `Edit Penyewa: ${t.full_name}`;
    $('tenantId').value = t.id;
    $('tenantFullName').value = t.full_name || '';
    $('tenantNik').value = t.nik || '';
    $('tenantPhoneWa').value = t.phone_wa || '';
    $('tenantEmergency').value = t.emergency_contact || '';
    $('tenantOccupation').value = t.occupation || '';
    $('tenantOriginAddress').value = t.origin_address || '';
    $('tenantStatus').value = t.status || 'aktif';
    $('tenantPlannedMoveIn').value = t.planned_move_in || '';
    $('tenantNotes').value = t.notes || '';
    $('tenantKtpUrl').value = t.ktp_image_url || '';
  } else {
    $('tenantModalTitle').textContent = 'Daftarkan Penyewa Baru';
    $('tenantId').value = '';
    $('tenantStatus').value = 'aktif';
  }

  openModal('modalTenant');
}

async function handleTenantSubmit(e) {
  e.preventDefault();
  const id = $('tenantId').value.trim();

  const payload = {
    full_name: $('tenantFullName').value.trim(),
    nik: $('tenantNik').value.trim(),
    phone_wa: $('tenantPhoneWa').value.trim(),
    emergency_contact: $('tenantEmergency').value.trim(),
    occupation: $('tenantOccupation').value.trim(),
    origin_address: $('tenantOriginAddress').value.trim(),
    status: $('tenantStatus').value,
    planned_move_in: $('tenantPlannedMoveIn').value || null,
    notes: $('tenantNotes').value.trim(),
    ktp_image_url: sanitizeUrl($('tenantKtpUrl').value) || null,
  };

  if (!payload.full_name) {
    showToast('Nama lengkap penyewa wajib diisi.', 'warning');
    return;
  }
  if (!normalizeWhatsAppPhone(payload.phone_wa)) {
    showToast('Nomor WhatsApp penyewa wajib diisi dengan minimal 8 digit angka.', 'warning');
    return;
  }

  const submitBtn = $('btnTenantSubmit');
  setButtonLoading(submitBtn, true);

  try {
    if (id) {
      const { error } = await supabase.from('tenants').update(payload).eq('id', id);
      if (error) throw error;
      showToast('Data penyewa berhasil diperbarui.', 'success');
    } else {
      const { error } = await supabase.from('tenants').insert([payload]);
      if (error) throw error;
      showToast(`Penyewa ${payload.full_name} berhasil didaftarkan.`, 'success');
    }

    closeModal('modalTenant');
    await loadAllData();
  } catch (err) {
    showToast(getFriendlyError(err), 'error');
  } finally {
    setButtonLoading(submitBtn, false);
  }
}

async function handleDeleteTenant(tenantId) {
  const tenant = getTenantById(tenantId);
  if (!tenant) return;
  if (state.leases.some((l) => l.tenant_id === tenantId && l.is_active)) {
    showToast('Penyewa masih memiliki kontrak aktif. Akhiri kontrak terlebih dahulu.', 'warning');
    return;
  }

  const ok = await showConfirm({
    title: 'Hapus Data Penyewa',
    message: `Hapus data penyewa "${tenant.full_name}"?`,
    okText: 'Hapus Penyewa',
  });
  if (!ok) return;

  try {
    const { error } = await supabase.from('tenants').delete().eq('id', tenantId);
    if (error) throw error;
    showToast(`Penyewa ${tenant.full_name} dihapus.`, 'success');
    await loadAllData();
  } catch (err) {
    showToast(getFriendlyError(err), 'error');
  }
}

function renderLeases() {
  const allPropLeases = getFilteredLeasesByGlobalProperty();

  // Hitung ringkasan Kas Deposit (terpisah dari pendapatan sewa)
  const heldSum = allPropLeases
    .filter((l) => l.deposit_status === 'dipegang')
    .reduce((sum, l) => sum + Number(l.deposit_amount || 0), 0);
  const returnedSum = allPropLeases
    .filter((l) => l.deposit_status === 'dikembalikan')
    .reduce((sum, l) => sum + Number(l.deposit_amount || 0), 0);
  const deductedSum = allPropLeases
    .filter((l) => l.deposit_status === 'dipotong_kerusakan')
    .reduce((sum, l) => sum + Number(l.deposit_amount || 0), 0);

  $('depositHeldTotal').textContent = formatRupiah(heldSum);
  $('depositReturnedTotal').textContent = formatRupiah(returnedSum);
  $('depositDeductedTotal').textContent = formatRupiah(deductedSum);

  let list = [...allPropLeases];
  if (state.leaseFilter === 'active') {
    list = list.filter((l) => l.is_active);
  } else if (state.leaseFilter === 'ended') {
    list = list.filter((l) => !l.is_active);
  }

  const q = state.leaseSearch.trim().toLowerCase();
  if (q) {
    list = list.filter((l) => {
      const room = getRoomById(l.room_id);
      const tenant = getTenantById(l.tenant_id);
      return (
        String(room?.room_number || '').toLowerCase().includes(q) ||
        String(tenant?.full_name || '').toLowerCase().includes(q)
      );
    });
  }

  const tbody = $('leasesTableBody');
  if (list.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6">
          <div class="empty-state">
            <h4>Belum ada kontrak sewa</h4>
            <p>Hubungkan penyewa dengan kamar kosong dan catat deposit secara terpisah di sini.</p>
          </div>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = list
    .map((l) => {
      const room = getRoomById(l.room_id);
      const prop = room ? getPropertyById(room.property_id) : null;
      const tenant = getTenantById(l.tenant_id);

      return `
        <tr>
          <td>
            <div class="cell-main">Kamar ${escapeHtml(room?.room_number || '-')} · ${escapeHtml(tenant?.full_name || '-')}</div>
            <div class="cell-sub">${escapeHtml(prop?.name || '-')} · WA: ${escapeHtml(tenant?.phone_wa || '-')}</div>
          </td>
          <td>
            <div class="cell-main">${escapeHtml(formatDateID(l.start_date))}</div>
            <div class="cell-sub">
              Jatuh tempo tgl ${escapeHtml(l.due_day)}/bln${l.end_date ? ` · Selesai ${escapeHtml(formatDateID(l.end_date))}` : ''}
            </div>
          </td>
          <td class="tabular fw-bold">${formatRupiah(room?.price_monthly || 0)}</td>
          <td>
            <div class="cell-main tabular">${formatRupiah(l.deposit_amount || 0)}</div>
            <div style="margin-top: 0.25rem;">${renderDepositStatusBadge(l.deposit_status)}</div>
            ${l.deposit_notes ? `<div class="cell-sub">${escapeHtml(l.deposit_notes)}</div>` : ''}
          </td>
          <td>
            ${
              l.is_active
                ? '<span class="badge badge-success">Aktif</span>'
                : '<span class="badge badge-neutral">Selesai</span>'
            }
          </td>
          <td>
            <div class="action-group">
              ${
                l.is_active
                  ? `<button type="button" class="btn btn-primary btn-sm" data-invoice-for-lease="${escapeHtml(l.id)}">+ Tagihan</button>`
                  : ''
              }
              <button type="button" class="btn btn-secondary btn-sm" data-calendar-tenant="${escapeHtml(l.tenant_id)}" title="Lihat Kalender Penghuni">Kalender</button>
              <button type="button" class="btn btn-secondary btn-sm" data-edit-lease="${escapeHtml(l.id)}">Edit / Deposit</button>
              ${
                l.is_active
                  ? `<button type="button" class="btn btn-danger-soft btn-sm" data-end-lease="${escapeHtml(l.id)}">Akhiri</button>`
                  : ''
              }
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
}

function openLeaseModal({ leaseId = null, presetTenantId = null } = {}) {
  const form = $('leaseForm');
  form.reset();

  const roomSelect = $('leaseRoomId');
  const tenantSelect = $('leaseTenantId');

  if (leaseId) {
    const lease = getLeaseById(leaseId);
    if (!lease) return;
    const room = getRoomById(lease.room_id);
    const tenant = getTenantById(lease.tenant_id);
    const prop = room ? getPropertyById(room.property_id) : null;

    $('leaseModalTitle').textContent = `Edit Kontrak & Deposit — Kamar ${room?.room_number || ''}`;
    $('leaseId').value = lease.id;

    roomSelect.innerHTML = `<option value="${escapeHtml(lease.room_id)}">Kamar ${escapeHtml(room?.room_number || '-')} (${escapeHtml(prop?.name || '-')})</option>`;
    roomSelect.disabled = true;
    $('leaseRoomHint').textContent = 'Kamar & penyewa terkunci untuk kontrak yang sudah berjalan.';

    tenantSelect.innerHTML = `<option value="${escapeHtml(lease.tenant_id)}">${escapeHtml(tenant?.full_name || '-')}</option>`;
    tenantSelect.disabled = true;

    $('leaseStartDate').value = lease.start_date || getTodayDateValue();
    $('leaseDueDay').value = lease.due_day ?? 5;
    $('leaseDepositAmount').value = lease.deposit_amount ?? 0;
    $('leaseDepositStatus').value = lease.deposit_status || 'dipegang';
    $('leaseDepositNotes').value = lease.deposit_notes || '';
  } else {
    const availableRooms = getFilteredRoomsByGlobalProperty().filter(
      (r) => r.status === 'kosong' && !getActiveLeaseForRoom(r.id)
    );
    if (availableRooms.length === 0) {
      showToast('Tidak ada kamar berstatus Kosong yang tersedia untuk kontrak baru.', 'warning');
      return;
    }
    if (state.tenants.length === 0) {
      showToast('Daftarkan penyewa terlebih dahulu sebelum membuat kontrak.', 'warning');
      openTenantModal();
      return;
    }

    $('leaseModalTitle').textContent = 'Buat Kontrak Sewa Baru';
    $('leaseId').value = '';
    roomSelect.disabled = false;
    tenantSelect.disabled = false;
    $('leaseRoomHint').textContent = 'Status kamar otomatis berubah menjadi Terisi setelah kontrak disimpan.';

    roomSelect.innerHTML = availableRooms
      .map((r) => {
        const prop = getPropertyById(r.property_id);
        return `<option value="${escapeHtml(r.id)}">Kamar ${escapeHtml(r.room_number)} — ${escapeHtml(prop?.name || '')} (${formatRupiah(r.price_monthly)}/bln)</option>`;
      })
      .join('');

    tenantSelect.innerHTML = state.tenants
      .map(
        (t) =>
          `<option value="${escapeHtml(t.id)}">${escapeHtml(t.full_name)} (${escapeHtml(t.status === 'waiting_list' ? 'Waiting List' : t.status)}) — ${escapeHtml(t.phone_wa)}</option>`
      )
      .join('');

    if (presetTenantId) {
      tenantSelect.value = presetTenantId;
    }

    $('leaseStartDate').value = getTodayDateValue();
    $('leaseDueDay').value = new Date().getDate();
    $('leaseDueDay').dataset.userEdited = '';
    $('leaseDepositAmount').value = 0;
    $('leaseDepositStatus').value = 'dipegang';
    $('leaseDepositNotes').value = '';
  }

  openModal('modalLease');
}

async function handleLeaseSubmit(e) {
  e.preventDefault();
  const id = $('leaseId').value.trim();
  const submitBtn = $('btnLeaseSubmit');

  const dueDay = Math.min(31, Math.max(1, Math.round(toNonNegativeNumber($('leaseDueDay').value)) || 1));
  const depositAmount = Math.round(toNonNegativeNumber($('leaseDepositAmount').value));
  const depositStatus = $('leaseDepositStatus').value;
  const depositNotes = $('leaseDepositNotes').value.trim();
  const startDate = $('leaseStartDate').value;

  if (!startDate) {
    showToast('Tanggal mulai sewa wajib diisi.', 'warning');
    return;
  }
  if (id) {
    const existingLease = getLeaseById(id);
    if (existingLease?.end_date && startDate > existingLease.end_date) {
      showToast('Tanggal mulai sewa tidak boleh lebih lambat dari tanggal check-out.', 'warning');
      return;
    }
  } else {
    const roomIdCheck = $('leaseRoomId').value;
    if (!roomIdCheck || !$('leaseTenantId').value) {
      showToast('Pilih unit kamar dan penyewa terlebih dahulu.', 'warning');
      return;
    }
    if (getActiveLeaseForRoom(roomIdCheck)) {
      showToast('Kamar ini sudah memiliki kontrak aktif. Pilih kamar kosong lainnya.', 'warning');
      return;
    }
  }

  setButtonLoading(submitBtn, true);

  try {
    if (id) {
      const { error } = await supabase
        .from('leases')
        .update({
          start_date: startDate,
          due_day: dueDay,
          deposit_amount: depositAmount,
          deposit_status: depositStatus,
          deposit_notes: depositNotes,
        })
        .eq('id', id);
      if (error) throw error;
      showToast('Kontrak & status deposit berhasil diperbarui.', 'success');
    } else {
      const roomId = $('leaseRoomId').value;
      const tenantId = $('leaseTenantId').value;

      const { error: leaseError } = await supabase.from('leases').insert([
        {
          room_id: roomId,
          tenant_id: tenantId,
          start_date: startDate,
          due_day: dueDay,
          deposit_amount: depositAmount,
          deposit_status: depositStatus,
          deposit_notes: depositNotes,
          is_active: true,
        },
      ]);
      if (leaseError) throw leaseError;

      // Update otomatis status kamar -> 'terisi' & penyewa -> 'aktif'
      const [roomUpd, tenantUpd] = await Promise.all([
        supabase.from('rooms').update({ status: 'terisi' }).eq('id', roomId),
        supabase.from('tenants').update({ status: 'aktif' }).eq('id', tenantId),
      ]);
      if (roomUpd.error) throw roomUpd.error;
      if (tenantUpd.error) throw tenantUpd.error;

      showToast('Kontrak sewa berhasil dibuat dan status kamar otomatis diubah menjadi Terisi.', 'success');
    }

    closeModal('modalLease');
    await loadAllData();
  } catch (err) {
    showToast(getFriendlyError(err), 'error');
  } finally {
    setButtonLoading(submitBtn, false);
  }
}

function openEndLeaseModal(leaseId, presetEndDate = null) {
  const lease = getLeaseById(leaseId);
  if (!lease) return;
  const room = getRoomById(lease.room_id);
  const tenant = getTenantById(lease.tenant_id);

  $('endLeaseForm').reset();
  $('endLeaseId').value = lease.id;
  $('endLeaseDate').value =
    presetEndDate && /^\d{4}-\d{2}-\d{2}$/.test(presetEndDate)
      ? presetEndDate
      : getTodayDateValue();
  $('endLeaseDepositStatus').value = Number(lease.deposit_amount) > 0 ? 'dikembalikan' : lease.deposit_status;
  $('endLeaseDepositNotes').value = lease.deposit_notes || '';
  $('endLeaseRoomNextStatus').value = 'kosong';
  $('endLeaseMarkAlumni').checked = true;

  $('endLeaseSummary').innerHTML = `
    Akhiri kontrak <strong>Kamar ${escapeHtml(room?.room_number || '-')}</strong> atas nama
    <strong>${escapeHtml(tenant?.full_name || '-')}</strong>.<br />
    <span class="text-muted">Deposit tercatat: <strong>${formatRupiah(lease.deposit_amount || 0)}</strong></span>
  `;

  openModal('modalEndLease');
}

async function handleEndLeaseSubmit(e) {
  e.preventDefault();
  const leaseId = $('endLeaseId').value;
  const lease = getLeaseById(leaseId);
  if (!lease) return;

  const endDate = $('endLeaseDate').value;
  if (!endDate) {
    showToast('Tanggal check-out wajib diisi.', 'warning');
    return;
  }
  if (lease.start_date && endDate < lease.start_date) {
    showToast('Tanggal check-out tidak boleh lebih awal dari tanggal mulai sewa.', 'warning');
    return;
  }

  const submitBtn = $('btnEndLeaseSubmit');
  setButtonLoading(submitBtn, true, 'Memproses check-out...');

  try {
    const depositStatus = $('endLeaseDepositStatus').value;
    const depositNotes = $('endLeaseDepositNotes').value.trim();
    const roomNextStatus = $('endLeaseRoomNextStatus').value;
    const markAlumni = $('endLeaseMarkAlumni').checked;

    const { error: leaseErr } = await supabase
      .from('leases')
      .update({
        is_active: false,
        end_date: endDate,
        deposit_status: depositStatus,
        deposit_notes: depositNotes,
      })
      .eq('id', leaseId);
    if (leaseErr) throw leaseErr;

    const { error: roomErr } = await supabase
      .from('rooms')
      .update({ status: roomNextStatus })
      .eq('id', lease.room_id);
    if (roomErr) throw roomErr;

    // Jika diminta & penyewa tidak memiliki kontrak aktif lain -> ubah menjadi alumni
    const otherActiveLease = state.leases.some(
      (l) => l.tenant_id === lease.tenant_id && l.id !== leaseId && l.is_active
    );
    if (markAlumni && !otherActiveLease) {
      const { error: tenantErr } = await supabase
        .from('tenants')
        .update({ status: 'alumni' })
        .eq('id', lease.tenant_id);
      if (tenantErr) throw tenantErr;
    }

    closeModal('modalEndLease');
    showToast('Kontrak berhasil diakhiri dan status kamar diperbarui.', 'success');
    await loadAllData();
  } catch (err) {
    showToast(getFriendlyError(err), 'error');
  } finally {
    setButtonLoading(submitBtn, false);
  }
}

// =============================================================================
// TAB 4: TAGIHAN, KALKULATOR METERAN & WHATSAPP GENERATOR
// =============================================================================
function renderInvoices() {
  let list = getFilteredInvoicesByGlobalProperty();

  if (!state.invoiceShowAllMonths && state.invoiceMonth) {
    list = list.filter((i) => i.period_month === state.invoiceMonth);
  }

  if (state.invoiceStatusFilter !== 'all') {
    list = list.filter((i) => i.status === state.invoiceStatusFilter);
  }

  const q = state.invoiceSearch.trim().toLowerCase();
  if (q) {
    list = list.filter((i) => {
      const lease = getLeaseById(i.lease_id);
      const room = lease ? getRoomById(lease.room_id) : null;
      const tenant = lease ? getTenantById(lease.tenant_id) : null;
      return (
        String(room?.room_number || '').toLowerCase().includes(q) ||
        String(tenant?.full_name || '').toLowerCase().includes(q) ||
        String(i.period_month || '').toLowerCase().includes(q)
      );
    });
  }

  // Update summary strip
  const sumTotal = list.reduce((acc, i) => acc + Number(i.total_amount || 0), 0);
  const sumPaid = list
    .filter((i) => i.status === 'lunas')
    .reduce((acc, i) => acc + Number(i.total_amount || 0), 0);
  const sumUnpaid = sumTotal - sumPaid;

  $('invSummaryTotal').textContent = formatRupiah(sumTotal);
  $('invSummaryPaid').textContent = formatRupiah(sumPaid);
  $('invSummaryUnpaid').textContent = formatRupiah(sumUnpaid);

  const tbody = $('invoicesTableBody');
  if (list.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6">
          <div class="empty-state">
            <h4>Belum ada tagihan pada filter ini</h4>
            <p>Klik "Buat Tagihan" untuk menghitung sewa + meteran listrik/air secara otomatis dan kirim ke WhatsApp.</p>
          </div>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = list
    .map((inv) => {
      const lease = getLeaseById(inv.lease_id);
      const room = lease ? getRoomById(lease.room_id) : null;
      const prop = room ? getPropertyById(room.property_id) : null;
      const tenant = lease ? getTenantById(lease.tenant_id) : null;

      const elecDiff = Math.max(0, Number(inv.meter_curr || 0) - Number(inv.meter_prev || 0));
      const waterDiff = Math.max(
        0,
        Number(inv.water_meter_curr || 0) - Number(inv.water_meter_prev || 0)
      );

      const detailParts = [`Sewa ${formatRupiah(inv.base_rent)}`];
      if (Number(inv.utility_cost) > 0) {
        let utilNote = `Utilitas ${formatRupiah(inv.utility_cost)}`;
        if (elecDiff > 0) {
          utilNote += ` (Listrik ${formatNumber(inv.meter_prev)}→${formatNumber(inv.meter_curr)})`;
        }
        if (inv.water_billing_mode === 'meter' && waterDiff > 0) {
          utilNote += ` (Air ${formatNumber(inv.water_meter_prev)}→${formatNumber(inv.water_meter_curr)})`;
        }
        detailParts.push(utilNote);
      }
      if (Number(inv.extra_cost) > 0) {
        detailParts.push(
          `Tambahan ${formatRupiah(inv.extra_cost)}${inv.extra_notes ? ` (${inv.extra_notes})` : ''}`
        );
      } else if (inv.extra_notes) {
        detailParts.push(`Catatan: ${inv.extra_notes}`);
      }
      if (Number(inv.discount_amount) > 0) {
        detailParts.push(`Diskon -${formatRupiah(inv.discount_amount)}`);
      }

      return `
        <tr>
          <td>
            <div class="cell-main">${escapeHtml(formatPeriodMonth(inv.period_month))}</div>
            <div class="cell-sub">Kamar ${escapeHtml(room?.room_number || '-')} · ${escapeHtml(prop?.name || '')}</div>
          </td>
          <td>
            <div class="cell-main">${escapeHtml(tenant?.full_name || '-')}</div>
            <div class="cell-sub">Jatuh tempo tgl ${escapeHtml(lease?.due_day || '-')} · ${escapeHtml(tenant?.phone_wa || '-')}</div>
          </td>
          <td>
            <div class="cell-sub tabular" style="color: var(--text-secondary); max-width: 280px;">
              ${detailParts.map((p) => escapeHtml(p)).join('<br />')}
            </div>
          </td>
          <td class="tabular fw-bold" style="font-size: 0.98rem; color: var(--primary);">
            ${formatRupiah(inv.total_amount)}
          </td>
          <td>
            ${renderInvoiceStatusBadge(inv.status)}
            ${
              inv.status === 'lunas' && inv.paid_at
                ? `<div class="cell-sub">Lunas ${escapeHtml(formatDateID(inv.paid_at))}</div>`
                : isInvoiceOverdue(inv, lease) && inv.status !== 'jatuh_tempo'
                ? `<div class="cell-sub text-danger fw-semibold">Lewat jatuh tempo</div>`
                : ''
            }
          </td>
          <td>
            <div class="action-group">
              <button type="button" class="btn btn-wa btn-sm" data-invoice-wa="${escapeHtml(inv.id)}" title="Buka WhatsApp 1-Klik">
                Kirim WA
              </button>
              <button type="button" class="btn btn-secondary btn-sm" data-invoice-wa-preview="${escapeHtml(inv.id)}" title="Preview & Salin Pesan WA">
                Preview
              </button>
              ${
                inv.status !== 'lunas'
                  ? `<button type="button" class="btn btn-success-soft btn-sm" data-invoice-mark-paid="${escapeHtml(inv.id)}">Tandai Lunas</button>`
                  : ''
              }
              ${
                tenant
                  ? `<button type="button" class="btn btn-secondary btn-sm" data-calendar-tenant="${escapeHtml(tenant.id)}" data-calendar-month="${escapeHtml(inv.period_month)}" title="Lihat Kalender Penghuni">Kalender</button>`
                  : ''
              }
              <button type="button" class="btn btn-secondary btn-sm" data-edit-invoice="${escapeHtml(inv.id)}">Edit</button>
              <button type="button" class="btn btn-danger-soft btn-sm" data-delete-invoice="${escapeHtml(inv.id)}">Hapus</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
}

function getPreviousInvoiceForLease(leaseId, currentPeriod, excludeInvoiceId = null) {
  const matches = state.invoices
    .filter(
      (i) =>
        i.lease_id === leaseId &&
        i.id !== excludeInvoiceId &&
        (!currentPeriod || i.period_month < currentPeriod)
    )
    .sort((a, b) => b.period_month.localeCompare(a.period_month));
  return matches[0] || null;
}

function applyLeaseDefaultsToInvoiceForm() {
  const leaseId = $('invLeaseId').value;
  const lease = getLeaseById(leaseId);
  if (!lease) return;

  const room = getRoomById(lease.room_id);
  const period = $('invPeriodMonth').value;
  const prevInv = getPreviousInvoiceForLease(leaseId, period);

  $('invBaseRent').value = room?.price_monthly ?? 0;
  $('invElecRate').value = room?.electricity_rate ?? 0;
  $('invWaterRate').value = room?.water_rate ?? 0;

  if (prevInv) {
    $('invMeterPrev').value = prevInv.meter_curr ?? 0;
    $('invMeterCurr').value = prevInv.meter_curr ?? 0;
    $('invWaterMode').value = prevInv.water_billing_mode || 'meter';
    $('invWaterPrev').value = prevInv.water_meter_curr ?? 0;
    $('invWaterCurr').value = prevInv.water_meter_curr ?? 0;
    $('invElecUsageLabel').textContent = `Meteran awal otomatis diisi dari tagihan ${formatPeriodMonth(prevInv.period_month)} (${formatNumber(prevInv.meter_curr)} kWh).`;
  } else {
    $('invMeterPrev').value = 0;
    $('invMeterCurr').value = 0;
    $('invWaterMode').value = 'meter';
    $('invWaterPrev').value = 0;
    $('invWaterCurr').value = 0;
    $('invElecUsageLabel').textContent = 'Belum ada riwayat tagihan sebelumnya untuk kontrak ini. Isi meteran awal secara manual.';
  }

  toggleWaterMeterFields();
  recalculateInvoiceTotals();
}

function toggleWaterMeterFields() {
  const mode = $('invWaterMode').value;
  $('invWaterMeterFields').classList.toggle('hidden', mode === 'flat');
}

function recalculateInvoiceTotals() {
  const baseRent = Math.round(toNonNegativeNumber($('invBaseRent').value));
  const meterPrev = toNonNegativeNumber($('invMeterPrev').value);
  const meterCurr = toNonNegativeNumber($('invMeterCurr').value);
  const elecRate = toNonNegativeNumber($('invElecRate').value);

  const waterMode = $('invWaterMode').value;
  const waterRate = toNonNegativeNumber($('invWaterRate').value);
  const waterPrev = toNonNegativeNumber($('invWaterPrev').value);
  const waterCurr = toNonNegativeNumber($('invWaterCurr').value);

  const extraCost = Math.round(toNonNegativeNumber($('invExtraCost').value));
  const discount = Math.round(toNonNegativeNumber($('invDiscount').value));

  const elecUsage = Math.max(0, meterCurr - meterPrev);
  const elecCost = Math.round(elecUsage * elecRate);

  let waterUsage = 0;
  let waterCost = 0;
  if (waterMode === 'flat') {
    waterCost = Math.round(waterRate);
  } else {
    waterUsage = Math.max(0, waterCurr - waterPrev);
    waterCost = Math.round(waterUsage * waterRate);
  }

  const utilityCost = elecCost + waterCost;
  const totalAmount = Math.max(0, Math.round(baseRent + utilityCost + extraCost - discount));

  $('invElecSubtotalLabel').textContent = `${formatNumber(elecUsage)} kWh = ${formatRupiah(elecCost)}`;
  $('invWaterSubtotalLabel').textContent =
    waterMode === 'flat'
      ? `Flat = ${formatRupiah(waterCost)}`
      : `${formatNumber(waterUsage)} m³ = ${formatRupiah(waterCost)}`;

  $('invSummaryRent').textContent = formatRupiah(baseRent);
  $('invSummaryUtility').textContent = formatRupiah(utilityCost);
  $('invSummaryExtra').textContent = formatRupiah(extraCost);
  $('invSummaryDiscount').textContent = `- ${formatRupiah(discount)}`;
  $('invModalSummaryTotal').textContent = formatRupiah(totalAmount);

  return {
    baseRent,
    meterPrev,
    meterCurr,
    elecRate,
    elecUsage,
    elecCost,
    waterMode,
    waterRate,
    waterPrev,
    waterCurr,
    waterUsage,
    waterCost,
    utilityCost,
    extraCost,
    discount,
    totalAmount,
  };
}

function openInvoiceModal({
  invoiceId = null,
  presetLeaseId = null,
  presetPeriodMonth = null,
  presetStayCalc = null,
} = {}) {
  const form = $('invoiceForm');
  form.reset();

  const leaseSelect = $('invLeaseId');

  if (invoiceId) {
    const inv = state.invoices.find((i) => i.id === invoiceId);
    if (!inv) return;
    const lease = getLeaseById(inv.lease_id);
    const room = lease ? getRoomById(lease.room_id) : null;
    const tenant = lease ? getTenantById(lease.tenant_id) : null;

    $('invoiceModalTitle').textContent = `Edit Tagihan — ${formatPeriodMonth(inv.period_month)}`;
    $('invoiceId').value = inv.id;

    leaseSelect.innerHTML = `<option value="${escapeHtml(inv.lease_id)}">Kamar ${escapeHtml(room?.room_number || '-')} — ${escapeHtml(tenant?.full_name || '-')}</option>`;
    leaseSelect.disabled = true;

    const elecDiffEdit = Math.max(0, Number(inv.meter_curr || 0) - Number(inv.meter_prev || 0));
    const waterModeEdit = inv.water_billing_mode || 'meter';
    const waterDiffEdit = Math.max(
      0,
      Number(inv.water_meter_curr || 0) - Number(inv.water_meter_prev || 0)
    );
    let restoredElecRate = room?.electricity_rate ?? 0;
    let restoredWaterRate = room?.water_rate ?? 0;
    const savedUtility = Number(inv.utility_cost || 0);
    const currentComputedUtility =
      elecDiffEdit * restoredElecRate +
      (waterModeEdit === 'flat' ? restoredWaterRate : waterDiffEdit * restoredWaterRate);

    // Pertahankan tarif historis bila berbeda dari tarif kamar saat ini
    if (Math.abs(savedUtility - currentComputedUtility) >= 1) {
      if (elecDiffEdit > 0 && (waterModeEdit === 'meter' ? waterDiffEdit === 0 : restoredWaterRate === 0)) {
        restoredElecRate = Math.round((savedUtility / elecDiffEdit) * 100) / 100;
      } else if (elecDiffEdit === 0 && waterModeEdit === 'flat') {
        restoredWaterRate = savedUtility;
      } else if (elecDiffEdit === 0 && waterModeEdit === 'meter' && waterDiffEdit > 0) {
        restoredWaterRate = Math.round((savedUtility / waterDiffEdit) * 100) / 100;
      }
    }

    $('invPeriodMonth').value = inv.period_month;
    $('invBaseRent').value = inv.base_rent ?? 0;
    $('invMeterPrev').value = inv.meter_prev ?? 0;
    $('invMeterCurr').value = inv.meter_curr ?? 0;
    $('invElecRate').value = restoredElecRate;

    $('invWaterMode').value = waterModeEdit;
    $('invWaterRate').value = restoredWaterRate;
    $('invWaterPrev').value = inv.water_meter_prev ?? 0;
    $('invWaterCurr').value = inv.water_meter_curr ?? 0;

    $('invExtraCost').value = inv.extra_cost ?? 0;
    $('invExtraNotes').value = inv.extra_notes || '';
    $('invDiscount').value = inv.discount_amount ?? 0;
    $('invStatus').value = inv.status || 'belum_bayar';

    $('invElecUsageLabel').textContent = 'Sesuaikan angka meteran atau tarif jika diperlukan.';
    toggleWaterMeterFields();
    recalculateInvoiceTotals();
  } else {
    const activeLeases = getFilteredLeasesByGlobalProperty().filter((l) => l.is_active);
    if (presetLeaseId && !activeLeases.some((l) => l.id === presetLeaseId)) {
      const presetLease = getLeaseById(presetLeaseId);
      if (presetLease && presetLease.is_active) {
        activeLeases.unshift(presetLease);
      }
    }
    if (activeLeases.length === 0) {
      showToast('Belum ada kontrak aktif. Buat kontrak sewa terlebih dahulu di tab Penyewa & Kontrak.', 'warning');
      return;
    }

    $('invoiceModalTitle').textContent = 'Buat Tagihan Bulanan';
    $('invoiceId').value = '';
    leaseSelect.disabled = false;

    leaseSelect.innerHTML = activeLeases
      .map((l) => {
        const room = getRoomById(l.room_id);
        const prop = room ? getPropertyById(room.property_id) : null;
        const tenant = getTenantById(l.tenant_id);
        return `<option value="${escapeHtml(l.id)}">Kamar ${escapeHtml(room?.room_number || '-')} (${escapeHtml(prop?.name || '')}) — ${escapeHtml(tenant?.full_name || '-')}</option>`;
      })
      .join('');

    if (presetLeaseId && activeLeases.some((l) => l.id === presetLeaseId)) {
      leaseSelect.value = presetLeaseId;
    }

    $('invPeriodMonth').value =
      presetPeriodMonth && isValidPeriodMonth(presetPeriodMonth)
        ? presetPeriodMonth
        : state.invoiceMonth || getCurrentMonthValue();
    $('invExtraCost').value = 0;
    $('invExtraNotes').value = '';
    $('invDiscount').value = 0;
    $('invStatus').value = 'belum_bayar';

    applyLeaseDefaultsToInvoiceForm();

    if (presetStayCalc) {
      if (typeof presetStayCalc.baseRent === 'number') {
        $('invBaseRent').value = Math.round(Math.max(0, presetStayCalc.baseRent));
      }
      if (typeof presetStayCalc.discount === 'number') {
        $('invDiscount').value = Math.round(Math.max(0, presetStayCalc.discount));
      }
      if (presetStayCalc.extraNotes) {
        $('invExtraNotes').value = presetStayCalc.extraNotes;
      }
      recalculateInvoiceTotals();
    }
  }

  openModal('modalInvoice');
}

async function handleInvoiceSubmit(e) {
  e.preventDefault();
  const id = $('invoiceId').value.trim();
  const calc = recalculateInvoiceTotals();

  if (calc.meterCurr < calc.meterPrev) {
    showToast('Meteran listrik akhir tidak boleh lebih kecil dari meteran awal.', 'warning');
    return;
  }
  if (calc.waterMode === 'meter' && calc.waterCurr < calc.waterPrev) {
    showToast('Meteran air akhir tidak boleh lebih kecil dari meteran air awal.', 'warning');
    return;
  }

  const existingInv = id ? state.invoices.find((i) => i.id === id) : null;
  const status = $('invStatus').value;
  const leaseId = $('invLeaseId').value;
  const periodMonth = $('invPeriodMonth').value.trim();

  if (!leaseId) {
    showToast('Pilih kontrak kamar & penyewa terlebih dahulu.', 'warning');
    return;
  }
  if (!isValidPeriodMonth(periodMonth)) {
    showToast('Periode tagihan harus berformat YYYY-MM (contoh: 2026-12).', 'warning');
    return;
  }

  const payload = {
    lease_id: leaseId,
    period_month: periodMonth,
    base_rent: calc.baseRent,
    meter_prev: calc.meterPrev,
    meter_curr: calc.meterCurr,
    water_meter_prev: calc.waterMode === 'meter' ? calc.waterPrev : 0,
    water_meter_curr: calc.waterMode === 'meter' ? calc.waterCurr : 0,
    water_billing_mode: calc.waterMode,
    utility_cost: calc.utilityCost,
    extra_cost: calc.extraCost,
    discount_amount: calc.discount,
    extra_notes: $('invExtraNotes').value.trim(),
    total_amount: calc.totalAmount,
    status,
    paid_at: status === 'lunas' ? existingInv?.paid_at || new Date().toISOString() : null,
  };

  const submitBtn = $('btnInvoiceSubmit');
  setButtonLoading(submitBtn, true);

  try {
    if (id) {
      const { error } = await supabase.from('invoices').update(payload).eq('id', id);
      if (error) throw error;
      showToast('Tagihan berhasil diperbarui.', 'success');
    } else {
      const { error } = await supabase.from('invoices').insert([payload]);
      if (error) throw error;
      showToast('Tagihan bulanan berhasil dibuat & siap dikirim via WhatsApp!', 'success');
    }

    closeModal('modalInvoice');
    // Sinkronkan filter bulan & status agar tagihan baru langsung terlihat
    state.invoiceMonth = payload.period_month;
    $('invoiceMonthFilter').value = payload.period_month;
    if (state.invoiceStatusFilter !== 'all' && state.invoiceStatusFilter !== payload.status) {
      state.invoiceStatusFilter = 'all';
      document.querySelectorAll('[data-invoice-filter]').forEach((b) =>
        b.classList.toggle('active', b.dataset.invoiceFilter === 'all')
      );
    }
    await loadAllData();
  } catch (err) {
    showToast(getFriendlyError(err), 'error');
  } finally {
    setButtonLoading(submitBtn, false);
  }
}

async function handleMarkInvoicePaid(invoiceId, triggerBtn = null) {
  const inv = state.invoices.find((i) => i.id === invoiceId);
  if (!inv) return;

  setButtonLoading(triggerBtn, true, 'Menyimpan...');
  try {
    const { error } = await supabase
      .from('invoices')
      .update({
        status: 'lunas',
        paid_at: new Date().toISOString(),
      })
      .eq('id', invoiceId);
    if (error) throw error;
    showToast('Tagihan ditandai LUNAS.', 'success');
    await loadAllData();
  } catch (err) {
    showToast(getFriendlyError(err), 'error');
  } finally {
    setButtonLoading(triggerBtn, false);
  }
}

async function handleDeleteInvoice(invoiceId) {
  const inv = state.invoices.find((i) => i.id === invoiceId);
  if (!inv) return;
  const ok = await showConfirm({
    title: 'Hapus Tagihan',
    message: `Hapus tagihan periode ${formatPeriodMonth(inv.period_month)} senilai ${formatRupiah(inv.total_amount)}?`,
    okText: 'Hapus Tagihan',
  });
  if (!ok) return;

  try {
    const { error } = await supabase.from('invoices').delete().eq('id', invoiceId);
    if (error) throw error;
    showToast('Tagihan dihapus.', 'success');
    await loadAllData();
  } catch (err) {
    showToast(getFriendlyError(err), 'error');
  }
}

// =============================================================================
// WHATSAPP MESSAGE & wa.me LINK GENERATOR (MODUL D)
// =============================================================================
function buildPortalUrl(accessToken) {
  try {
    const base = new URL('./portal.html', window.location.href);
    base.searchParams.set('token', accessToken);
    return base.toString();
  } catch {
    return `portal.html?token=${accessToken}`;
  }
}

function buildWhatsAppInvoicePayload(invoiceId) {
  const inv = state.invoices.find((i) => i.id === invoiceId);
  if (!inv) throw new Error('Data tagihan tidak ditemukan.');

  const lease = getLeaseById(inv.lease_id);
  const room = lease ? getRoomById(lease.room_id) : null;
  const prop = room ? getPropertyById(room.property_id) : null;
  const tenant = lease ? getTenantById(lease.tenant_id) : null;

  const phone = normalizeWhatsAppPhone(tenant?.phone_wa);
  if (!phone) {
    throw new Error('Nomor WhatsApp penyewa belum diisi atau tidak valid.');
  }

  const periodLabel = formatPeriodMonth(inv.period_month);
  const elecDiff = Math.max(0, Number(inv.meter_curr || 0) - Number(inv.meter_prev || 0));
  const elecRate = Number(room?.electricity_rate || 0);
  const elecCost = elecDiff * elecRate;

  const waterMode = inv.water_billing_mode || 'meter';
  const waterRate = Number(room?.water_rate || 0);
  const waterDiff = Math.max(0, Number(inv.water_meter_curr || 0) - Number(inv.water_meter_prev || 0));
  const waterCost = waterMode === 'flat' ? waterRate : waterDiff * waterRate;

  const lines = [
    `Halo Kak *${tenant?.full_name || 'Penghuni'}*,`,
    '',
    `Berikut rincian tagihan kos periode *${periodLabel}* untuk *Kamar ${room?.room_number || '-'}*${prop?.name ? ` (${prop.name})` : ''}:`,
    '',
    `• Sewa Kamar: ${formatRupiah(inv.base_rent)}`,
  ];

  const storedUtility = Number(inv.utility_cost || 0);
  const computedUtility = elecCost + waterCost;
  const utilityMatchesRates = Math.abs(storedUtility - computedUtility) < 1;

  if (utilityMatchesRates && (elecCost > 0 || waterCost > 0)) {
    if (elecDiff > 0 && elecRate > 0) {
      lines.push(
        `• Listrik (${formatNumber(inv.meter_prev)} → ${formatNumber(inv.meter_curr)} = ${formatNumber(elecDiff)} kWh × ${formatRupiah(elecRate)}): ${formatRupiah(elecCost)}`
      );
    }
    if (waterCost > 0) {
      if (waterMode === 'flat') {
        lines.push(`• Air (Tarif Flat): ${formatRupiah(waterCost)}`);
      } else {
        lines.push(
          `• Air (${formatNumber(inv.water_meter_prev)} → ${formatNumber(inv.water_meter_curr)} = ${formatNumber(waterDiff)} m³ × ${formatRupiah(waterRate)}): ${formatRupiah(waterCost)}`
        );
      }
    }
  } else if (storedUtility > 0) {
    const meterParts = [];
    if (elecDiff > 0) {
      meterParts.push(`Listrik ${formatNumber(inv.meter_prev)}→${formatNumber(inv.meter_curr)} kWh`);
    }
    if (waterMode === 'meter' && waterDiff > 0) {
      meterParts.push(`Air ${formatNumber(inv.water_meter_prev)}→${formatNumber(inv.water_meter_curr)} m³`);
    }
    lines.push(
      `• Utilitas${meterParts.length ? ` (${meterParts.join(', ')})` : ''}: ${formatRupiah(storedUtility)}`
    );
  }

  if (Number(inv.extra_cost) > 0) {
    lines.push(
      `• Biaya Tambahan${inv.extra_notes ? ` (${inv.extra_notes})` : ''}: ${formatRupiah(inv.extra_cost)}`
    );
  }

  if (Number(inv.discount_amount) > 0) {
    lines.push(`• Diskon / Potongan: -${formatRupiah(inv.discount_amount)}`);
  }

  if (Number(inv.extra_cost) <= 0 && inv.extra_notes) {
    lines.push(`• Keterangan: ${inv.extra_notes}`);
  }

  const statusTextMap = {
    belum_bayar: 'Belum Dibayar',
    menunggu_verifikasi: 'Menunggu Verifikasi',
    lunas: 'LUNAS',
    jatuh_tempo: 'Jatuh Tempo',
  };

  lines.push(
    '────────────────────',
    `*Total Tagihan: ${formatRupiah(inv.total_amount)}*`,
    `Jatuh Tempo: Tanggal ${lease?.due_day || '-'} ${periodLabel}`,
    `Status: *${statusTextMap[inv.status] || inv.status}*`
  );

  if (prop?.bank_info) {
    lines.push('', '*Pembayaran via Transfer:*', prop.bank_info.trim());
  }

  const safeQrisUrl = sanitizeUrl(prop?.qris_image_url);
  if (safeQrisUrl) {
    lines.push('', `*QRIS Pembayaran:* ${safeQrisUrl}`);
  }

  if (inv.access_token) {
    lines.push('', `*Portal Tagihan & Bukti Bayar:*`, buildPortalUrl(inv.access_token));
  }

  lines.push('', 'Terima kasih atas kerja samanya.');

  const message = lines.join('\n');
  const waUrl = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;

  return {
    phone,
    tenantName: tenant?.full_name || 'Penghuni',
    roomNumber: room?.room_number || '-',
    message,
    waUrl,
  };
}

function sendInvoiceWhatsAppDirect(invoiceId) {
  try {
    const payload = buildWhatsAppInvoicePayload(invoiceId);
    window.open(payload.waUrl, '_blank', 'noopener,noreferrer');
  } catch (err) {
    showToast(err.message, 'warning');
  }
}

function openInvoiceWhatsAppPreview(invoiceId) {
  try {
    const payload = buildWhatsAppInvoicePayload(invoiceId);
    $('waModalTitle').textContent = 'Preview Pesan Tagihan WhatsApp';
    $('waPreviewRecipient').innerHTML = `Kepada: <strong>${escapeHtml(payload.tenantName)}</strong> (Kamar ${escapeHtml(payload.roomNumber)} · +${escapeHtml(payload.phone)})`;
    $('waPreviewMessage').textContent = payload.message;
    $('btnOpenWaLink').href = payload.waUrl;
    openModal('modalWaPreview');
  } catch (err) {
    showToast(err.message, 'warning');
  }
}

// =============================================================================
// TAB 5: KALENDER PENGHUNI KOST
// =============================================================================
const CALENDAR_EVENT_TYPE_LABELS = {
  janji_bayar: 'Janji Bayar',
  perpanjangan: 'Perpanjangan Kontrak',
  izin: 'Izin / Pulang / Tamu',
  servis: 'Servis / Perbaikan',
  pengingat: 'Pengingat Khusus',
  catatan: 'Catatan',
};

const TENANT_EVENTS_MIGRATION_SQL = `-- Tabel agenda & pengingat per penghuni kost
CREATE TABLE IF NOT EXISTS public.tenant_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  lease_id uuid REFERENCES public.leases(id) ON DELETE SET NULL,
  event_date date NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('janji_bayar','perpanjangan','izin','servis','pengingat','catatan')),
  title text NOT NULL,
  notes text DEFAULT '',
  is_done boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.tenant_events ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tenant_events TO authenticated;

DROP POLICY IF EXISTS "tenant_events_owner_all" ON public.tenant_events;
CREATE POLICY "tenant_events_owner_all" ON public.tenant_events
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);`;

const calendarEventRegistry = new Map();

// =============================================================================
// TRACKING HARI HUNIAN & KALKULATOR PRORATA / SETENGAH HARGA PER PENGHUNI
// =============================================================================
function getPrimaryLeaseForTenant(tenantId) {
  if (!tenantId || tenantId === 'all') return null;
  const active = state.leases.find((l) => l.tenant_id === tenantId && l.is_active);
  if (active) return active;
  const tenantLeases = state.leases
    .filter((l) => l.tenant_id === tenantId)
    .sort((a, b) => String(b.start_date || '').localeCompare(String(a.start_date || '')));
  return tenantLeases[0] || null;
}

function getEffectiveStayEndKey(tenantId, lease) {
  const simEnd = state.staySimEndByTenant[tenantId];
  if (simEnd && /^\d{4}-\d{2}-\d{2}$/.test(simEnd)) return simEnd;
  if (lease?.end_date && /^\d{4}-\d{2}-\d{2}$/.test(lease.end_date)) return lease.end_date;
  return '';
}

function getTenantMonthOccupiedDays(tenantId, year, month1Based) {
  const periodMonth = `${year}-${String(month1Based).padStart(2, '0')}`;
  const daysInMonth = getDaysInMonth(year, month1Based);
  const monthStart = `${periodMonth}-01`;
  const monthEnd = `${periodMonth}-${String(daysInMonth).padStart(2, '0')}`;

  const leases = state.leases.filter((l) => l.tenant_id === tenantId);
  if (leases.length === 0) {
    return { occupiedDays: 0, daysInMonth };
  }

  const simEnd = state.staySimEndByTenant[tenantId] || '';
  const occupiedDateSet = new Set();

  for (const lease of leases) {
    if (!lease.start_date) continue;
    const endLimit =
      lease.is_active && simEnd
        ? simEnd
        : lease.end_date || '';
    const effStart = lease.start_date > monthStart ? lease.start_date : monthStart;
    const effEnd = endLimit && endLimit < monthEnd ? endLimit : monthEnd;
    if (effEnd < effStart) continue;
    let cur = effStart;
    while (cur && cur <= effEnd) {
      occupiedDateSet.add(cur);
      cur = addDaysToKey(cur, 1);
    }
  }

  return { occupiedDays: occupiedDateSet.size, daysInMonth };
}

function buildLeaseCycleFromMonth(anchorDay, year, month1Based) {
  const period = `${year}-${String(month1Based).padStart(2, '0')}`;
  const clampedStartDay = Math.min(Math.max(1, anchorDay), getDaysInMonth(year, month1Based));
  const cycleStart = `${period}-${String(clampedStartDay).padStart(2, '0')}`;

  const nextPeriod = shiftMonthValue(period, 1);
  const [ny, nm] = nextPeriod.split('-').map(Number);
  const clampedNextDay = Math.min(Math.max(1, anchorDay), getDaysInMonth(ny, nm));
  const nextAnchor = `${nextPeriod}-${String(clampedNextDay).padStart(2, '0')}`;
  const cycleEnd = addDaysToKey(nextAnchor, -1);
  const cycleTotalDays = countOccupiedDays(cycleStart, cycleEnd, true);

  return { cycleStart, cycleEnd, cycleTotalDays, period };
}

function computeLeaseCycleWindow(lease, year, month1Based, effectiveEndKey) {
  const startDt = lease?.start_date ? parseLocalDate(lease.start_date) : null;
  // Prioritaskan tanggal masuk (start_date) sebagai anchor siklus 1 bulan hunian, fallback ke due_day
  const anchorDay = Math.min(
    31,
    Math.max(1, (startDt ? startDt.getDate() : 0) || Number(lease?.due_day) || 1)
  );

  const currCycle = buildLeaseCycleFromMonth(anchorDay, year, month1Based);
  if (anchorDay === 1) {
    return currCycle;
  }

  const prevPeriod = shiftMonthValue(`${year}-${String(month1Based).padStart(2, '0')}`, -1);
  const [py, pm] = prevPeriod.split('-').map(Number);
  const prevCycle = buildLeaseCycleFromMonth(anchorDay, py, pm);

  const calcOverlapDays = (cycle) => {
    const startBound =
      lease?.start_date && lease.start_date > cycle.cycleStart
        ? lease.start_date
        : cycle.cycleStart;
    const endBound =
      effectiveEndKey && effectiveEndKey < cycle.cycleEnd
        ? effectiveEndKey
        : cycle.cycleEnd;
    return countOccupiedDays(startBound, endBound, true);
  };

  const currDays = calcOverlapDays(currCycle);
  const prevDays = calcOverlapDays(prevCycle);
  const viewedPeriod = `${year}-${String(month1Based).padStart(2, '0')}`;

  // Jika penghuni sudah cabut sebelum tanggal jatuh tempo di bulan ini, otomatis tampilkan siklus yang menyambung dari bulan sebelumnya
  if (currDays === 0 && prevDays > 0) {
    return prevCycle;
  }
  if (effectiveEndKey && effectiveEndKey.slice(0, 7) === viewedPeriod && effectiveEndKey < currCycle.cycleStart && prevDays > 0) {
    return prevCycle;
  }
  if (
    state.calendarSelectedDate &&
    state.calendarSelectedDate.slice(0, 7) === viewedPeriod &&
    state.calendarSelectedDate < currCycle.cycleStart &&
    prevDays > 0
  ) {
    return prevCycle;
  }
  return currCycle;
}

function computeTenantStayCalculation(tenantId) {
  if (!tenantId || tenantId === 'all') return null;
  const tenant = getTenantById(tenantId);
  if (!tenant) return null;

  const lease = getPrimaryLeaseForTenant(tenantId);
  const room = lease ? getRoomById(lease.room_id) : null;
  const prop = room ? getPropertyById(room.property_id) : null;
  const monthlyRent = Math.round(toNonNegativeNumber(room?.price_monthly));

  const viewedMonth = isValidPeriodMonth(state.calendarMonth)
    ? state.calendarMonth
    : getCurrentMonthValue();
  const [year, month] = viewedMonth.split('-').map(Number);
  const daysInViewedMonth = getDaysInMonth(year, month);

  const simEndKey = state.staySimEndByTenant[tenantId] || '';
  const effectiveEndKey = getEffectiveStayEndKey(tenantId, lease);
  const isSimulatedEnd = Boolean(simEndKey);

  const mode = state.stayCalcMode || 'cycle';
  const pricingMode = state.stayCalcPricingMode || 'half_month';
  const inclusive = Boolean(state.stayCalcInclusive);
  const halfThreshold = Math.min(30, Math.max(1, Math.round(toNonNegativeNumber(state.stayHalfThreshold)) || 15));
  const customDailyRate = Math.round(toNonNegativeNumber(state.stayCustomDailyRate));

  let windowStart = `${viewedMonth}-01`;
  let windowEnd = `${viewedMonth}-${String(daysInViewedMonth).padStart(2, '0')}`;
  let cycleTotalDays = daysInViewedMonth;
  let occupiedStart = '';
  let occupiedEnd = '';
  let cycleLabel = '';
  let billingPeriod = viewedMonth;

  if (mode === 'custom') {
    const defaultStart =
      state.stayCustomStartByTenant[tenantId] ||
      lease?.start_date ||
      tenant.planned_move_in ||
      windowStart;
    const defaultEnd = effectiveEndKey || getTodayDateValue();
    occupiedStart = defaultStart;
    occupiedEnd = defaultEnd;
    windowStart = occupiedStart;
    windowEnd = occupiedEnd;
    const startDt = parseLocalDate(occupiedStart);
    cycleTotalDays = startDt
      ? getDaysInMonth(startDt.getFullYear(), startDt.getMonth() + 1)
      : 30;
    billingPeriod = occupiedStart ? occupiedStart.slice(0, 7) : viewedMonth;
    cycleLabel = 'Rentang tanggal kustom';
  } else if (mode === 'month') {
    if (lease?.start_date) {
      occupiedStart = lease.start_date > windowStart ? lease.start_date : windowStart;
      occupiedEnd = effectiveEndKey && effectiveEndKey < windowEnd ? effectiveEndKey : windowEnd;
    } else if (tenant.planned_move_in && effectiveEndKey) {
      occupiedStart = tenant.planned_move_in > windowStart ? tenant.planned_move_in : windowStart;
      occupiedEnd = effectiveEndKey < windowEnd ? effectiveEndKey : windowEnd;
    }
    cycleLabel = `Bulan kalender ${formatPeriodMonth(viewedMonth)} (${daysInViewedMonth} hari)`;
  } else {
    // mode === 'cycle'
    if (lease) {
      const cycle = computeLeaseCycleWindow(lease, year, month, effectiveEndKey);
      windowStart = cycle.cycleStart;
      windowEnd = cycle.cycleEnd;
      cycleTotalDays = cycle.cycleTotalDays;
      billingPeriod = cycle.period;
      occupiedStart = lease.start_date > windowStart ? lease.start_date : windowStart;
      occupiedEnd = effectiveEndKey && effectiveEndKey < windowEnd ? effectiveEndKey : windowEnd;
      cycleLabel = `Siklus sewa ${formatDateID(windowStart)} – ${formatDateID(windowEnd)} (${cycleTotalDays} hari)`;
    } else {
      cycleLabel = 'Belum memiliki kontrak aktif (gunakan mode Rentang Kustom untuk simulasi)';
    }
  }

  const occupiedDays =
    occupiedStart && occupiedEnd && occupiedEnd >= occupiedStart
      ? countOccupiedDays(occupiedStart, occupiedEnd, inclusive)
      : 0;

  const occupancyPct =
    cycleTotalDays > 0 ? Math.min(100, Math.round((occupiedDays / cycleTotalDays) * 100)) : 0;
  const dailyAvgRate = cycleTotalDays > 0 ? Math.round(monthlyRent / cycleTotalDays) : 0;

  let payableAmount = 0;
  let ruleLabel = 'Tidak Dihuni (Rp 0)';
  let isReduced = false;

  if (occupiedDays <= 0) {
    payableAmount = 0;
    ruleLabel = 'Tidak Dihuni (0 hari)';
    isReduced = monthlyRent > 0;
  } else if (pricingMode === 'half_month') {
    if (occupiedDays <= halfThreshold) {
      payableAmount = Math.round(monthlyRent * 0.5);
      ruleLabel = `Setengah Harga (50% · ≤ ${halfThreshold} hari)`;
      isReduced = true;
    } else {
      payableAmount = monthlyRent;
      ruleLabel = `Harga Penuh (100% · > ${halfThreshold} hari)`;
      isReduced = false;
    }
  } else if (pricingMode === 'prorata_exact') {
    const rawRatio =
      mode === 'custom'
        ? occupiedDays / Math.max(1, cycleTotalDays)
        : Math.min(1, occupiedDays / Math.max(1, cycleTotalDays));
    payableAmount = Math.round(monthlyRent * rawRatio);
    ruleLabel = `Prorata Harian (${occupiedDays}/${cycleTotalDays} hari)`;
    isReduced = payableAmount < monthlyRent;
  } else {
    payableAmount = Math.round(occupiedDays * customDailyRate);
    ruleLabel = `Tarif Harian (${occupiedDays} hr × ${formatRupiah(customDailyRate)})`;
    isReduced = payableAmount < monthlyRent;
  }

  const discountAmount = Math.max(0, monthlyRent - payableAmount);

  return {
    tenant,
    lease,
    room,
    prop,
    mode,
    pricingMode,
    inclusive,
    halfThreshold,
    customDailyRate,
    windowStart,
    windowEnd,
    cycleTotalDays,
    cycleLabel,
    occupiedStart,
    occupiedEnd,
    occupiedDays,
    occupancyPct,
    monthlyRent,
    dailyAvgRate,
    payableAmount,
    discountAmount,
    ruleLabel,
    isReduced,
    isSimulatedEnd,
    effectiveEndKey,
    billingPeriod,
  };
}

function getDateStayStatusForTenant(tenantId, dateKey, stayCalc) {
  if (!tenantId || tenantId === 'all' || !dateKey) {
    return { isOccupied: false, inCalcRange: false, isStart: false, isEnd: false, dayIndex: null };
  }

  const tenantLeases = state.leases.filter((l) => l.tenant_id === tenantId);
  const simEnd = state.staySimEndByTenant[tenantId] || '';
  let isOccupied = false;
  let isStart = false;
  let isEnd = false;

  for (const l of tenantLeases) {
    if (!l.start_date) continue;
    const endLimit = l.is_active && simEnd ? simEnd : l.end_date || '';
    if (dateKey === l.start_date) isStart = true;
    if (endLimit && dateKey === endLimit) isEnd = true;
    if (dateKey >= l.start_date && (!endLimit || dateKey <= endLimit)) {
      isOccupied = true;
    }
  }

  let inCalcRange = false;
  let dayIndex = null;
  if (
    stayCalc &&
    stayCalc.occupiedDays > 0 &&
    stayCalc.occupiedStart &&
    stayCalc.occupiedEnd &&
    dateKey >= stayCalc.occupiedStart &&
    dateKey <= stayCalc.occupiedEnd
  ) {
    inCalcRange = true;
    isOccupied = true;
    dayIndex = diffDaysBetweenKeys(stayCalc.occupiedStart, dateKey) + 1;
    if (dateKey === stayCalc.occupiedStart) isStart = true;
    if (stayCalc.effectiveEndKey && dateKey === stayCalc.effectiveEndKey) isEnd = true;
  }

  return { isOccupied, inCalcRange, isStart, isEnd, dayIndex };
}

function renderStayTrackerCard(stayCalc) {
  const card = $('calendarStayTrackerCard');
  if (!card) return;

  if (!stayCalc) {
    card.classList.add('hidden');
    return;
  }

  card.classList.remove('hidden');

  document.querySelectorAll('[data-stay-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.stayMode === stayCalc.mode);
  });

  const startInput = $('stayCalcStartDate');
  const endInput = $('stayCalcEndDate');
  startInput.value = stayCalc.occupiedStart || stayCalc.windowStart || '';
  startInput.disabled = stayCalc.mode !== 'custom';
  endInput.value =
    stayCalc.mode === 'custom'
      ? stayCalc.occupiedEnd || ''
      : stayCalc.effectiveEndKey || '';

  $('btnStayResetEndDate').classList.toggle('hidden', !stayCalc.isSimulatedEnd);
  $('stayCalcPricingMode').value = stayCalc.pricingMode;
  if (document.activeElement !== $('stayHalfThreshold')) {
    $('stayHalfThreshold').value = String(stayCalc.halfThreshold);
  }
  if (document.activeElement !== $('stayCustomDailyRate')) {
    $('stayCustomDailyRate').value = String(stayCalc.customDailyRate);
  }
  $('stayCalcInclusive').checked = stayCalc.inclusive;
  $('stayHalfThresholdWrap').classList.toggle('hidden', stayCalc.pricingMode !== 'half_month');
  $('stayCustomDailyRateWrap').classList.toggle('hidden', stayCalc.pricingMode !== 'daily_custom');

  $('stayTrackerSub').textContent = stayCalc.room
    ? `Kamar ${stayCalc.room.room_number} · Sewa bulanan ${formatRupiah(stayCalc.monthlyRent)} (rata-rata ${formatRupiah(stayCalc.dailyAvgRate)}/hari)`
    : 'Pilih rentang tanggal atau buat kontrak sewa untuk menghitung biaya hunian harian/setengah harga';
  $('stayCycleHint').textContent = stayCalc.cycleLabel;

  const resultBox = $('stayCalcResultBox');
  if (!stayCalc.lease && stayCalc.mode !== 'custom') {
    resultBox.innerHTML = `
      <div style="display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap;">
        <div>
          <strong>${escapeHtml(stayCalc.tenant.full_name)} belum memiliki kontrak sewa.</strong>
          <div class="text-muted" style="font-size: 0.82rem; margin-top: 0.2rem;">
            Buat kontrak terlebih dahulu atau klik mode <strong>Rentang Kustom</strong> di atas untuk simulasi hitung hari.
          </div>
        </div>
        <button type="button" class="btn btn-primary btn-sm" data-lease-for-tenant="${escapeHtml(stayCalc.tenant.id)}">
          + Buat Kontrak
        </button>
      </div>
    `;
    return;
  }

  const unitLabel = stayCalc.inclusive ? 'hari' : 'malam';
  const rangeText =
    stayCalc.occupiedDays > 0
      ? `${formatDateID(stayCalc.occupiedStart)} s/d ${formatDateID(stayCalc.occupiedEnd)}${stayCalc.isSimulatedEnd ? ' (simulasi cabut)' : stayCalc.lease?.end_date ? ' (check-out)' : ' (aktif penuh)'}`
      : 'Tidak ada hari hunian pada periode ini';

  const canEndLease = Boolean(stayCalc.lease?.is_active && stayCalc.effectiveEndKey);
  const canCreateInvoice = Boolean(stayCalc.lease);
  const canSendWa = Boolean(normalizeWhatsAppPhone(stayCalc.tenant.phone_wa));

  resultBox.innerHTML = `
    <div class="stay-result-top">
      <div class="stay-days-metric">
        <div style="display: flex; align-items: center; gap: 0.45rem; flex-wrap: wrap;">
          <span class="badge ${stayCalc.occupiedDays === 0 ? 'badge-neutral' : stayCalc.isReduced ? 'badge-warning' : 'badge-success'}">
            ${escapeHtml(stayCalc.ruleLabel)}
          </span>
          <span class="tag-pill tabular">${stayCalc.occupancyPct}% dari ${stayCalc.cycleTotalDays} hr</span>
        </div>
        <div class="stay-days-big tabular">
          ${stayCalc.occupiedDays} ${unitLabel} <span class="text-muted" style="font-size: 0.9rem; font-weight: 600;">/ ${stayCalc.cycleTotalDays} hari</span>
        </div>
        <div class="cell-sub" style="font-size: 0.8rem;">Periode dihuni: <strong>${escapeHtml(rangeText)}</strong></div>
      </div>

      <div class="stay-price-metric">
        <span class="text-muted" style="font-size: 0.78rem; font-weight: 600;">Estimasi Sewa Dibayar</span>
        <div class="stay-price-big tabular">${formatRupiah(stayCalc.payableAmount)}</div>
        ${
          stayCalc.monthlyRent > 0 && stayCalc.discountAmount > 0
            ? `<div class="tabular" style="font-size: 0.78rem;">
                 <span class="stay-price-strike">${formatRupiah(stayCalc.monthlyRent)}</span>
                 <span class="text-success fw-semibold"> · Hemat ${formatRupiah(stayCalc.discountAmount)}</span>
               </div>`
            : stayCalc.monthlyRent > 0
            ? `<div class="cell-sub tabular">Tarif normal ${formatRupiah(stayCalc.monthlyRent)}/bln</div>`
            : `<div class="cell-sub">Tarif kamar belum tersedia</div>`
        }
      </div>
    </div>

    <div class="stay-progress-track" role="progressbar" aria-valuenow="${stayCalc.occupancyPct}" aria-valuemin="0" aria-valuemax="100">
      <div class="stay-progress-fill${stayCalc.isReduced && stayCalc.occupiedDays > 0 ? ' is-half' : ''}" style="width: ${stayCalc.occupancyPct}%;"></div>
    </div>

    <div class="stay-result-footer">
      <span class="text-muted" style="font-size: 0.78rem;">
        Tip: Klik tanggal mana pun di kalender lalu klik <strong>"Set Tgl Cabut"</strong> untuk simulasi cepat keluar tengah bulan.
      </span>
      <div class="action-group">
        ${
          canCreateInvoice
            ? `<button type="button" class="btn btn-primary btn-sm" data-stay-create-invoice="1">+ Buat Tagihan (${formatRupiah(stayCalc.payableAmount)})</button>`
            : ''
        }
        ${
          canSendWa
            ? `<button type="button" class="btn btn-wa btn-sm" data-stay-send-wa="1">Kirim Hitungan ke WA</button>`
            : ''
        }
        ${
          canEndLease
            ? `<button type="button" class="btn btn-danger-soft btn-sm" data-stay-end-lease="${escapeHtml(stayCalc.lease.id)}" data-stay-end-date="${escapeHtml(stayCalc.effectiveEndKey)}">Proses Check-Out (${escapeHtml(formatDateID(stayCalc.effectiveEndKey))})</button>`
            : ''
        }
      </div>
    </div>
  `;
}

function createInvoiceFromStayCalc() {
  const calc = computeTenantStayCalculation(state.calendarTenantId);
  if (!calc || !calc.lease) {
    showToast('Pilih penghuni yang memiliki kontrak sewa terlebih dahulu.', 'warning');
    return;
  }
  const unitLabel = calc.inclusive ? 'hari' : 'malam';
  const noteRange =
    calc.occupiedDays > 0
      ? `${calc.occupiedDays}/${calc.cycleTotalDays} ${unitLabel} (${formatDateID(calc.occupiedStart)} – ${formatDateID(calc.occupiedEnd)})`
      : `0 ${unitLabel}`;
  const extraNotes = `${calc.ruleLabel} · ${noteRange}`;

  const useDiscount = calc.monthlyRent > 0 && calc.payableAmount < calc.monthlyRent;
  openInvoiceModal({
    presetLeaseId: calc.lease.id,
    presetPeriodMonth: calc.billingPeriod,
    presetStayCalc: {
      baseRent: useDiscount ? calc.monthlyRent : calc.payableAmount,
      discount: useDiscount ? calc.monthlyRent - calc.payableAmount : 0,
      extraNotes,
    },
  });
}

function openStayCalcWhatsAppPreview() {
  const calc = computeTenantStayCalculation(state.calendarTenantId);
  if (!calc) return;

  const phone = normalizeWhatsAppPhone(calc.tenant.phone_wa);
  if (!phone) {
    showToast('Nomor WhatsApp penghuni belum diisi atau tidak valid.', 'warning');
    return;
  }

  const unitLabel = calc.inclusive ? 'hari' : 'malam';
  const lines = [
    `Halo Kak *${calc.tenant.full_name}*,`,
    '',
    `Berikut rincian perhitungan sewa kos${calc.room ? ` untuk *Kamar ${calc.room.room_number}*` : ''}${calc.prop?.name ? ` (${calc.prop.name})` : ''} berdasarkan jumlah hari hunian:`,
    '',
    `• Periode Dihuni: *${calc.occupiedDays > 0 ? `${formatDateID(calc.occupiedStart)} – ${formatDateID(calc.occupiedEnd)}` : '-'}*`,
    `• Total Durasi: *${calc.occupiedDays} ${unitLabel}* (dari ${calc.cycleTotalDays} hari siklus)`,
    `• Skema Tarif: *${calc.ruleLabel}*`,
  ];

  if (calc.monthlyRent > 0) {
    lines.push(`• Tarif Normal / Bulan: ${formatRupiah(calc.monthlyRent)}`);
  }
  if (calc.discountAmount > 0) {
    lines.push(`• Penyesuaian / Potongan: -${formatRupiah(calc.discountAmount)}`);
  }

  lines.push(
    '────────────────────',
    `*Total Sewa Dibayar: ${formatRupiah(calc.payableAmount)}*`
  );

  if (calc.prop?.bank_info) {
    lines.push('', '*Pembayaran via Transfer:*', calc.prop.bank_info.trim());
  }
  const safeQrisUrl = sanitizeUrl(calc.prop?.qris_image_url);
  if (safeQrisUrl) {
    lines.push('', `*QRIS Pembayaran:* ${safeQrisUrl}`);
  }
  lines.push('', 'Terima kasih ya Kak.');

  const message = lines.join('\n');
  const waUrl = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;

  $('waModalTitle').textContent = 'Preview Rincian Hitungan Sewa (Prorata) WhatsApp';
  $('waPreviewRecipient').innerHTML = `Kepada: <strong>${escapeHtml(calc.tenant.full_name)}</strong> (${calc.room ? `Kamar ${escapeHtml(calc.room.room_number)} · ` : ''}+${escapeHtml(phone)})`;
  $('waPreviewMessage').textContent = message;
  $('btnOpenWaLink').href = waUrl;
  openModal('modalWaPreview');
}

function renderCalendarDayStayBanner(selectedDateKey, stayCalc) {
  const banner = $('calendarDayStayBanner');
  if (!banner) return;

  if (!stayCalc || !selectedDateKey) {
    banner.classList.add('hidden');
    banner.innerHTML = '';
    return;
  }

  const dayStatus = getDateStayStatusForTenant(stayCalc.tenant.id, selectedDateKey, stayCalc);
  const canSetSimEnd = Boolean(
    stayCalc.lease &&
      (!stayCalc.lease.start_date || selectedDateKey >= stayCalc.lease.start_date)
  );
  const isCurrentSimEnd = state.staySimEndByTenant[stayCalc.tenant.id] === selectedDateKey;

  banner.classList.remove('hidden');
  banner.classList.toggle('is-empty-day', !dayStatus.isOccupied);

  let statusText = 'Tidak dihuni pada tanggal ini';
  if (dayStatus.isOccupied) {
    if (dayStatus.inCalcRange && dayStatus.dayIndex) {
      statusText = `Hari dihuni ke-${dayStatus.dayIndex} dari ${stayCalc.occupiedDays} hari pada hitungan ini`;
    } else {
      statusText = 'Termasuk masa hunian kamar';
    }
    if (dayStatus.isStart) statusText += ' · Tanggal Masuk';
    if (dayStatus.isEnd) statusText += stayCalc.isSimulatedEnd ? ' · Simulasi Cabut' : ' · Tanggal Check-Out';
  }

  banner.innerHTML = `
    <span><strong>${escapeHtml(stayCalc.tenant.full_name)}:</strong> ${escapeHtml(statusText)}</span>
    <div class="action-group">
      ${
        isCurrentSimEnd
          ? `<button type="button" class="btn btn-ghost btn-sm" data-stay-clear-sim-end="${escapeHtml(stayCalc.tenant.id)}">Hapus Simulasi Cabut</button>`
          : canSetSimEnd
          ? `<button type="button" class="btn btn-secondary btn-sm" data-stay-set-sim-end="${escapeHtml(selectedDateKey)}">Set Tgl Cabut (Simulasi)</button>`
          : ''
      }
    </div>
  `;
}

function getCombinedTenantEvents() {
  const dbEvents = state.tenantEvents.map((ev) => ({ ...ev, isLocal: false }));
  const localEvents = state.localTenantEvents.map((ev) => ({ ...ev, isLocal: true }));
  return [...dbEvents, ...localEvents];
}

function getCalendarScopedTenants() {
  let tenants = [...state.tenants];

  if (state.selectedPropertyId !== 'all') {
    const propRoomIds = new Set(getFilteredRoomsByGlobalProperty().map((r) => r.id));
    const tenantIdsWithLease = new Set(state.leases.map((l) => l.tenant_id));
    const propTenantIds = new Set(
      state.leases.filter((l) => propRoomIds.has(l.room_id)).map((l) => l.tenant_id)
    );
    tenants = tenants.filter(
      (t) =>
        propTenantIds.has(t.id) ||
        !tenantIdsWithLease.has(t.id) ||
        t.id === state.calendarTenantId
    );
  }

  return tenants.sort((a, b) =>
    String(a.full_name || '').localeCompare(String(b.full_name || ''), 'id')
  );
}

function getCalendarScopedLeases(scopedTenantIds) {
  let leases = state.leases.filter((l) => scopedTenantIds.has(l.tenant_id));
  if (state.selectedPropertyId !== 'all') {
    const propRoomIds = new Set(getFilteredRoomsByGlobalProperty().map((r) => r.id));
    leases = leases.filter((l) => propRoomIds.has(l.room_id));
  }
  return leases;
}

function getTenantCalendarSummary(tenantId, periodMonth = getCurrentMonthValue()) {
  const tenant = getTenantById(tenantId);
  if (!tenant) {
    return { tone: 'neutral', label: '', subLabel: '-', dueDay: null, roomNumber: null };
  }

  const todayKey = getTodayDateValue();
  const activeLease = state.leases.find((l) => l.tenant_id === tenantId && l.is_active);
  const latestLease = activeLease || state.leases.find((l) => l.tenant_id === tenantId) || null;
  const room = latestLease ? getRoomById(latestLease.room_id) : null;
  const openAgendas = getCombinedTenantEvents().filter(
    (ev) =>
      ev.tenant_id === tenantId &&
      !ev.is_done &&
      ev.event_date &&
      ev.event_date.slice(0, 7) === periodMonth
  );

  if (activeLease) {
    const inv = state.invoices.find(
      (i) => i.lease_id === activeLease.id && i.period_month === periodMonth
    );
    const overdueCount = state.invoices.filter(
      (i) => i.lease_id === activeLease.id && isInvoiceOverdue(i, activeLease, todayKey)
    ).length;
    const dueInfo = `Tgl ${activeLease.due_day}`;

    if (overdueCount > 0 && (!inv || inv.status !== 'lunas' || periodMonth === getCurrentMonthValue())) {
      const hasPastOnly = overdueCount > 0 && (!inv || inv.status === 'lunas' || !isInvoiceOverdue(inv, activeLease, todayKey));
      if (hasPastOnly) {
        return {
          tone: 'danger',
          label: `${dueInfo} · ${overdueCount} tunggakan`,
          subLabel: `Kamar ${room?.room_number || '-'} · ${overdueCount} tunggakan`,
          dueDay: activeLease.due_day,
          roomNumber: room?.room_number || null,
        };
      }
    }

    if (inv) {
      if (inv.status === 'lunas') {
        return {
          tone: openAgendas.length > 0 ? 'warning' : 'success',
          label:
            openAgendas.length > 0
              ? `Lunas · ${openAgendas.length} agenda`
              : `${dueInfo} · Lunas`,
          subLabel: `Kamar ${room?.room_number || '-'} · Lunas`,
          dueDay: activeLease.due_day,
          roomNumber: room?.room_number || null,
        };
      }
      if (isInvoiceOverdue(inv, activeLease, todayKey)) {
        return {
          tone: 'danger',
          label: `${dueInfo} · Terlambat`,
          subLabel: `Kamar ${room?.room_number || '-'} · Terlambat`,
          dueDay: activeLease.due_day,
          roomNumber: room?.room_number || null,
        };
      }
      if (inv.status === 'menunggu_verifikasi') {
        return {
          tone: 'info',
          label: `${dueInfo} · Verifikasi`,
          subLabel: `Kamar ${room?.room_number || '-'} · Verifikasi`,
          dueDay: activeLease.due_day,
          roomNumber: room?.room_number || null,
        };
      }
      return {
        tone: 'warning',
        label: `${dueInfo} · Belum Bayar`,
        subLabel: `Kamar ${room?.room_number || '-'} · Belum Bayar`,
        dueDay: activeLease.due_day,
        roomNumber: room?.room_number || null,
      };
    }

    const [y, m] = periodMonth.split('-').map(Number);
    const clamped = Math.min(Math.max(1, Number(activeLease.due_day) || 1), getDaysInMonth(y, m));
    const dueKey = `${periodMonth}-${String(clamped).padStart(2, '0')}`;
    const duePast = dueKey < todayKey && (!activeLease.start_date || dueKey >= activeLease.start_date);
    return {
      tone: duePast || openAgendas.length > 0 ? 'warning' : 'info',
      label: duePast
        ? `${dueInfo} · Perlu Ditagih`
        : openAgendas.length > 0
        ? `${dueInfo} · ${openAgendas.length} agenda`
        : `Jatuh tempo tgl ${activeLease.due_day}`,
      subLabel: `Kamar ${room?.room_number || '-'} · Tgl ${activeLease.due_day}`,
      dueDay: activeLease.due_day,
      roomNumber: room?.room_number || null,
    };
  }

  if (tenant.status === 'waiting_list') {
    return {
      tone: 'info',
      label: tenant.planned_move_in
        ? `Masuk ${formatDateID(tenant.planned_move_in)}`
        : 'Waiting List',
      subLabel: tenant.planned_move_in
        ? `Rencana ${formatDateID(tenant.planned_move_in)}`
        : 'Waiting List',
      dueDay: null,
      roomNumber: null,
    };
  }

  return {
    tone: openAgendas.length > 0 ? 'warning' : 'neutral',
    label: openAgendas.length > 0 ? `${openAgendas.length} agenda` : 'Alumni / Non-aktif',
    subLabel: openAgendas.length > 0 ? `${openAgendas.length} agenda` : 'Alumni',
    dueDay: null,
    roomNumber: room?.room_number || null,
  };
}

function buildCalendarMonthEvents(year, month1Based, { tenantId = state.calendarTenantId } = {}) {
  const periodMonth = `${year}-${String(month1Based).padStart(2, '0')}`;
  const daysInMonth = getDaysInMonth(year, month1Based);
  const todayKey = getTodayDateValue();
  const isSingleTenant = tenantId !== 'all';

  let scopedTenants = getCalendarScopedTenants();
  if (isSingleTenant) {
    scopedTenants = scopedTenants.filter((t) => t.id === tenantId);
  }

  const scopedTenantIds = new Set(scopedTenants.map((t) => t.id));
  const scopedLeases = getCalendarScopedLeases(scopedTenantIds);
  const scopedLeaseIds = new Set(scopedLeases.map((l) => l.id));

  const events = [];
  const dueDateByInvoiceId = new Map();

  // 1. Jatuh Tempo Sewa Bulanan, Check-In & Check-Out dari Kontrak (leases)
  for (const lease of scopedLeases) {
    const tenant = getTenantById(lease.tenant_id);
    const room = getRoomById(lease.room_id);
    const prop = room ? getPropertyById(room.property_id) : null;
    const tenantName = tenant?.full_name || 'Penghuni';
    const roomLabel = room ? `Kamar ${room.room_number}` : 'Kamar -';

    // Check-In / Mulai Sewa
    if (lease.start_date && lease.start_date.slice(0, 7) === periodMonth) {
      events.push({
        id: `checkin-${lease.id}`,
        dateKey: lease.start_date,
        kind: 'checkin',
        pillClass: 'cal-checkin',
        tone: 'info',
        badge: 'Check-In',
        shortLabel: isSingleTenant ? `Check-In ${roomLabel}` : `Masuk: ${tenantName}`,
        title: `Mulai Sewa — ${tenantName} (${roomLabel})`,
        subtitle: `${prop?.name || 'Properti'} · Jatuh tempo tiap tgl ${lease.due_day}${Number(lease.deposit_amount) > 0 ? ` · Deposit ${formatRupiah(lease.deposit_amount)}` : ''}`,
        tenantId: lease.tenant_id,
        leaseId: lease.id,
        roomId: lease.room_id,
        sortOrder: 1,
      });
    }

    // Check-Out / Akhir Kontrak
    if (lease.end_date && lease.end_date.slice(0, 7) === periodMonth) {
      events.push({
        id: `checkout-${lease.id}`,
        dateKey: lease.end_date,
        kind: 'checkout',
        pillClass: 'cal-checkout',
        tone: 'neutral',
        badge: 'Check-Out',
        shortLabel: isSingleTenant ? `Check-Out ${roomLabel}` : `Keluar: ${tenantName}`,
        title: `Akhir Kontrak — ${tenantName} (${roomLabel})`,
        subtitle: `Status deposit: ${lease.deposit_status}${lease.deposit_notes ? ` · ${lease.deposit_notes}` : ''}`,
        tenantId: lease.tenant_id,
        leaseId: lease.id,
        roomId: lease.room_id,
        sortOrder: 4,
      });
    }

    // Jatuh Tempo Sewa Bulanan
    const startPeriod = lease.start_date ? lease.start_date.slice(0, 7) : '';
    const endPeriod = lease.end_date ? lease.end_date.slice(0, 7) : '';
    const inv = state.invoices.find(
      (i) => i.lease_id === lease.id && i.period_month === periodMonth
    );
    const withinLeaseSpan =
      (!startPeriod || periodMonth >= startPeriod) &&
      (!endPeriod || periodMonth <= endPeriod) &&
      (lease.is_active || Boolean(endPeriod) || Boolean(inv));

    if (withinLeaseSpan || inv) {
      const clampedDay = Math.min(Math.max(1, Number(lease.due_day) || 1), daysInMonth);
      const dueDateKey = `${periodMonth}-${String(clampedDay).padStart(2, '0')}`;

      const beforeLeaseStart = Boolean(lease.start_date && dueDateKey < lease.start_date && !inv);
      const afterLeaseEnd = Boolean(!lease.is_active && lease.end_date && dueDateKey > lease.end_date && !inv);
      if (beforeLeaseStart || afterLeaseEnd) {
        continue;
      }

      if (inv) {
        dueDateByInvoiceId.set(inv.id, dueDateKey);
      }

      const countdownText = formatDueCountdown(dueDateKey, todayKey);
      let kind = 'due_pending';
      let pillClass = 'cal-due-pending';
      let tone = 'primary';
      let badge = `Jatuh Tempo (${countdownText})`;
      let subtitle = `${roomLabel} (${prop?.name || '-'}) · Sewa ${formatRupiah(room?.price_monthly || 0)} · Tagihan bulan ini belum dibuat`;

      if (inv) {
        if (inv.status === 'lunas') {
          kind = 'due_paid';
          pillClass = 'cal-due-paid';
          tone = 'success';
          badge = 'Jatuh Tempo · Lunas';
        } else if (inv.status === 'menunggu_verifikasi') {
          kind = 'due_verify';
          pillClass = 'cal-due-verify';
          tone = 'info';
          badge = 'Verifikasi Bayar';
        } else if (isInvoiceOverdue(inv, lease, todayKey)) {
          kind = 'due_overdue';
          pillClass = 'cal-due-overdue';
          tone = 'danger';
          badge =
            inv.status === 'jatuh_tempo'
              ? `Jatuh Tempo (${countdownText})`
              : `Belum Bayar (${countdownText})`;
        } else {
          kind = 'due_unpaid';
          pillClass = 'cal-due-unpaid';
          tone = 'warning';
          badge = `Belum Bayar (${countdownText})`;
        }
        subtitle = `${roomLabel} (${prop?.name || '-'}) · Total ${formatRupiah(inv.total_amount)}${inv.paid_at ? ` · Lunas ${formatDateID(inv.paid_at)}` : ''}`;
      } else if (dueDateKey <= todayKey && lease.is_active) {
        pillClass = 'cal-due-unpaid';
        tone = 'warning';
        badge = `Perlu Buat Tagihan (${countdownText})`;
      }

      events.push({
        id: `due-${lease.id}-${periodMonth}`,
        dateKey: dueDateKey,
        kind,
        pillClass,
        tone,
        badge,
        shortLabel: isSingleTenant
          ? `${inv ? (inv.status === 'lunas' ? 'Lunas' : 'Tagihan') : 'Jatuh Tempo'} ${roomLabel}`
          : `${room?.room_number || '-'} · ${tenantName}`,
        title: `Jatuh Tempo Sewa — ${tenantName} (${roomLabel})`,
        subtitle,
        tenantId: lease.tenant_id,
        leaseId: lease.id,
        roomId: lease.room_id,
        invoiceId: inv?.id || null,
        periodMonth,
        sortOrder: 2,
      });
    }
  }

  // 2. Tanggal Pembayaran Lunas Aktual (paid_at) jika berbeda dari tanggal jatuh tempo
  for (const inv of state.invoices) {
    if (!scopedLeaseIds.has(inv.lease_id)) continue;
    if (inv.status !== 'lunas' || !inv.paid_at) continue;
    const paidDateKey = toLocalDateKey(inv.paid_at);
    if (!paidDateKey || paidDateKey.slice(0, 7) !== periodMonth) continue;
    if (dueDateByInvoiceId.get(inv.id) === paidDateKey) continue;

    const lease = getLeaseById(inv.lease_id);
    const room = lease ? getRoomById(lease.room_id) : null;
    const tenant = lease ? getTenantById(lease.tenant_id) : null;
    const tenantName = tenant?.full_name || 'Penghuni';
    const roomLabel = room ? `Kamar ${room.room_number}` : 'Kamar -';

    events.push({
      id: `paid-${inv.id}`,
      dateKey: paidDateKey,
      kind: 'paid',
      pillClass: 'cal-paid',
      tone: 'success',
      badge: 'Pembayaran Lunas',
      shortLabel: isSingleTenant
        ? `Bayar ${formatRupiah(inv.total_amount)}`
        : `Lunas: ${tenantName}`,
      title: `Tagihan Lunas — ${tenantName} (${roomLabel})`,
      subtitle: `Periode ${formatPeriodMonth(inv.period_month)} · Nominal ${formatRupiah(inv.total_amount)}`,
      tenantId: lease?.tenant_id || null,
      leaseId: inv.lease_id,
      invoiceId: inv.id,
      sortOrder: 3,
    });
  }

  // 3. Rencana Masuk Waiting List
  for (const tenant of scopedTenants) {
    if (!tenant.planned_move_in || tenant.planned_move_in.slice(0, 7) !== periodMonth) continue;
    events.push({
      id: `planned-${tenant.id}`,
      dateKey: tenant.planned_move_in,
      kind: 'planned',
      pillClass: 'cal-planned',
      tone: 'info',
      badge: 'Rencana Masuk',
      shortLabel: isSingleTenant ? 'Rencana Masuk' : `Rencana: ${tenant.full_name}`,
      title: `Rencana Masuk Kos — ${tenant.full_name}`,
      subtitle: `${tenant.status === 'waiting_list' ? 'Waiting List' : tenant.status} · WA: ${tenant.phone_wa || '-'}${tenant.notes ? ` · ${tenant.notes}` : ''}`,
      tenantId: tenant.id,
      sortOrder: 2,
    });
  }

  // 4. Agenda / Catatan Khusus per Penghuni (Supabase + Lokal)
  for (const ev of getCombinedTenantEvents()) {
    if (!scopedTenantIds.has(ev.tenant_id)) continue;
    if (!ev.event_date || ev.event_date.slice(0, 7) !== periodMonth) continue;
    const tenant = getTenantById(ev.tenant_id);
    const activeLease = state.leases.find((l) => l.tenant_id === ev.tenant_id && l.is_active);
    const room = activeLease ? getRoomById(activeLease.room_id) : null;
    const typeLabel = CALENDAR_EVENT_TYPE_LABELS[ev.event_type] || 'Agenda';

    events.push({
      id: `event-${ev.id}`,
      eventId: ev.id,
      eventType: ev.event_type,
      eventTitle: ev.title,
      eventNotes: ev.notes || '',
      isLocal: Boolean(ev.isLocal),
      dateKey: ev.event_date,
      kind: 'agenda',
      pillClass: ev.is_done ? 'cal-agenda-done' : 'cal-agenda',
      tone: ev.is_done ? 'neutral' : 'warning',
      badge: `${ev.is_done ? `${typeLabel} · Selesai` : typeLabel}${ev.isLocal ? ' (Lokal)' : ''}`,
      shortLabel: isSingleTenant ? ev.title : `${tenant?.full_name || 'Penghuni'}: ${ev.title}`,
      title: `${ev.title}${isSingleTenant ? '' : ` — ${tenant?.full_name || 'Penghuni'}`}`,
      subtitle: `${room ? `Kamar ${room.room_number} · ` : ''}${ev.notes || typeLabel}`,
      tenantId: ev.tenant_id,
      isDone: Boolean(ev.is_done),
      sortOrder: ev.is_done ? 6 : 5,
    });
  }

  events.sort((a, b) => {
    if (a.dateKey !== b.dateKey) return a.dateKey.localeCompare(b.dateKey);
    return a.sortOrder - b.sortOrder;
  });

  for (const ev of events) {
    calendarEventRegistry.set(ev.id, ev);
  }

  return events;
}

function buildCalendarGridEventsMap(year, month1Based, cellDateKeys) {
  const mainEvents = buildCalendarMonthEvents(year, month1Based);
  const eventsByDate = new Map();
  const cellKeySet = new Set(cellDateKeys);

  for (const ev of mainEvents) {
    if (!eventsByDate.has(ev.dateKey)) eventsByDate.set(ev.dateKey, []);
    eventsByDate.get(ev.dateKey).push(ev);
  }

  // Ambil event untuk tanggal luar bulan (is-outside) agar sel minggu tepi tidak tampak kosong palsu
  const mainPeriod = `${year}-${String(month1Based).padStart(2, '0')}`;
  const adjacentPeriods = new Set(
    cellDateKeys.map((k) => k.slice(0, 7)).filter((p) => p && p !== mainPeriod)
  );

  for (const adjPeriod of adjacentPeriods) {
    const [adjY, adjM] = adjPeriod.split('-').map(Number);
    const adjEvents = buildCalendarMonthEvents(adjY, adjM);
    for (const ev of adjEvents) {
      if (!cellKeySet.has(ev.dateKey)) continue;
      if (!eventsByDate.has(ev.dateKey)) eventsByDate.set(ev.dateKey, []);
      eventsByDate.get(ev.dateKey).push(ev);
    }
  }

  return { mainEvents, eventsByDate };
}

function renderCalendarTenantOptions() {
  const select = $('calendarTenantSelect');
  const scopedTenants = getCalendarScopedTenants();
  const current = state.calendarTenantId;

  select.innerHTML =
    '<option value="all">Semua Penghuni Kos</option>' +
    scopedTenants
      .map((t) => {
        const activeLease = state.leases.find((l) => l.tenant_id === t.id && l.is_active);
        const room = activeLease ? getRoomById(activeLease.room_id) : null;
        const statusLabel =
          t.status === 'waiting_list' ? 'Waiting List' : t.status === 'alumni' ? 'Alumni' : 'Aktif';
        const suffix = room ? `Kamar ${room.room_number}` : statusLabel;
        return `<option value="${escapeHtml(t.id)}">${escapeHtml(t.full_name)} (${escapeHtml(suffix)})</option>`;
      })
      .join('');

  select.value = current;
  if (!select.value) {
    select.value = 'all';
    state.calendarTenantId = 'all';
  }
}

function renderCalendarTenantRoster() {
  const container = $('calTenantRoster');
  if (!container) return;

  let tenants = getCalendarScopedTenants();
  if (state.calendarRosterFilter !== 'all') {
    tenants = tenants.filter((t) => t.status === state.calendarRosterFilter);
  }

  const q = state.calendarRosterSearch.trim().toLowerCase();
  if (q) {
    tenants = tenants.filter((t) => {
      const activeLease = state.leases.find((l) => l.tenant_id === t.id && l.is_active);
      const room = activeLease ? getRoomById(activeLease.room_id) : null;
      return (
        String(t.full_name || '').toLowerCase().includes(q) ||
        String(room?.room_number || '').toLowerCase().includes(q)
      );
    });
  }

  const targetPeriod =
    state.calendarViewMode === 'yearly'
      ? getCurrentMonthValue()
      : state.calendarMonth || getCurrentMonthValue();

  const allChipHtml = `
    <button type="button" class="cal-tenant-chip${state.calendarTenantId === 'all' ? ' active' : ''}" data-calendar-tenant-select="all">
      <div class="cal-tenant-chip-avatar">*</div>
      <div class="cal-tenant-chip-body">
        <div class="cal-tenant-chip-name">Semua Penghuni</div>
        <div class="cal-tenant-chip-sub">${getCalendarScopedTenants().length} penghuni</div>
      </div>
    </button>
  `;

  const [rosterYear, rosterMonth] = targetPeriod.split('-').map(Number);

  const tenantChipsHtml = tenants
    .map((t) => {
      const summary = getTenantCalendarSummary(t.id, targetPeriod);
      const stayInfo = getTenantMonthOccupiedDays(t.id, rosterYear, rosterMonth);
      const daysTag = stayInfo.occupiedDays > 0 ? ` · ${stayInfo.occupiedDays}/${stayInfo.daysInMonth} hr` : '';
      const isSelected = state.calendarTenantId === t.id;
      const dotClass =
        summary.tone === 'danger'
          ? 'dot-danger'
          : summary.tone === 'warning'
          ? 'dot-warning'
          : summary.tone === 'success'
          ? 'dot-success'
          : summary.tone === 'info'
          ? 'dot-info'
          : '';
      return `
        <button type="button" class="cal-tenant-chip${isSelected ? ' active' : ''}" data-calendar-tenant-select="${escapeHtml(t.id)}" title="${escapeHtml(t.full_name)} — ${escapeHtml(summary.label || summary.subLabel)}${escapeHtml(daysTag)}">
          <div class="cal-tenant-chip-avatar">
            ${escapeHtml((t.full_name || 'P').charAt(0).toUpperCase())}
            ${dotClass ? `<span class="cal-tenant-chip-dot ${dotClass}"></span>` : ''}
          </div>
          <div class="cal-tenant-chip-body">
            <div class="cal-tenant-chip-name">${escapeHtml(t.full_name)}</div>
            <div class="cal-tenant-chip-sub">${escapeHtml(summary.subLabel)}${escapeHtml(daysTag)}</div>
          </div>
        </button>
      `;
    })
    .join('');

  if (tenants.length === 0) {
    container.innerHTML =
      allChipHtml +
      `<div class="text-muted" style="font-size: 0.82rem; display: flex; align-items: center; padding: 0 0.5rem;">Tidak ada penghuni sesuai filter.</div>`;
    return;
  }

  container.innerHTML = allChipHtml + tenantChipsHtml;
}

function renderCalendarTenantProfile() {
  const box = $('calendarTenantProfile');
  if (state.calendarTenantId === 'all') {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }

  const tenant = getTenantById(state.calendarTenantId);
  if (!tenant) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }

  const activeLease = state.leases.find((l) => l.tenant_id === tenant.id && l.is_active);
  const latestLease =
    activeLease || state.leases.find((l) => l.tenant_id === tenant.id) || null;
  const room = latestLease ? getRoomById(latestLease.room_id) : null;
  const prop = room ? getPropertyById(room.property_id) : null;
  const normalizedWa = normalizeWhatsAppPhone(tenant.phone_wa);

  const viewedMonth = isValidPeriodMonth(state.calendarMonth)
    ? state.calendarMonth
    : getCurrentMonthValue();
  const monthInv = latestLease
    ? state.invoices.find(
        (i) => i.lease_id === latestLease.id && i.period_month === viewedMonth
      )
    : null;

  const jumpMonth =
    (tenant.planned_move_in && tenant.planned_move_in.slice(0, 7)) ||
    (latestLease?.start_date && latestLease.start_date.slice(0, 7)) ||
    '';

  box.classList.remove('hidden');
  box.innerHTML = `
    <div class="calendar-profile-main">
      <div class="calendar-profile-avatar">${escapeHtml((tenant.full_name || 'P').charAt(0).toUpperCase())}</div>
      <div>
        <div style="display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
          <strong style="font-size: 1.02rem;">${escapeHtml(tenant.full_name)}</strong>
          ${renderTenantStatusBadge(tenant.status)}
          ${room ? `<span class="tag-pill">Kamar ${escapeHtml(room.room_number)}${prop ? ` · ${escapeHtml(prop.name)}` : ''}</span>` : ''}
        </div>
        <div class="calendar-profile-meta">
          ${
            latestLease
              ? `<span>Mulai sewa: <strong>${escapeHtml(formatDateID(latestLease.start_date))}</strong></span>
                 <span>Jatuh tempo: <strong>Tgl ${escapeHtml(latestLease.due_day)}/bln</strong></span>
                 <span>Deposit: <strong>${formatRupiah(latestLease.deposit_amount || 0)}</strong></span>`
              : `<span>Belum memiliki kontrak aktif</span>`
          }
          ${
            monthInv
              ? `<span>Tagihan ${escapeHtml(formatPeriodMonth(viewedMonth))}: ${renderInvoiceStatusBadge(monthInv.status)}</span>`
              : ''
          }
          ${
            tenant.planned_move_in
              ? `<span>Rencana masuk: <strong>${escapeHtml(formatDateID(tenant.planned_move_in))}</strong></span>`
              : ''
          }
        </div>
      </div>
    </div>
    <div class="action-group">
      ${
        jumpMonth && jumpMonth !== viewedMonth && state.calendarViewMode === 'monthly'
          ? `<button type="button" class="btn btn-secondary btn-sm" data-cal-jump-month="${escapeHtml(jumpMonth)}">Ke Bulan Masuk</button>`
          : ''
      }
      <button type="button" class="btn btn-secondary btn-sm" data-cal-toggle-view="${state.calendarViewMode === 'yearly' ? 'monthly' : 'yearly'}">
        ${state.calendarViewMode === 'yearly' ? 'Tampilan Bulanan' : 'Rekap 12 Bulan'}
      </button>
      ${
        normalizedWa
          ? `<a class="btn btn-wa btn-sm" href="https://wa.me/${escapeHtml(normalizedWa)}" target="_blank" rel="noopener noreferrer">Chat WA</a>`
          : ''
      }
      <button type="button" class="btn btn-primary btn-sm" data-cal-add-event-date="${escapeHtml(state.calendarSelectedDate)}">
        + Agenda Penghuni
      </button>
      <button type="button" class="btn btn-ghost btn-sm" id="btnCalResetTenantFilter">Semua Penghuni</button>
    </div>
  `;

  const resetBtn = $('btnCalResetTenantFilter');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      state.calendarTenantId = 'all';
      renderCalendar();
    });
  }
}

function renderCalendarDetailEventCard(ev, { showDate = false } = {}) {
  const canCreateInvoice = ev.kind === 'due_pending' && !ev.invoiceId && ev.leaseId;
  const canInvoiceActions = Boolean(ev.invoiceId);
  const inv = ev.invoiceId ? state.invoices.find((i) => i.id === ev.invoiceId) : null;
  const tenant = ev.tenantId ? getTenantById(ev.tenantId) : null;
  const isCustomAgenda = ev.kind === 'agenda' && ev.eventId;
  const canRemindWa =
    !ev.invoiceId &&
    Boolean(tenant && normalizeWhatsAppPhone(tenant.phone_wa)) &&
    (ev.kind === 'due_pending' || ev.kind === 'agenda' || ev.kind === 'planned');

  return `
    <div class="cal-detail-card tone-${escapeHtml(ev.tone || 'primary')}">
      <div class="cal-detail-head">
        <div>
          <div style="display: flex; align-items: center; gap: 0.4rem; flex-wrap: wrap; margin-bottom: 0.2rem;">
            <span class="tag-pill">${escapeHtml(ev.badge)}</span>
            ${showDate ? `<span class="text-muted" style="font-size: 0.74rem; font-weight: 600;">${escapeHtml(formatDateID(ev.dateKey))}</span>` : ''}
          </div>
          <div class="cal-detail-title" ${ev.isDone ? 'style="text-decoration: line-through; opacity: 0.72;"' : ''}>
            ${escapeHtml(ev.title)}
          </div>
        </div>
      </div>
      <div class="cal-detail-meta">${escapeHtml(ev.subtitle)}</div>
      <div class="action-group" style="margin-top: 0.2rem;">
        ${
          state.calendarTenantId === 'all' && tenant
            ? `<button type="button" class="btn btn-ghost btn-sm" data-calendar-tenant="${escapeHtml(tenant.id)}">Fokus Penghuni</button>`
            : ''
        }
        ${
          canCreateInvoice
            ? `<button type="button" class="btn btn-primary btn-sm" data-cal-create-invoice-lease="${escapeHtml(ev.leaseId)}" data-cal-create-invoice-period="${escapeHtml(ev.periodMonth || '')}">+ Buat Tagihan</button>`
            : ''
        }
        ${
          canInvoiceActions && inv
            ? `<button type="button" class="btn btn-wa btn-sm" data-invoice-wa="${escapeHtml(inv.id)}">Kirim WA</button>
               ${inv.status !== 'lunas' ? `<button type="button" class="btn btn-success-soft btn-sm" data-invoice-mark-paid="${escapeHtml(inv.id)}">Tandai Lunas</button>` : ''}`
            : ''
        }
        ${
          canRemindWa
            ? `<button type="button" class="btn btn-wa btn-sm" data-cal-wa-remind="${escapeHtml(ev.id)}">Ingatkan WA</button>`
            : ''
        }
        ${
          isCustomAgenda
            ? `<button type="button" class="btn ${ev.isDone ? 'btn-secondary' : 'btn-success-soft'} btn-sm" data-cal-toggle-done="${escapeHtml(ev.eventId)}">${ev.isDone ? 'Buka Lagi' : 'Selesai'}</button>
               <button type="button" class="btn btn-secondary btn-sm" data-cal-edit-event="${escapeHtml(ev.eventId)}">Edit</button>
               <button type="button" class="btn btn-danger-soft btn-sm" data-cal-delete-event="${escapeHtml(ev.eventId)}">Hapus</button>`
            : ''
        }
      </div>
    </div>
  `;
}

function renderCalendarYearlyView() {
  const year = Number(state.calendarYear) || new Date().getFullYear();
  $('calYearLabel').textContent = String(year);

  const selectedTenant =
    state.calendarTenantId !== 'all' ? getTenantById(state.calendarTenantId) : null;
  $('calendarYearHeading').textContent = selectedTenant
    ? `Rekap Kalender ${year} — ${selectedTenant.full_name}`
    : `Rekap Kalender ${year} — Semua Penghuni`;
  $('calendarYearScopeLabel').textContent = selectedTenant
    ? 'Ringkasan 12 bulan status sewa, jatuh tempo, tagihan, dan agenda khusus penghuni ini'
    : 'Klik bulan mana saja untuk membuka jadwal harian bulan tersebut';

  const currentMonthStr = getCurrentMonthValue();
  const todayKey = getTodayDateValue();
  const grid = $('calendarYearlyGrid');
  const monthCards = [];

  for (let m = 1; m <= 12; m++) {
    const periodMonth = `${year}-${String(m).padStart(2, '0')}`;
    const monthName = new Intl.DateTimeFormat('id-ID', { month: 'long' }).format(
      new Date(year, m - 1, 1)
    );
    const events = buildCalendarMonthEvents(year, m, { tenantId: state.calendarTenantId });
    const dueEvents = events.filter((e) => e.kind.startsWith('due_'));
    const agendaEvents = events.filter((e) => e.kind === 'agenda');
    const openAgendaCount = agendaEvents.filter((e) => !e.isDone).length;
    const isCurrent = periodMonth === currentMonthStr;

    if (selectedTenant) {
      const priorityRank = (e) => {
        if (e.kind === 'due_overdue') return 0;
        if (e.kind === 'due_unpaid') return 1;
        if (e.kind === 'due_verify') return 2;
        if (e.kind === 'due_pending') return 3;
        return 4;
      };
      const sortedDueEvents = [...dueEvents].sort((a, b) => priorityRank(a) - priorityRank(b));
      const dueEv = sortedDueEvents[0] || null;
      const inv = dueEv?.invoiceId ? state.invoices.find((i) => i.id === dueEv.invoiceId) : null;
      const moveEvents = events.filter(
        (e) => e.kind === 'checkin' || e.kind === 'checkout' || e.kind === 'planned'
      );

      let tone = 'neutral';
      let badgeText = 'Tidak ada tagihan';
      let metaLines = [];

      if (sortedDueEvents.length > 1) {
        const paidInMonth = sortedDueEvents.filter((e) => e.kind === 'due_paid').length;
        const overdueInMonth = sortedDueEvents.filter((e) => e.kind === 'due_overdue').length;
        const totalInMonth = sortedDueEvents.reduce((sum, e) => {
          const itemInv = e.invoiceId ? state.invoices.find((i) => i.id === e.invoiceId) : null;
          return sum + Number(itemInv?.total_amount || 0);
        }, 0);
        tone = overdueInMonth > 0 ? 'danger' : paidInMonth === sortedDueEvents.length ? 'success' : 'warning';
        badgeText = `${sortedDueEvents.length} kontrak (${paidInMonth} lunas)`;
        metaLines.push(`Jatuh tempo: ${sortedDueEvents.map((e) => formatDateID(e.dateKey)).join(', ')}`);
        if (totalInMonth > 0) metaLines.push(`Total tagihan: ${formatRupiah(totalInMonth)}`);
      } else if (dueEv) {
        tone = dueEv.tone || 'primary';
        if (dueEv.kind === 'due_paid') {
          badgeText = 'Lunas';
          metaLines.push(`Jatuh tempo: ${formatDateID(dueEv.dateKey)}`);
          if (inv) {
            metaLines.push(`Total: ${formatRupiah(inv.total_amount)}`);
            if (inv.paid_at) metaLines.push(`Dibayar: ${formatDateID(inv.paid_at)}`);
          }
        } else if (dueEv.kind === 'due_overdue') {
          badgeText = 'Terlambat';
          metaLines.push(`Jatuh tempo: ${formatDateID(dueEv.dateKey)}`);
          if (inv) metaLines.push(`Tagihan: ${formatRupiah(inv.total_amount)}`);
        } else if (dueEv.kind === 'due_unpaid') {
          badgeText = 'Belum Bayar';
          metaLines.push(`Jatuh tempo: ${formatDateID(dueEv.dateKey)}`);
          if (inv) metaLines.push(`Tagihan: ${formatRupiah(inv.total_amount)}`);
        } else if (dueEv.kind === 'due_verify') {
          badgeText = 'Verifikasi';
          metaLines.push(`Jatuh tempo: ${formatDateID(dueEv.dateKey)}`);
          if (inv) metaLines.push(`Tagihan: ${formatRupiah(inv.total_amount)}`);
        } else {
          tone = dueEv.dateKey <= todayKey ? 'warning' : 'primary';
          badgeText = dueEv.dateKey <= todayKey ? 'Perlu Tagih' : `Tgl ${parseLocalDate(dueEv.dateKey)?.getDate() || '-'}`;
          metaLines.push(`Jatuh tempo: ${formatDateID(dueEv.dateKey)}`);
          metaLines.push('Tagihan belum dibuat');
        }
      } else if (moveEvents.length > 0) {
        tone = 'info';
        badgeText = moveEvents[0].badge;
      }

      if (moveEvents.length > 0 && dueEv) {
        metaLines.push(moveEvents.map((mv) => `${mv.badge} (${formatDateID(mv.dateKey)})`).join(', '));
      } else if (moveEvents.length > 0) {
        metaLines.push(moveEvents.map((mv) => `${mv.badge}: ${formatDateID(mv.dateKey)}`).join('<br />'));
      }

      const monthStay = getTenantMonthOccupiedDays(selectedTenant.id, year, m);
      if (monthStay.occupiedDays > 0) {
        const halfNote =
          monthStay.occupiedDays < monthStay.daysInMonth
            ? monthStay.occupiedDays <= (Number(state.stayHalfThreshold) || 15)
              ? ' (≤ setengah bln)'
              : ' (parsial)'
            : ' (penuh)';
        metaLines.unshift(`Dihuni: <strong>${monthStay.occupiedDays}/${monthStay.daysInMonth} hari</strong>${halfNote}`);
      }

      if (agendaEvents.length > 0) {
        metaLines.push(
          `Agenda: ${agendaEvents.length} (${openAgendaCount} aktif)`
        );
      }
      if (metaLines.length === 0) {
        metaLines.push('Belum ada kontrak / jadwal di bulan ini.');
      }

      const pendingToCreate = sortedDueEvents.find((e) => e.kind === 'due_pending' && !e.invoiceId && e.leaseId);
      const unpaidInv = sortedDueEvents
        .map((e) => (e.invoiceId ? state.invoices.find((i) => i.id === e.invoiceId) : null))
        .find((i) => i && i.status !== 'lunas');

      monthCards.push(`
        <article class="cal-year-month-card tone-${escapeHtml(tone)}${isCurrent ? ' is-current' : ''}">
          <div class="cal-year-month-head">
            <span class="cal-year-month-name">${escapeHtml(monthName)}</span>
            <span class="tag-pill">${escapeHtml(badgeText)}</span>
          </div>
          <div class="cal-year-month-meta tabular">${metaLines.join('<br />')}</div>
          <div class="cal-year-month-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-cal-open-month="${escapeHtml(periodMonth)}">Buka Bulan</button>
            ${
              pendingToCreate
                ? `<button type="button" class="btn btn-primary btn-sm" data-cal-create-invoice-lease="${escapeHtml(pendingToCreate.leaseId)}" data-cal-create-invoice-period="${escapeHtml(periodMonth)}">+ Tagihan</button>`
                : ''
            }
            ${
              unpaidInv
                ? `<button type="button" class="btn btn-wa btn-sm" data-invoice-wa="${escapeHtml(unpaidInv.id)}">WA</button>`
                : ''
            }
          </div>
        </article>
      `);
    } else {
      const paidCount = dueEvents.filter((e) => e.kind === 'due_paid').length;
      const overdueCount = dueEvents.filter((e) => e.kind === 'due_overdue').length;
      const pendingCount = dueEvents.filter(
        (e) => e.kind === 'due_unpaid' || e.kind === 'due_pending' || e.kind === 'due_verify'
      ).length;
      const paidAmount = dueEvents
        .filter((e) => e.kind === 'due_paid' && e.invoiceId)
        .reduce((sum, e) => {
          const inv = state.invoices.find((i) => i.id === e.invoiceId);
          return sum + Number(inv?.total_amount || 0);
        }, 0);

      let tone = 'neutral';
      if (overdueCount > 0) tone = 'danger';
      else if (pendingCount > 0 || openAgendaCount > 0) tone = 'warning';
      else if (dueEvents.length > 0 && paidCount === dueEvents.length) tone = 'success';
      else if (events.length > 0) tone = 'info';

      monthCards.push(`
        <article class="cal-year-month-card tone-${escapeHtml(tone)}${isCurrent ? ' is-current' : ''}">
          <div class="cal-year-month-head">
            <span class="cal-year-month-name">${escapeHtml(monthName)}</span>
            <span class="tag-pill tabular">${dueEvents.length} jatuh tempo</span>
          </div>
          <div class="cal-year-month-meta tabular">
            Lunas: <strong>${paidCount}</strong>${paidAmount > 0 ? ` (${formatRupiah(paidAmount)})` : ''}<br />
            Belum lunas / terlambat: <strong>${overdueCount + pendingCount}</strong><br />
            Agenda kustom: <strong>${agendaEvents.length}</strong>${openAgendaCount > 0 ? ` (${openAgendaCount} aktif)` : ''}
          </div>
          <div class="cal-year-month-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-cal-open-month="${escapeHtml(periodMonth)}">Lihat Bulan Ini</button>
          </div>
        </article>
      `);
    }
  }

  grid.innerHTML = monthCards.join('');
}

function renderCalendar() {
  if (!isValidPeriodMonth(state.calendarMonth)) {
    state.calendarMonth = getCurrentMonthValue();
  }
  if (!state.calendarYear || Number.isNaN(Number(state.calendarYear))) {
    state.calendarYear = Number(state.calendarMonth.slice(0, 4)) || new Date().getFullYear();
  }

  $('calendarMigrationNotice').classList.toggle('hidden', state.tenantEventsTableReady);

  const localSyncNotice = $('calendarLocalSyncNotice');
  if (localSyncNotice) {
    const showSyncBanner = state.tenantEventsTableReady && state.localTenantEvents.length > 0;
    localSyncNotice.classList.toggle('hidden', !showSyncBanner);
    if (showSyncBanner) {
      $('calendarLocalSyncDesc').textContent = `Terdapat ${state.localTenantEvents.length} agenda penghuni tersimpan lokal di browser ini. Sinkronkan agar masuk ke database Supabase.`;
    }
  }

  $('calendarMonthInput').value = state.calendarMonth;

  const isYearly = state.calendarViewMode === 'yearly';
  $('btnCalViewMonthly').classList.toggle('active', !isYearly);
  $('btnCalViewYearly').classList.toggle('active', isYearly);
  $('calMonthNav').classList.toggle('hidden', isYearly);
  $('calYearNav').classList.toggle('hidden', !isYearly);
  $('calendarMonthlySummary').classList.toggle('hidden', isYearly);
  $('calendarMonthlyView').classList.toggle('hidden', isYearly);
  $('calendarYearlyView').classList.toggle('hidden', !isYearly);

  renderCalendarTenantOptions();
  renderCalendarTenantRoster();

  if (isYearly) {
    renderCalendarTenantProfile();
    renderStayTrackerCard(null);
    renderCalendarYearlyView();
    return;
  }

  const [year, month] = state.calendarMonth.split('-').map(Number);

  // Bangun tanggal sel grid kalender (Senin = 0 .. Minggu = 6) terlebih dahulu
  const firstDay = new Date(year, month - 1, 1);
  const startOffset = (firstDay.getDay() + 6) % 7; // Sun=0..Sat=6 -> Mon=0..Sun=6
  const daysInMonth = getDaysInMonth(year, month);
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;
  const gridStartDate = new Date(year, month - 1, 1 - startOffset);
  const todayKey = getTodayDateValue();

  const gridCells = [];
  for (let i = 0; i < totalCells; i++) {
    const cellDate = new Date(
      gridStartDate.getFullYear(),
      gridStartDate.getMonth(),
      gridStartDate.getDate() + i
    );
    gridCells.push({
      cellDate,
      cellDateKey: toLocalDateKey(cellDate),
      isOutside: cellDate.getMonth() + 1 !== month,
    });
  }

  const { mainEvents: events, eventsByDate } = buildCalendarGridEventsMap(
    year,
    month,
    gridCells.map((c) => c.cellDateKey)
  );

  // Pastikan tanggal terpilih berada di bulan yang sedang ditampilkan sebelum merender profil & tombol + Agenda
  if (!state.calendarSelectedDate || state.calendarSelectedDate.slice(0, 7) !== state.calendarMonth) {
    const today = getTodayDateValue();
    if (today.slice(0, 7) === state.calendarMonth) {
      state.calendarSelectedDate = today;
    } else if (events.length > 0) {
      state.calendarSelectedDate = events[0].dateKey;
    } else {
      state.calendarSelectedDate = `${state.calendarMonth}-01`;
    }
  }

  const stayCalc =
    state.calendarTenantId !== 'all'
      ? computeTenantStayCalculation(state.calendarTenantId)
      : null;

  renderCalendarTenantProfile();
  renderStayTrackerCard(stayCalc);

  // Ringkasan KPI Kalender Bulan Ini
  const dueEvents = events.filter((e) => e.kind.startsWith('due_'));
  const paidEvents = dueEvents.filter((e) => e.kind === 'due_paid');
  const pendingDueEvents = dueEvents.filter(
    (e) =>
      e.kind === 'due_unpaid' ||
      e.kind === 'due_overdue' ||
      e.kind === 'due_pending' ||
      e.kind === 'due_verify'
  );
  const agendaAndMoveEvents = events.filter(
    (e) =>
      e.kind === 'agenda' ||
      e.kind === 'checkin' ||
      e.kind === 'checkout' ||
      e.kind === 'planned'
  );

  $('calStatDueCount').textContent = String(dueEvents.length);
  $('calStatPaidCount').textContent = String(paidEvents.length);
  $('calStatPendingCount').textContent = String(pendingDueEvents.length);
  $('calStatAgendaCount').textContent = String(agendaAndMoveEvents.length);

  // Header Kalender
  $('calendarMonthLabel').textContent = formatPeriodMonth(state.calendarMonth);
  const selectedTenant =
    state.calendarTenantId !== 'all' ? getTenantById(state.calendarTenantId) : null;
  $('calendarScopeLabel').textContent = selectedTenant
    ? `Jadwal khusus penghuni: ${selectedTenant.full_name}`
    : 'Menampilkan jadwal seluruh penghuni sesuai filter properti';

  const cellsHtml = gridCells.map(({ cellDate, cellDateKey, isOutside }) => {
    const isToday = cellDateKey === todayKey;
    const isSelected = cellDateKey === state.calendarSelectedDate;
    const dayEvents = eventsByDate.get(cellDateKey) || [];
    const stayDay =
      selectedTenant
        ? getDateStayStatusForTenant(selectedTenant.id, cellDateKey, stayCalc)
        : { isOccupied: false, inCalcRange: false, isStart: false, isEnd: false, dayIndex: null };

    const visiblePills = dayEvents.slice(0, 2);
    const remaining = dayEvents.length - visiblePills.length;

    let stayBadgeHtml = '';
    if (stayDay.isEnd) {
      stayBadgeHtml = `<span class="cal-stay-tag tag-end">Cabut</span>`;
    } else if (stayDay.isStart) {
      stayBadgeHtml = `<span class="cal-stay-tag tag-start">Masuk</span>`;
    } else if (stayDay.inCalcRange && stayDay.dayIndex) {
      stayBadgeHtml = `<span class="cal-stay-tag tabular">Hr ${stayDay.dayIndex}</span>`;
    } else if (stayDay.isOccupied) {
      stayBadgeHtml = `<span class="cal-stay-tag">Huni</span>`;
    }

    return `
      <button
        type="button"
        class="cal-cell${isOutside ? ' is-outside' : ''}${stayDay.isOccupied ? ' is-occupied' : ''}${stayDay.inCalcRange ? ' is-occupied-in-calc' : ''}${stayDay.isStart ? ' is-stay-start' : ''}${stayDay.isEnd ? ' is-stay-end' : ''}${isToday ? ' is-today' : ''}${isSelected ? ' is-selected' : ''}"
        data-cal-day="${escapeHtml(cellDateKey)}"
        aria-label="${escapeHtml(formatLongDateID(cellDateKey))}, ${dayEvents.length} jadwal${stayDay.isOccupied ? ', hari dihuni' : ''}"
      >
        <div class="cal-cell-head">
          <span class="cal-day-num tabular">${cellDate.getDate()}</span>
          ${stayBadgeHtml || (dayEvents.length > 0 ? `<span class="cal-cell-count tabular">${dayEvents.length}</span>` : '')}
        </div>
        <div class="cal-events-stack">
          ${visiblePills
            .map(
              (ev) =>
                `<span class="cal-pill ${escapeHtml(ev.pillClass)}" title="${escapeHtml(ev.title)}">${escapeHtml(ev.shortLabel)}</span>`
            )
            .join('')}
          ${remaining > 0 ? `<span class="cal-more-label">+${remaining} lagi</span>` : ''}
        </div>
      </button>
    `;
  });
  $('calendarGrid').innerHTML = cellsHtml.join('');

  // Panel Detail Tanggal Terpilih
  const selectedDayEvents = eventsByDate.get(state.calendarSelectedDate) || [];
  $('calendarSelectedDateTitle').textContent = formatLongDateID(state.calendarSelectedDate);
  $('calendarSelectedDateSub').textContent =
    selectedDayEvents.length > 0
      ? `${selectedDayEvents.length} jadwal pada tanggal ini`
      : 'Belum ada jadwal tercatat pada tanggal ini';
  $('btnAddEventOnSelectedDate').dataset.calAddEventDate = state.calendarSelectedDate;

  renderCalendarDayStayBanner(state.calendarSelectedDate, stayCalc);

  const dayListEl = $('calendarDayEventsList');
  if (selectedDayEvents.length === 0) {
    dayListEl.innerHTML = `
      <div class="empty-state" style="padding: 1.4rem 0.75rem;">
        <h4>Tidak ada jadwal di tanggal ini</h4>
        <p>Klik "+ Agenda" untuk menambahkan catatan janji bayar, izin, servis kamar, atau pengingat penghuni.</p>
      </div>
    `;
  } else {
    dayListEl.innerHTML = selectedDayEvents
      .map((ev) => renderCalendarDetailEventCard(ev, { showDate: false }))
      .join('');
  }

  // Panel Semua Jadwal Bulan Ini
  const monthListEl = $('calendarMonthAgendaList');
  if (events.length === 0) {
    monthListEl.innerHTML = `
      <div class="empty-state" style="padding: 1.4rem 0.75rem;">
        <h4>Belum ada jadwal bulan ini</h4>
        <p>Jadwal otomatis akan muncul dari kontrak sewa, tagihan, waiting list, atau agenda kustom penghuni.</p>
      </div>
    `;
  } else {
    monthListEl.innerHTML = events
      .map((ev) => renderCalendarDetailEventCard(ev, { showDate: true }))
      .join('');
  }
}

function setCalendarMonth(newMonth) {
  if (!isValidPeriodMonth(newMonth)) return;
  state.calendarMonth = newMonth;
  state.calendarYear = Number(newMonth.slice(0, 4)) || state.calendarYear;
  const today = getTodayDateValue();
  state.calendarSelectedDate =
    today.slice(0, 7) === newMonth ? today : `${newMonth}-01`;
  renderCalendar();
}

function selectCalendarDate(dateKey) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || ''))) return;
  state.calendarSelectedDate = dateKey;
  const monthPart = dateKey.slice(0, 7);
  if (monthPart !== state.calendarMonth) {
    state.calendarMonth = monthPart;
    state.calendarYear = Number(monthPart.slice(0, 4)) || state.calendarYear;
  }
  renderCalendar();
}

function openTenantCalendar(tenantId, targetMonth = null) {
  if (!tenantId) return;
  const tenant = getTenantById(tenantId);
  if (!tenant) return;

  state.calendarTenantId = tenantId;

  // Pastikan penghuni tidak tersembunyi akibat filter properti lain
  let needFullRender = false;
  if (state.selectedPropertyId !== 'all') {
    const propRoomIds = new Set(getFilteredRoomsByGlobalProperty().map((r) => r.id));
    const hasLeaseInSelectedProp = state.leases.some(
      (l) => l.tenant_id === tenantId && propRoomIds.has(l.room_id)
    );
    if (!hasLeaseInSelectedProp) {
      state.selectedPropertyId = 'all';
      needFullRender = true;
    }
  }

  let chosenMonth = targetMonth && isValidPeriodMonth(targetMonth) ? targetMonth : null;
  if (!chosenMonth) {
    const activeLease = state.leases.find((l) => l.tenant_id === tenantId && l.is_active);
    const currentViewMonth = isValidPeriodMonth(state.calendarMonth)
      ? state.calendarMonth
      : getCurrentMonthValue();
    const [curY, curM] = currentViewMonth.split('-').map(Number);
    const hasEventsInCurrentView =
      buildCalendarMonthEvents(curY, curM, { tenantId }).length > 0;

    if (!hasEventsInCurrentView) {
      if (tenant.planned_move_in && tenant.planned_move_in.length >= 7) {
        chosenMonth = tenant.planned_move_in.slice(0, 7);
      } else if (activeLease?.start_date && activeLease.start_date.slice(0, 7) > currentViewMonth) {
        chosenMonth = activeLease.start_date.slice(0, 7);
      }
    }
  }

  if (chosenMonth) {
    state.calendarMonth = chosenMonth;
    state.calendarYear = Number(chosenMonth.slice(0, 4)) || state.calendarYear;
    const today = getTodayDateValue();
    state.calendarSelectedDate =
      today.slice(0, 7) === chosenMonth ? today : `${chosenMonth}-01`;
    if (targetMonth) {
      state.calendarViewMode = 'monthly';
    }
  }

  switchTab('kalender');
  if (needFullRender) {
    renderAll();
  } else {
    renderCalendar();
  }
}

function openCalendarWhatsAppReminder(eventRegistryId) {
  const ev = calendarEventRegistry.get(eventRegistryId);
  if (!ev) {
    showToast('Detail jadwal tidak ditemukan.', 'warning');
    return;
  }
  if (ev.invoiceId) {
    openInvoiceWhatsAppPreview(ev.invoiceId);
    return;
  }

  const tenant = ev.tenantId ? getTenantById(ev.tenantId) : null;
  const phone = normalizeWhatsAppPhone(tenant?.phone_wa);
  if (!phone) {
    showToast('Nomor WhatsApp penghuni belum diisi atau tidak valid.', 'warning');
    return;
  }

  const lease = ev.leaseId
    ? getLeaseById(ev.leaseId)
    : state.leases.find((l) => l.tenant_id === tenant.id && l.is_active);
  const room = lease ? getRoomById(lease.room_id) : null;
  const prop = room ? getPropertyById(room.property_id) : null;

  const lines = [`Halo Kak *${tenant.full_name}*,`, ''];

  if (ev.kind === 'due_pending') {
    lines.push(
      `Mengingatkan jadwal pembayaran sewa kos *Kamar ${room?.room_number || '-'}*${prop?.name ? ` (${prop.name})` : ''} untuk periode *${formatPeriodMonth(ev.periodMonth)}*.`,
      '',
      `• Tanggal Jatuh Tempo: *${formatLongDateID(ev.dateKey)}*`,
      `• Tarif Sewa Kamar: *${formatRupiah(room?.price_monthly || 0)}* (belum termasuk utilitas bila ada)`
    );
    if (prop?.bank_info) {
      lines.push('', '*Pembayaran via Transfer:*', prop.bank_info.trim());
    }
    const safeQrisUrl = sanitizeUrl(prop?.qris_image_url);
    if (safeQrisUrl) {
      lines.push('', `*QRIS Pembayaran:* ${safeQrisUrl}`);
    }
  } else if (ev.kind === 'planned') {
    lines.push(
      `Konfirmasi jadwal rencana masuk kos pada *${formatLongDateID(ev.dateKey)}*${prop?.name ? ` di ${prop.name}` : ''}.`,
      '',
      'Mohon kabari jika ada perubahan waktu kedatangan ya Kak.'
    );
  } else {
    const typeLabel = CALENDAR_EVENT_TYPE_LABELS[ev.eventType] || 'Agenda';
    lines.push(
      `Mengingatkan agenda *${typeLabel}* pada *${formatLongDateID(ev.dateKey)}*${room ? ` (Kamar ${room.room_number})` : ''}:`,
      '',
      `• Agenda: *${ev.eventTitle || ev.title}*`
    );
    if (ev.eventNotes) {
      lines.push(`• Catatan: ${ev.eventNotes}`);
    }
  }

  lines.push('', 'Terima kasih.');

  const message = lines.join('\n');
  const waUrl = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;

  $('waModalTitle').textContent = 'Preview Pengingat Jadwal WhatsApp';
  $('waPreviewRecipient').innerHTML = `Kepada: <strong>${escapeHtml(tenant.full_name)}</strong> (${room ? `Kamar ${escapeHtml(room.room_number)} · ` : ''}+${escapeHtml(phone)})`;
  $('waPreviewMessage').textContent = message;
  $('btnOpenWaLink').href = waUrl;
  openModal('modalWaPreview');
}

function formatIcsDate(dateKey, addDays = 0) {
  const dt = parseLocalDate(dateKey);
  if (!dt) return '';
  if (addDays !== 0) {
    dt.setDate(dt.getDate() + addDays);
  }
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

function escapeIcsText(val) {
  return String(val || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function exportCalendarToIcs() {
  const isYearly = state.calendarViewMode === 'yearly';
  let events = [];
  let periodSlug = '';

  if (isYearly) {
    const year = Number(state.calendarYear) || new Date().getFullYear();
    periodSlug = String(year);
    const seenIds = new Set();
    for (let m = 1; m <= 12; m++) {
      const monthEvents = buildCalendarMonthEvents(year, m, { tenantId: state.calendarTenantId });
      for (const ev of monthEvents) {
        if (seenIds.has(ev.id)) continue;
        seenIds.add(ev.id);
        events.push(ev);
      }
    }
  } else {
    const periodMonth = isValidPeriodMonth(state.calendarMonth)
      ? state.calendarMonth
      : getCurrentMonthValue();
    periodSlug = periodMonth;
    const [year, month] = periodMonth.split('-').map(Number);
    events = buildCalendarMonthEvents(year, month, { tenantId: state.calendarTenantId });
  }

  if (events.length === 0) {
    showToast(
      isYearly
        ? 'Tidak ada jadwal pada tahun ini untuk diekspor.'
        : 'Tidak ada jadwal pada bulan ini untuk diekspor.',
      'warning'
    );
    return;
  }

  const nowStamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//KosKita//Kalender Penghuni//ID',
    'CALSCALE:GREGORIAN',
  ];

  for (const ev of events) {
    const dtStart = formatIcsDate(ev.dateKey, 0);
    const dtEnd = formatIcsDate(ev.dateKey, 1);
    if (!dtStart || !dtEnd) continue;
    lines.push(
      'BEGIN:VEVENT',
      `UID:${ev.id}@koskita.app`,
      `DTSTAMP:${nowStamp}`,
      `DTSTART;VALUE=DATE:${dtStart}`,
      `DTEND;VALUE=DATE:${dtEnd}`,
      `SUMMARY:${escapeIcsText(ev.title)}`,
      `DESCRIPTION:${escapeIcsText(`${ev.badge} - ${ev.subtitle}`)}`,
      'END:VEVENT'
    );
  }

  lines.push('END:VCALENDAR');

  const selectedTenant =
    state.calendarTenantId !== 'all' ? getTenantById(state.calendarTenantId) : null;
  const slug = selectedTenant
    ? selectedTenant.full_name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    : 'semua-penghuni';
  const filename = `kalender-kos-${slug || 'penghuni'}-${periodSlug}.ics`;

  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`File ${filename} berhasil diunduh (${events.length} jadwal).`, 'success');
}

async function copyCalendarMigrationSql() {
  try {
    await navigator.clipboard.writeText(TENANT_EVENTS_MIGRATION_SQL);
    showToast('SQL tabel tenant_events disalin. Tempel & jalankan di SQL Editor Supabase.', 'success', 5000);
  } catch {
    showToast('Gagal menyalin otomatis. Buka file schema.sql di folder proyek.', 'warning');
  }
}

async function syncLocalEventsToSupabase() {
  if (!state.tenantEventsTableReady || state.localTenantEvents.length === 0) return;

  const btn = $('btnSyncLocalEventsToDb');
  setButtonLoading(btn, true, 'Menyinkronkan...');
  try {
    const payloads = state.localTenantEvents.map((ev) => ({
      tenant_id: ev.tenant_id,
      lease_id: ev.lease_id || null,
      event_date: ev.event_date,
      event_type: ev.event_type,
      title: ev.title,
      notes: ev.notes || '',
      is_done: Boolean(ev.is_done),
    }));
    const { error } = await supabase.from('tenant_events').insert(payloads);
    if (error) throw error;

    saveLocalTenantEvents([]);
    showToast(`${payloads.length} agenda lokal berhasil disinkronkan ke Supabase.`, 'success');
    await loadAllData();
  } catch (err) {
    showToast(getFriendlyError(err), 'error');
  } finally {
    setButtonLoading(btn, false);
  }
}

function openCalendarEventModal({ eventId = null, presetTenantId = null, presetDate = null } = {}) {
  if (state.tenants.length === 0) {
    showToast('Daftarkan penghuni terlebih dahulu sebelum menambahkan agenda kalender.', 'warning');
    openTenantModal();
    return;
  }

  const form = $('calendarEventForm');
  form.reset();

  const tenantSelect = $('calEventTenantId');
  const scopedList = getCalendarScopedTenants();
  const tenantChoices =
    scopedList.length > 0
      ? scopedList
      : [...state.tenants].sort((a, b) =>
          String(a.full_name || '').localeCompare(String(b.full_name || ''), 'id')
        );

  tenantSelect.innerHTML = tenantChoices
    .map((t) => {
      const activeLease = state.leases.find((l) => l.tenant_id === t.id && l.is_active);
      const room = activeLease ? getRoomById(activeLease.room_id) : null;
      return `<option value="${escapeHtml(t.id)}">${escapeHtml(t.full_name)}${room ? ` — Kamar ${escapeHtml(room.room_number)}` : ''}</option>`;
    })
    .join('');

  if (eventId) {
    const ev = getCombinedTenantEvents().find((item) => item.id === eventId);
    if (!ev) return;
    $('calEventModalTitle').textContent = 'Edit Agenda Penghuni';
    $('calEventId').value = ev.id;
    tenantSelect.value = ev.tenant_id;
    $('calEventDate').value = ev.event_date || getTodayDateValue();
    $('calEventType').value = ev.event_type || 'catatan';
    $('calEventTitle').value = ev.title || '';
    $('calEventNotes').value = ev.notes || '';
    $('calEventIsDone').checked = Boolean(ev.is_done);
  } else {
    $('calEventModalTitle').textContent = 'Tambah Agenda Penghuni';
    $('calEventId').value = '';
    const defaultTenant =
      presetTenantId ||
      (state.calendarTenantId !== 'all' ? state.calendarTenantId : '');
    if (defaultTenant && state.tenants.some((t) => t.id === defaultTenant)) {
      tenantSelect.value = defaultTenant;
    }
    $('calEventDate').value = presetDate || state.calendarSelectedDate || getTodayDateValue();
    $('calEventType').value = 'janji_bayar';
    $('calEventIsDone').checked = false;
  }

  openModal('modalCalendarEvent');
}

async function handleCalendarEventSubmit(e) {
  e.preventDefault();

  const id = $('calEventId').value.trim();
  const tenantId = $('calEventTenantId').value;
  const eventDate = $('calEventDate').value;
  const eventType = $('calEventType').value;
  const title = $('calEventTitle').value.trim();
  const notes = $('calEventNotes').value.trim();
  const isDone = $('calEventIsDone').checked;

  if (!tenantId || !eventDate || !title) {
    showToast('Penghuni, tanggal, dan judul agenda wajib diisi.', 'warning');
    return;
  }

  const activeLease = state.leases.find((l) => l.tenant_id === tenantId && l.is_active);
  const payload = {
    tenant_id: tenantId,
    lease_id: activeLease?.id || null,
    event_date: eventDate,
    event_type: eventType,
    title,
    notes,
    is_done: isDone,
  };

  const isLocalId = id.startsWith('local-');
  const submitBtn = $('btnCalEventSubmit');
  setButtonLoading(submitBtn, true);

  try {
    if (!state.tenantEventsTableReady || isLocalId) {
      const currentLocal = [...state.localTenantEvents];
      if (id) {
        const idx = currentLocal.findIndex((item) => item.id === id);
        if (idx >= 0) {
          currentLocal[idx] = { ...currentLocal[idx], ...payload };
        }
        showToast('Agenda lokal penghuni diperbarui.', 'success');
      } else {
        const localId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        currentLocal.push({
          id: localId,
          ...payload,
          created_at: new Date().toISOString(),
        });
        showToast('Agenda disimpan di browser (mode lokal).', 'success');
      }
      saveLocalTenantEvents(currentLocal);
      closeModal('modalCalendarEvent');
      state.calendarMonth = eventDate.slice(0, 7);
      state.calendarYear = Number(eventDate.slice(0, 4)) || state.calendarYear;
      state.calendarSelectedDate = eventDate;
      renderAll();
      return;
    }

    if (id) {
      const { error } = await supabase.from('tenant_events').update(payload).eq('id', id);
      if (error) throw error;
      showToast('Agenda penghuni berhasil diperbarui.', 'success');
    } else {
      const { error } = await supabase.from('tenant_events').insert([payload]);
      if (error) throw error;
      showToast('Agenda penghuni berhasil ditambahkan ke kalender.', 'success');
    }

    closeModal('modalCalendarEvent');
    state.calendarMonth = eventDate.slice(0, 7);
    state.calendarYear = Number(eventDate.slice(0, 4)) || state.calendarYear;
    state.calendarSelectedDate = eventDate;
    await loadAllData();
  } catch (err) {
    showToast(getFriendlyError(err), 'error');
  } finally {
    setButtonLoading(submitBtn, false);
  }
}

async function handleToggleCalendarEventDone(eventId) {
  const ev = getCombinedTenantEvents().find((item) => item.id === eventId);
  if (!ev) return;

  const nextDone = !ev.is_done;
  if (ev.isLocal || !state.tenantEventsTableReady) {
    const updated = state.localTenantEvents.map((item) =>
      item.id === eventId ? { ...item, is_done: nextDone } : item
    );
    saveLocalTenantEvents(updated);
    showToast(nextDone ? 'Agenda ditandai selesai.' : 'Agenda dibuka kembali.', 'success');
    renderAll();
    return;
  }

  try {
    const { error } = await supabase
      .from('tenant_events')
      .update({ is_done: nextDone })
      .eq('id', eventId);
    if (error) throw error;
    showToast(nextDone ? 'Agenda ditandai selesai.' : 'Agenda dibuka kembali.', 'success');
    await loadAllData();
  } catch (err) {
    showToast(getFriendlyError(err), 'error');
  }
}

async function handleDeleteCalendarEvent(eventId) {
  const ev = getCombinedTenantEvents().find((item) => item.id === eventId);
  if (!ev) return;

  const ok = await showConfirm({
    title: 'Hapus Agenda Penghuni',
    message: `Hapus agenda "${ev.title}" dari kalender?`,
    okText: 'Hapus Agenda',
  });
  if (!ok) return;

  if (ev.isLocal || !state.tenantEventsTableReady) {
    saveLocalTenantEvents(state.localTenantEvents.filter((item) => item.id !== eventId));
    showToast('Agenda lokal berhasil dihapus.', 'success');
    renderAll();
    return;
  }

  try {
    const { error } = await supabase.from('tenant_events').delete().eq('id', eventId);
    if (error) throw error;
    showToast('Agenda berhasil dihapus.', 'success');
    await loadAllData();
  } catch (err) {
    showToast(getFriendlyError(err), 'error');
  }
}

// =============================================================================
// EVENT LISTENERS & INITIALIZATION
// =============================================================================
function bindEvents() {
  // Auth & Config
  $('btnAuthTabLogin').addEventListener('click', () => setAuthMode('login'));
  $('btnAuthTabRegister').addEventListener('click', () => setAuthMode('register'));
  $('authForm').addEventListener('submit', handleAuthSubmit);

  $('btnToggleAuthPass').addEventListener('click', () => {
    const input = $('authPassword');
    input.type = input.type === 'password' ? 'text' : 'password';
  });

  $('btnOpenConfigModal').addEventListener('click', openConfigModal);
  $('btnOpenConfigFromBanner').addEventListener('click', openConfigModal);
  $('configForm').addEventListener('submit', handleConfigSubmit);
  $('btnResetConfig').addEventListener('click', handleResetConfig);

  $('btnLogoutSidebar').addEventListener('click', handleLogout);
  $('btnLogoutMobile').addEventListener('click', handleLogout);

  // Navigation Tabs (Sidebar + Bottom Nav + Inline goto buttons)
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  document.querySelectorAll('[data-goto-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.gotoTab));
  });

  // Subtabs Tab 3
  document.querySelectorAll('[data-subtab]').forEach((btn) => {
    btn.addEventListener('click', () => switchSubtab(btn.dataset.subtab));
  });

  // Global Property Switcher & Refresh
  $('globalPropertySelect').addEventListener('change', (e) => {
    state.selectedPropertyId = e.target.value;
    renderAll();
  });
  $('btnRefreshAll').addEventListener('click', () => loadAllData(true));

  // Property Manager triggers
  $('btnOpenPropertyModalSidebar').addEventListener('click', openPropertyModal);
  $('btnOpenPropertyModalTop').addEventListener('click', openPropertyModal);
  $('btnManagePropertiesRooms').addEventListener('click', openPropertyModal);
  $('propertyForm').addEventListener('submit', handlePropertySubmit);
  $('btnPropResetForm').addEventListener('click', resetPropertyForm);

  // Onboarding Banner Action
  $('btnOnboardingAction').addEventListener('click', (e) => {
    const action = e.currentTarget.dataset.action;
    if (action === 'room') openRoomModal();
    else openPropertyModal();
  });

  // Quick Actions on Overview
  $('qaAddRoom').addEventListener('click', () => openRoomModal());
  $('qaAddTenant').addEventListener('click', () => openTenantModal());
  $('qaAddLease').addEventListener('click', () => openLeaseModal());
  $('qaAddInvoice').addEventListener('click', () => openInvoiceModal());
  $('qaOpenCalendar').addEventListener('click', () => switchTab('kalender'));

  $('overviewMonthPicker').value = state.overviewMonth;
  $('overviewMonthPicker').addEventListener('change', (e) => {
    state.overviewMonth = e.target.value || getCurrentMonthValue();
    renderOverview();
  });

  // Tab 2: Rooms Filters, Form & Broken Image Fallback
  $('btnAddRoom').addEventListener('click', () => openRoomModal());
  $('roomForm').addEventListener('submit', handleRoomSubmit);
  $('roomSearchInput').addEventListener('input', (e) => {
    state.roomSearch = e.target.value;
    renderRooms();
  });
  $('roomsGrid').addEventListener(
    'error',
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement) || !img.dataset.roomImgFallback) return;
      const placeholder = document.createElement('div');
      placeholder.className = 'room-media-placeholder';
      const span = document.createElement('span');
      span.textContent = img.dataset.roomImgFallback;
      placeholder.appendChild(span);
      img.replaceWith(placeholder);
    },
    true
  );
  document.querySelectorAll('[data-room-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.roomStatusFilter = btn.dataset.roomStatus;
      document.querySelectorAll('[data-room-status]').forEach((b) =>
        b.classList.toggle('active', b === btn)
      );
      renderRooms();
    });
  });

  // Tab 3: Leases & Tenants Filters & Forms
  $('btnAddLease').addEventListener('click', () => openLeaseModal());
  $('leaseForm').addEventListener('submit', handleLeaseSubmit);
  $('endLeaseForm').addEventListener('submit', handleEndLeaseSubmit);
  $('leaseDueDay').addEventListener('input', () => {
    $('leaseDueDay').dataset.userEdited = '1';
  });
  $('leaseStartDate').addEventListener('change', (e) => {
    if ($('leaseId').value || $('leaseDueDay').dataset.userEdited === '1') return;
    const dt = parseLocalDate(e.target.value);
    if (dt) {
      $('leaseDueDay').value = dt.getDate();
    }
  });

  $('leaseSearchInput').addEventListener('input', (e) => {
    state.leaseSearch = e.target.value;
    renderLeases();
  });
  document.querySelectorAll('[data-lease-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.leaseFilter = btn.dataset.leaseFilter;
      document.querySelectorAll('[data-lease-filter]').forEach((b) =>
        b.classList.toggle('active', b === btn)
      );
      renderLeases();
    });
  });

  $('btnAddTenant').addEventListener('click', () => openTenantModal());
  $('tenantForm').addEventListener('submit', handleTenantSubmit);
  $('tenantSearchInput').addEventListener('input', (e) => {
    state.tenantSearch = e.target.value;
    renderTenants();
  });
  document.querySelectorAll('[data-tenant-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tenantFilter = btn.dataset.tenantFilter;
      document.querySelectorAll('[data-tenant-filter]').forEach((b) =>
        b.classList.toggle('active', b === btn)
      );
      renderTenants();
    });
  });

  // Tab 4: Invoices Filters & Calculator Form
  $('btnAddInvoice').addEventListener('click', () => openInvoiceModal());
  $('invoiceForm').addEventListener('submit', handleInvoiceSubmit);

  $('invoiceMonthFilter').value = state.invoiceMonth;
  $('invoiceMonthFilter').addEventListener('change', (e) => {
    state.invoiceMonth = e.target.value;
    state.invoiceShowAllMonths = false;
    $('btnInvoiceAllMonths').classList.remove('btn-primary');
    $('btnInvoiceAllMonths').classList.add('btn-secondary');
    renderInvoices();
  });

  $('btnInvoiceAllMonths').addEventListener('click', (e) => {
    state.invoiceShowAllMonths = !state.invoiceShowAllMonths;
    e.currentTarget.classList.toggle('btn-primary', state.invoiceShowAllMonths);
    e.currentTarget.classList.toggle('btn-secondary', !state.invoiceShowAllMonths);
    renderInvoices();
  });

  $('invoiceSearchInput').addEventListener('input', (e) => {
    state.invoiceSearch = e.target.value;
    renderInvoices();
  });

  document.querySelectorAll('[data-invoice-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.invoiceStatusFilter = btn.dataset.invoiceFilter;
      document.querySelectorAll('[data-invoice-filter]').forEach((b) =>
        b.classList.toggle('active', b === btn)
      );
      renderInvoices();
    });
  });

  // Live Calculator Events
  $('invLeaseId').addEventListener('change', () => {
    if (!$('invoiceId').value) applyLeaseDefaultsToInvoiceForm();
  });
  $('invPeriodMonth').addEventListener('change', () => {
    if (!$('invoiceId').value) applyLeaseDefaultsToInvoiceForm();
  });
  $('invWaterMode').addEventListener('change', () => {
    toggleWaterMeterFields();
    recalculateInvoiceTotals();
  });

  [
    'invBaseRent',
    'invMeterPrev',
    'invMeterCurr',
    'invElecRate',
    'invWaterRate',
    'invWaterPrev',
    'invWaterCurr',
    'invExtraCost',
    'invDiscount',
  ].forEach((id) => {
    $(id).addEventListener('input', recalculateInvoiceTotals);
  });

  // Tab 5: Tenant Calendar Controls, Roster & Form
  $('calendarTenantSelect').addEventListener('change', (e) => {
    state.calendarTenantId = e.target.value || 'all';
    renderCalendar();
  });
  $('calTenantSearchInput').addEventListener('input', (e) => {
    state.calendarRosterSearch = e.target.value;
    renderCalendarTenantRoster();
  });
  document.querySelectorAll('[data-cal-tenant-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.calendarRosterFilter = btn.dataset.calTenantFilter;
      document.querySelectorAll('[data-cal-tenant-filter]').forEach((b) =>
        b.classList.toggle('active', b === btn)
      );
      renderCalendarTenantRoster();
    });
  });
  document.querySelectorAll('[data-cal-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.calendarViewMode = btn.dataset.calView === 'yearly' ? 'yearly' : 'monthly';
      renderCalendar();
    });
  });
  $('btnCalPrevMonth').addEventListener('click', () => {
    setCalendarMonth(shiftMonthValue(state.calendarMonth, -1));
  });
  $('btnCalNextMonth').addEventListener('click', () => {
    setCalendarMonth(shiftMonthValue(state.calendarMonth, 1));
  });
  $('calendarMonthInput').addEventListener('change', (e) => {
    setCalendarMonth(e.target.value || getCurrentMonthValue());
  });
  $('btnCalToday').addEventListener('click', () => {
    state.calendarMonth = getCurrentMonthValue();
    state.calendarYear = new Date().getFullYear();
    state.calendarSelectedDate = getTodayDateValue();
    renderCalendar();
  });
  $('btnCalPrevYear').addEventListener('click', () => {
    state.calendarYear = Number(state.calendarYear || new Date().getFullYear()) - 1;
    renderCalendar();
  });
  $('btnCalNextYear').addEventListener('click', () => {
    state.calendarYear = Number(state.calendarYear || new Date().getFullYear()) + 1;
    renderCalendar();
  });
  $('btnCalThisYear').addEventListener('click', () => {
    state.calendarYear = new Date().getFullYear();
    renderCalendar();
  });
  $('btnCalExportIcs').addEventListener('click', exportCalendarToIcs);
  $('btnCopyCalendarMigrationSql').addEventListener('click', copyCalendarMigrationSql);
  $('btnSyncLocalEventsToDb').addEventListener('click', syncLocalEventsToSupabase);
  $('btnDismissLocalEvents').addEventListener('click', async () => {
    const ok = await showConfirm({
      title: 'Hapus Salinan Agenda Lokal',
      message: 'Hapus agenda lokal di browser ini tanpa menyinkronkan ke Supabase?',
      okText: 'Hapus Lokal',
    });
    if (!ok) return;
    saveLocalTenantEvents([]);
    renderAll();
    showToast('Salinan agenda lokal dihapus.', 'info');
  });
  $('btnAddCalendarEvent').addEventListener('click', () => openCalendarEventModal());
  $('btnAddEventOnSelectedDate').addEventListener('click', (e) => {
    openCalendarEventModal({ presetDate: e.currentTarget.dataset.calAddEventDate || state.calendarSelectedDate });
  });
  $('calendarEventForm').addEventListener('submit', handleCalendarEventSubmit);

  // Tab 5: Stay Duration & Prorata Calculator Controls
  document.querySelectorAll('[data-stay-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.stayCalcMode = btn.dataset.stayMode || 'cycle';
      renderCalendar();
    });
  });
  $('stayCalcStartDate').addEventListener('change', (e) => {
    if (state.calendarTenantId === 'all') return;
    if (e.target.value) {
      state.stayCustomStartByTenant[state.calendarTenantId] = e.target.value;
    } else {
      delete state.stayCustomStartByTenant[state.calendarTenantId];
    }
    renderCalendar();
  });
  $('stayCalcEndDate').addEventListener('change', (e) => {
    if (state.calendarTenantId === 'all') return;
    if (e.target.value) {
      state.staySimEndByTenant[state.calendarTenantId] = e.target.value;
    } else {
      delete state.staySimEndByTenant[state.calendarTenantId];
    }
    renderCalendar();
  });
  $('btnStayResetEndDate').addEventListener('click', () => {
    if (state.calendarTenantId === 'all') return;
    delete state.staySimEndByTenant[state.calendarTenantId];
    renderCalendar();
  });
  $('stayCalcPricingMode').addEventListener('change', (e) => {
    state.stayCalcPricingMode = e.target.value || 'half_month';
    renderCalendar();
  });
  $('stayHalfThreshold').addEventListener('input', (e) => {
    if (e.target.value === '') return;
    const val = Math.min(30, Math.max(1, Math.round(toNonNegativeNumber(e.target.value)) || 15));
    state.stayHalfThreshold = val;
    renderCalendar();
  });
  $('stayHalfThreshold').addEventListener('blur', () => {
    $('stayHalfThreshold').value = String(state.stayHalfThreshold);
  });
  $('stayCustomDailyRate').addEventListener('input', (e) => {
    if (e.target.value === '') return;
    state.stayCustomDailyRate = Math.round(toNonNegativeNumber(e.target.value));
    renderCalendar();
  });
  $('stayCustomDailyRate').addEventListener('blur', () => {
    $('stayCustomDailyRate').value = String(state.stayCustomDailyRate);
  });
  $('stayCalcInclusive').addEventListener('change', (e) => {
    state.stayCalcInclusive = Boolean(e.target.checked);
    renderCalendar();
  });

  // Copy WA Preview
  $('btnCopyWaMessage').addEventListener('click', async () => {
    const text = $('waPreviewMessage').textContent;
    try {
      await navigator.clipboard.writeText(text);
      showToast('Pesan berhasil disalin ke clipboard.', 'success');
    } catch {
      showToast('Gagal menyalin otomatis. Silakan salin manual dari kotak preview.', 'warning');
    }
  });

  // Modal Close Handlers
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        if (backdrop.id === 'modalConfirm') resolveConfirm(false);
        else closeModal(backdrop.id);
      }
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const openModals = document.querySelectorAll('.modal-backdrop:not(.hidden)');
      const last = openModals[openModals.length - 1];
      if (!last) return;
      if (last.id === 'modalConfirm') resolveConfirm(false);
      else closeModal(last.id);
    }
  });

  // Confirm Dialog Buttons
  $('btnConfirmOk').addEventListener('click', () => resolveConfirm(true));
  $('btnConfirmCancel').addEventListener('click', () => resolveConfirm(false));
  $('btnConfirmCloseX').addEventListener('click', () => resolveConfirm(false));

  // Event Delegation for Dynamic Cards & Tables
  document.addEventListener('click', (e) => {
    const target = e.target.closest('button');
    if (!target) return;

    if (target.dataset.editProperty) {
      populatePropertyEdit(target.dataset.editProperty);
    } else if (target.dataset.deleteProperty) {
      handleDeleteProperty(target.dataset.deleteProperty);
    } else if (target.dataset.editRoom) {
      openRoomModal(target.dataset.editRoom);
    } else if (target.dataset.deleteRoom) {
      handleDeleteRoom(target.dataset.deleteRoom);
    } else if (target.dataset.editTenant) {
      openTenantModal(target.dataset.editTenant);
    } else if (target.dataset.deleteTenant) {
      handleDeleteTenant(target.dataset.deleteTenant);
    } else if (target.dataset.leaseForTenant) {
      openLeaseModal({ presetTenantId: target.dataset.leaseForTenant });
    } else if (target.dataset.editLease) {
      openLeaseModal({ leaseId: target.dataset.editLease });
    } else if (target.dataset.endLease) {
      openEndLeaseModal(target.dataset.endLease);
    } else if (target.dataset.invoiceForLease) {
      openInvoiceModal({ presetLeaseId: target.dataset.invoiceForLease });
    } else if (target.dataset.editInvoice) {
      openInvoiceModal({ invoiceId: target.dataset.editInvoice });
    } else if (target.dataset.deleteInvoice) {
      handleDeleteInvoice(target.dataset.deleteInvoice);
    } else if (target.dataset.invoiceMarkPaid) {
      handleMarkInvoicePaid(target.dataset.invoiceMarkPaid, target);
    } else if (target.dataset.invoiceWa) {
      sendInvoiceWhatsAppDirect(target.dataset.invoiceWa);
    } else if (target.dataset.invoiceWaPreview) {
      openInvoiceWhatsAppPreview(target.dataset.invoiceWaPreview);
    } else if (target.dataset.calendarTenant) {
      openTenantCalendar(target.dataset.calendarTenant, target.dataset.calendarMonth || null);
    } else if (target.dataset.calendarTenantSelect) {
      state.calendarTenantId = target.dataset.calendarTenantSelect;
      renderCalendar();
    } else if (target.dataset.calDay) {
      selectCalendarDate(target.dataset.calDay);
    } else if (target.dataset.calJumpMonth) {
      setCalendarMonth(target.dataset.calJumpMonth);
    } else if (target.dataset.calOpenMonth) {
      state.calendarViewMode = 'monthly';
      setCalendarMonth(target.dataset.calOpenMonth);
    } else if (target.dataset.calToggleView) {
      state.calendarViewMode = target.dataset.calToggleView === 'yearly' ? 'yearly' : 'monthly';
      renderCalendar();
    } else if (target.dataset.calWaRemind) {
      openCalendarWhatsAppReminder(target.dataset.calWaRemind);
    } else if (target.dataset.calAddEventDate) {
      openCalendarEventModal({ presetDate: target.dataset.calAddEventDate });
    } else if (target.dataset.calCreateInvoiceLease) {
      openInvoiceModal({
        presetLeaseId: target.dataset.calCreateInvoiceLease,
        presetPeriodMonth: target.dataset.calCreateInvoicePeriod || null,
      });
    } else if (target.dataset.calToggleDone) {
      handleToggleCalendarEventDone(target.dataset.calToggleDone);
    } else if (target.dataset.calEditEvent) {
      openCalendarEventModal({ eventId: target.dataset.calEditEvent });
    } else if (target.dataset.calDeleteEvent) {
      handleDeleteCalendarEvent(target.dataset.calDeleteEvent);
    } else if (target.dataset.stayCreateInvoice) {
      createInvoiceFromStayCalc();
    } else if (target.dataset.staySendWa) {
      openStayCalcWhatsAppPreview();
    } else if (target.dataset.stayEndLease) {
      openEndLeaseModal(target.dataset.stayEndLease, target.dataset.stayEndDate || null);
    } else if (target.dataset.staySetSimEnd) {
      if (state.calendarTenantId !== 'all') {
        state.staySimEndByTenant[state.calendarTenantId] = target.dataset.staySetSimEnd;
        renderCalendar();
      }
    } else if (target.dataset.stayClearSimEnd) {
      delete state.staySimEndByTenant[target.dataset.stayClearSimEnd];
      renderCalendar();
    }
  });

  document.addEventListener('change', (e) => {
    const select = e.target.closest('[data-quick-room-status]');
    if (!select) return;
    handleQuickRoomStatusChange(select.dataset.quickRoomStatus, select.value, select);
  });
}

// Bootstrap App
document.addEventListener('DOMContentLoaded', () => {
  bindEvents();
  initAuthListener();
});
