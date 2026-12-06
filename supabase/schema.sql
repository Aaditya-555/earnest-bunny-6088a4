-- ============================================================================
-- FAIR MED — Healthcare Without Disaster Pricing (SDG Innovation Challenge 2026)
-- Complete Supabase PostgreSQL Schema, RLS Policies, Atomic RPCs & 50-Item Seed
--
-- Run this entire script once in your Supabase Dashboard -> SQL Editor.
-- Project URL: https://mksyiafslxsxtgvrubyf.supabase.co
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. TABLES
-- ----------------------------------------------------------------------------

-- 1a. Authorized Admin Users (Links to Supabase Auth users)
CREATE TABLE IF NOT EXISTS public.admin_users (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1b. Products Catalogue (Single Source of Truth — Exactly 50 Demo Items)
CREATE TABLE IF NOT EXISTS public.products (
  id TEXT PRIMARY KEY,
  sku TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  name_hi TEXT,
  strength_pack TEXT NOT NULL,
  generic TEXT NOT NULL,
  category TEXT NOT NULL,
  item_type TEXT NOT NULL CHECK (item_type IN ('supply', 'medicine_demo')),
  is_orderable BOOLEAN NOT NULL DEFAULT FALSE,
  demo_mrp NUMERIC(10,2) NOT NULL CHECK (demo_mrp >= 0),
  pre_disaster_price NUMERIC(10,2) NOT NULL CHECK (pre_disaster_price >= 0),
  demo_price NUMERIC(10,2) NOT NULL CHECK (demo_price >= 0),
  stock_qty INTEGER NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
  icon TEXT NOT NULL DEFAULT 'kit',
  forms JSONB NOT NULL DEFAULT '[]'::jsonb,
  short_use TEXT,
  full_use TEXT,
  storage TEXT,
  safety TEXT,
  providers JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT medicine_demo_never_orderable CHECK (
    (item_type = 'medicine_demo' AND is_orderable = FALSE) OR
    (item_type = 'supply')
  )
);

-- 1c. Disaster Mode & Threshold Settings (Singleton Row id = 1, Admin-Controlled)
CREATE TABLE IF NOT EXISTS public.disaster_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  event_name TEXT,
  affected_location TEXT,
  verification_source TEXT,
  verified_at TIMESTAMPTZ,
  low_stock_threshold INTEGER NOT NULL DEFAULT 5 CHECK (low_stock_threshold >= 0 AND low_stock_threshold <= 500),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1d. Demo Orders (Permitted Non-Medicine Supplies Only)
CREATE TABLE IF NOT EXISTS public.orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_code TEXT UNIQUE NOT NULL,
  idempotency_key TEXT UNIQUE NOT NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_email TEXT,
  delivery_address TEXT NOT NULL,
  city TEXT NOT NULL,
  pincode TEXT NOT NULL,
  promo_code TEXT,
  disaster_mode_active BOOLEAN NOT NULL DEFAULT FALSE,
  disaster_event_name TEXT,
  subtotal NUMERIC(10,2) NOT NULL CHECK (subtotal >= 0),
  promo_discount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (promo_discount >= 0),
  gst_amount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (gst_amount >= 0),
  delivery_fee NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0),
  grand_total NUMERIC(10,2) NOT NULL CHECK (grand_total >= 0),
  status TEXT NOT NULL DEFAULT 'Confirmed' CHECK (status IN ('Confirmed', 'Processing', 'Dispatched', 'Delivered')),
  is_demo BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1e. Demo Order Line Items
CREATE TABLE IF NOT EXISTS public.order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  product_name TEXT NOT NULL,
  sku TEXT NOT NULL,
  selected_form TEXT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(10,2) NOT NULL CHECK (unit_price >= 0),
  line_total NUMERIC(10,2) NOT NULL CHECK (line_total >= 0)
);

-- Performance Indexes
CREATE INDEX IF NOT EXISTS idx_products_category ON public.products(category);
CREATE INDEX IF NOT EXISTS idx_products_item_type ON public.products(item_type);
CREATE INDEX IF NOT EXISTS idx_orders_user_id ON public.orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON public.orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON public.order_items(order_id);

-- ----------------------------------------------------------------------------
-- 2. ADMIN HELPER FUNCTION
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.admin_users
    WHERE user_id = auth.uid()
  );
$$;

GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. ROW LEVEL SECURITY (RLS) POLICIES
-- ----------------------------------------------------------------------------

ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.disaster_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;

-- admin_users: authenticated users can only check their own admin record
DROP POLICY IF EXISTS "admin_users_select_self" ON public.admin_users;
CREATE POLICY "admin_users_select_self"
  ON public.admin_users FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

-- products: public read, strictly admin-only writes
DROP POLICY IF EXISTS "products_public_read" ON public.products;
CREATE POLICY "products_public_read"
  ON public.products FOR SELECT
  TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "products_admin_insert" ON public.products;
CREATE POLICY "products_admin_insert"
  ON public.products FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "products_admin_update" ON public.products;
CREATE POLICY "products_admin_update"
  ON public.products FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "products_admin_delete" ON public.products;
CREATE POLICY "products_admin_delete"
  ON public.products FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- disaster_settings: public read, strictly admin-only writes
DROP POLICY IF EXISTS "disaster_settings_public_read" ON public.disaster_settings;
CREATE POLICY "disaster_settings_public_read"
  ON public.disaster_settings FOR SELECT
  TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "disaster_settings_admin_update" ON public.disaster_settings;
CREATE POLICY "disaster_settings_admin_update"
  ON public.disaster_settings FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- orders: owners read own orders; admins read & update all orders
DROP POLICY IF EXISTS "orders_select_own_or_admin" ON public.orders;
CREATE POLICY "orders_select_own_or_admin"
  ON public.orders FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "orders_admin_update" ON public.orders;
CREATE POLICY "orders_admin_update"
  ON public.orders FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- order_items: owners read items of their own orders; admins read all
DROP POLICY IF EXISTS "order_items_select_own_or_admin" ON public.order_items;
CREATE POLICY "order_items_select_own_or_admin"
  ON public.order_items FOR SELECT
  TO authenticated
  USING (
    public.is_admin() OR EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_items.order_id AND o.user_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- 4. ATOMIC DEMO ORDER CREATION RPC (Server-Side Validation & Stock Decrement)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.create_demo_order(
  p_customer_name TEXT,
  p_customer_phone TEXT,
  p_customer_email TEXT,
  p_delivery_address TEXT,
  p_city TEXT,
  p_pincode TEXT,
  p_promo_code TEXT,
  p_idempotency_key TEXT,
  p_items JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing RECORD;
  v_disaster RECORD;
  v_item JSONB;
  v_product RECORD;
  v_qty INTEGER;
  v_form TEXT;
  v_subtotal NUMERIC(10,2) := 0;
  v_promo TEXT := NULLIF(UPPER(TRIM(COALESCE(p_promo_code, ''))), '');
  v_promo_discount NUMERIC(10,2) := 0;
  v_after_discount NUMERIC(10,2) := 0;
  v_gst NUMERIC(10,2) := 0;
  v_delivery NUMERIC(10,2) := 0;
  v_grand_total NUMERIC(10,2) := 0;
  v_order_id UUID;
  v_order_code TEXT;
  v_order_items JSONB := '[]'::jsonb;
BEGIN
  -- 1. Validate inputs
  IF TRIM(COALESCE(p_customer_name, '')) = '' OR LENGTH(TRIM(p_customer_name)) < 2 THEN
    RAISE EXCEPTION 'Recipient full name is required.';
  END IF;
  IF TRIM(COALESCE(p_customer_phone, '')) !~ '^[0-9]{10}$' THEN
    RAISE EXCEPTION 'A valid 10-digit mobile number is required.';
  END IF;
  IF TRIM(COALESCE(p_delivery_address, '')) = '' OR LENGTH(TRIM(p_delivery_address)) < 5 THEN
    RAISE EXCEPTION 'Complete demo delivery address is required.';
  END IF;
  IF TRIM(COALESCE(p_city, '')) = '' THEN
    RAISE EXCEPTION 'City is required.';
  END IF;
  IF TRIM(COALESCE(p_pincode, '')) !~ '^[0-9]{6}$' THEN
    RAISE EXCEPTION 'A valid 6-digit PIN code is required.';
  END IF;
  IF TRIM(COALESCE(p_idempotency_key, '')) = '' THEN
    RAISE EXCEPTION 'Missing idempotency key.';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'At least one permitted demo supply item is required.';
  END IF;

  -- 2. Prevent duplicate order submissions via idempotency_key
  SELECT * INTO v_existing FROM public.orders WHERE idempotency_key = p_idempotency_key;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'duplicate', TRUE,
      'order_id', v_existing.id,
      'order_code', v_existing.order_code,
      'status', v_existing.status,
      'grand_total', v_existing.grand_total,
      'created_at', v_existing.created_at
    );
  END IF;

  -- 3. Read authoritative admin-controlled Disaster Mode status
  SELECT * INTO v_disaster FROM public.disaster_settings WHERE id = 1;

  -- 4. Lock & validate every requested item
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := COALESCE((v_item->>'quantity')::INTEGER, 0);
    IF v_qty <= 0 OR v_qty > 50 THEN
      RAISE EXCEPTION 'Invalid quantity requested (must be between 1 and 50).';
    END IF;

    SELECT * INTO v_product
    FROM public.products
    WHERE id = (v_item->>'product_id')
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product % not found in catalogue.', (v_item->>'product_id');
    END IF;

    IF v_product.item_type <> 'supply' OR v_product.is_orderable IS NOT TRUE THEN
      RAISE EXCEPTION 'Item "%" is a Demo-Only medicine reference and cannot be ordered.', v_product.name;
    END IF;

    IF v_product.stock_qty < v_qty THEN
      RAISE EXCEPTION 'Insufficient demo stock for "%". Available: %, requested: %.', v_product.name, v_product.stock_qty, v_qty;
    END IF;

    v_subtotal := v_subtotal + (v_product.demo_price * v_qty);
  END LOOP;

  -- 5. Compute discounts, 5% demo GST, and delivery fee
  IF v_promo = 'FAIR10' THEN
    v_promo_discount := ROUND(v_subtotal * 0.10, 2);
  ELSIF v_promo = 'RELIEF' THEN
    v_promo_discount := LEAST(50.00, v_subtotal);
  ELSE
    v_promo := NULL;
    v_promo_discount := 0;
  END IF;

  v_after_discount := GREATEST(0, v_subtotal - v_promo_discount);
  v_gst := ROUND(v_after_discount * 0.05, 2);

  IF COALESCE(v_disaster.is_active, FALSE) IS TRUE OR v_subtotal >= 299 THEN
    v_delivery := 0;
  ELSE
    v_delivery := 29.00;
  END IF;

  v_grand_total := ROUND(v_after_discount + v_gst + v_delivery, 2);
  v_order_code := 'FM-DEMO-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', ''), 1, 8));

  -- 6. Insert Demo Order
  INSERT INTO public.orders (
    order_code, idempotency_key, user_id,
    customer_name, customer_phone, customer_email,
    delivery_address, city, pincode, promo_code,
    disaster_mode_active, disaster_event_name,
    subtotal, promo_discount, gst_amount, delivery_fee, grand_total,
    status, is_demo
  ) VALUES (
    v_order_code, p_idempotency_key, auth.uid(),
    TRIM(p_customer_name), TRIM(p_customer_phone), NULLIF(TRIM(COALESCE(p_customer_email, '')), ''),
    TRIM(p_delivery_address), TRIM(p_city), TRIM(p_pincode), v_promo,
    COALESCE(v_disaster.is_active, FALSE),
    CASE WHEN COALESCE(v_disaster.is_active, FALSE) THEN v_disaster.event_name ELSE NULL END,
    v_subtotal, v_promo_discount, v_gst, v_delivery, v_grand_total,
    'Confirmed', TRUE
  )
  RETURNING id INTO v_order_id;

  -- 7. Insert Line Items & Decrement Demo Stock Atomically
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item->>'quantity')::INTEGER;
    v_form := COALESCE(NULLIF(TRIM(v_item->>'selected_form'), ''), 'Standard Pack');

    SELECT * INTO v_product FROM public.products WHERE id = (v_item->>'product_id');

    UPDATE public.products
    SET stock_qty = stock_qty - v_qty, updated_at = NOW()
    WHERE id = v_product.id;

    INSERT INTO public.order_items (
      order_id, product_id, product_name, sku, selected_form, quantity, unit_price, line_total
    ) VALUES (
      v_order_id, v_product.id, v_product.name, v_product.sku, v_form, v_qty, v_product.demo_price, v_product.demo_price * v_qty
    );

    v_order_items := v_order_items || jsonb_build_object(
      'productId', v_product.id,
      'sku', v_product.sku,
      'name', v_product.name,
      'qty', v_qty,
      'unitPrice', v_product.demo_price,
      'lineTotal', v_product.demo_price * v_qty,
      'itemType', v_product.item_type,
      'isOrderable', v_product.is_orderable
    );
  END LOOP;

  RETURN jsonb_build_object(
    'duplicate', FALSE,
    'order_id', v_order_id,
    'order_code', v_order_code,
    'status', 'Confirmed',
    'disaster_mode_active', COALESCE(v_disaster.is_active, FALSE),
    'disaster_event_name', CASE WHEN COALESCE(v_disaster.is_active, FALSE) THEN v_disaster.event_name ELSE NULL END,
    'subtotal', v_subtotal,
    'promo_code', v_promo,
    'promo_discount', v_promo_discount,
    'gst_amount', v_gst,
    'delivery_fee', v_delivery,
    'grand_total', v_grand_total,
    'items', v_order_items,
    'created_at', NOW()
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_demo_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. GUEST ORDER LOOKUP RPC (Requires Exact Order Code + Phone Match)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.lookup_demo_order(
  p_order_code TEXT,
  p_customer_phone TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order RECORD;
  v_items JSONB;
BEGIN
  SELECT * INTO v_order
  FROM public.orders
  WHERE UPPER(order_code) = UPPER(TRIM(COALESCE(p_order_code, '')))
    AND customer_phone = TRIM(COALESCE(p_customer_phone, ''));

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'product_id', oi.product_id,
    'product_name', oi.product_name,
    'sku', oi.sku,
    'selected_form', oi.selected_form,
    'quantity', oi.quantity,
    'unit_price', oi.unit_price,
    'line_total', oi.line_total
  )), '[]'::jsonb)
  INTO v_items
  FROM public.order_items oi
  WHERE oi.order_id = v_order.id;

  RETURN jsonb_build_object(
    'id', v_order.id,
    'order_code', v_order.order_code,
    'customer_name', v_order.customer_name,
    'city', v_order.city,
    'pincode', v_order.pincode,
    'status', v_order.status,
    'disaster_mode_active', v_order.disaster_mode_active,
    'disaster_event_name', v_order.disaster_event_name,
    'grand_total', v_order.grand_total,
    'created_at', v_order.created_at,
    'items', v_items
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.lookup_demo_order(TEXT, TEXT) TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6. SEED DEFAULT DISASTER SETTINGS (INACTIVE BY DEFAULT)
-- ----------------------------------------------------------------------------

INSERT INTO public.disaster_settings (
  id, is_active, event_name, affected_location, verification_source, verified_at, low_stock_threshold
) VALUES (
  1, FALSE, NULL, NULL, NULL, NULL, 5
)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 7. SEED EXACTLY 50 UNIQUE DEMO PRODUCTS (SINGLE SOURCE OF TRUTH)
-- ----------------------------------------------------------------------------

INSERT INTO public.products (
  id, sku, name, name_hi, strength_pack, generic, category, item_type,
  is_orderable, demo_mrp, pre_disaster_price, demo_price, stock_qty,
  icon, forms, short_use, full_use, storage, safety, providers
) VALUES
  ('sterile-gauze-roll', 'FM-FA-001', 'Sterile Gauze Bandage Roll', 'स्टेराइल गॉज बैंडेज रोल', '10cm × 4m, Pack of 4 Rolls', '100% Absorbent Cotton Sterile Gauze', 'First Aid & Wound Care', 'supply', TRUE, 120, 72, 72, 28, 'bandage', '["10cm × 4m (4 Rolls)","7.5cm × 4m (4 Rolls)"]'::jsonb, 'Breathable sterile cotton gauze for clean wound dressing and emergency first aid.', 'Soft, lint-free sterile cotton gauze bandage rolls designed for securing dressings and protecting minor cuts or abrasions in home and disaster first-aid kits.', 'Keep sealed in a clean, dry pouch away from dust and moisture.', 'Demo supply item for educational prototype checkout. Replace dressing if wet or soiled.', '{"fairmed":72,"generic":80,"city":102,"chain":120}'::jsonb),
  ('adhesive-bandage-strips', 'FM-FA-002', 'Waterproof Adhesive Bandage Strips', 'वॉटरप्रूफ एडहेसिव बैंडेज स्ट्रिप्स', 'Assorted Sizes, Box of 50 Strips', 'Hypoallergenic Washproof First-Aid Plasters', 'First Aid & Wound Care', 'supply', TRUE, 145, 88, 88, 34, 'bandage', '["Box of 50 Assorted","Box of 100 Family Pack"]'::jsonb, 'Flexible waterproof adhesive strips with non-stick absorbent pads for minor cuts.', 'Individually wrapped, skin-friendly adhesive bandages that shield minor scrapes and blisters from dirt and water during everyday or flood-response activities.', 'Store in a cool, dry cabinet below 30°C.', 'Single-use sterile strips. Discontinue if skin irritation occurs.', '{"fairmed":88,"generic":98,"city":125,"chain":145}'::jsonb),
  ('absorbent-cotton-wool', 'FM-FA-003', 'Absorbent Surgical Cotton Wool Roll', 'एब्जॉर्बेंट सर्जिकल कॉटन वूल रोल', '200g Hygienic Pack', 'IP Grade Purified Absorbent Cotton', 'First Aid & Wound Care', 'supply', TRUE, 135, 82, 82, 22, 'kit', '["200g Roll","500g Family Roll"]'::jsonb, 'Soft, high-absorbency cotton wool for gentle skin cleansing and padding.', 'Clinically purified cotton wool roll suitable for cleaning around minor wounds, applying antiseptic solutions, and cushioning bandages.', 'Keep resealed in clean dry packaging.', 'Do not place loose cotton fibers directly inside open deep wounds.', '{"fairmed":82,"generic":92,"city":115,"chain":135}'::jsonb),
  ('micropore-surgical-tape', 'FM-FA-004', 'Micropore Paper Surgical Tape', 'माइक्रोपोर पेपर सर्जिकल टेप', '2.5cm × 9m, Pack of 2 Rolls', 'Breathable Hypoallergenic Paper Tape', 'First Aid & Wound Care', 'supply', TRUE, 110, 68, 68, 19, 'bandage', '["2.5cm (2 Rolls)","1.25cm (4 Rolls)"]'::jsonb, 'Gentle, tear-by-hand medical tape that holds gauze firmly without irritating skin.', 'Porous non-woven surgical tape designed for sensitive skin, keeping sterile dressings secure even in humid conditions.', 'Store at room temperature away from direct sunlight.', 'Apply to clean, dry skin without excessive tension.', '{"fairmed":68,"generic":76,"city":94,"chain":110}'::jsonb),
  ('alcohol-prep-pads', 'FM-FA-005', 'Sterile Alcohol Prep Swabs', 'स्टेराइल अल्कोहल प्रेप स्वैब्स', '70% Isopropyl Alcohol, Box of 50 Pads', 'Individually Foil-Sealed Cleansing Swabs', 'First Aid & Wound Care', 'supply', TRUE, 150, 92, 92, 31, 'sachet', '["Box of 50 Swabs","Box of 100 Swabs"]'::jsonb, 'Pre-moistened 70% isopropyl swabs for disinfecting intact skin and thermometer probes.', 'Compact foil-sealed cleansing pads ideal for sanitizing thermometer tips, tweezers, and intact skin surfaces in emergency kits.', 'Keep away from open flames and heat sources.', 'For external use only. Flammable; avoid eye contact.', '{"fairmed":92,"generic":102,"city":128,"chain":150}'::jsonb),
  ('crepe-compression-bandage', 'FM-FA-006', 'Elastic Crepe Compression Bandage', 'इलास्टिक क्रेप कम्प्रेशन बैंडेज', '10cm × 4m with Metal Clips', 'Stretch Cotton Orthopedic Support Wrap', 'First Aid & Wound Care', 'supply', TRUE, 165, 99, 99, 16, 'bandage', '["10cm × 4m","15cm × 4m"]'::jsonb, 'Washable stretch support wrap for ankle sprains, wrist strains, and swelling control.', 'Breathable woven crepe bandage providing steady, comfortable compression for joint support during minor sprains and recovery.', 'Hand wash in lukewarm water and dry flat.', 'Do not wrap tightly enough to restrict circulation or cause numbness.', '{"fairmed":99,"generic":112,"city":140,"chain":165}'::jsonb),
  ('burn-hydrogel-dressing', 'FM-FA-007', 'Cooling Hydrogel Burn Dressing Pad', 'कूलिंग हाइड्रोजेल बर्न ड्रेसिंग पैड', '10cm × 10cm, Pack of 2 Sterile Pads', 'Non-Adherent Water-Based Cooling Gel Pad', 'First Aid & Wound Care', 'supply', TRUE, 240, 148, 148, 4, 'sachet', '["10cm × 10cm (2 Pads)"]'::jsonb, 'Immediate soothing hydrogel pad for minor kitchen or heat-related first-aid burns.', 'Sterile moisture-rich hydrogel sheet that cools minor thermal burns and prevents gauze from sticking to delicate skin.', 'Store below 25°C; do not freeze.', 'Seek immediate medical care for severe, deep, or widespread burns.', '{"fairmed":148,"generic":168,"city":205,"chain":240}'::jsonb),
  ('triangular-sling-bandage', 'FM-FA-008', 'Cotton Triangular Arm Sling Bandage', 'कॉटन ट्रायंगुलर आर्म स्लिंग बैंडेज', '96cm × 96cm × 136cm with Safety Pins', 'Unbleached Calico First-Aid Sling', 'First Aid & Wound Care', 'supply', TRUE, 130, 78, 78, 14, 'kit', '["Standard Adult/Youth Size"]'::jsonb, 'Multi-purpose emergency sling for supporting injured arms, shoulders, or splints.', 'Compact folded calico triangular bandage with two safety pins for rapid limb immobilization during first-aid stabilization.', 'Keep folded inside emergency kit pouch.', 'Intended for temporary first-aid support; consult a clinician for suspected fractures.', '{"fairmed":78,"generic":88,"city":112,"chain":130}'::jsonb),
  ('sterile-eyewash-pods', 'FM-FA-009', 'Sterile Saline Eye Wash Pods', 'स्टेराइल सलाइन आई वॉश पॉड्स', '20mL Single-Use Ampoules, Pack of 5', '0.9% Sterile Isotonic Saline Rinse', 'First Aid & Wound Care', 'supply', TRUE, 185, 115, 115, 12, 'bottle', '["Pack of 5 × 20mL Pods"]'::jsonb, 'Twist-off sterile saline pods for flushing dust, smoke, or debris from eyes.', 'Preservative-free isotonic saline pods designed for quick, gentle eye irrigation in dusty, smoky, or post-storm environments.', 'Store below 30°C. Discard opened pod after single use.', 'Do not use if seal is broken. Seek urgent eye care for chemical splashes.', '{"fairmed":115,"generic":128,"city":158,"chain":185}'::jsonb),
  ('emergency-trauma-pouch', 'FM-FA-010', 'Compact First-Aid Trauma Pouch (24-Piece)', 'कॉम्पैक्ट फर्स्ट-एड ट्रॉमा पाउच (24-पीस)', 'Water-Resistant Zip Case, 24 Essential Items', 'Portable Home & Travel First-Aid Kit', 'First Aid & Wound Care', 'supply', TRUE, 499, 319, 319, 9, 'kit', '["24-Piece Compact Pouch"]'::jsonb, 'Grab-and-go waterproof pouch stocked with bandages, gauze, tape, swabs, and scissors.', 'Organized first-aid trauma pouch built for households, schools, and disaster go-bags with non-medicine wound-care essentials.', 'Keep accessible in a cool, dry place; check expiry dates every 6 months.', 'Contains general first-aid supplies only (no prescription medicines).', '{"fairmed":319,"generic":360,"city":435,"chain":499}'::jsonb),
  ('digital-thermometer', 'FM-MD-011', 'Digital Clinical Thermometer', 'डिजिटल क्लिनिकल थर्मामीटर', 'Flexible Tip, °C/°F LCD Readout', 'Mercury-Free Fast Oral/Underarm Thermometer', 'Medical Devices', 'supply', TRUE, 249, 155, 155, 25, 'thermometer', '["Standard Flexible Tip"]'::jsonb, 'Accurate mercury-free digital thermometer with fever alert beep and memory recall.', 'Water-resistant clinical thermometer delivering fast 30-second temperature checks for children and adults.', 'Keep in protective plastic case; clean probe with alcohol swab after each use.', 'Demo device entry. Seek medical evaluation for persistent high fever.', '{"fairmed":155,"generic":175,"city":215,"chain":249}'::jsonb),
  ('fingertip-pulse-oximeter', 'FM-MD-012', 'Fingertip Pulse Oximeter', 'फिंगरटिप पल्स ऑक्सीमीटर', 'Dual-Color OLED Display + Lanyard', 'Non-Invasive SpO2 & Pulse Rate Monitor', 'Medical Devices', 'supply', TRUE, 1299, 799, 799, 11, 'device', '["OLED Unit with AAA Batteries"]'::jsonb, 'Quick fingertip monitoring of blood oxygen saturation (SpO2) and pulse rate.', 'Lightweight portable pulse oximeter with auto-off power saving, suited for home respiratory monitoring and emergency shelters.', 'Store dry; remove batteries if unused for extended periods.', 'Home wellness monitor; confirm abnormal readings with a qualified clinician.', '{"fairmed":799,"generic":899,"city":1099,"chain":1299}'::jsonb),
  ('digital-bp-monitor', 'FM-MD-013', 'Automatic Upper-Arm BP Monitor', 'ऑटोमैटिक अपर-आर्म बीपी मॉनिटर', 'Standard Cuff (22–32cm) + USB/Battery Power', 'Oscillometric Digital Blood Pressure Monitor', 'Medical Devices', 'supply', TRUE, 2150, 1449, 1449, 4, 'device', '["Standard Cuff Unit"]'::jsonb, 'One-touch blood pressure and pulse monitor with irregular heartbeat indicator.', 'Large-digit home BP monitor storing up to 60 readings with dual power support (AA batteries or USB) for power-outage resilience.', 'Store cuff loosely coiled in carry bag at room temperature.', 'Rest 5 minutes before measuring. Do not adjust prescriptions without doctor advice.', '{"fairmed":1449,"generic":1599,"city":1890,"chain":2150}'::jsonb),
  ('infrared-forehead-thermometer', 'FM-MD-014', 'Non-Contact Infrared Forehead Thermometer', 'नॉन-कॉन्टैक्ट इन्फ्रारेड फोरहेड थर्मामीटर', '1-Second Hygienic Screening Unit', 'Contactless IR Clinical Thermometer', 'Medical Devices', 'supply', TRUE, 1490, 949, 949, 8, 'thermometer', '["Handheld IR Unit"]'::jsonb, 'Contactless 1-second temperature screening ideal for families and relief camps.', 'Hygienic infrared thermometer with backlit fever alert screen and silent night mode for sleeping children.', 'Protect sensor lens from dust and extreme temperatures.', 'Hold 3–5cm from clean, dry forehead for consistent readings.', '{"fairmed":949,"generic":1080,"city":1290,"chain":1490}'::jsonb),
  ('mesh-nebulizer-kit', 'FM-MD-015', 'Portable Ultrasonic Mesh Nebulizer', 'पोर्टेबल अल्ट्रासोनिक मेश नेब्युलाइज़र', 'USB + Battery Powered, Adult & Child Masks', 'Silent Handheld Respiratory Nebulizer Unit', 'Medical Devices', 'supply', TRUE, 1799, 1149, 1149, 6, 'inhaler', '["Complete Kit (Adult + Child Masks)"]'::jsonb, 'Whisper-quiet battery-ready nebulizer unit usable even during electricity outages.', 'Compact handheld mesh nebulizer with both adult and pediatric masks, designed for portable respiratory care without wall power.', 'Rinse and air-dry medication cup and masks thoroughly after every use.', 'Device only (no medication included). Use only doctor-prescribed nebulizer solutions.', '{"fairmed":1149,"generic":1290,"city":1550,"chain":1799}'::jsonb),
  ('hot-cold-gel-pack', 'FM-MD-016', 'Reusable Hot & Cold Therapy Gel Pack', 'रीयूज़ेबल हॉट एंड कोल्ड थेरेपी जेल पैक', '25cm × 13cm with Soft Fabric Sleeve', 'Dual-Temperature Compress Pack', 'Medical Devices', 'supply', TRUE, 280, 175, 175, 21, 'kit', '["Standard Pack + Fabric Sleeve"]'::jsonb, 'Flexible gel compress for cold sprain relief or warm muscle relaxation.', 'Leak-proof reusable therapy pack that stays pliable when chilled and retains gentle warmth when heated in hot water.', 'Store flat in freezer or dry drawer.', 'Always wrap in the protective sleeve before placing on skin.', '{"fairmed":175,"generic":199,"city":240,"chain":280}'::jsonb),
  ('digital-weighing-scale', 'FM-MD-017', 'Tempered Glass Digital Health Scale', 'टेम्पर्ड ग्लास डिजिटल हेल्थ स्केल', '180kg Capacity, High-Precision Sensors', 'Step-On LCD Personal Weighing Scale', 'Medical Devices', 'supply', TRUE, 1199, 749, 749, 10, 'device', '["Standard LCD Scale"]'::jsonb, 'Anti-skid tempered glass digital scale with instant step-on weight readout.', 'Durable home health scale featuring auto-calibration and low-battery indicator for routine wellness tracking.', 'Place on a flat, hard floor surface; keep away from standing water.', 'Do not step onto glass surface with wet feet.', '{"fairmed":749,"generic":849,"city":1020,"chain":1199}'::jsonb),
  ('rescue-scissors-tweezers', 'FM-MD-018', 'Stainless Bandage Scissors & Tweezers Set', 'स्टेनलेस बैंडेज सिज़र्स और ट्वीज़र्स सेट', 'Blunt-Tip Shears + Precision Splinter Forceps', 'Surgical-Grade Stainless Steel First-Aid Tools', 'Medical Devices', 'supply', TRUE, 295, 185, 185, 18, 'kit', '["2-Piece Stainless Tool Set"]'::jsonb, 'Safety blunt-tip shears for cutting bandages cleanly plus fine-tip splinter tweezers.', 'Corrosion-resistant first-aid instruments designed to trim gauze, tape, or clothing safely without nicking skin.', 'Wipe with alcohol prep pad and dry thoroughly after use.', 'Keep out of reach of young children.', '{"fairmed":185,"generic":210,"city":255,"chain":295}'::jsonb),
  ('pill-organizer-7day', 'FM-MD-019', '7-Day AM/PM Medicine Organizer Box', '7-डे AM/PM मेडिसिन ऑर्गनाइज़र बॉक्स', '14 Snap-Lock Compartments, BPA-Free', 'Weekly Moisture-Resistant Pill Planner', 'Medical Devices', 'supply', TRUE, 220, 135, 135, 29, 'kit', '["7-Day AM/PM Planner"]'::jsonb, 'Clear large-print weekly organizer helping seniors and chronic-care patients stay on schedule.', 'Compact BPA-free organizer with color-contrasted AM/PM lids to keep personal daily supplements and prescribed schedules organized during travel or evacuation.', 'Wash with mild soap and air dry before refilling.', 'Keep filled organizer out of reach of children.', '{"fairmed":135,"generic":155,"city":189,"chain":220}'::jsonb),
  ('steam-vaporizer-unit', 'FM-MD-020', '3-in-1 Electric Steam Vaporizer Inhaler', '3-इन-1 इलेक्ट्रिक स्टीम वेपोराइज़र इनहेलर', 'Shockproof Body with Nasal & Facial Attachments', 'Warm Steam Relief Inhaler Unit', 'Medical Devices', 'supply', TRUE, 460, 289, 289, 13, 'inhaler', '["3-in-1 Vaporizer Kit"]'::jsonb, 'Quick warm-steam inhaler for soothing nasal congestion and seasonal throat dryness.', 'Insulated steam vaporizer with detachable nasal cone and wide hood for comfortable home steam inhalation.', 'Unplug and empty water completely after cooling.', 'Use regular tap water; keep away from unsupervised children to avoid steam burns.', '{"fairmed":289,"generic":325,"city":395,"chain":460}'::jsonb),
  ('n95-respirator-masks', 'FM-HD-021', 'N95 Particulate Respirator Masks', 'N95 पार्टिकुलेट रेस्पिरेटर मास्क', '5-Layer Filtration, Pack of 5 Masks', 'High-Efficiency Particulate Face Respirator', 'Hygiene & Disaster Kits', 'supply', TRUE, 250, 145, 145, 42, 'mask', '["Pack of 5 Masks","Pack of 10 Masks"]'::jsonb, '5-layer breathable particulate masks protecting against dust, smoke, and airborne debris.', 'Individually sealed N95 respirator masks with adjustable nose clip for air-quality emergencies, post-earthquake dust, and crowded shelters.', 'Store sealed in a dry, dust-free pouch.', 'Replace mask when damp, soiled, or breathing resistance increases.', '{"fairmed":145,"generic":165,"city":210,"chain":250}'::jsonb),
  ('surgical-face-masks-50', 'FM-HD-022', '3-Ply Meltblown Surgical Face Masks', '3-प्लाई मेल्टब्लोन सर्जिकल फेस मास्क', 'Soft Earloop, Box of 50 Masks', 'Disposable 3-Layer Hygienic Face Masks', 'Hygiene & Disaster Kits', 'supply', TRUE, 320, 185, 185, 36, 'mask', '["Box of 50 Masks"]'::jsonb, 'Lightweight 3-ply masks with meltblown filter layer for everyday and community hygiene.', 'Value family box of 50 breathable disposable face masks suited for clinics, caregivers, and relief distribution.', 'Keep box closed in a clean, dry area.', 'Single-use disposable masks; dispose of hygienically after use.', '{"fairmed":185,"generic":210,"city":270,"chain":320}'::jsonb),
  ('hand-sanitizer-250ml', 'FM-HD-023', 'Instant Hand Sanitizer Gel (70% Alcohol)', 'इंस्टेंट हैंड सैनिटाइज़र जेल (70% अल्कोहल)', '250mL Flip-Cap Pump Bottle', '70% v/v Ethyl Alcohol + Aloe Glycerin Gel', 'Hygiene & Disaster Kits', 'supply', TRUE, 160, 98, 98, 38, 'bottle', '["250mL Pump Bottle","500mL Family Bottle"]'::jsonb, 'Quick-drying antiseptic hand gel with soothing aloe when clean water is unavailable.', 'No-rinse 70% alcohol hand sanitizer formulated for hygiene during power outages, flood evacuations, and daily travel.', 'Keep tightly closed away from sparks and open flames.', 'For external use only. Supervise young children during use.', '{"fairmed":98,"generic":112,"city":138,"chain":160}'::jsonb),
  ('nitrile-exam-gloves', 'FM-HD-024', 'Powder-Free Nitrile Examination Gloves', 'पाउडर-फ्री नाइट्राइल एग्जामिनेशन ग्लव्स', 'Latex-Free Medium/Large, Box of 50', 'Disposable Protective Nitrile Gloves', 'Hygiene & Disaster Kits', 'supply', TRUE, 420, 259, 259, 17, 'kit', '["Medium (Box of 50)","Large (Box of 50)"]'::jsonb, 'Puncture-resistant, latex-free disposable gloves for hygienic first-aid caregiving.', 'Textured fingertip nitrile gloves that protect both caregiver and patient during wound cleaning and emergency response.', 'Store in a cool, dry place away from direct sunlight.', 'Single-use only. Discard safely after caregiving.', '{"fairmed":259,"generic":295,"city":365,"chain":420}'::jsonb),
  ('thermal-mylar-blanket', 'FM-HD-025', 'Emergency Thermal Mylar Foil Blanket', 'इमरजेंसी थर्मल माइलर फॉइल ब्लैंकेट', '210cm × 130cm, Pack of 2 Blankets', 'Heat-Reflective Waterproof Survival Sheet', 'Hygiene & Disaster Kits', 'supply', TRUE, 290, 169, 169, 15, 'sachet', '["Pack of 2 Foil Blankets"]'::jsonb, 'Pocket-sized waterproof foil blanket retaining up to 90% body heat in storm shelters.', 'Windproof and waterproof reflective thermal sheet essential for cyclone, flood, or earthquake evacuation kits to prevent hypothermia.', 'Keep folded in original compact pouch.', 'Keep away from open flames and electrical hazards.', '{"fairmed":169,"generic":195,"city":245,"chain":290}'::jsonb),
  ('water-purification-kit', 'FM-HD-026', 'Emergency Drinking Water Purification Strips', 'इमरजेंसी ड्रिंकिंग वॉटर प्यूरिफिकेशन स्ट्रिप्स', 'Chlorine-Based Water Disinfection Kit (Demo)', 'NaDCC Emergency Water Treatment Pack (30 Tabs)', 'Hygiene & Disaster Kits', 'supply', TRUE, 180, 109, 109, 20, 'sachet', '["30-Unit Emergency Pack"]'::jsonb, 'Compact emergency water-treatment pack for flood and cyclone drinking-water safety.', 'Educational disaster-preparedness kit item illustrating safe drinking-water disinfection when municipal water lines are disrupted.', 'Store dry and tightly sealed away from children.', 'Educational supply demo. Never swallow water-treatment tablets directly.', '{"fairmed":109,"generic":125,"city":155,"chain":180}'::jsonb),
  ('emergency-whistle-torch', 'FM-HD-027', 'Emergency Rescue Whistle & LED Mini-Torch', 'इमरजेंसी रेस्क्यू व्हिसल और LED मिनी-टॉर्च', 'High-Decibel Whistle + Hand-Crank LED Aid', 'Disaster Signaling & Power-Outage Kit Tool', 'Hygiene & Disaster Kits', 'supply', TRUE, 340, 215, 215, 3, 'device', '["Whistle + LED Combo"]'::jsonb, 'Battery-free signaling whistle and mini LED light for night evacuations and blackouts.', 'Essential personal safety tool for disaster go-bags, helping families signal rescuers and inspect first-aid supplies without grid power.', 'Keep clipped to emergency kit or backpack.', 'Avoid shining LED directly into eyes.', '{"fairmed":215,"generic":245,"city":295,"chain":340}'::jsonb),
  ('saline-wound-rinse-spray', 'FM-HD-028', 'Sterile Saline Wound Cleansing Spray', 'स्टेराइल सलाइन वूंड क्लींजिंग स्प्रे', '100mL Sting-Free Mist Canister', '0.9% Sodium Chloride Sterile Wound Wash', 'Hygiene & Disaster Kits', 'supply', TRUE, 210, 129, 129, 24, 'bottle', '["100mL Spray Canister"]'::jsonb, 'Gentle sting-free sterile mist for rinsing dirt from minor scrapes and abrasions.', 'Preservative-free isotonic saline mist that flushes debris gently without irritating delicate healing tissue.', 'Store below 30°C; do not puncture canister.', 'External wound cleansing only.', '{"fairmed":129,"generic":148,"city":180,"chain":210}'::jsonb),
  ('mosquito-repellent-patches', 'FM-HD-029', 'Citronella Mosquito Repellent Patches', 'सिट्रोनेला मच्छर रोधी पैच', 'DEET-Free Natural Oil, Pack of 24 Patches', 'Plant-Based Stick-On Protection Patches', 'Hygiene & Disaster Kits', 'supply', TRUE, 175, 105, 105, 27, 'sachet', '["Pack of 24 Patches"]'::jsonb, 'Stick-on clothing patches helping reduce mosquito bites after heavy rains and floods.', 'Gentle citronella and eucalyptus oil patches that attach to shirts, strollers, or bedding during post-monsoon vector-control periods.', 'Reseal zip pouch tightly after removing a patch.', 'Apply to clothing only, not directly on skin or near eyes/mouth.', '{"fairmed":105,"generic":120,"city":149,"chain":175}'::jsonb),
  ('family-disaster-firstaid-kit', 'FM-HD-030', 'Family Disaster Preparedness Kit (45-Piece)', 'फैमिली डिज़ास्टर प्रिपेयर्डनेस किट (45-पीस)', 'Hard-Shell Box · Gauze, Masks, Thermal Sheet, Gloves', 'Complete Non-Medicine Household Emergency Box', 'Hygiene & Disaster Kits', 'supply', TRUE, 1190, 749, 749, 5, 'kit', '["45-Piece Hard-Shell Kit"]'::jsonb, 'Comprehensive 45-piece family emergency box engineered for floods, cyclones, and power cuts.', 'Curated household preparedness box containing bandages, N95 masks, nitrile gloves, thermal blankets, saline pods, sanitizer, and rescue shears — strictly non-medicine supplies.', 'Keep in an easily reachable hallway or emergency shelf.', 'Contains non-medicine first-aid and hygiene supplies only.', '{"fairmed":749,"generic":850,"city":1020,"chain":1190}'::jsonb),
  ('paracetamol', 'FM-RX-031', 'Paracetamol', 'पैरासिटामोल (डेमो संदर्भ)', '500mg Tablets, Strip of 15 (Demo Reference)', 'Acetaminophen 500mg', 'Pain, Fever & Allergy (Demo Ref)', 'medicine_demo', FALSE, 30, 18, 18, 50, 'tablet', '["500mg Tablets (Demo Ref)","650mg Tablets (Demo Ref)"]'::jsonb, 'Educational reference entry for common fever & pain reliever pricing transparency.', 'DEMO-ONLY MEDICINE REFERENCE: Demonstrates FAIR MED pre-disaster reference price locking (₹18 vs ₹30 MRP). Not available for purchase or dispensing in this educational prototype.', 'Reference guidance: Store below 30°C in a cool, dry place.', 'Educational demo only — not medical advice. Consult a qualified doctor or licensed pharmacy.', '{"fairmed":18,"generic":20,"city":26,"chain":30}'::jsonb),
  ('ibuprofen', 'FM-RX-032', 'Ibuprofen', 'इबुप्रोफेन (डेमो संदर्भ)', '400mg Tablets, Strip of 15 (Demo Reference)', 'Ibuprofen IP 400mg', 'Pain, Fever & Allergy (Demo Ref)', 'medicine_demo', FALSE, 38, 23, 23, 40, 'tablet', '["400mg Tablets (Demo Ref)"]'::jsonb, 'Educational reference entry for anti-inflammatory pain relief price comparison.', 'DEMO-ONLY MEDICINE REFERENCE: Illustrates transparent pricing benchmarks without surge markups. Medicine ordering and dispensing are disabled in this educational prototype.', 'Reference guidance: Store below 25°C away from humidity.', 'Educational demo only — always consult a healthcare professional before using NSAIDs.', '{"fairmed":23,"generic":26,"city":33,"chain":38}'::jsonb),
  ('cetirizine', 'FM-RX-033', 'Cetirizine', 'सेटिरिज़ीन (डेमो संदर्भ)', '10mg Tablets, Strip of 10 (Demo Reference)', 'Cetirizine Hydrochloride 10mg', 'Pain, Fever & Allergy (Demo Ref)', 'medicine_demo', FALSE, 34, 19, 19, 45, 'tablet', '["10mg Tablets (Demo Ref)"]'::jsonb, 'Educational reference entry for seasonal allergy antihistamine price comparison.', 'DEMO-ONLY MEDICINE REFERENCE: Demonstrates pre-disaster price records for everyday allergy reference entries. Not available for purchase on this prototype.', 'Reference guidance: Keep in original blister strip at room temperature.', 'Educational demo only — consult a licensed pharmacist or doctor.', '{"fairmed":19,"generic":22,"city":29,"chain":34}'::jsonb),
  ('salbutamol-inhaler', 'FM-RX-034', 'Salbutamol Inhaler', 'सैल्बुटामोल इनहेलर (डेमो संदर्भ)', '100mcg MDI, 200 Doses (Demo Reference)', 'Salbutamol Sulphate 100mcg', 'Pain, Fever & Allergy (Demo Ref)', 'medicine_demo', FALSE, 174, 112, 112, 20, 'inhaler', '["100mcg MDI (Demo Ref)"]'::jsonb, 'Educational reference entry for asthma rescue inhaler disaster price-lock tracking.', 'DEMO-ONLY MEDICINE REFERENCE: Prescription bronchodilators cannot be ordered or dispensed on this educational site; listed strictly to demonstrate disaster price-lock records.', 'Reference guidance: Pressurized canister, store below 30°C.', 'Educational demo only — prescription medication must be obtained via a licensed pharmacy.', '{"fairmed":112,"generic":122,"city":152,"chain":174}'::jsonb),
  ('dextromethorphan', 'FM-RX-035', 'Dextromethorphan Syrup', 'डेक्सट्रोमेथॉर्फन सिरप (डेमो संदर्भ)', 'Dry Cough Syrup, 100mL (Demo Reference)', 'Dextromethorphan HBr 10mg/5mL', 'Pain, Fever & Allergy (Demo Ref)', 'medicine_demo', FALSE, 115, 69, 69, 24, 'bottle', '["100mL Bottle (Demo Ref)"]'::jsonb, 'Educational reference entry for dry cough syrup price transparency.', 'DEMO-ONLY MEDICINE REFERENCE: Shown for educational price comparison and disaster surge protection research only. Not enabled for checkout.', 'Reference guidance: Store upright below 25°C.', 'Educational demo only — consult a doctor for persistent cough.', '{"fairmed":69,"generic":78,"city":98,"chain":115}'::jsonb),
  ('metformin', 'FM-RX-036', 'Metformin', 'मेटफॉर्मिन (डेमो संदर्भ)', '500mg SR Tablets, Strip of 15 (Demo Reference)', 'Metformin Hydrochloride SR 500mg', 'Chronic Care (Demo Ref)', 'medicine_demo', FALSE, 48, 27, 27, 35, 'tablet', '["500mg SR Tablets (Demo Ref)"]'::jsonb, 'Educational reference entry for chronic diabetes care price-lock benchmarking.', 'DEMO-ONLY MEDICINE REFERENCE: Demonstrates how chronic-care patients are shielded from price spikes during disasters. No prescription processing or sale.', 'Reference guidance: Store cool and dry below 30°C.', 'Educational demo only — obtain prescription refills only from a licensed pharmacy.', '{"fairmed":27,"generic":31,"city":41,"chain":48}'::jsonb),
  ('insulin', 'FM-RX-037', 'Human Insulin Cartridge', 'ह्यूमन इंसुलिन कार्ट्रिज (डेमो संदर्भ)', '100 IU/mL Cartridge, 3mL (Demo Reference)', 'Biphasic Isophane Human Insulin (30/70)', 'Chronic Care (Demo Ref)', 'medicine_demo', FALSE, 398, 259, 259, 14, 'bottle', '["3mL Cartridge (Demo Ref)"]'::jsonb, 'Educational reference entry highlighting cold-chain insulin price protection.', 'DEMO-ONLY MEDICINE REFERENCE: Highlights critical cold-chain medicine affordability during floods and heatwaves. Disabled for purchase in this educational prototype.', 'Reference guidance: Refrigerate unused cartridges at 2°C–8°C.', 'Educational demo only — requires valid doctor prescription and licensed cold-chain pharmacy.', '{"fairmed":259,"generic":285,"city":348,"chain":398}'::jsonb),
  ('amlodipine', 'FM-RX-038', 'Amlodipine', 'एम्लोडिपाइन (डेमो संदर्भ)', '5mg Tablets, Strip of 15 (Demo Reference)', 'Amlodipine Besylate 5mg', 'Chronic Care (Demo Ref)', 'medicine_demo', FALSE, 54, 31, 31, 30, 'tablet', '["5mg Tablets (Demo Ref)"]'::jsonb, 'Educational reference entry for hypertension medication price transparency.', 'DEMO-ONLY MEDICINE REFERENCE: Shows transparent pre-disaster pricing for essential blood pressure therapy. Not available for online checkout.', 'Reference guidance: Store below 30°C away from light.', 'Educational demo only — never alter blood pressure therapy without physician supervision.', '{"fairmed":31,"generic":35,"city":46,"chain":54}'::jsonb),
  ('losartan', 'FM-RX-039', 'Losartan', 'लोसार्टन (डेमो संदर्भ)', '50mg Tablets, Strip of 15 (Demo Reference)', 'Losartan Potassium 50mg', 'Chronic Care (Demo Ref)', 'medicine_demo', FALSE, 112, 64, 64, 26, 'tablet', '["50mg Tablets (Demo Ref)"]'::jsonb, 'Educational reference entry for ARB hypertension medication price comparison.', 'DEMO-ONLY MEDICINE REFERENCE: Listed strictly for SDG 3 healthcare affordability comparison and price-lock education.', 'Reference guidance: Keep dry below 25°C.', 'Educational demo only — requires licensed clinician prescription.', '{"fairmed":64,"generic":72,"city":94,"chain":112}'::jsonb),
  ('atorvastatin', 'FM-RX-040', 'Atorvastatin', 'एटोरवास्टेटिन (डेमो संदर्भ)', '10mg Tablets, Strip of 15 (Demo Reference)', 'Atorvastatin Calcium 10mg', 'Chronic Care (Demo Ref)', 'medicine_demo', FALSE, 118, 66, 66, 28, 'tablet', '["10mg Tablets (Demo Ref)"]'::jsonb, 'Educational reference entry for lipid-management statin price comparison.', 'DEMO-ONLY MEDICINE REFERENCE: Demonstrates long-term chronic care cost comparison across pharmacy channels. Not for sale.', 'Reference guidance: Store below 30°C in a dry cabinet.', 'Educational demo only — prescription medicine.', '{"fairmed":66,"generic":74,"city":98,"chain":118}'::jsonb),
  ('levothyroxine', 'FM-RX-041', 'Levothyroxine', 'लेवोथायरोक्सिन (डेमो संदर्भ)', '50mcg Tablets, Bottle of 100 (Demo Reference)', 'Levothyroxine Sodium 50mcg', 'Chronic Care (Demo Ref)', 'medicine_demo', FALSE, 148, 94, 94, 22, 'bottle', '["50mcg Bottle of 100 (Demo Ref)"]'::jsonb, 'Educational reference entry for thyroid hormone therapy price benchmarking.', 'DEMO-ONLY MEDICINE REFERENCE: Tracks pre-disaster price lock benchmarks for essential daily thyroid therapy. Disabled for checkout.', 'Reference guidance: Keep bottle tightly capped below 25°C.', 'Educational demo only — consult your endocrinologist or doctor.', '{"fairmed":94,"generic":104,"city":128,"chain":148}'::jsonb),
  ('ors', 'FM-RX-042', 'ORS (WHO Formula)', 'ओआरएस — डब्ल्यूएचओ फॉर्मूला (डेमो संदर्भ)', 'Oral Rehydration Salts, Pack of 5 (Demo Reference)', 'Sodium Chloride + Potassium Chloride + Glucose (WHO)', 'Digestive, Vitamins & Antibiotics (Demo Ref)', 'medicine_demo', FALSE, 110, 68, 68, 48, 'sachet', '["Pack of 5 Sachets (Demo Ref)"]'::jsonb, 'Educational reference entry for WHO hydration salts during heatwaves and floods.', 'DEMO-ONLY MEDICINE REFERENCE: Demonstrates pre-disaster price lock benchmarks for essential hydration packs. Not enabled for real sale.', 'Reference guidance: Store sealed sachets in a dry place.', 'Educational demo only — prepare real ORS strictly with clean drinking water.', '{"fairmed":68,"generic":74,"city":95,"chain":110}'::jsonb),
  ('pantoprazole', 'FM-RX-043', 'Pantoprazole', 'पैंटोप्राज़ोल (डेमो संदर्भ)', '40mg Tablets, Strip of 15 (Demo Reference)', 'Pantoprazole Sodium 40mg', 'Digestive, Vitamins & Antibiotics (Demo Ref)', 'medicine_demo', FALSE, 145, 82, 82, 25, 'tablet', '["40mg Tablets (Demo Ref)"]'::jsonb, 'Educational reference entry for gastric acid-reflux therapy pricing.', 'DEMO-ONLY MEDICINE REFERENCE: Listed for transparent price comparison across channels. Prescription processing is disabled.', 'Reference guidance: Store below 25°C in blister pack.', 'Educational demo only — prescription medicine.', '{"fairmed":82,"generic":92,"city":124,"chain":145}'::jsonb),
  ('omeprazole', 'FM-RX-044', 'Omeprazole', 'ओमेप्राज़ोल (डेमो संदर्भ)', '20mg Capsules, Strip of 15 (Demo Reference)', 'Omeprazole IP 20mg', 'Digestive, Vitamins & Antibiotics (Demo Ref)', 'medicine_demo', FALSE, 72, 41, 41, 30, 'capsule', '["20mg Capsules (Demo Ref)"]'::jsonb, 'Educational reference entry for acid-reducing capsule price comparison.', 'DEMO-ONLY MEDICINE REFERENCE: Shows FAIR MED reference pricing vs standard retail benchmarks. Not available for purchase.', 'Reference guidance: Keep tightly closed below 25°C.', 'Educational demo only — consult a doctor for persistent digestive symptoms.', '{"fairmed":41,"generic":46,"city":60,"chain":72}'::jsonb),
  ('antacid', 'FM-RX-045', 'Mint Gel Antacid Suspension', 'मिंट जेल एंटासिड सस्पेंशन (डेमो संदर्भ)', '200mL Bottle (Demo Reference)', 'Aluminium + Magnesium Hydroxide + Simethicone', 'Digestive, Vitamins & Antibiotics (Demo Ref)', 'medicine_demo', FALSE, 136, 79, 79, 20, 'bottle', '["200mL Bottle (Demo Ref)"]'::jsonb, 'Educational reference entry for antacid suspension price transparency.', 'DEMO-ONLY MEDICINE REFERENCE: Demonstrates everyday digestive care reference pricing without disaster markups. Not for sale.', 'Reference guidance: Keep tightly closed below 30°C.', 'Educational demo only — consult a pharmacist for drug interactions.', '{"fairmed":79,"generic":88,"city":116,"chain":136}'::jsonb),
  ('vitamin-c', 'FM-RX-046', 'Vitamin C Chewable', 'विटामिन सी च्यूएबल (डेमो संदर्भ)', '500mg Tablets, Strip of 15 (Demo Reference)', 'Ascorbic Acid + Sodium Ascorbate 500mg', 'Digestive, Vitamins & Antibiotics (Demo Ref)', 'medicine_demo', FALSE, 42, 25, 25, 40, 'tablet', '["500mg Chewable (Demo Ref)"]'::jsonb, 'Educational reference entry for Vitamin C supplement price benchmarking.', 'DEMO-ONLY MEDICINE REFERENCE: Shows transparent nutrition supplement reference pricing. Disabled for prototype checkout.', 'Reference guidance: Keep away from heat and direct light.', 'Educational demo only.', '{"fairmed":25,"generic":28,"city":36,"chain":42}'::jsonb),
  ('calcium-supplements', 'FM-RX-047', 'Calcium + Vitamin D3', 'कैल्शियम + विटामिन D3 (डेमो संदर्भ)', '500mg + D3, Strip of 15 (Demo Reference)', 'Elemental Calcium 500mg + Cholecalciferol 250 IU', 'Digestive, Vitamins & Antibiotics (Demo Ref)', 'medicine_demo', FALSE, 128, 74, 74, 28, 'tablet', '["500mg + D3 Tablets (Demo Ref)"]'::jsonb, 'Educational reference entry for bone-health calcium supplement pricing.', 'DEMO-ONLY MEDICINE REFERENCE: Included for educational pricing transparency across retail channels. Not available for purchase.', 'Reference guidance: Store cool and dry below 30°C.', 'Educational demo only.', '{"fairmed":74,"generic":82,"city":108,"chain":128}'::jsonb),
  ('iron-supplements', 'FM-RX-048', 'Iron + Folic Acid', 'आयरन + फोलिक एसिड (डेमो संदर्भ)', 'Ferrous Ascorbate, Strip of 15 (Demo Reference)', 'Ferrous Ascorbate 100mg + Folic Acid 1.5mg', 'Digestive, Vitamins & Antibiotics (Demo Ref)', 'medicine_demo', FALSE, 156, 89, 89, 26, 'tablet', '["Strip of 15 Tablets (Demo Ref)"]'::jsonb, 'Educational reference entry for iron and folic acid supplement pricing.', 'DEMO-ONLY MEDICINE REFERENCE: Demonstrates transparent pricing for essential maternal and nutritional supplements. Not enabled for checkout.', 'Reference guidance: Store below 25°C away from children.', 'Educational demo only — confirm dosage with a physician.', '{"fairmed":89,"generic":98,"city":132,"chain":156}'::jsonb),
  ('amoxicillin', 'FM-RX-049', 'Amoxicillin', 'एमोक्सिसिलिन (डेमो संदर्भ)', '500mg Capsules, Strip of 10 (Demo Reference)', 'Amoxicillin Trihydrate 500mg', 'Digestive, Vitamins & Antibiotics (Demo Ref)', 'medicine_demo', FALSE, 98, 58, 58, 30, 'capsule', '["500mg Capsules (Demo Ref)"]'::jsonb, 'Educational reference entry for prescription antibiotic price comparison.', 'DEMO-ONLY MEDICINE REFERENCE: Prescription antibiotics are strictly non-orderable in this educational prototype; listed only to illustrate pre-disaster price records.', 'Reference guidance: Store below 25°C in dry conditions.', 'Educational demo only — antibiotics require a valid doctor prescription.', '{"fairmed":58,"generic":64,"city":84,"chain":98}'::jsonb),
  ('azithromycin', 'FM-RX-050', 'Azithromycin', 'एज़िथ्रोमाइसिन (डेमो संदर्भ)', '500mg Tablets, Strip of 5 (Demo Reference)', 'Azithromycin Dihydrate 500mg', 'Digestive, Vitamins & Antibiotics (Demo Ref)', 'medicine_demo', FALSE, 132, 76, 76, 24, 'tablet', '["500mg Tablets (Demo Ref)"]'::jsonb, 'Educational reference entry for macrolide antibiotic price benchmarking.', 'DEMO-ONLY MEDICINE REFERENCE: Listed strictly for SDG 3 healthcare pricing transparency research. No medicine sale or prescription processing.', 'Reference guidance: Keep away from direct sunlight below 30°C.', 'Educational demo only — never self-medicate antibiotics.', '{"fairmed":76,"generic":84,"city":112,"chain":132}'::jsonb)
ON CONFLICT (id) DO UPDATE SET
  sku = EXCLUDED.sku,
  name = EXCLUDED.name,
  name_hi = EXCLUDED.name_hi,
  strength_pack = EXCLUDED.strength_pack,
  generic = EXCLUDED.generic,
  category = EXCLUDED.category,
  item_type = EXCLUDED.item_type,
  is_orderable = EXCLUDED.is_orderable,
  demo_mrp = EXCLUDED.demo_mrp,
  pre_disaster_price = EXCLUDED.pre_disaster_price,
  demo_price = EXCLUDED.demo_price,
  icon = EXCLUDED.icon,
  forms = EXCLUDED.forms,
  short_use = EXCLUDED.short_use,
  full_use = EXCLUDED.full_use,
  storage = EXCLUDED.storage,
  safety = EXCLUDED.safety,
  providers = EXCLUDED.providers,
  updated_at = NOW();

-- ----------------------------------------------------------------------------
-- 8. NEXT STEP: PROMOTE YOUR ADMIN ACCOUNT
-- ----------------------------------------------------------------------------
-- After signing up or logging in once via Supabase Auth (Email/Password or Google),
-- run the following query in Supabase SQL Editor (replace with your email):
--
-- INSERT INTO public.admin_users (user_id, email)
-- SELECT id, email FROM auth.users WHERE email = 'YOUR_ADMIN_EMAIL@example.com'
-- ON CONFLICT (user_id) DO NOTHING;
