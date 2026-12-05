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

function formatPeriodMonth(periodStr) {
  if (!periodStr || !/^\d{4}-\d{2}$/.test(periodStr)) return periodStr || '-';
  const [year, month] = periodStr.split('-').map(Number);
  const date = new Date(year, month - 1, 1);
  return new Intl.DateTimeFormat('id-ID', {
    month: 'long',
    year: 'numeric',
  }).format(date);
}

function formatDateID(dateStr) {
  if (!dateStr) return '-';
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return dateStr;
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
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
  return digits;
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

  if (code === '42P01' || code === 'PGRST205') {
    return 'Tabel database belum ditemukan. Jalankan file schema.sql di SQL Editor Supabase terlebih dahulu.';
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

async function handleConfigSubmit(e) {
  e.preventDefault();
  try {
    saveSupabaseConfig($('cfgSupabaseUrl').value, $('cfgSupabaseKey').value);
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

    const { data: subData } = supabase.auth.onAuthStateChange(async (_event, session) => {
      await handleSessionChange(session);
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
    state.properties = [];
    state.rooms = [];
    state.tenants = [];
    state.leases = [];
    state.invoices = [];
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
    const [propRes, roomRes, tenantRes, leaseRes, invoiceRes] = await Promise.all([
      supabase.from('properties').select('*').order('created_at', { ascending: true }),
      supabase.from('rooms').select('*').order('room_number', { ascending: true }),
      supabase.from('tenants').select('*').order('created_at', { ascending: false }),
      supabase.from('leases').select('*').order('created_at', { ascending: false }),
      supabase.from('invoices').select('*').order('period_month', { ascending: false }).order('created_at', { ascending: false }),
    ]);

    const firstError =
      propRes.error || roomRes.error || tenantRes.error || leaseRes.error || invoiceRes.error;
    if (firstError) throw firstError;

    state.properties = propRes.data || [];
    state.rooms = roomRes.data || [];
    state.tenants = tenantRes.data || [];
    state.leases = leaseRes.data || [];
    state.invoices = invoiceRes.data || [];

    // Pastikan property filter tetap valid
    if (
      state.selectedPropertyId !== 'all' &&
      !state.properties.some((p) => p.id === state.selectedPropertyId)
    ) {
      state.selectedPropertyId = 'all';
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
}

function renderSidebarBadges() {
  const rooms = getFilteredRoomsByGlobalProperty();
  const invoices = getFilteredInvoicesByGlobalProperty();
  const unpaidCount = invoices.filter((i) => i.status !== 'lunas').length;

  $('navBadgeKamar').textContent = String(rooms.length);
  $('navBadgeTagihan').textContent = String(unpaidCount);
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
    qris_image_url: $('propQrisUrl').value.trim() || null,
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
        ? `Properti "${prop.name}" memiliki ${roomCount} kamar. Menghapus properti akan ikut menghapus seluruh kamar yang tidak terikat kontrak. Lanjutkan?`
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

      return `
        <article class="room-card glass">
          <div class="room-media">
            ${
              room.photo_url
                ? `<img src="${escapeHtml(room.photo_url)}" alt="Foto Kamar ${escapeHtml(room.room_number)}" loading="lazy" />`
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
    photo_url: $('roomPhotoUrl').value.trim() || null,
  };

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
    ktp_image_url: $('tenantKtpUrl').value.trim() || null,
  };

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

  const submitBtn = $('btnEndLeaseSubmit');
  setButtonLoading(submitBtn, true, 'Memproses check-out...');

  try {
    const endDate = $('endLeaseDate').value;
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

function openInvoiceModal({ invoiceId = null, presetLeaseId = null } = {}) {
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

    $('invPeriodMonth').value = state.invoiceMonth || getCurrentMonthValue();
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
  const payload = {
    lease_id: $('invLeaseId').value,
    period_month: $('invPeriodMonth').value,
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

  if (prop?.qris_image_url) {
    lines.push('', `*QRIS Pembayaran:* ${prop.qris_image_url}`);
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
