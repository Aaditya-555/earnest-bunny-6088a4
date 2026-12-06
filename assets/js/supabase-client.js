/**
 * FAIR MED — Supabase Client & Secure Data Layer
 *
 * Uses ONLY the public Supabase URL and Publishable Key.
 * All writes to products, disaster_settings, and order status updates are
 * enforced by Supabase Row Level Security (RLS) for verified admin_users only.
 * Demo order creation uses the atomic SECURITY DEFINER RPC `create_demo_order`
 * so prices, orderability, stock, and idempotency are validated server-side.
 */
(function (globalScope) {
  'use strict';

  let supabaseClient = null;

  function getClient() {
    if (supabaseClient) return supabaseClient;
    const cfg = globalScope.FAIRMED_CONFIG;
    if (!cfg || !cfg.SUPABASE_URL || !cfg.SUPABASE_PUBLISHABLE_KEY) {
      throw new Error('FAIRMED_CONFIG is missing Supabase credentials.');
    }
    if (!globalScope.supabase || typeof globalScope.supabase.createClient !== 'function') {
      throw new Error('Supabase JS SDK failed to load. Check internet connection or CDN.');
    }
    supabaseClient = globalScope.supabase.createClient(
      cfg.SUPABASE_URL,
      cfg.SUPABASE_PUBLISHABLE_KEY,
      {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true
        }
      }
    );
    return supabaseClient;
  }

  /* =====================================================================
     AUTH HELPERS
     ===================================================================== */
  async function getSession() {
    const client = getClient();
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    return data.session || null;
  }

  async function signInWithGoogle(redirectPath) {
    const client = getClient();
    const redirectTo = window.location.origin + (redirectPath || window.location.pathname);
    const { data, error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo }
    });
    if (error) throw error;
    return data;
  }

  async function signInWithEmail(email, password) {
    const client = getClient();
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return data;
  }

  async function signOut() {
    const client = getClient();
    const { error } = await client.auth.signOut();
    if (error) throw error;
  }

  function onAuthStateChange(callback) {
    const client = getClient();
    return client.auth.onAuthStateChange((_event, session) => callback(session));
  }

  async function checkIsAdmin() {
    const client = getClient();
    const { data, error } = await client.rpc('is_admin');
    if (error) throw error;
    return Boolean(data);
  }

  /* =====================================================================
     PUBLIC READ OPERATIONS (RLS: public SELECT allowed on safe tables)
     ===================================================================== */
  async function fetchProducts() {
    const client = getClient();
    const { data, error } = await client
      .from('products')
      .select('*')
      .order('sku', { ascending: true });
    if (error) throw error;
    return data || [];
  }

  async function fetchDisasterSettings() {
    const client = getClient();
    const { data, error } = await client
      .from('disaster_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  }

  /* =====================================================================
     CUSTOMER DEMO ORDER OPERATIONS
     ===================================================================== */
  async function createDemoOrder(payload) {
    const client = getClient();
    const { data, error } = await client.rpc('create_demo_order', {
      p_customer_name: payload.customerName,
      p_customer_phone: payload.customerPhone,
      p_customer_email: payload.customerEmail || null,
      p_delivery_address: payload.deliveryAddress,
      p_city: payload.city,
      p_pincode: payload.pincode,
      p_promo_code: payload.promoCode || null,
      p_idempotency_key: payload.idempotencyKey,
      p_items: payload.items
    });
    if (error) throw error;
    return data;
  }

  async function fetchMyOrders() {
    const client = getClient();
    const { data, error } = await client
      .from('orders')
      .select('*, order_items(*)')
      .order('created_at', { ascending: false })
      .limit(30);
    if (error) throw error;
    return data || [];
  }

  async function lookupGuestOrder(orderCode, phone) {
    const client = getClient();
    const { data, error } = await client.rpc('lookup_demo_order', {
      p_order_code: orderCode.trim().toUpperCase(),
      p_customer_phone: phone.trim()
    });
    if (error) throw error;
    return data || null;
  }

  /* =====================================================================
     ADMIN OPERATIONS (Strictly enforced by Supabase RLS)
     ===================================================================== */
  async function adminFetchAllOrders() {
    const client = getClient();
    const { data, error } = await client
      .from('orders')
      .select('*, order_items(*)')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) throw error;
    return data || [];
  }

  async function adminUpdateProduct(productId, updates) {
    const client = getClient();
    const { data, error } = await client
      .from('products')
      .update({
        stock_qty: updates.stock_qty,
        demo_price: updates.demo_price,
        pre_disaster_price: updates.pre_disaster_price,
        updated_at: new Date().toISOString()
      })
      .eq('id', productId)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  async function adminUpdateDisasterSettings(updates) {
    const client = getClient();
    const { data, error } = await client
      .from('disaster_settings')
      .update({
        is_active: updates.is_active,
        event_name: updates.event_name || null,
        affected_location: updates.affected_location || null,
        verification_source: updates.verification_source || null,
        verified_at: updates.verified_at || null,
        low_stock_threshold: updates.low_stock_threshold,
        updated_at: new Date().toISOString()
      })
      .eq('id', 1)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  async function adminUpdateOrderStatus(orderId, newStatus) {
    const client = getClient();
    const { data, error } = await client
      .from('orders')
      .update({
        status: newStatus,
        updated_at: new Date().toISOString()
      })
      .eq('id', orderId)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  globalScope.FAIRMED_DB = {
    getClient,
    getSession,
    signInWithGoogle,
    signInWithEmail,
    signOut,
    onAuthStateChange,
    checkIsAdmin,
    fetchProducts,
    fetchDisasterSettings,
    createDemoOrder,
    fetchMyOrders,
    lookupGuestOrder,
    adminFetchAllOrders,
    adminUpdateProduct,
    adminUpdateDisasterSettings,
    adminUpdateOrderStatus
  };
})(typeof window !== 'undefined' ? window : globalThis);
