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
  tenantEventsTableReady: true,

  // Calendar State
  calendarMonth: getCurrentMonthValue(),
  calendarSelectedDate: getTodayDateValue(),
  calendarTenantId: 'all',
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
    button.dataset.originalHtml = button.innerHTML;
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

function resetAppDataState() {
  state.properties = [];
  state.rooms = [];
  state.tenants = [];
  state.leases = [];
  state.invoices = [];
  state.tenantEvents = [];
  state.tenantEventsTableReady = true;
  state.selectedPropertyId = 'all';
  state.calendarTenantId = 'all';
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
        setAuthMode('login');
      }
    }
  } catch (err) {
    showToast(getFriendlyError(err), 'error', 5500);
  } finally {
    setButtonLoading(submitBtn, false);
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
  const currentCalEvents = buildCalendarMonthEvents(yr, mo);
  const calActionCount = currentCalEvents.filter(
    (ev) =>
      ev.kind === 'due_unpaid' ||
      ev.kind === 'due_overdue' ||
      ev.kind === 'due_pending' ||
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
  const unpaidInvoices = invoices.filter((i) => i.status !== 'lunas');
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
        return `
          <div class="compact-item">
            <div class="compact-item-info">
              <div class="cell-main">
                Kamar ${escapeHtml(room?.room_number || '-')} · ${escapeHtml(tenant?.full_name || 'Penyewa')}
              </div>
              <div class="cell-sub">
                ${escapeHtml(formatPeriodMonth(inv.period_month))} · Jatuh tempo tgl ${escapeHtml(lease?.due_day || '-')}
              </div>
            </div>
            <div style="text-align: right;">
              <div class="fw-bold tabular">${formatRupiah(inv.total_amount)}</div>
              <div class="mt-2" style="margin-top: 0.2rem;">${renderInvoiceStatusBadge(inv.status)}</div>
            </div>
            <div class="action-group">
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
                ? `<img src="${escapeHtml(safePhotoUrl)}" alt="Foto Kamar ${escapeHtml(room.room_number)}" loading="lazy" />`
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
    price_monthly: Math.max(0, Number($('roomPrice').value) || 0),
    electricity_rate: Math.max(0, Number($('roomElecRate').value) || 0),
    water_rate: Math.max(0, Number($('roomWaterRate').value) || 0),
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

  tbody.innerHTML = list
    .map((t) => {
      const normalizedWa = normalizeWhatsAppPhone(t.phone_wa);
      const activeLease = state.leases.find((l) => l.tenant_id === t.id && l.is_active);
      const activeRoom = activeLease ? getRoomById(activeLease.room_id) : null;

      return `
        <tr>
          <td>
            <div class="cell-main">${escapeHtml(t.full_name)}</div>
            <div class="cell-sub tabular">NIK: ${escapeHtml(t.nik || '-')}</div>
            ${
              activeRoom
                ? `<div class="cell-sub text-primary fw-semibold">Menghuni Kamar ${escapeHtml(activeRoom.room_number)}</div>`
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
          <td>${renderTenantStatusBadge(t.status)}</td>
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

  const dueDay = Math.min(31, Math.max(1, Number($('leaseDueDay').value) || 1));
  const depositAmount = Math.max(0, Number($('leaseDepositAmount').value) || 0);
  const depositStatus = $('leaseDepositStatus').value;
  const depositNotes = $('leaseDepositNotes').value.trim();
  const startDate = $('leaseStartDate').value;

  if (!startDate) {
    showToast('Tanggal mulai sewa wajib diisi.', 'warning');
    return;
  }
  if (!id && (!$('leaseRoomId').value || !$('leaseTenantId').value)) {
    showToast('Pilih unit kamar dan penyewa terlebih dahulu.', 'warning');
    return;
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

function openEndLeaseModal(leaseId) {
  const lease = getLeaseById(leaseId);
  if (!lease) return;
  const room = getRoomById(lease.room_id);
  const tenant = getTenantById(lease.tenant_id);

  $('endLeaseForm').reset();
  $('endLeaseId').value = lease.id;
  $('endLeaseDate').value = getTodayDateValue();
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
  const baseRent = Math.max(0, Number($('invBaseRent').value) || 0);
  const meterPrev = Math.max(0, Number($('invMeterPrev').value) || 0);
  const meterCurr = Math.max(0, Number($('invMeterCurr').value) || 0);
  const elecRate = Math.max(0, Number($('invElecRate').value) || 0);

  const waterMode = $('invWaterMode').value;
  const waterRate = Math.max(0, Number($('invWaterRate').value) || 0);
  const waterPrev = Math.max(0, Number($('invWaterPrev').value) || 0);
  const waterCurr = Math.max(0, Number($('invWaterCurr').value) || 0);

  const extraCost = Math.max(0, Number($('invExtraCost').value) || 0);
  const discount = Math.max(0, Number($('invDiscount').value) || 0);

  const elecUsage = Math.max(0, meterCurr - meterPrev);
  const elecCost = elecUsage * elecRate;

  let waterUsage = 0;
  let waterCost = 0;
  if (waterMode === 'flat') {
    waterCost = waterRate;
  } else {
    waterUsage = Math.max(0, waterCurr - waterPrev);
    waterCost = waterUsage * waterRate;
  }

  const utilityCost = elecCost + waterCost;
  const totalAmount = Math.max(0, baseRent + utilityCost + extraCost - discount);

  $('invElecSubtotalLabel').textContent = `${formatNumber(elecUsage)} kWh = ${formatRupiah(elecCost)}`;
  $('invWaterSubtotalLabel').textContent =
    waterMode === 'flat'
      ? `Flat = ${formatRupiah(waterCost)}`
      : `${formatNumber(waterUsage)} m³ = ${formatRupiah(waterCost)}`;

  $('invSummaryRent').textContent = formatRupiah(baseRent);
  $('invSummaryUtility').textContent = formatRupiah(utilityCost);
  $('invSummaryExtra').textContent = formatRupiah(extraCost);
  $('invSummaryDiscount').textContent = `- ${formatRupiah(discount)}`;
  $('invSummaryTotal').textContent = formatRupiah(totalAmount);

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

function openInvoiceModal({ invoiceId = null, presetLeaseId = null, presetPeriodMonth = null } = {}) {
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

    $('invPeriodMonth').value = inv.period_month;
    $('invBaseRent').value = inv.base_rent ?? 0;
    $('invMeterPrev').value = inv.meter_prev ?? 0;
    $('invMeterCurr').value = inv.meter_curr ?? 0;
    $('invElecRate').value = room?.electricity_rate ?? 0;

    $('invWaterMode').value = inv.water_billing_mode || 'meter';
    $('invWaterRate').value = room?.water_rate ?? 0;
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
    // Sinkronkan filter bulan ke bulan tagihan baru agar langsung terlihat
    state.invoiceMonth = payload.period_month;
    $('invoiceMonthFilter').value = payload.period_month;
    await loadAllData();
  } catch (err) {
    showToast(getFriendlyError(err), 'error');
  } finally {
    setButtonLoading(submitBtn, false);
  }
}

async function handleMarkInvoicePaid(invoiceId) {
  const inv = state.invoices.find((i) => i.id === invoiceId);
  if (!inv) return;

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
    lines.push(`• Diskon: -${formatRupiah(inv.discount_amount)}`);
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

function getCalendarScopedTenants() {
  let tenants = [...state.tenants];

  if (state.selectedPropertyId !== 'all') {
    const propRoomIds = new Set(getFilteredRoomsByGlobalProperty().map((r) => r.id));
    const propTenantIds = new Set(
      state.leases.filter((l) => propRoomIds.has(l.room_id)).map((l) => l.tenant_id)
    );
    tenants = tenants.filter((t) => propTenantIds.has(t.id) || t.id === state.calendarTenantId);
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

function buildCalendarMonthEvents(year, month1Based) {
  const periodMonth = `${year}-${String(month1Based).padStart(2, '0')}`;
  const daysInMonth = getDaysInMonth(year, month1Based);
  const todayKey = getTodayDateValue();
  const isSingleTenant = state.calendarTenantId !== 'all';

  let scopedTenants = getCalendarScopedTenants();
  if (isSingleTenant) {
    scopedTenants = scopedTenants.filter((t) => t.id === state.calendarTenantId);
  }

  const scopedTenantIds = new Set(scopedTenants.map((t) => t.id));
  const scopedLeases = getCalendarScopedLeases(scopedTenantIds);
  const scopedLeaseIds = new Set(scopedLeases.map((l) => l.id));

  const events = [];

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

      let kind = 'due_pending';
      let pillClass = 'cal-due-pending';
      let tone = 'primary';
      let badge = 'Jatuh Tempo';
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
        } else if (inv.status === 'jatuh_tempo' || (inv.status === 'belum_bayar' && dueDateKey < todayKey)) {
          kind = 'due_overdue';
          pillClass = 'cal-due-overdue';
          tone = 'danger';
          badge = inv.status === 'jatuh_tempo' ? 'Jatuh Tempo' : 'Belum Bayar (Lewat)';
        } else {
          kind = 'due_unpaid';
          pillClass = 'cal-due-unpaid';
          tone = 'warning';
          badge = 'Belum Bayar';
        }
        subtitle = `${roomLabel} (${prop?.name || '-'}) · Total ${formatRupiah(inv.total_amount)}${inv.paid_at ? ` · Lunas ${formatDateID(inv.paid_at)}` : ''}`;
      } else if (dueDateKey < todayKey && lease.is_active) {
        pillClass = 'cal-due-unpaid';
        tone = 'warning';
        badge = 'Perlu Buat Tagihan';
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
        invoiceId: inv?.id || null,
        periodMonth,
        sortOrder: 2,
      });
    }
  }

  // 2. Tanggal Pembayaran Lunas Aktual (paid_at)
  for (const inv of state.invoices) {
    if (!scopedLeaseIds.has(inv.lease_id)) continue;
    if (inv.status !== 'lunas' || !inv.paid_at) continue;
    const paidDateKey = toLocalDateKey(inv.paid_at);
    if (!paidDateKey || paidDateKey.slice(0, 7) !== periodMonth) continue;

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

  // 4. Agenda / Catatan Khusus per Penghuni (tenant_events)
  for (const ev of state.tenantEvents) {
    if (!scopedTenantIds.has(ev.tenant_id)) continue;
    if (!ev.event_date || ev.event_date.slice(0, 7) !== periodMonth) continue;
    const tenant = getTenantById(ev.tenant_id);
    const activeLease = state.leases.find((l) => l.tenant_id === ev.tenant_id && l.is_active);
    const room = activeLease ? getRoomById(activeLease.room_id) : null;
    const typeLabel = CALENDAR_EVENT_TYPE_LABELS[ev.event_type] || 'Agenda';

    events.push({
      id: `event-${ev.id}`,
      eventId: ev.id,
      dateKey: ev.event_date,
      kind: 'agenda',
      pillClass: ev.is_done ? 'cal-agenda-done' : 'cal-agenda',
      tone: ev.is_done ? 'neutral' : 'warning',
      badge: ev.is_done ? `${typeLabel} · Selesai` : typeLabel,
      shortLabel: isSingleTenant ? ev.title : `${tenant?.full_name || 'Penghuni'}: ${ev.title}`,
      title: `${ev.title}${isSingleTenant ? '' : ` — ${tenant?.full_name || 'Penghuni'}`}`,
      subtitle: `${room ? `Kamar ${room.room_number} · ` : ''}${ev.notes || typeLabel}`,
      tenantId: ev.tenant_id,
      isDone: Boolean(ev.is_done),
      sortOrder: ev.is_done ? 6 : 5,
    });
  }

  return events.sort((a, b) => {
    if (a.dateKey !== b.dateKey) return a.dateKey.localeCompare(b.dateKey);
    return a.sortOrder - b.sortOrder;
  });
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
        jumpMonth && jumpMonth !== viewedMonth
          ? `<button type="button" class="btn btn-secondary btn-sm" data-cal-jump-month="${escapeHtml(jumpMonth)}">Ke Bulan Masuk</button>`
          : ''
      }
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

function renderCalendar() {
  if (!isValidPeriodMonth(state.calendarMonth)) {
    state.calendarMonth = getCurrentMonthValue();
  }

  $('calendarMigrationNotice').classList.toggle('hidden', state.tenantEventsTableReady);
  $('calendarMonthInput').value = state.calendarMonth;

  renderCalendarTenantOptions();
  renderCalendarTenantProfile();

  const [year, month] = state.calendarMonth.split('-').map(Number);
  const events = buildCalendarMonthEvents(year, month);

  // Pastikan tanggal terpilih berada di bulan yang sedang ditampilkan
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

  // Ringkasan KPI Kalender Bulan Ini
  const dueEvents = events.filter((e) => e.kind.startsWith('due_'));
  const paidEvents = dueEvents.filter((e) => e.kind === 'due_paid');
  const pendingDueEvents = dueEvents.filter(
    (e) => e.kind === 'due_unpaid' || e.kind === 'due_overdue' || e.kind === 'due_pending' || e.kind === 'due_verify'
  );
  const agendaAndMoveEvents = events.filter(
    (e) => e.kind === 'agenda' || e.kind === 'checkin' || e.kind === 'checkout' || e.kind === 'planned'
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

  // Indeks event per tanggal
  const eventsByDate = new Map();
  for (const ev of events) {
    if (!eventsByDate.has(ev.dateKey)) eventsByDate.set(ev.dateKey, []);
    eventsByDate.get(ev.dateKey).push(ev);
  }

  // Bangun Grid Kalender (Senin = 0 .. Minggu = 6)
  const firstDay = new Date(year, month - 1, 1);
  const startOffset = (firstDay.getDay() + 6) % 7; // Convert Sun=0..Sat=6 -> Mon=0..Sun=6
  const daysInMonth = getDaysInMonth(year, month);
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;
  const gridStartDate = new Date(year, month - 1, 1 - startOffset);
  const todayKey = getTodayDateValue();

  const cellsHtml = [];
  for (let i = 0; i < totalCells; i++) {
    const cellDate = new Date(
      gridStartDate.getFullYear(),
      gridStartDate.getMonth(),
      gridStartDate.getDate() + i
    );
    const cellDateKey = toLocalDateKey(cellDate);
    const isOutside = cellDate.getMonth() + 1 !== month;
    const isToday = cellDateKey === todayKey;
    const isSelected = cellDateKey === state.calendarSelectedDate;
    const dayEvents = eventsByDate.get(cellDateKey) || [];

    const visiblePills = dayEvents.slice(0, 2);
    const remaining = dayEvents.length - visiblePills.length;

    cellsHtml.push(`
      <button
        type="button"
        class="cal-cell${isOutside ? ' is-outside' : ''}${isToday ? ' is-today' : ''}${isSelected ? ' is-selected' : ''}"
        data-cal-day="${escapeHtml(cellDateKey)}"
        aria-label="${escapeHtml(formatLongDateID(cellDateKey))}, ${dayEvents.length} jadwal"
      >
        <div class="cal-cell-head">
          <span class="cal-day-num tabular">${cellDate.getDate()}</span>
          ${dayEvents.length > 0 ? `<span class="cal-cell-count tabular">${dayEvents.length}</span>` : ''}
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
    `);
  }
  $('calendarGrid').innerHTML = cellsHtml.join('');

  // Panel Detail Tanggal Terpilih
  const selectedDayEvents = eventsByDate.get(state.calendarSelectedDate) || [];
  $('calendarSelectedDateTitle').textContent = formatLongDateID(state.calendarSelectedDate);
  $('calendarSelectedDateSub').textContent =
    selectedDayEvents.length > 0
      ? `${selectedDayEvents.length} jadwal pada tanggal ini`
      : 'Belum ada jadwal tercatat pada tanggal ini';
  $('btnAddEventOnSelectedDate').dataset.calAddEventDate = state.calendarSelectedDate;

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
  }
  renderCalendar();
}

function openTenantCalendar(tenantId, targetMonth = null) {
  if (!tenantId) return;
  const tenant = getTenantById(tenantId);
  if (!tenant) return;

  // Pastikan penghuni tidak tersembunyi akibat filter properti lain
  if (state.selectedPropertyId !== 'all') {
    const propRoomIds = new Set(getFilteredRoomsByGlobalProperty().map((r) => r.id));
    const hasLeaseInSelectedProp = state.leases.some(
      (l) => l.tenant_id === tenantId && propRoomIds.has(l.room_id)
    );
    if (!hasLeaseInSelectedProp) {
      state.selectedPropertyId = 'all';
      renderAll();
    }
  }

  state.calendarTenantId = tenantId;
  if (targetMonth && isValidPeriodMonth(targetMonth)) {
    state.calendarMonth = targetMonth;
    state.calendarSelectedDate = `${targetMonth}-01`;
  }
  switchTab('kalender');
  renderCalendar();
}

function openCalendarEventModal({ eventId = null, presetTenantId = null, presetDate = null } = {}) {
  if (!state.tenantEventsTableReady) {
    showToast(
      'Tabel tenant_events belum ada di database. Jalankan ulang file schema.sql terbaru di SQL Editor Supabase terlebih dahulu.',
      'warning',
      6000
    );
    return;
  }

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
    const ev = state.tenantEvents.find((item) => item.id === eventId);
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
  if (!state.tenantEventsTableReady) {
    showToast(
      'Tabel tenant_events belum tersedia. Jalankan ulang schema.sql di SQL Editor Supabase terlebih dahulu.',
      'warning'
    );
    return;
  }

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

  const submitBtn = $('btnCalEventSubmit');
  setButtonLoading(submitBtn, true);

  try {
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
    state.calendarSelectedDate = eventDate;
    await loadAllData();
  } catch (err) {
    showToast(getFriendlyError(err), 'error');
  } finally {
    setButtonLoading(submitBtn, false);
  }
}

async function handleToggleCalendarEventDone(eventId) {
  const ev = state.tenantEvents.find((item) => item.id === eventId);
  if (!ev) return;

  try {
    const nextDone = !ev.is_done;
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
  const ev = state.tenantEvents.find((item) => item.id === eventId);
  if (!ev) return;

  const ok = await showConfirm({
    title: 'Hapus Agenda Penghuni',
    message: `Hapus agenda "${ev.title}" dari kalender?`,
    okText: 'Hapus Agenda',
  });
  if (!ok) return;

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

  // Tab 2: Rooms Filters & Form
  $('btnAddRoom').addEventListener('click', () => openRoomModal());
  $('roomForm').addEventListener('submit', handleRoomSubmit);
  $('roomSearchInput').addEventListener('input', (e) => {
    state.roomSearch = e.target.value;
    renderRooms();
  });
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

  // Tab 5: Tenant Calendar Controls & Form
  $('calendarTenantSelect').addEventListener('change', (e) => {
    state.calendarTenantId = e.target.value || 'all';
    renderCalendar();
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
    state.calendarSelectedDate = getTodayDateValue();
    renderCalendar();
  });
  $('btnAddCalendarEvent').addEventListener('click', () => openCalendarEventModal());
  $('btnAddEventOnSelectedDate').addEventListener('click', (e) => {
    openCalendarEventModal({ presetDate: e.currentTarget.dataset.calAddEventDate || state.calendarSelectedDate });
  });
  $('calendarEventForm').addEventListener('submit', handleCalendarEventSubmit);

  // Copy WA Preview
  $('btnCopyWaMessage').addEventListener('click', async () => {
    const text = $('waPreviewMessage').textContent;
    try {
      await navigator.clipboard.writeText(text);
      showToast('Pesan tagihan berhasil disalin ke clipboard.', 'success');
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
      handleMarkInvoicePaid(target.dataset.invoiceMarkPaid);
    } else if (target.dataset.invoiceWa) {
      sendInvoiceWhatsAppDirect(target.dataset.invoiceWa);
    } else if (target.dataset.invoiceWaPreview) {
      openInvoiceWhatsAppPreview(target.dataset.invoiceWaPreview);
    } else if (target.dataset.calendarTenant) {
      openTenantCalendar(target.dataset.calendarTenant);
    } else if (target.dataset.calDay) {
      selectCalendarDate(target.dataset.calDay);
    } else if (target.dataset.calJumpMonth) {
      setCalendarMonth(target.dataset.calJumpMonth);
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
