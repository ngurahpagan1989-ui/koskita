-- ============================================================================
-- KosKita — Skema Database PostgreSQL (Supabase)
-- Jalankan seluruh skrip ini di SQL Editor Supabase.
-- Aman dijalankan ulang (idempotent).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. PROPERTIES (Multi-Properti Kos)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.properties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  address text DEFAULT '',
  bank_info text DEFAULT '',
  qris_image_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 2. ROOMS (Unit Kamar)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  property_id uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  room_number text NOT NULL,
  floor text DEFAULT '',
  room_type text DEFAULT '',
  status text NOT NULL DEFAULT 'kosong' CHECK (status IN ('kosong', 'terisi', 'perbaikan')),
  price_monthly numeric(12, 0) NOT NULL DEFAULT 0 CHECK (price_monthly >= 0),
  electricity_rate numeric(12, 2) NOT NULL DEFAULT 0 CHECK (electricity_rate >= 0),
  water_rate numeric(12, 2) NOT NULL DEFAULT 0 CHECK (water_rate >= 0),
  facilities text[] NOT NULL DEFAULT '{}',
  photo_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rooms_property_number_unique UNIQUE (property_id, room_number)
);

-- ----------------------------------------------------------------------------
-- 3. TENANTS (Data Penghuni & Waiting List)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL,
  nik text DEFAULT '',
  phone_wa text NOT NULL,
  emergency_contact text DEFAULT '',
  occupation text DEFAULT '',
  origin_address text DEFAULT '',
  status text NOT NULL DEFAULT 'aktif' CHECK (status IN ('aktif', 'waiting_list', 'alumni')),
  planned_move_in date,
  notes text DEFAULT '',
  ktp_image_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 4. LEASES (Kontrak Sewa & Pencatatan Kas Deposit Terpisah)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.leases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE RESTRICT,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  start_date date NOT NULL,
  end_date date,
  due_day integer NOT NULL DEFAULT 5 CHECK (due_day BETWEEN 1 AND 31),
  deposit_amount numeric(12, 0) NOT NULL DEFAULT 0 CHECK (deposit_amount >= 0),
  deposit_status text NOT NULL DEFAULT 'dipegang' CHECK (deposit_status IN ('dipegang', 'dikembalikan', 'dipotong_kerusakan')),
  deposit_notes text DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_leases_one_active_per_room
  ON public.leases (room_id)
  WHERE is_active = true;

-- ----------------------------------------------------------------------------
-- 5. INVOICES (Tagihan Bulanan & Kalkulator Utilitas)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  lease_id uuid NOT NULL REFERENCES public.leases(id) ON DELETE RESTRICT,
  period_month text NOT NULL CHECK (period_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  base_rent numeric(12, 0) NOT NULL DEFAULT 0 CHECK (base_rent >= 0),
  meter_prev numeric(12, 2) NOT NULL DEFAULT 0 CHECK (meter_prev >= 0),
  meter_curr numeric(12, 2) NOT NULL DEFAULT 0 CHECK (meter_curr >= 0),
  water_meter_prev numeric(12, 2) NOT NULL DEFAULT 0 CHECK (water_meter_prev >= 0),
  water_meter_curr numeric(12, 2) NOT NULL DEFAULT 0 CHECK (water_meter_curr >= 0),
  water_billing_mode text NOT NULL DEFAULT 'meter' CHECK (water_billing_mode IN ('meter', 'flat')),
  utility_cost numeric(12, 0) NOT NULL DEFAULT 0 CHECK (utility_cost >= 0),
  extra_cost numeric(12, 0) NOT NULL DEFAULT 0 CHECK (extra_cost >= 0),
  discount_amount numeric(12, 0) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  extra_notes text DEFAULT '',
  total_amount numeric(12, 0) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  status text NOT NULL DEFAULT 'belum_bayar' CHECK (status IN ('belum_bayar', 'menunggu_verifikasi', 'lunas', 'jatuh_tempo')),
  paid_at timestamptz,
  access_token uuid NOT NULL DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invoices_lease_period_unique UNIQUE (lease_id, period_month)
);

-- ----------------------------------------------------------------------------
-- 6. TENANT_EVENTS (Kalender Agenda & Pengingat Per Penghuni)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tenant_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  lease_id uuid REFERENCES public.leases(id) ON DELETE SET NULL,
  event_date date NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('janji_bayar', 'perpanjangan', 'izin', 'servis', 'pengingat', 'catatan')),
  title text NOT NULL,
  notes text DEFAULT '',
  is_done boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tenant_events_tenant_date
  ON public.tenant_events (tenant_id, event_date);

-- Migrasi aman jika tabel lama sudah terpasang tanpa kolom terbaru
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS planned_move_in date;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS access_token uuid NOT NULL DEFAULT gen_random_uuid();

-- ----------------------------------------------------------------------------
-- 7. ROW LEVEL SECURITY (RLS) & GRANTS
-- ----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.properties TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rooms TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tenants TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.leases TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.invoices TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tenant_events TO authenticated;

ALTER TABLE public.properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "properties_owner_all" ON public.properties;
CREATE POLICY "properties_owner_all" ON public.properties
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "rooms_owner_all" ON public.rooms;
CREATE POLICY "rooms_owner_all" ON public.rooms
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "tenants_owner_all" ON public.tenants;
CREATE POLICY "tenants_owner_all" ON public.tenants
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "leases_owner_all" ON public.leases;
CREATE POLICY "leases_owner_all" ON public.leases
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "invoices_owner_all" ON public.invoices;
CREATE POLICY "invoices_owner_all" ON public.invoices
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "tenant_events_owner_all" ON public.tenant_events;
CREATE POLICY "tenant_events_owner_all" ON public.tenant_events
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 8. PORTAL TAGIHAN & KALENDER PENGHUNI (RPC AMAN BERBASIS TOKEN)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_portal_invoice(p_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv public.invoices%ROWTYPE;
  v_lease public.leases%ROWTYPE;
  v_room public.rooms%ROWTYPE;
  v_prop public.properties%ROWTYPE;
  v_tenant public.tenants%ROWTYPE;
  v_history jsonb;
  v_events jsonb;
BEGIN
  SELECT * INTO v_inv
  FROM public.invoices
  WHERE access_token = p_token
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_lease FROM public.leases WHERE id = v_inv.lease_id;
  SELECT * INTO v_room FROM public.rooms WHERE id = v_lease.room_id;
  SELECT * INTO v_prop FROM public.properties WHERE id = v_room.property_id;
  SELECT * INTO v_tenant FROM public.tenants WHERE id = v_lease.tenant_id;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'period_month', i.period_month,
      'total_amount', i.total_amount,
      'status', i.status,
      'paid_at', i.paid_at
    ) ORDER BY i.period_month DESC
  ), '[]'::jsonb)
  INTO v_history
  FROM public.invoices i
  WHERE i.lease_id = v_lease.id;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'event_date', e.event_date,
      'event_type', e.event_type,
      'title', e.title,
      'is_done', e.is_done
    ) ORDER BY e.event_date ASC
  ), '[]'::jsonb)
  INTO v_events
  FROM public.tenant_events e
  WHERE e.tenant_id = v_tenant.id
    AND e.event_type <> 'catatan'
    AND e.event_date >= (date_trunc('month', now()) - interval '1 month')::date;

  RETURN jsonb_build_object(
    'invoice', jsonb_build_object(
      'id', v_inv.id,
      'period_month', v_inv.period_month,
      'base_rent', v_inv.base_rent,
      'meter_prev', v_inv.meter_prev,
      'meter_curr', v_inv.meter_curr,
      'water_meter_prev', v_inv.water_meter_prev,
      'water_meter_curr', v_inv.water_meter_curr,
      'water_billing_mode', v_inv.water_billing_mode,
      'utility_cost', v_inv.utility_cost,
      'extra_cost', v_inv.extra_cost,
      'discount_amount', v_inv.discount_amount,
      'extra_notes', v_inv.extra_notes,
      'total_amount', v_inv.total_amount,
      'status', v_inv.status,
      'paid_at', v_inv.paid_at
    ),
    'lease', jsonb_build_object(
      'start_date', v_lease.start_date,
      'due_day', v_lease.due_day,
      'is_active', v_lease.is_active
    ),
    'room', jsonb_build_object(
      'room_number', v_room.room_number,
      'floor', v_room.floor,
      'room_type', v_room.room_type,
      'electricity_rate', v_room.electricity_rate,
      'water_rate', v_room.water_rate
    ),
    'property', jsonb_build_object(
      'name', v_prop.name,
      'address', v_prop.address,
      'bank_info', v_prop.bank_info,
      'qris_image_url', v_prop.qris_image_url
    ),
    'tenant', jsonb_build_object(
      'full_name', v_tenant.full_name
    ),
    'history', v_history,
    'events', v_events
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_portal_invoice_verifying(p_token uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.invoices
  SET status = 'menunggu_verifikasi'
  WHERE access_token = p_token
    AND status IN ('belum_bayar', 'jatuh_tempo');

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.get_portal_invoice(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_portal_invoice(uuid) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.mark_portal_invoice_verifying(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_portal_invoice_verifying(uuid) TO anon, authenticated;
