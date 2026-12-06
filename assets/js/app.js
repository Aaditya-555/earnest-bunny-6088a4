/**
 * FAIR MED — Main Storefront Application Controller
 *
 * - Loads the exact 50-item catalogue and Disaster Mode settings from Supabase.
 * - Falls back gracefully (with honest warning banner) if Supabase schema is not yet initialized.
 * - Strictly enforces Demo-Only rules: only `item_type === 'supply' && is_orderable === true`
 *   items can be added to the interactive demo cart or submitted via `create_demo_order` RPC.
 * - Prevents duplicate submissions using an in-flight lock + UUID idempotency key.
 * - Sends admin email notifications via Netlify Function (`/.netlify/functions/send-order-email`)
 *   and displays honest success/failure status.
 */
(function () {
  'use strict';

  const { PROVIDERS, CATEGORIES, CATALOG_PRODUCTS, normalizeProductRow } = window.FAIRMED_CATALOG;
  const I18N = window.FAIRMED_I18N;
  const DB = window.FAIRMED_DB;
  const CFG = window.FAIRMED_CONFIG;

  const CART_STORAGE_KEY = 'fairmed_demo_cart_v3';

  const state = {
    products: CATALOG_PRODUCTS.map(normalizeProductRow),
    dbConnected: false,
    dbError: null,
    disasterSettings: {
      is_active: false,
      event_name: null,
      affected_location: null,
      verification_source: null,
      verified_at: null,
      low_stock_threshold: CFG.DEFAULT_LOW_STOCK_THRESHOLD
    },
    session: null,
    cart: [], // { id, qty, form }
    searchQuery: '',
    activeCategory: 'All',
    typeFilter: 'all',
    sortBy: 'featured',
    selectedCompareId: 'sterile-gauze-roll',
    modalMedId: null,
    modalSelectedForm: '',
    promoCode: null,
    isSubmittingOrder: false,
    pendingIdempotencyKey: null,
    toastTimer: null
  };

  /* =====================================================================
     UTILITIES
     ===================================================================== */
  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatINR(amount, decimals = 0) {
    const num = Number(amount) || 0;
    return '₹' + num.toLocaleString('en-IN', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
  }

  function getDiscountPct(p) {
    return p.demo_mrp > 0 ? Math.round(((p.demo_mrp - p.demo_price) / p.demo_mrp) * 100) : 0;
  }

  function getProductById(id) {
    return state.products.find(p => p.id === id) || null;
  }

  function getDisplayName(p) {
    return I18N.getLang() === 'hi' && p.name_hi ? p.name_hi : p.name;
  }

  function getCartItem(id) {
    return state.cart.find(c => c.id === id) || null;
  }

  function generateIdempotencyKey() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return 'fm-' + window.crypto.randomUUID();
    }
    return 'fm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
  }

  function showToast(msg) {
    const toast = document.getElementById('fm-toast');
    const text = document.getElementById('fm-toast-text');
    if (!toast || !text) return;
    text.textContent = msg;
    toast.classList.remove('toast-exit');
    toast.classList.add('toast-enter');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      toast.classList.remove('toast-enter');
      toast.classList.add('toast-exit');
    }, 2800);
  }

  function saveCart() {
    try { localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(state.cart)); } catch (_) {}
  }

  function loadCart() {
    try {
      const raw = localStorage.getItem(CART_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        state.cart = parsed.filter(item => {
          const p = getProductById(item && item.id);
          return p && p.is_orderable && p.item_type === 'supply' && Number.isInteger(item.qty) && item.qty > 0;
        });
      }
    } catch (_) {}
  }

  /* =====================================================================
     SUPABASE DATA LOADING (SINGLE SOURCE OF TRUTH)
     ===================================================================== */
  async function loadLiveDatabaseState() {
    const loadingEl = document.getElementById('catalog-loading');
    const dbBanner = document.getElementById('db-status-banner');
    const dbMsg = document.getElementById('db-status-message');
    const heroBadge = document.getElementById('hero-db-badge');

    if (loadingEl) loadingEl.classList.remove('hidden');

    try {
      const [dbProducts, dbDisaster] = await Promise.all([
        DB.fetchProducts(),
        DB.fetchDisasterSettings()
      ]);

      if (Array.isArray(dbProducts) && dbProducts.length > 0) {
        state.products = dbProducts.map(normalizeProductRow);
        state.dbConnected = true;
        state.dbError = null;
        if (dbBanner) dbBanner.classList.add('hidden');
        if (heroBadge) heroBadge.textContent = `Supabase Live (${state.products.length} Items)`;
      } else {
        state.dbConnected = false;
        state.dbError = 'Supabase connected, but `products` table is empty. Run `supabase/schema.sql` in your Supabase SQL Editor to seed all 50 items.';
        if (dbMsg) dbMsg.textContent = state.dbError;
        if (dbBanner) dbBanner.classList.remove('hidden');
        if (heroBadge) heroBadge.textContent = 'Run schema.sql to Seed DB';
      }

      if (dbDisaster) {
        state.disasterSettings = dbDisaster;
      }
    } catch (err) {
      state.dbConnected = false;
      state.dbError = `Supabase live sync unavailable (${err.message || 'Check schema.sql / network'}). Showing read-only 50-item reference catalogue.`;
      if (dbMsg) dbMsg.textContent = state.dbError;
      if (dbBanner) dbBanner.classList.remove('hidden');
      if (heroBadge) heroBadge.textContent = 'Reference Preview Mode';
    } finally {
      if (loadingEl) loadingEl.classList.add('hidden');
      sanitizeCartAgainstLiveStock();
      updateDynamicCounts();
      renderDisasterModeUI();
      renderCategoryPills();
      renderMedicineGrid();
      initComparatorOptions();
      renderComparePanel(state.selectedCompareId, false);
      syncAllCartViews(false);
    }
  }

  function sanitizeCartAgainstLiveStock() {
    state.cart = state.cart
      .map(entry => {
        const p = getProductById(entry.id);
        if (!p || !p.is_orderable || p.item_type !== 'supply' || p.stock_qty <= 0) return null;
        return { ...entry, qty: Math.min(entry.qty, p.stock_qty) };
      })
      .filter(Boolean);
    saveCart();
  }

  function updateDynamicCounts() {
    const total = state.products.length;
    const heroTotal = document.getElementById('hero-catalog-total');
    if (heroTotal) {
      heroTotal.setAttribute('data-target', String(total));
      heroTotal.textContent = String(total);
    }
    const catTotal = document.getElementById('catalog-total-count');
    if (catTotal) catTotal.textContent = String(total);

    const maxSavePct = state.products.reduce((max, p) => Math.max(max, getDiscountPct(p)), 0);
    const maxSaveEl = document.getElementById('hero-max-savings');
    if (maxSaveEl) {
      maxSaveEl.setAttribute('data-target', String(maxSavePct));
      maxSaveEl.textContent = `${maxSavePct}%`;
    }
  }

  /* =====================================================================
     ADMIN-CONTROLLED DISASTER MODE DISPLAY (READ-ONLY FOR CUSTOMERS)
     ===================================================================== */
  function renderDisasterModeUI() {
    const ds = state.disasterSettings || {};
    const active = Boolean(ds.is_active);
    const formattedTime = ds.verified_at
      ? new Date(ds.verified_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
      : 'Not recorded';

    /* Top Global Banner */
    const banner = document.getElementById('global-disaster-banner');
    if (banner) {
      banner.classList.toggle('hidden', !active);
      if (active) {
        document.getElementById('global-disaster-event').textContent = ds.event_name || 'Admin-Activated Event';
        document.getElementById('global-disaster-location').textContent = ds.affected_location ? `(${ds.affected_location})` : '';
        document.getElementById('global-disaster-source').textContent = ds.verification_source || 'Unverified Prototype Entry';
        document.getElementById('global-disaster-time').textContent = formattedTime;
      }
    }

    /* Spotlight Card */
    const spotPill = document.getElementById('spotlight-disaster-pill');
    const spotSummary = document.getElementById('spotlight-disaster-summary');
    const spotMeta = document.getElementById('spotlight-disaster-meta');
    if (spotPill && spotSummary && spotMeta) {
      if (active) {
        spotPill.textContent = 'ACTIVE';
        spotPill.className = 'px-2.5 py-1 rounded-full bg-fm-emerald text-fm-black text-[11px] font-extrabold';
        spotSummary.textContent = I18N.t('disaster_status_active');
        spotMeta.classList.remove('hidden');
        document.getElementById('spot-meta-event').textContent = ds.event_name || '—';
        document.getElementById('spot-meta-location').textContent = ds.affected_location || '—';
        document.getElementById('spot-meta-source').textContent = ds.verification_source || 'Not provided (Demo)';
        document.getElementById('spot-meta-time').textContent = formattedTime;
      } else {
        spotPill.textContent = 'INACTIVE';
        spotPill.className = 'px-2.5 py-1 rounded-full bg-white/15 text-white text-[11px] font-extrabold';
        spotSummary.textContent = I18N.t('disaster_status_inactive');
        spotMeta.classList.add('hidden');
      }
    }

    /* Checkout Read-Only Card */
    const chkCard = document.getElementById('checkout-disaster-card');
    const chkPill = document.getElementById('checkout-disaster-pill');
    const chkDesc = document.getElementById('checkout-disaster-desc');
    const chkIcon = document.getElementById('checkout-disaster-icon');
    if (chkCard && chkPill && chkDesc && chkIcon) {
      if (active) {
        chkCard.classList.add('border-fm-emerald', 'bg-fm-emeraldSoft/65', 'shadow-emerald-glow');
        chkCard.classList.remove('border-fm-border', 'bg-fm-surface/70');
        chkPill.textContent = 'ACTIVE (ADMIN VERIFIED)';
        chkPill.className = 'px-2.5 py-0.5 rounded-full bg-fm-emerald text-white text-[10px] font-extrabold uppercase tracking-wider';
        chkIcon.className = 'w-11 h-11 rounded-2xl bg-fm-emerald text-white flex items-center justify-center flex-shrink-0';
        chkDesc.innerHTML = `<strong>${escapeHtml(ds.event_name || 'Disaster Event')}</strong> (${escapeHtml(ds.affected_location || 'Specified Area')}) — Source: ${escapeHtml(ds.verification_source || 'Admin Log')} · Verified: ${escapeHtml(formattedTime)}. Demo delivery fee is automatically waived (₹0).`;
      } else {
        chkCard.classList.remove('border-fm-emerald', 'bg-fm-emeraldSoft/65', 'shadow-emerald-glow');
        chkCard.classList.add('border-fm-border', 'bg-fm-surface/70');
        chkPill.textContent = 'INACTIVE';
        chkPill.className = 'px-2.5 py-0.5 rounded-full bg-fm-surface border border-fm-border text-fm-muted text-[10px] font-extrabold uppercase tracking-wider';
        chkIcon.className = 'w-11 h-11 rounded-2xl bg-fm-emeraldSoft text-fm-emerald flex items-center justify-center flex-shrink-0';
        chkDesc.textContent = 'Disaster Mode can only be activated by an authenticated FAIR MED administrator with verified event details. When active, demo delivery fee is automatically set to ₹0 and pre-disaster prices are enforced.';
      }
    }
  }

  /* =====================================================================
     GOOGLE AUTH (OPTIONAL) + GUEST BROWSING + ORDER HISTORY
     ===================================================================== */
  function updateAuthUI() {
    const navBtn = document.getElementById('auth-nav-btn');
    const navDot = document.getElementById('auth-nav-dot');
    const navLabel = document.getElementById('auth-nav-label');
    const mobileBtn = document.getElementById('mobile-auth-btn');
    const histSub = document.getElementById('history-auth-sub');
    const histBtn = document.getElementById('history-auth-btn');

    if (state.session && state.session.user) {
      const email = state.session.user.email || 'Signed In';
      const shortName = email.split('@')[0];
      if (navDot) navDot.className = 'w-2 h-2 rounded-full bg-fm-emerald';
      if (navLabel) navLabel.textContent = `${shortName} · Sign Out`;
      if (mobileBtn) mobileBtn.textContent = `Signed in as ${email} (Tap to Sign Out)`;
      if (histSub) histSub.textContent = `Signed in as ${email}`;
      if (histBtn) histBtn.textContent = I18N.t('auth_signout');
      loadCustomerOrderHistory();
    } else {
      if (navDot) navDot.className = 'w-2 h-2 rounded-full bg-fm-subtle';
      if (navLabel) navLabel.textContent = I18N.t('auth_signin');
      if (mobileBtn) mobileBtn.textContent = 'Google Sign In (Optional)';
      if (histSub) histSub.textContent = 'Sign in with Google to view orders tied to your account.';
      if (histBtn) histBtn.textContent = I18N.t('auth_signin');
      const histBox = document.getElementById('customer-order-history');
      if (histBox) {
        histBox.innerHTML = `<div class="py-10 text-center text-xs text-fm-muted">You are currently browsing in Guest Mode. Sign in with Google to see your personal demo order history.</div>`;
      }
    }
    if (navBtn) navBtn.disabled = false;
  }

  async function handleAuthClick() {
    try {
      if (state.session) {
        await DB.signOut();
        state.session = null;
        updateAuthUI();
        showToast('Signed out — continuing in Guest Mode');
      } else {
        showToast('Redirecting to Google Sign-In...');
        await DB.signInWithGoogle('/index.html');
      }
    } catch (err) {
      showToast(`Auth error: ${err.message || 'Check Supabase Google OAuth setup'}`);
    }
  }

  function renderOrderStatusSteps(status) {
    const steps = ['Confirmed', 'Processing', 'Dispatched', 'Delivered'];
    const currentIdx = Math.max(0, steps.indexOf(status));
    return `
      <div class="grid grid-cols-4 gap-1.5 mt-3">
        ${steps.map((step, idx) => {
          const done = idx <= currentIdx;
          return `
            <div class="text-center">
              <div class="h-1.5 rounded-full ${done ? 'bg-fm-emerald' : 'bg-fm-border'}"></div>
              <span class="block mt-1 text-[10px] font-bold ${done ? 'text-fm-emeraldDark' : 'text-fm-subtle'}">${step}</span>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  async function loadCustomerOrderHistory() {
    const container = document.getElementById('customer-order-history');
    if (!container || !state.session) return;
    container.innerHTML = `<div class="py-8 text-center text-xs text-fm-muted">Loading your saved demo orders...</div>`;
    try {
      const orders = await DB.fetchMyOrders();
      if (!orders.length) {
        container.innerHTML = `<div class="py-10 text-center text-xs text-fm-muted">No demo orders placed under your account yet. Add a permitted supply to place your first demo order.</div>`;
        return;
      }
      container.innerHTML = `<div class="space-y-3 max-h-96 overflow-y-auto pr-1">${orders.map(o => `
        <div class="p-4 rounded-2xl bg-fm-surface border border-fm-border">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span class="font-display font-extrabold text-sm text-fm-black">${escapeHtml(o.order_code)}</span>
              <span class="ml-2 text-[11px] text-fm-muted">${new Date(o.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</span>
            </div>
            <span class="px-2.5 py-0.5 rounded-full bg-fm-emeraldSoft border border-fm-emeraldBorder text-[11px] font-extrabold text-fm-emeraldDark">${escapeHtml(o.status)}</span>
          </div>
          <div class="mt-2 text-xs text-fm-muted">
            ${(o.order_items || []).map(i => `${escapeHtml(i.product_name)} × ${i.quantity}`).join(' · ')}
          </div>
          <div class="mt-2 flex items-center justify-between text-xs font-bold text-fm-black">
            <span>${escapeHtml(o.city)} — ${escapeHtml(o.pincode)}</span>
            <span>Demo Total: ${formatINR(o.grand_total, 2)}</span>
          </div>
          ${renderOrderStatusSteps(o.status)}
        </div>
      `).join('')}</div>`;
    } catch (err) {
      container.innerHTML = `<div class="p-4 rounded-2xl bg-fm-dangerSoft text-fm-danger text-xs font-semibold">Unable to load order history: ${escapeHtml(err.message)}</div>`;
    }
  }

  async function initAuth() {
    document.getElementById('auth-nav-btn').addEventListener('click', handleAuthClick);
    document.getElementById('mobile-auth-btn').addEventListener('click', handleAuthClick);
    document.getElementById('history-auth-btn').addEventListener('click', handleAuthClick);

    try {
      state.session = await DB.getSession();
      updateAuthUI();
      DB.onAuthStateChange((session) => {
        state.session = session;
        updateAuthUI();
      });
    } catch (_) {
      updateAuthUI();
    }
  }

  /* =====================================================================
     BILLING ENGINE (PERMITTED NON-MEDICINE SUPPLIES ONLY)
     ===================================================================== */
  function calculateBilling() {
    let totalMrp = 0;
    let fairMedTotal = 0;
    let totalQty = 0;

    const items = state.cart.map(entry => {
      const p = getProductById(entry.id);
      if (!p || !p.is_orderable || p.item_type !== 'supply') return null;
      const lineMrp = p.demo_mrp * entry.qty;
      const lineAmt = p.demo_price * entry.qty;
      totalMrp += lineMrp;
      fairMedTotal += lineAmt;
      totalQty += entry.qty;
      return {
        product: p,
        qty: entry.qty,
        form: entry.form || p.forms[0],
        lineMrp,
        lineAmt
      };
    }).filter(Boolean);

    const fairMedSavings = Math.max(0, totalMrp - fairMedTotal);
    let promoDiscount = 0;
    if (fairMedTotal > 0 && state.promoCode === 'FAIR10') {
      promoDiscount = Math.round(fairMedTotal * 0.10 * 100) / 100;
    } else if (fairMedTotal > 0 && state.promoCode === 'RELIEF') {
      promoDiscount = Math.min(50, fairMedTotal);
    }

    const subtotalAfterDiscounts = Math.max(0, fairMedTotal - promoDiscount);
    const gst = Math.round(subtotalAfterDiscounts * 0.05 * 100) / 100;

    const disasterActive = Boolean(state.disasterSettings && state.disasterSettings.is_active);
    let deliveryFee = 0;
    let deliveryReason = '₹0.00';
    if (totalQty > 0) {
      if (disasterActive) {
        deliveryFee = 0;
        deliveryReason = 'FREE (Admin Disaster Mode)';
      } else if (fairMedTotal >= 299) {
        deliveryFee = 0;
        deliveryReason = 'FREE (Demo Subtotal ≥ ₹299)';
      } else {
        deliveryFee = 29;
        deliveryReason = '₹29.00';
      }
    }

    const grandTotal = Math.round((subtotalAfterDiscounts + gst + deliveryFee) * 100) / 100;
    const totalSavings = Math.round((fairMedSavings + promoDiscount) * 100) / 100;

    return {
      items,
      totalQty,
      totalMrp,
      fairMedTotal,
      fairMedSavings,
      promoDiscount,
      subtotalAfterDiscounts,
      gst,
      deliveryFee,
      deliveryReason,
      grandTotal,
      totalSavings,
      disasterActive
    };
  }

  /* =====================================================================
     CART MUTATIONS (STRICTLY BLOCKS MEDICINE DEMO-ONLY ITEMS)
     ===================================================================== */
  function addToCart(productId, selectedForm) {
    const p = getProductById(productId);
    if (!p) return;
    if (!p.is_orderable || p.item_type === 'medicine_demo') {
      showToast('Demo-Only medicine reference — ordering is disabled in this educational prototype.');
      return;
    }
    if (p.stock_qty <= 0) {
      showToast(`${p.name} is currently out of demo stock.`);
      return;
    }
    const existing = getCartItem(productId);
    if (existing) {
      if (existing.qty >= p.stock_qty) {
        showToast(`Maximum available demo stock (${p.stock_qty}) reached for ${p.name}.`);
        return;
      }
      existing.qty += 1;
      if (selectedForm) existing.form = selectedForm;
    } else {
      state.cart.push({ id: productId, qty: 1, form: selectedForm || p.forms[0] });
    }
    state.pendingIdempotencyKey = null;
    saveCart();
    syncAllCartViews(true);
    showToast(`Added ${getDisplayName(p)} to demo cart (${formatINR(p.demo_price)})`);
  }

  function updateCartQty(productId, delta) {
    const idx = state.cart.findIndex(c => c.id === productId);
    if (idx === -1) {
      if (delta > 0) addToCart(productId);
      return;
    }
    const p = getProductById(productId);
    if (!p) return;
    const nextQty = state.cart[idx].qty + delta;
    if (nextQty > p.stock_qty) {
      showToast(`Only ${p.stock_qty} units in demo stock for ${p.name}.`);
      return;
    }
    if (nextQty <= 0) {
      state.cart.splice(idx, 1);
      showToast(`Removed ${getDisplayName(p)} from demo cart`);
    } else {
      state.cart[idx].qty = nextQty;
    }
    state.pendingIdempotencyKey = null;
    saveCart();
    syncAllCartViews(true);
  }

  function removeFromCart(productId) {
    const p = getProductById(productId);
    state.cart = state.cart.filter(c => c.id !== productId);
    state.pendingIdempotencyKey = null;
    saveCart();
    syncAllCartViews(false);
    if (p) showToast(`Removed ${getDisplayName(p)} from demo cart`);
  }

  function clearCart() {
    state.cart = [];
    state.promoCode = null;
    state.pendingIdempotencyKey = null;
    const promoInput = document.getElementById('promo-input');
    if (promoInput) promoInput.value = '';
    saveCart();
    syncAllCartViews(false);
    showToast('Demo cart cleared');
  }

  function syncAllCartViews(bumpBadge) {
    const bill = calculateBilling();
    const badge = document.getElementById('header-cart-count');
    const totalEl = document.getElementById('header-cart-total');
    if (badge) badge.textContent = String(bill.totalQty);
    if (totalEl) totalEl.textContent = formatINR(bill.fairMedTotal);
    if (bumpBadge && badge) {
      badge.classList.remove('badge-bump');
      void badge.offsetWidth;
      badge.classList.add('badge-bump');
    }

    const mobileBar = document.getElementById('mobile-cart-bar');
    if (mobileBar) {
      if (bill.totalQty > 0) {
        mobileBar.classList.remove('hidden');
        document.getElementById('mobile-bar-items').textContent = `${bill.totalQty} ${bill.totalQty === 1 ? 'Item' : 'Items'}`;
        document.getElementById('mobile-bar-total').textContent = formatINR(bill.grandTotal, 2);
      } else {
        mobileBar.classList.add('hidden');
      }
    }

    updateCatalogCardSteppers();
    renderCartDrawer(bill);
    renderBillingSection(bill);
    if (state.modalMedId) renderModalCartAction(state.modalMedId);
    updateCompareButtonState();
  }

  /* =====================================================================
     CATALOGUE RENDERING (ALL 50 ITEMS, IMAGES, FILTERS, SORT)
     ===================================================================== */
  function renderCategoryPills() {
    const container = document.getElementById('category-pills');
    if (!container) return;
    container.innerHTML = CATEGORIES.map(cat => {
      const count = cat === 'All'
        ? state.products.length
        : state.products.filter(p => p.category === cat).length;
      const active = state.activeCategory === cat;
      return `
        <button
          type="button"
          role="tab"
          aria-selected="${active}"
          data-category="${escapeHtml(cat)}"
          class="px-4 py-2 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap transition-all flex items-center gap-1.5 flex-shrink-0 ${
            active
              ? 'bg-fm-black text-white shadow-sm'
              : 'bg-fm-surface text-fm-ink hover:bg-fm-emeraldSoft hover:text-fm-emeraldDark border border-fm-border/70'
          }"
        >
          <span>${escapeHtml(cat)}</span>
          <span class="text-[11px] px-1.5 rounded-full ${active ? 'bg-fm-emerald text-fm-black font-bold' : 'bg-white text-fm-muted'}">${count}</span>
        </button>
      `;
    }).join('');

    container.querySelectorAll('[data-category]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.activeCategory = btn.getAttribute('data-category');
        renderCategoryPills();
        renderMedicineGrid();
      });
    });
  }

  function getFilteredProducts() {
    const q = state.searchQuery.trim().toLowerCase();
    let list = state.products.filter(p => {
      const catOk = state.activeCategory === 'All' || p.category === state.activeCategory;
      const typeOk = state.typeFilter === 'all' || p.item_type === state.typeFilter;
      const queryOk =
        !q ||
        p.name.toLowerCase().includes(q) ||
        (p.name_hi && p.name_hi.toLowerCase().includes(q)) ||
        p.sku.toLowerCase().includes(q) ||
        p.generic.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.strength_pack.toLowerCase().includes(q) ||
        p.short_use.toLowerCase().includes(q);
      return catOk && typeOk && queryOk;
    });

    list = [...list];
    if (state.sortBy === 'price-asc') list.sort((a, b) => a.demo_price - b.demo_price);
    else if (state.sortBy === 'price-desc') list.sort((a, b) => b.demo_price - a.demo_price);
    else if (state.sortBy === 'savings-desc') list.sort((a, b) => getDiscountPct(b) - getDiscountPct(a));
    else if (state.sortBy === 'name-asc') list.sort((a, b) => a.name.localeCompare(b.name));
    else list.sort((a, b) => a.sku.localeCompare(b.sku));
    return list;
  }

  function buildCardCartControlHtml(p) {
    if (!p.is_orderable || p.item_type === 'medicine_demo') {
      return `
        <button
          type="button"
          data-view-med="${escapeHtml(p.id)}"
          class="w-full py-2.5 px-2.5 rounded-xl bg-fm-surface border border-fm-border text-fm-muted text-[11px] font-bold hover:border-fm-black hover:text-fm-black transition-colors text-center"
        >
          ${escapeHtml(I18N.t('btn_demo_ref_only'))}
        </button>
      `;
    }
    if (p.stock_qty <= 0) {
      return `
        <button type="button" disabled class="w-full py-2.5 px-2.5 rounded-xl bg-fm-dangerSoft text-fm-danger text-[11px] font-bold cursor-not-allowed">
          ${escapeHtml(I18N.t('btn_out_of_stock'))}
        </button>
      `;
    }
    const item = getCartItem(p.id);
    if (!item) {
      return `
        <button
          type="button"
          data-card-add="${escapeHtml(p.id)}"
          class="w-full py-2.5 px-2.5 rounded-xl bg-fm-emerald hover:bg-fm-emeraldDark text-white text-xs font-extrabold transition-colors flex items-center justify-center gap-1 shadow-sm"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><path d="M12 5v14M5 12h14" /></svg>
          <span>${escapeHtml(I18N.t('btn_add_cart'))}</span>
        </button>
      `;
    }
    return `
      <div class="w-full flex items-center justify-between rounded-xl bg-fm-black text-white p-0.5 shadow-sm">
        <button type="button" data-card-dec="${escapeHtml(p.id)}" class="w-8 h-8 rounded-lg hover:bg-white/15 font-extrabold text-sm flex items-center justify-center transition-colors" aria-label="Decrease quantity">−</button>
        <span class="font-display font-extrabold text-xs px-1">${item.qty} in Cart</span>
        <button type="button" data-card-inc="${escapeHtml(p.id)}" class="w-8 h-8 rounded-lg bg-fm-emerald text-fm-black hover:bg-white font-extrabold text-sm flex items-center justify-center transition-colors" aria-label="Increase quantity">+</button>
      </div>
    `;
  }

  function bindCartControlEvents(scope) {
    scope.querySelectorAll('[data-card-add]').forEach(btn => {
      btn.addEventListener('click', () => addToCart(btn.getAttribute('data-card-add')));
    });
    scope.querySelectorAll('[data-card-inc]').forEach(btn => {
      btn.addEventListener('click', () => updateCartQty(btn.getAttribute('data-card-inc'), 1));
    });
    scope.querySelectorAll('[data-card-dec]').forEach(btn => {
      btn.addEventListener('click', () => updateCartQty(btn.getAttribute('data-card-dec'), -1));
    });
    scope.querySelectorAll('[data-view-med]').forEach(btn => {
      btn.addEventListener('click', () => openMedicineModal(btn.getAttribute('data-view-med')));
    });
  }

  function updateCatalogCardSteppers() {
    document.querySelectorAll('[data-cart-slot]').forEach(slot => {
      const id = slot.getAttribute('data-cart-slot');
      const p = getProductById(id);
      if (!p) return;
      slot.innerHTML = buildCardCartControlHtml(p);
      bindCartControlEvents(slot);
    });
  }

  function renderMedicineGrid() {
    const grid = document.getElementById('medicine-grid');
    const empty = document.getElementById('catalog-empty');
    const countEl = document.getElementById('catalog-count');
    const filtered = getFilteredProducts();
    const threshold = Number(state.disasterSettings?.low_stock_threshold ?? CFG.DEFAULT_LOW_STOCK_THRESHOLD);

    if (countEl) countEl.textContent = String(filtered.length);

    if (filtered.length === 0) {
      grid.innerHTML = '';
      empty.classList.remove('hidden');
      return;
    }

    empty.classList.add('hidden');
    grid.innerHTML = filtered.map((p, idx) => {
      const offPct = getDiscountPct(p);
      const delay = Math.min(idx * 18, 220);
      const isMedDemo = p.item_type === 'medicine_demo';
      const isLowStock = !isMedDemo && p.stock_qty <= threshold && p.stock_qty > 0;

      return `
        <article
          class="med-card card-animate-in group bg-white rounded-[22px] p-5 border border-fm-border hover:border-fm-emerald shadow-card hover:shadow-card-hover flex flex-col justify-between"
          style="animation-delay: ${delay}ms"
          data-tilt-card
        >
          <div>
            <!-- Product Illustration -->
            <div class="product-thumb-wrap rounded-2xl border border-fm-border/70 p-2 mb-3.5 flex items-center justify-center overflow-hidden">
              <img src="${p.image_url}" alt="${escapeHtml(p.name)}" loading="lazy" class="w-full h-24 object-contain" />
            </div>

            <!-- Badges Row -->
            <div class="flex items-center justify-between gap-2 mb-2.5">
              <span class="px-2.5 py-1 rounded-full bg-fm-emeraldSoft border border-fm-emeraldBorder/70 text-[10px] font-bold text-fm-emeraldDark truncate max-w-[64%]">
                ${escapeHtml(p.category)}
              </span>
              <span class="px-2 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-wider flex-shrink-0 ${
                isMedDemo ? 'bg-fm-black text-white' : 'bg-fm-surface text-fm-emeraldDeep border border-fm-emeraldBorder'
              }">
                ${isMedDemo ? 'Demo Ref' : 'Demo Supply'}
              </span>
            </div>

            <!-- Name, Salt & Pack -->
            <h3 class="font-display font-extrabold text-base sm:text-lg text-fm-black group-hover:text-fm-emeraldDark transition-colors leading-snug">
              ${escapeHtml(getDisplayName(p))}
            </h3>
            <p class="text-[11px] font-semibold text-fm-muted mt-0.5 truncate">${escapeHtml(p.generic)}</p>
            <p class="text-[11px] text-fm-subtle mt-0.5">${escapeHtml(p.strength_pack)}</p>

            <p class="mt-2 text-xs text-fm-muted leading-relaxed line-clamp-2">${escapeHtml(p.short_use)}</p>

            <!-- Stock / Educational Status Pill -->
            <div class="mt-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold ${
              isMedDemo
                ? 'bg-fm-surface border-fm-border text-fm-muted'
                : isLowStock
                  ? 'bg-fm-dangerSoft border-fm-danger/30 text-fm-danger'
                  : 'bg-fm-surface border-fm-border/80 text-fm-ink'
            }">
              <span class="w-1.5 h-1.5 rounded-full ${isMedDemo ? 'bg-fm-black' : isLowStock ? 'bg-fm-danger' : 'bg-fm-emerald'}"></span>
              <span>${
                isMedDemo
                  ? 'Educational Ref · Not for Sale'
                  : `Demo Stock: ${p.stock_qty} units`
              }</span>
            </div>
          </div>

          <!-- Price + Dual Actions -->
          <div class="mt-4 pt-4 border-t border-fm-border/80">
            <div class="flex items-baseline justify-between gap-2 mb-3">
              <div class="flex items-baseline gap-2">
                <span class="font-display font-extrabold text-2xl text-fm-black">${formatINR(p.demo_price)}</span>
                <span class="text-xs font-medium text-fm-subtle line-through">${formatINR(p.demo_mrp)}</span>
              </div>
              <span class="px-2 py-0.5 rounded-lg bg-fm-emeraldSoft text-fm-emeraldDark text-[10px] font-extrabold">
                ${offPct}% Demo Off
              </span>
            </div>

            <div class="grid grid-cols-12 gap-2 items-center">
              <button
                type="button"
                data-view-med="${escapeHtml(p.id)}"
                class="col-span-5 py-2.5 px-2 rounded-xl bg-fm-surface hover:bg-fm-black text-fm-black hover:text-white text-xs font-bold transition-colors text-center"
              >
                ${escapeHtml(I18N.t('btn_view_details'))}
              </button>
              <div class="col-span-7" data-cart-slot="${escapeHtml(p.id)}">
                ${buildCardCartControlHtml(p)}
              </div>
            </div>
          </div>
        </article>
      `;
    }).join('');

    bindCartControlEvents(grid);

    if (window.matchMedia('(pointer: fine)').matches) {
      grid.querySelectorAll('[data-tilt-card]').forEach(card => {
        card.addEventListener('mousemove', (e) => {
          const r = card.getBoundingClientRect();
          const x = (e.clientX - r.left) / r.width - 0.5;
          const y = (e.clientY - r.top) / r.height - 0.5;
          card.style.transform = `perspective(900px) rotateX(${(-y * 4).toFixed(2)}deg) rotateY(${(x * 4).toFixed(2)}deg) translateY(-4px)`;
        });
        card.addEventListener('mouseleave', () => { card.style.transform = ''; });
      });
    }
  }

  /* =====================================================================
     HERO AUTOCOMPLETE SEARCH
     ===================================================================== */
  function initHeroSearch() {
    const input = document.getElementById('hero-search-input');
    const clearBtn = document.getElementById('hero-search-clear');
    const goBtn = document.getElementById('hero-search-go');
    const dropdown = document.getElementById('hero-autocomplete');
    const wrapper = document.getElementById('hero-search-wrapper');

    function renderSuggestions(query) {
      const q = query.trim().toLowerCase();
      clearBtn.classList.toggle('hidden', q.length === 0);

      const matches = q.length === 0
        ? state.products.slice(0, 6)
        : state.products.filter(p =>
            p.name.toLowerCase().includes(q) ||
            (p.name_hi && p.name_hi.toLowerCase().includes(q)) ||
            p.sku.toLowerCase().includes(q) ||
            p.generic.toLowerCase().includes(q) ||
            p.category.toLowerCase().includes(q)
          ).slice(0, 8);

      if (matches.length === 0) {
        dropdown.innerHTML = `<div class="p-5 text-center text-sm text-fm-muted">No items found for "<strong class="text-fm-black">${escapeHtml(query)}</strong>".</div>`;
        dropdown.classList.remove('hidden');
        return;
      }

      dropdown.innerHTML = `
        <div class="px-4 py-2 bg-fm-surface border-b border-fm-border flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-fm-muted">
          <span>${q.length === 0 ? 'Quick-Explore Demo Supplies' : `Matches (${matches.length})`}</span>
          <span>Demo Price &amp; Action</span>
        </div>
        <div class="divide-y divide-fm-border/60">
          ${matches.map(p => `
            <div class="px-4 py-3 hover:bg-fm-emeraldSoft/40 transition-colors flex items-center justify-between gap-3">
              <div class="min-w-0 flex-1 cursor-pointer" data-hero-view="${escapeHtml(p.id)}">
                <div class="flex items-center gap-2">
                  <span class="font-display font-bold text-sm text-fm-black truncate">${escapeHtml(getDisplayName(p))}</span>
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-bold flex-shrink-0 ${p.is_orderable ? 'bg-fm-emeraldSoft text-fm-emeraldDark' : 'bg-fm-black text-white'}">${p.is_orderable ? 'Demo Supply' : 'Demo Ref'}</span>
                </div>
                <p class="text-[11px] text-fm-muted truncate mt-0.5">${escapeHtml(p.strength_pack)}</p>
              </div>
              <div class="flex items-center gap-2 flex-shrink-0">
                <div class="text-right mr-1">
                  <span class="block font-display font-extrabold text-sm text-fm-black">${formatINR(p.demo_price)}</span>
                  <span class="block text-[10px] text-fm-subtle line-through">${formatINR(p.demo_mrp)}</span>
                </div>
                <button type="button" data-hero-view="${escapeHtml(p.id)}" class="px-2.5 py-1.5 rounded-lg bg-fm-surface hover:bg-fm-black hover:text-white text-[11px] font-bold text-fm-ink transition-colors">View</button>
                ${p.is_orderable ? `<button type="button" data-hero-add="${escapeHtml(p.id)}" class="px-3 py-1.5 rounded-lg bg-fm-emerald hover:bg-fm-emeraldDark text-white text-[11px] font-bold transition-colors">+ Add</button>` : ''}
              </div>
            </div>
          `).join('')}
        </div>
      `;
      dropdown.classList.remove('hidden');

      dropdown.querySelectorAll('[data-hero-view]').forEach(el => {
        el.addEventListener('click', () => {
          dropdown.classList.add('hidden');
          openMedicineModal(el.getAttribute('data-hero-view'));
        });
      });
      dropdown.querySelectorAll('[data-hero-add]').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          addToCart(btn.getAttribute('data-hero-add'));
        });
      });
    }

    input.addEventListener('focus', () => renderSuggestions(input.value));
    input.addEventListener('input', () => renderSuggestions(input.value));
    clearBtn.addEventListener('click', () => {
      input.value = '';
      clearBtn.classList.add('hidden');
      dropdown.classList.add('hidden');
      input.focus();
    });

    function searchInCatalog() {
      const val = input.value.trim();
      dropdown.classList.add('hidden');
      state.searchQuery = val;
      state.activeCategory = 'All';
      document.getElementById('catalog-search').value = val;
      document.getElementById('catalog-search-clear').classList.toggle('hidden', val.length === 0);
      renderCategoryPills();
      renderMedicineGrid();
      document.getElementById('explore').scrollIntoView({ behavior: 'smooth' });
    }

    goBtn.addEventListener('click', searchInCatalog);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); searchInCatalog(); }
      else if (e.key === 'Escape') dropdown.classList.add('hidden');
    });
    document.addEventListener('click', (e) => {
      if (!wrapper.contains(e.target)) dropdown.classList.add('hidden');
    });
  }

  /* =====================================================================
     PRICE COMPARISON SECTION (ALL 50 ITEMS)
     ===================================================================== */
  const QUICK_COMPARE_IDS = [
    'sterile-gauze-roll',
    'fingertip-pulse-oximeter',
    'n95-respirator-masks',
    'family-disaster-firstaid-kit',
    'paracetamol',
    'ors',
    'insulin',
    'salbutamol-inhaler'
  ];

  function initComparatorOptions() {
    const select = document.getElementById('compare-select');
    if (!select) return;
    select.innerHTML = state.products
      .map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} (${p.is_orderable ? 'Demo Supply' : 'Demo Ref'}) — ${escapeHtml(p.strength_pack)}</option>`)
      .join('');
    if (!getProductById(state.selectedCompareId) && state.products[0]) {
      state.selectedCompareId = state.products[0].id;
    }
    select.value = state.selectedCompareId;
    renderCompareChips();
  }

  function renderCompareChips() {
    const container = document.getElementById('compare-quick-chips');
    if (!container) return;
    container.innerHTML = QUICK_COMPARE_IDS.map(id => {
      const p = getProductById(id);
      if (!p) return '';
      const active = state.selectedCompareId === id;
      return `
        <button type="button" data-quick-compare="${escapeHtml(id)}" class="px-3.5 py-2 rounded-xl text-xs font-semibold transition-all ${
          active ? 'bg-fm-emerald text-white shadow-sm' : 'bg-white text-fm-ink border border-fm-border hover:border-fm-emerald hover:text-fm-emeraldDark'
        }">${escapeHtml(p.name)}</button>
      `;
    }).join('');
    container.querySelectorAll('[data-quick-compare]').forEach(btn => {
      btn.addEventListener('click', () => selectItemForComparison(btn.getAttribute('data-quick-compare'), false));
    });
  }

  function selectItemForComparison(id, shouldScroll) {
    state.selectedCompareId = id;
    const select = document.getElementById('compare-select');
    if (select) select.value = id;
    renderCompareChips();
    renderComparePanel(id, true);
    if (shouldScroll) document.getElementById('compare').scrollIntoView({ behavior: 'smooth' });
  }

  function updateCompareButtonState() {
    const btn = document.getElementById('compare-add-lowest-btn');
    if (!btn) return;
    const p = getProductById(state.selectedCompareId);
    if (!p) return;
    if (!p.is_orderable) {
      btn.textContent = 'Demo-Only Reference (Not Orderable)';
      btn.disabled = true;
      btn.className = 'px-6 py-4 rounded-2xl bg-white/15 text-white/80 font-display font-bold text-sm cursor-not-allowed';
      return;
    }
    btn.disabled = false;
    btn.className = 'px-6 py-4 rounded-2xl bg-fm-emerald text-fm-black font-display font-extrabold text-sm hover:bg-white transition-colors shadow-emerald-glow inline-flex items-center justify-center gap-2';
    const item = getCartItem(p.id);
    btn.innerHTML = item
      ? `<span>In Demo Cart (${item.qty}) · Add Another (${formatINR(p.demo_price)})</span>`
      : `<span>Add Demo Supply (${formatINR(p.demo_price)})</span>`;
  }

  function renderComparePanel(id, withShimmer) {
    const p = getProductById(id);
    if (!p) return;
    const shimmer = document.getElementById('compare-shimmer');

    function populate() {
      const rows = PROVIDERS.map(prov => ({
        ...prov,
        price: prov.id === 'fairmed' ? p.demo_price : Number(p.providers[prov.id] ?? p.demo_mrp)
      }));
      const minPrice = Math.min(...rows.map(r => r.price));
      const maxPrice = Math.max(...rows.map(r => r.price));
      const maxSave = Math.max(0, maxPrice - minPrice);
      const maxSavePct = maxPrice > 0 ? Math.round((maxSave / maxPrice) * 100) : 0;

      document.getElementById('compare-summary').innerHTML = `
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div>
            <div class="flex flex-wrap items-center gap-2 mb-2.5">
              <span class="px-3 py-1 rounded-full bg-fm-emerald text-fm-black text-xs font-extrabold uppercase tracking-wider">${escapeHtml(p.category)}</span>
              <span class="px-3 py-1 rounded-full bg-white/10 text-white text-xs font-semibold">Pre-Disaster Lock: ${formatINR(p.pre_disaster_price)}</span>
              <span class="px-3 py-1 rounded-full bg-white/10 text-white/80 text-xs">${escapeHtml(p.sku)}</span>
            </div>
            <h3 class="font-display font-extrabold text-2xl sm:text-3xl text-white">
              ${escapeHtml(getDisplayName(p))} <span class="text-white/55 font-semibold text-base sm:text-lg">(${escapeHtml(p.generic)})</span>
            </h3>
            <p class="mt-1.5 text-xs sm:text-sm text-white/75">
              Illustrative demo savings of <strong class="text-fm-emerald">${formatINR(maxSave)} (${maxSavePct}%)</strong> vs benchmark retail price.
            </p>
          </div>
          <div class="flex-shrink-0">
            <button id="compare-add-lowest-btn" type="button"></button>
          </div>
        </div>
      `;
      updateCompareButtonState();
      const addBtn = document.getElementById('compare-add-lowest-btn');
      if (addBtn && p.is_orderable) {
        addBtn.addEventListener('click', () => addToCart(p.id));
      }

      document.getElementById('compare-cards').innerHTML = rows.map((row, idx) => {
        const isLowest = row.price === minPrice;
        const saveVsMax = Math.max(0, maxPrice - row.price);
        const savePct = maxPrice > 0 ? Math.round((saveVsMax / maxPrice) * 100) : 0;
        return `
          <div class="card-animate-in rounded-[24px] p-6 flex flex-col justify-between transition-all ${
            isLowest
              ? 'bg-gradient-to-b from-[#EBFBF4] to-white border-2 border-fm-emerald shadow-emerald-glow'
              : 'bg-white border border-fm-border shadow-card hover:border-fm-black/30'
          }" style="animation-delay: ${idx * 40}ms">
            <div>
              <div class="flex items-center justify-between gap-2 mb-4 min-h-[26px]">
                ${isLowest
                  ? `<span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-fm-emerald text-white text-[11px] font-extrabold shadow-sm">Lowest Demo Price</span>`
                  : `<span class="px-2.5 py-1 rounded-full bg-fm-surface text-[11px] font-semibold text-fm-muted">Benchmark Channel</span>`}
              </div>
              <h4 class="font-display font-bold text-lg text-fm-black">${escapeHtml(row.name)}</h4>
              <p class="text-xs text-fm-muted mt-0.5">${escapeHtml(row.subtitle)}</p>
              <div class="mt-5 pb-4 border-b border-fm-border/80">
                <span class="font-display font-extrabold text-3xl sm:text-4xl tracking-tight ${isLowest ? 'text-fm-emeraldDark' : 'text-fm-black'}">${formatINR(row.price)}</span>
                <span class="text-xs text-fm-muted ml-1">/ pack</span>
              </div>
            </div>
            <div class="mt-4 flex items-center justify-between text-xs">
              <span class="text-fm-muted">vs Highest</span>
              ${saveVsMax > 0
                ? `<span class="font-bold text-fm-emeraldDark bg-fm-emeraldSoft px-2.5 py-0.5 rounded-full">Save ${formatINR(saveVsMax)} (${savePct}%)</span>`
                : `<span class="font-semibold text-fm-muted">Benchmark MRP</span>`}
            </div>
          </div>
        `;
      }).join('');

      const chartEl = document.getElementById('compare-chart');
      chartEl.innerHTML = rows.map(row => {
        const isLowest = row.price === minPrice;
        const widthPct = maxPrice > 0 ? Math.max(16, Math.round((row.price / maxPrice) * 100)) : 50;
        return `
          <div class="space-y-1.5">
            <div class="flex items-center justify-between text-xs sm:text-sm">
              <div class="flex items-center gap-2">
                <span class="font-bold text-fm-black">${escapeHtml(row.name)}</span>
                ${isLowest ? '<span class="px-2 py-0.5 rounded-full bg-fm-emeraldSoft text-fm-emeraldDark text-[10px] font-bold">Pre-Disaster Locked</span>' : ''}
              </div>
              <span class="font-display font-extrabold ${isLowest ? 'text-fm-emeraldDark' : 'text-fm-black'}">${formatINR(row.price)}</span>
            </div>
            <div class="w-full h-3.5 rounded-full bg-fm-surface overflow-hidden p-0.5 border border-fm-border/70">
              <div class="bar-fill h-full rounded-full ${isLowest ? 'bg-gradient-to-r from-[#00C878] to-[#00A362]' : 'bg-fm-black/80'}" style="width: 0%" data-target-width="${widthPct}%"></div>
            </div>
          </div>
        `;
      }).join('');

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          chartEl.querySelectorAll('[data-target-width]').forEach(bar => {
            bar.style.width = bar.getAttribute('data-target-width');
          });
        });
      });
    }

    if (withShimmer && shimmer) {
      shimmer.classList.remove('hidden');
      setTimeout(() => { populate(); shimmer.classList.add('hidden'); }, 180);
    } else {
      populate();
    }
  }

  /* =====================================================================
     CART DRAWER & ITEM DETAILS MODAL
     ===================================================================== */
  function openCartDrawer() {
    const drawer = document.getElementById('cart-drawer');
    drawer.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => {
      document.getElementById('cart-drawer-backdrop').classList.remove('opacity-0');
      document.getElementById('cart-drawer-panel').classList.remove('translate-x-full');
    });
  }

  function closeCartDrawer() {
    const drawer = document.getElementById('cart-drawer');
    if (drawer.classList.contains('hidden')) return;
    document.getElementById('cart-drawer-backdrop').classList.add('opacity-0');
    document.getElementById('cart-drawer-panel').classList.add('translate-x-full');
    document.body.style.overflow = '';
    setTimeout(() => drawer.classList.add('hidden'), 280);
  }

  function renderCartDrawer(bill) {
    const container = document.getElementById('drawer-items-container');
    document.getElementById('drawer-item-count').textContent = `${bill.totalQty} permitted ${bill.totalQty === 1 ? 'supply' : 'supplies'} selected`;
    document.getElementById('drawer-savings').textContent = formatINR(bill.fairMedSavings);
    document.getElementById('drawer-subtotal').textContent = formatINR(bill.fairMedTotal);
    const proceedBtn = document.getElementById('drawer-proceed-billing');

    if (bill.items.length === 0) {
      proceedBtn.disabled = true;
      proceedBtn.classList.add('opacity-50', 'cursor-not-allowed');
      container.innerHTML = `
        <div class="h-full flex flex-col items-center justify-center text-center py-10 px-4">
          <div class="w-16 h-16 rounded-2xl bg-fm-surface text-fm-emerald flex items-center justify-center mb-4">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="9" cy="21" r="1" /><circle cx="20" cy="21" r="1" /><path d="M1 1h4l2.68 13.39a2 2 0 002 1.61h9.72a2 2 0 002-1.61L23 6H6" /></svg>
          </div>
          <h4 class="font-display font-bold text-lg text-fm-black">Your demo cart is empty</h4>
          <p class="text-xs text-fm-muted mt-1.5 max-w-xs">Quick-add permitted first-aid &amp; healthcare supplies:</p>
          <div class="mt-5 flex flex-wrap justify-center gap-2">
            ${['sterile-gauze-roll', 'digital-thermometer', 'n95-respirator-masks'].map(id => {
              const p = getProductById(id);
              return p ? `<button type="button" data-drawer-quick-add="${id}" class="px-3.5 py-2 rounded-xl bg-fm-emeraldSoft border border-fm-emeraldBorder text-xs font-bold text-fm-emeraldDark hover:bg-fm-emerald hover:text-white transition-colors">+ ${escapeHtml(p.name)} (${formatINR(p.demo_price)})</button>` : '';
            }).join('')}
          </div>
        </div>
      `;
      container.querySelectorAll('[data-drawer-quick-add]').forEach(btn => {
        btn.addEventListener('click', () => addToCart(btn.getAttribute('data-drawer-quick-add')));
      });
      return;
    }

    proceedBtn.disabled = false;
    proceedBtn.classList.remove('opacity-50', 'cursor-not-allowed');
    container.innerHTML = bill.items.map(({ product: p, qty, lineAmt }) => `
      <div class="p-4 rounded-2xl bg-white border border-fm-border shadow-sm flex flex-col gap-3">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <h4 class="font-display font-bold text-sm text-fm-black truncate">${escapeHtml(getDisplayName(p))}</h4>
            <p class="text-[11px] text-fm-muted truncate mt-0.5">${escapeHtml(p.strength_pack)}</p>
            <p class="text-[11px] text-fm-emeraldDark font-semibold mt-0.5">${formatINR(p.demo_price)} / pack</p>
          </div>
          <button type="button" data-drawer-remove="${escapeHtml(p.id)}" class="p-1.5 text-fm-subtle hover:text-fm-danger rounded-lg" aria-label="Remove item">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" /></svg>
          </button>
        </div>
        <div class="flex items-center justify-between pt-2 border-t border-fm-border/70">
          <div class="inline-flex items-center rounded-xl border border-fm-border bg-fm-surface overflow-hidden">
            <button type="button" data-drawer-dec="${escapeHtml(p.id)}" class="w-8 h-8 flex items-center justify-center font-bold hover:bg-fm-black hover:text-white">−</button>
            <span class="w-9 text-center text-xs font-extrabold">${qty}</span>
            <button type="button" data-drawer-inc="${escapeHtml(p.id)}" class="w-8 h-8 flex items-center justify-center font-bold hover:bg-fm-emerald hover:text-white">+</button>
          </div>
          <span class="font-display font-extrabold text-base text-fm-black">${formatINR(lineAmt)}</span>
        </div>
      </div>
    `).join('');

    container.querySelectorAll('[data-drawer-inc]').forEach(b => b.addEventListener('click', () => updateCartQty(b.getAttribute('data-drawer-inc'), 1)));
    container.querySelectorAll('[data-drawer-dec]').forEach(b => b.addEventListener('click', () => updateCartQty(b.getAttribute('data-drawer-dec'), -1)));
    container.querySelectorAll('[data-drawer-remove]').forEach(b => b.addEventListener('click', () => removeFromCart(b.getAttribute('data-drawer-remove'))));
  }

  function renderModalCartAction(id) {
    const slot = document.getElementById('modal-cart-action');
    const p = getProductById(id);
    if (!slot || !p) return;
    if (!p.is_orderable || p.item_type === 'medicine_demo') {
      slot.innerHTML = `<div class="px-4 py-3 rounded-2xl bg-fm-black text-white text-xs font-bold text-center">Demo-Only Reference<br/><span class="text-[10px] text-white/70 font-normal">Not available for purchase</span></div>`;
      return;
    }
    if (p.stock_qty <= 0) {
      slot.innerHTML = `<button type="button" disabled class="px-5 py-3 rounded-2xl bg-fm-dangerSoft text-fm-danger text-xs font-bold cursor-not-allowed">Out of Demo Stock</button>`;
      return;
    }
    const item = getCartItem(id);
    if (!item) {
      slot.innerHTML = `<button type="button" id="modal-add-btn" class="w-full sm:w-auto px-6 py-3.5 rounded-2xl bg-fm-emerald text-white font-display font-bold text-sm btn-emerald shadow-emerald-glow">+ Add Demo Supply</button>`;
      document.getElementById('modal-add-btn').addEventListener('click', () => addToCart(id, state.modalSelectedForm));
    } else {
      slot.innerHTML = `
        <div class="inline-flex items-center justify-between w-full sm:w-auto gap-3 rounded-2xl bg-fm-black text-white p-1.5">
          <button type="button" id="modal-dec-btn" class="w-10 h-10 rounded-xl hover:bg-white/15 font-extrabold text-lg">−</button>
          <span class="font-display font-extrabold text-sm px-2">${item.qty} in Cart</span>
          <button type="button" id="modal-inc-btn" class="w-10 h-10 rounded-xl bg-fm-emerald text-fm-black hover:bg-white font-extrabold text-lg">+</button>
        </div>
      `;
      document.getElementById('modal-inc-btn').addEventListener('click', () => updateCartQty(id, 1));
      document.getElementById('modal-dec-btn').addEventListener('click', () => updateCartQty(id, -1));
    }
  }

  function openMedicineModal(id) {
    const p = getProductById(id);
    if (!p) return;
    state.modalMedId = id;
    const existing = getCartItem(id);
    state.modalSelectedForm = existing ? existing.form : p.forms[0];

    document.getElementById('modal-category').textContent = p.category;
    const typeEl = document.getElementById('modal-type-badge');
    typeEl.textContent = p.is_orderable ? 'Permitted Demo Supply' : 'Demo-Only Medicine Ref';
    typeEl.className = `px-3 py-1 rounded-full text-xs font-bold ${p.is_orderable ? 'bg-fm-emerald text-white' : 'bg-fm-black text-white'}`;
    document.getElementById('modal-stock-badge').textContent = p.is_orderable ? `Demo Stock: ${p.stock_qty} units` : 'Educational Reference Only';
    document.getElementById('modal-med-name').textContent = getDisplayName(p);
    document.getElementById('modal-generic-name').textContent = `${p.generic} · ${p.sku}`;
    document.getElementById('modal-image').src = p.image_url;
    document.getElementById('modal-image').alt = p.name;
    document.getElementById('modal-price').textContent = formatINR(p.demo_price);
    document.getElementById('modal-mrp').textContent = `Benchmark ${formatINR(p.demo_mrp)}`;
    document.getElementById('modal-off').textContent = `${getDiscountPct(p)}% OFF`;
    document.getElementById('modal-pre-disaster').textContent = `Pre-Disaster Locked Reference Price: ${formatINR(p.pre_disaster_price)}`;
    document.getElementById('modal-pack').textContent = p.strength_pack;
    document.getElementById('modal-use').textContent = p.full_use;
    document.getElementById('modal-storage').textContent = p.storage;
    document.getElementById('modal-safety').textContent = p.safety;

    function renderForms() {
      const formsEl = document.getElementById('modal-forms');
      formsEl.innerHTML = p.forms.map(f => {
        const active = state.modalSelectedForm === f;
        return `<button type="button" data-form-choice="${escapeHtml(f)}" class="px-3.5 py-2 rounded-xl text-xs font-bold transition-all ${active ? 'bg-fm-black text-white border-2 border-fm-black' : 'bg-fm-surface text-fm-ink border-2 border-fm-border hover:border-fm-emerald'}">${escapeHtml(f)}</button>`;
      }).join('');
      formsEl.querySelectorAll('[data-form-choice]').forEach(btn => {
        btn.addEventListener('click', () => {
          state.modalSelectedForm = btn.getAttribute('data-form-choice');
          const ci = getCartItem(id);
          if (ci) { ci.form = state.modalSelectedForm; saveCart(); }
          renderForms();
        });
      });
    }
    renderForms();
    renderModalCartAction(id);

    const modal = document.getElementById('medicine-modal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => {
      document.getElementById('modal-backdrop').classList.remove('opacity-0');
      document.getElementById('modal-panel').classList.remove('opacity-0', 'translate-y-6', 'scale-95');
    });
  }

  function closeMedicineModal() {
    const modal = document.getElementById('medicine-modal');
    if (modal.classList.contains('hidden')) return;
    document.getElementById('modal-backdrop').classList.add('opacity-0');
    document.getElementById('modal-panel').classList.add('opacity-0', 'translate-y-6', 'scale-95');
    document.body.style.overflow = '';
    state.modalMedId = null;
    setTimeout(() => { modal.classList.add('hidden'); modal.classList.remove('flex'); }, 220);
  }

  /* =====================================================================
     ON-PAGE DEMO BILLING & DATABASE ORDER SUBMISSION
     ===================================================================== */
  function renderBillingSection(bill) {
    document.getElementById('live-invoice-date').textContent = new Date().toLocaleDateString('en-IN', {
      day: '2-digit', month: 'short', year: 'numeric'
    });

    const cartList = document.getElementById('billing-cart-list');
    const clearBtn = document.getElementById('billing-clear-cart-btn');
    const subtitle = document.getElementById('billing-cart-subtitle');

    if (bill.items.length === 0) {
      clearBtn.classList.add('hidden');
      subtitle.textContent = 'Add permitted non-medicine supplies below or from the 50-item catalogue';
      cartList.innerHTML = `
        <div class="p-6 rounded-2xl bg-fm-surface border border-dashed border-fm-border text-center">
          <p class="font-display font-bold text-base text-fm-black">No permitted demo supplies in your cart yet</p>
          <p class="text-xs text-fm-muted mt-1">Quick-add permitted first-aid &amp; device supplies to test database-backed demo checkout:</p>
          <div class="mt-4 flex flex-wrap justify-center gap-2.5">
            ${['sterile-gauze-roll', 'digital-thermometer', 'n95-respirator-masks'].map(id => {
              const p = getProductById(id);
              return p ? `<button type="button" data-starter-add="${id}" class="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white border border-fm-emeraldBorder hover:bg-fm-emerald hover:text-white text-xs font-bold text-fm-black shadow-sm transition-colors">+ ${escapeHtml(p.name)} (${formatINR(p.demo_price)})</button>` : '';
            }).join('')}
          </div>
        </div>
      `;
      cartList.querySelectorAll('[data-starter-add]').forEach(btn => {
        btn.addEventListener('click', () => addToCart(btn.getAttribute('data-starter-add')));
      });
    } else {
      clearBtn.classList.remove('hidden');
      subtitle.textContent = `${bill.totalQty} permitted demo ${bill.totalQty === 1 ? 'unit' : 'units'} selected`;
      cartList.innerHTML = `<div class="space-y-3">${bill.items.map(({ product: p, qty, form, lineAmt }) => `
        <div class="p-4 rounded-2xl bg-fm-surface/70 border border-fm-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="min-w-0">
            <span class="font-display font-bold text-sm sm:text-base text-fm-black truncate block">${escapeHtml(getDisplayName(p))}</span>
            <p class="text-xs text-fm-muted truncate mt-0.5">${escapeHtml(form)} · Demo Stock: ${p.stock_qty}</p>
            <p class="text-xs font-semibold text-fm-emeraldDark mt-1">${formatINR(p.demo_price)}/unit</p>
          </div>
          <div class="flex items-center justify-between sm:justify-end gap-4 flex-shrink-0">
            <div class="inline-flex items-center rounded-xl bg-white border border-fm-border overflow-hidden">
              <button type="button" data-bill-dec="${escapeHtml(p.id)}" class="w-8 h-8 flex items-center justify-center font-bold hover:bg-fm-black hover:text-white">−</button>
              <span class="w-8 text-center text-xs font-extrabold">${qty}</span>
              <button type="button" data-bill-inc="${escapeHtml(p.id)}" class="w-8 h-8 flex items-center justify-center font-bold hover:bg-fm-emerald hover:text-white">+</button>
            </div>
            <span class="font-display font-extrabold text-sm sm:text-base text-fm-black min-w-[60px] text-right">${formatINR(lineAmt)}</span>
            <button type="button" data-bill-rem="${escapeHtml(p.id)}" class="p-1.5 text-fm-subtle hover:text-fm-danger" aria-label="Remove item">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M18 6L6 18M6 6l12 12" /></svg>
            </button>
          </div>
        </div>
      `).join('')}</div>`;
      cartList.querySelectorAll('[data-bill-inc]').forEach(b => b.addEventListener('click', () => updateCartQty(b.getAttribute('data-bill-inc'), 1)));
      cartList.querySelectorAll('[data-bill-dec]').forEach(b => b.addEventListener('click', () => updateCartQty(b.getAttribute('data-bill-dec'), -1)));
      cartList.querySelectorAll('[data-bill-rem]').forEach(b => b.addEventListener('click', () => removeFromCart(b.getAttribute('data-bill-rem'))));
    }

    const lineContainer = document.getElementById('invoice-line-items');
    lineContainer.innerHTML = bill.items.length === 0
      ? `<p class="py-5 text-center text-xs text-fm-subtle">Add permitted supplies to preview your demo receipt.</p>`
      : bill.items.map(({ product: p, qty, lineAmt }) => `
        <div class="grid grid-cols-12 items-center py-2.5 text-xs">
          <span class="col-span-6 font-semibold text-fm-black pr-2 truncate">${escapeHtml(p.name)}</span>
          <span class="col-span-2 text-center font-bold text-fm-muted">${qty}</span>
          <span class="col-span-2 text-right text-fm-muted">${formatINR(p.demo_price)}</span>
          <span class="col-span-2 text-right font-bold text-fm-black">${formatINR(lineAmt)}</span>
        </div>
      `).join('');

    document.getElementById('bill-mrp').textContent = formatINR(bill.totalMrp, 2);
    document.getElementById('bill-fm-savings').textContent = `-${formatINR(bill.fairMedSavings, 2)}`;

    const promoRow = document.getElementById('bill-promo-row');
    const promoRemoveBtn = document.getElementById('promo-remove-btn');
    if (state.promoCode && bill.promoDiscount > 0) {
      promoRow.classList.remove('hidden');
      promoRow.classList.add('flex');
      promoRemoveBtn.classList.remove('hidden');
      document.getElementById('bill-promo-label').textContent = `Promo (${state.promoCode})`;
      document.getElementById('bill-promo-amount').textContent = `-${formatINR(bill.promoDiscount, 2)}`;
    } else {
      promoRow.classList.add('hidden');
      promoRow.classList.remove('flex');
      promoRemoveBtn.classList.toggle('hidden', !state.promoCode);
    }

    document.getElementById('bill-subtotal').textContent = formatINR(bill.subtotalAfterDiscounts, 2);
    document.getElementById('bill-gst').textContent = formatINR(bill.gst, 2);
    document.getElementById('bill-delivery').textContent = bill.deliveryReason;
    document.getElementById('bill-grand-total').textContent = formatINR(bill.grandTotal, 2);
    document.getElementById('invoice-disaster-badge').classList.toggle('hidden', !bill.disasterActive);

    const savingsBanner = document.getElementById('bill-savings-banner');
    if (bill.totalSavings > 0) {
      savingsBanner.classList.remove('hidden');
      savingsBanner.textContent = `Illustrative Demo Savings: ${formatINR(bill.totalSavings, 2)} vs benchmark prices`;
    } else {
      savingsBanner.classList.add('hidden');
    }
  }

  function applyPromoCode(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    const fb = document.getElementById('promo-feedback');
    document.getElementById('promo-input').value = code;
    if (code === 'FAIR10' || code === 'RELIEF') {
      state.promoCode = code;
      fb.classList.remove('hidden', 'text-fm-danger');
      fb.classList.add('text-fm-emeraldDark');
      fb.textContent = code === 'FAIR10' ? 'FAIR10 applied (10% demo discount).' : 'RELIEF applied (₹50 demo discount).';
      syncAllCartViews(false);
    } else {
      fb.classList.remove('hidden', 'text-fm-emeraldDark');
      fb.classList.add('text-fm-danger');
      fb.textContent = 'Invalid code. Use FAIR10 or RELIEF.';
    }
  }

  async function triggerAdminEmailNotification(orderResult, customerDetails) {
    try {
      const resp = await fetch(CFG.EMAIL_FUNCTION_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderCode: orderResult.order_code,
          customerName: customerDetails.customerName,
          customerPhone: customerDetails.customerPhone,
          deliveryAddress: customerDetails.deliveryAddress,
          city: customerDetails.city,
          pincode: customerDetails.pincode,
          grandTotal: orderResult.grand_total,
          disasterModeActive: orderResult.disaster_mode_active,
          disasterEventName: orderResult.disaster_event_name,
          items: orderResult.items || []
        })
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.sent === true) {
        return { sent: true, message: `Admin email alert sent via Resend (ID: ${data.emailId || 'confirmed'}).` };
      }
      return { sent: false, message: data.error || `Email provider returned HTTP ${resp.status}.` };
    } catch (err) {
      return { sent: false, message: `Email notification endpoint unavailable (${err.message || 'deploy on Netlify with Resend env vars'}).` };
    }
  }

  async function submitDemoOrder() {
    if (state.isSubmittingOrder) return;

    const bill = calculateBilling();
    const globalErr = document.getElementById('checkout-global-error');
    globalErr.classList.add('hidden');

    if (bill.items.length === 0) {
      globalErr.textContent = 'Please add at least one permitted non-medicine demo supply to your cart.';
      globalErr.classList.remove('hidden');
      return;
    }

    if (!state.dbConnected) {
      globalErr.textContent = 'Supabase database is not initialized yet. Run `supabase/schema.sql` first so demo orders and stock updates persist in the database.';
      globalErr.classList.remove('hidden');
      return;
    }

    const fields = [
      { id: 'cust-name', errId: 'err-cust-name', check: v => v.trim().length >= 2, msg: 'Please enter full name.' },
      { id: 'cust-phone', errId: 'err-cust-phone', check: v => /^\d{10}$/.test(v.trim()), msg: 'Enter a valid 10-digit mobile number.' },
      { id: 'cust-address', errId: 'err-cust-address', check: v => v.trim().length >= 5, msg: 'Enter a demo delivery address.' },
      { id: 'cust-city', errId: 'err-cust-city', check: v => v.trim().length >= 2, msg: 'Enter your city.' },
      { id: 'cust-pin', errId: 'err-cust-pin', check: v => /^\d{6}$/.test(v.trim()), msg: 'Enter a valid 6-digit PIN code.' }
    ];

    let firstInvalid = null;
    fields.forEach(f => {
      const input = document.getElementById(f.id);
      const errEl = document.getElementById(f.errId);
      if (!f.check(input.value)) {
        errEl.textContent = f.msg;
        errEl.classList.remove('hidden');
        input.classList.add('border-fm-danger');
        if (!firstInvalid) firstInvalid = input;
      } else {
        errEl.classList.add('hidden');
        input.classList.remove('border-fm-danger');
      }
    });

    if (firstInvalid) {
      globalErr.textContent = 'Please complete all highlighted required fields.';
      globalErr.classList.remove('hidden');
      firstInvalid.focus();
      return;
    }

    state.isSubmittingOrder = true;
    if (!state.pendingIdempotencyKey) {
      state.pendingIdempotencyKey = generateIdempotencyKey();
    }

    const btn = document.getElementById('confirm-order-btn');
    const btnText = document.getElementById('confirm-order-btn-text');
    const arrow = document.getElementById('confirm-order-arrow');
    btn.disabled = true;
    btnText.textContent = 'Saving Demo Order to Supabase...';
    arrow.classList.add('hidden');

    const customerDetails = {
      customerName: document.getElementById('cust-name').value.trim(),
      customerPhone: document.getElementById('cust-phone').value.trim(),
      customerEmail: state.session?.user?.email || null,
      deliveryAddress: document.getElementById('cust-address').value.trim(),
      city: document.getElementById('cust-city').value.trim(),
      pincode: document.getElementById('cust-pin').value.trim(),
      promoCode: state.promoCode,
      idempotencyKey: state.pendingIdempotencyKey,
      items: bill.items.map(({ product: p, qty, form }) => ({
        product_id: p.id,
        quantity: qty,
        selected_form: form
      }))
    };

    try {
      const orderResult = await DB.createDemoOrder(customerDetails);

      /* Trigger server-side Netlify Function email notification */
      btnText.textContent = 'Sending Admin Email Alert...';
      const emailStatus = await triggerAdminEmailNotification(orderResult, customerDetails);

      /* Refresh live stock & order history from Supabase */
      await loadLiveDatabaseState();
      if (state.session) await loadCustomerOrderHistory();

      openOrderConfirmationModal(orderResult, customerDetails, emailStatus);

      /* Reset cart cleanly */
      state.cart = [];
      state.promoCode = null;
      state.pendingIdempotencyKey = null;
      document.getElementById('promo-input').value = '';
      document.getElementById('promo-feedback').classList.add('hidden');
      saveCart();
      syncAllCartViews(false);
    } catch (err) {
      globalErr.textContent = `Order could not be saved: ${err.message || 'Database error'}`;
      globalErr.classList.remove('hidden');
      showToast('Demo order failed — check error message');
    } finally {
      state.isSubmittingOrder = false;
      btn.disabled = false;
      btnText.textContent = I18N.t('billing_confirm_btn');
      arrow.classList.remove('hidden');
    }
  }

  function openOrderConfirmationModal(orderResult, customerDetails, emailStatus) {
    document.getElementById('conf-order-id').textContent = `Order Code: ${orderResult.order_code}`;
    document.getElementById('conf-status-badge').textContent = `Status: ${orderResult.status || 'Confirmed'}`;
    document.getElementById('conf-invoice-no').textContent = orderResult.order_code;
    document.getElementById('conf-date').textContent = new Date(orderResult.created_at || Date.now()).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
    document.getElementById('conf-disaster-mode').textContent = orderResult.disaster_mode_active
      ? `Disaster Mode Active (${orderResult.disaster_event_name || 'Admin Verified'})`
      : 'Standard Educational Demo Mode';

    document.getElementById('conf-customer-name').textContent = customerDetails.customerName;
    document.getElementById('conf-customer-phone').textContent = `+91 ${customerDetails.customerPhone}`;
    document.getElementById('conf-customer-address').textContent = `${customerDetails.deliveryAddress}, ${customerDetails.city} — ${customerDetails.pincode}`;

    const emailEl = document.getElementById('conf-email-status');
    if (emailStatus.sent) {
      emailEl.className = 'p-3.5 rounded-2xl border border-fm-emerald bg-fm-emeraldSoft text-fm-emeraldDeep text-xs font-semibold';
      emailEl.textContent = `Email Notification: ${emailStatus.message}`;
    } else {
      emailEl.className = 'p-3.5 rounded-2xl border border-fm-danger/40 bg-fm-dangerSoft text-fm-danger text-xs font-semibold';
      emailEl.textContent = `Email Notification Not Sent: ${emailStatus.message}`;
    }

    document.getElementById('conf-items-tbody').innerHTML = (orderResult.items || []).map(item => `
      <tr>
        <td class="py-3 px-4"><strong class="block text-fm-black">${escapeHtml(item.name)}</strong><span class="text-[11px] text-fm-muted">${escapeHtml(item.sku || '')}</span></td>
        <td class="py-3 px-2 text-center font-bold">${item.qty}</td>
        <td class="py-3 px-3 text-right text-fm-muted">${formatINR(item.unitPrice, 2)}</td>
        <td class="py-3 px-4 text-right font-bold text-fm-black">${formatINR(item.lineTotal, 2)}</td>
      </tr>
    `).join('');

    document.getElementById('conf-subtotal').textContent = formatINR(orderResult.subtotal, 2);
    const promoRow = document.getElementById('conf-promo-row');
    if (orderResult.promo_code && Number(orderResult.promo_discount) > 0) {
      promoRow.classList.remove('hidden');
      promoRow.classList.add('flex');
      document.getElementById('conf-promo-label').textContent = `Promo (${orderResult.promo_code})`;
      document.getElementById('conf-promo-amt').textContent = `-${formatINR(orderResult.promo_discount, 2)}`;
    } else {
      promoRow.classList.add('hidden');
      promoRow.classList.remove('flex');
    }
    document.getElementById('conf-gst').textContent = formatINR(orderResult.gst_amount, 2);
    document.getElementById('conf-delivery').textContent = Number(orderResult.delivery_fee) === 0 ? 'FREE' : formatINR(orderResult.delivery_fee, 2);
    document.getElementById('conf-grand-total').textContent = formatINR(orderResult.grand_total, 2);

    const modal = document.getElementById('confirm-modal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => {
      document.getElementById('confirm-backdrop').classList.remove('opacity-0');
      document.getElementById('printable-invoice-area').classList.remove('opacity-0', 'translate-y-6', 'scale-95');
    });
  }

  function closeConfirmModal() {
    const modal = document.getElementById('confirm-modal');
    document.getElementById('confirm-backdrop').classList.add('opacity-0');
    document.getElementById('printable-invoice-area').classList.add('opacity-0', 'translate-y-6', 'scale-95');
    document.body.style.overflow = '';
    setTimeout(() => { modal.classList.add('hidden'); modal.classList.remove('flex'); }, 220);
  }

  /* =====================================================================
     GUEST ORDER LOOKUP
     ===================================================================== */
  function initOrderLookup() {
    const form = document.getElementById('order-lookup-form');
    const resultEl = document.getElementById('order-lookup-result');
    if (!form || !resultEl) return;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const code = document.getElementById('lookup-code').value.trim();
      const phone = document.getElementById('lookup-phone').value.trim();
      if (!code || !/^\d{10}$/.test(phone)) {
        resultEl.innerHTML = `<p class="p-3 rounded-xl bg-fm-dangerSoft text-fm-danger text-xs font-semibold">Enter a valid Order Code and 10-digit phone number.</p>`;
        return;
      }
      resultEl.innerHTML = `<p class="text-xs text-fm-muted">Checking Supabase...</p>`;
      try {
        const order = await DB.lookupGuestOrder(code, phone);
        if (!order) {
          resultEl.innerHTML = `<p class="p-3 rounded-xl bg-fm-surface border border-fm-border text-xs font-semibold text-fm-muted">No matching demo order found for that Order Code and phone number.</p>`;
          return;
        }
        resultEl.innerHTML = `
          <div class="p-4 rounded-2xl bg-fm-emeraldSoft/60 border border-fm-emeraldBorder">
            <div class="flex items-center justify-between gap-2">
              <strong class="font-display text-sm text-fm-black">${escapeHtml(order.order_code)}</strong>
              <span class="px-2.5 py-0.5 rounded-full bg-fm-emerald text-white text-[11px] font-extrabold">${escapeHtml(order.status)}</span>
            </div>
            <p class="text-xs text-fm-ink mt-1">${escapeHtml(order.customer_name)} · ${escapeHtml(order.city)} — ${escapeHtml(order.pincode)}</p>
            <p class="text-xs text-fm-muted mt-1">${(order.items || []).map(i => `${escapeHtml(i.product_name)} × ${i.quantity}`).join(' · ')}</p>
            <p class="text-xs font-bold text-fm-black mt-1.5">Demo Total: ${formatINR(order.grand_total, 2)}</p>
            ${renderOrderStatusSteps(order.status)}
          </div>
        `;
      } catch (err) {
        resultEl.innerHTML = `<p class="p-3 rounded-xl bg-fm-dangerSoft text-fm-danger text-xs font-semibold">Lookup failed: ${escapeHtml(err.message)}</p>`;
      }
    });
  }

  /* =====================================================================
     LANGUAGE SWITCHER, NAVIGATION, SCROLL ANIMATIONS & THREE.JS 3D HERO
     ===================================================================== */
  function initLanguageSwitcher() {
    const langBtns = document.querySelectorAll('[data-lang-btn]');
    function refreshButtons(activeLang) {
      langBtns.forEach(btn => {
        const sel = btn.getAttribute('data-lang-btn') === activeLang;
        btn.classList.toggle('bg-fm-black', sel);
        btn.classList.toggle('text-white', sel);
        btn.classList.toggle('text-fm-muted', !sel);
      });
    }
    const initial = I18N.loadLanguage();
    I18N.setLanguage(initial);
    refreshButtons(initial);

    langBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const next = btn.getAttribute('data-lang-btn');
        I18N.setLanguage(next);
        refreshButtons(next);
        renderDisasterModeUI();
        renderMedicineGrid();
        renderComparePanel(state.selectedCompareId, false);
        updateAuthUI();
        showToast(next === 'hi' ? 'भाषा हिन्दी में बदली गई' : 'Language switched to English');
      });
    });
  }

  function initNavigation() {
    const menuBtn = document.getElementById('mobile-menu-btn');
    const drawer = document.getElementById('mobile-drawer');
    const iconOpen = document.getElementById('menu-icon-open');
    const iconClose = document.getElementById('menu-icon-close');

    function closeMobileNav() {
      drawer.classList.add('hidden');
      iconOpen.classList.remove('hidden');
      iconClose.classList.add('hidden');
      menuBtn.setAttribute('aria-expanded', 'false');
    }

    menuBtn.addEventListener('click', () => {
      if (drawer.classList.contains('hidden')) {
        drawer.classList.remove('hidden');
        iconOpen.classList.add('hidden');
        iconClose.classList.remove('hidden');
        menuBtn.setAttribute('aria-expanded', 'true');
      } else {
        closeMobileNav();
      }
    });
    document.querySelectorAll('.mobile-nav-link').forEach(a => a.addEventListener('click', closeMobileNav));

    const navbar = document.getElementById('navbar');
    window.addEventListener('scroll', () => {
      navbar.classList.toggle('shadow-card', window.scrollY > 18);
    }, { passive: true });
  }

  function initScrollAnimations() {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -20px 0px' });
    document.querySelectorAll('.reveal').forEach(el => observer.observe(el));
  }

  /* Preserved Three.js 3D Medical Capsule Hero Engine (Zero Blue) */
  function initHero3DScene() {
    const stage = document.getElementById('hero-3d-stage');
    const canvas = document.getElementById('hero-3d-canvas');
    const fallback = document.getElementById('hero-3d-fallback');
    if (!stage || !canvas || typeof THREE === 'undefined') {
      if (fallback) fallback.classList.remove('hidden');
      return;
    }

    try {
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
      camera.position.set(0, 0.35, 7.6);

      scene.add(new THREE.HemisphereLight(0xFFFFFF, 0xE7F8EF, 0.98));
      const keyLight = new THREE.DirectionalLight(0xFFFDF8, 1.38);
      keyLight.position.set(5.5, 7.5, 6.0);
      scene.add(keyLight);

      const emeraldRim = new THREE.DirectionalLight(0x00C878, 1.9);
      emeraldRim.position.set(-6.0, 2.5, -4.5);
      scene.add(emeraldRim);

      const bottomGlow = new THREE.PointLight(0x00E08A, 0.9, 16);
      bottomGlow.position.set(2.5, -4.2, 3.2);
      scene.add(bottomGlow);

      const emeraldMat = new THREE.MeshPhysicalMaterial({ color: 0x00C878, metalness: 0.18, roughness: 0.14, clearcoat: 1.0, clearcoatRoughness: 0.08 });
      const pearlMat = new THREE.MeshPhysicalMaterial({ color: 0xFFFFFF, metalness: 0.04, roughness: 0.16, clearcoat: 0.95, clearcoatRoughness: 0.10 });
      const silverSeamMat = new THREE.MeshStandardMaterial({ color: 0xD8DFDC, metalness: 0.85, roughness: 0.18 });
      const darkGrooveMat = new THREE.MeshStandardMaterial({ color: 0x222926, metalness: 0.4, roughness: 0.35 });
      const ringMat1 = new THREE.MeshStandardMaterial({ color: 0x00C878, metalness: 0.28, roughness: 0.22, transparent: true, opacity: 0.56 });
      const ringMat2 = new THREE.MeshPhysicalMaterial({ color: 0x00C878, metalness: 0.06, roughness: 0.14, transparent: true, opacity: 0.30, side: THREE.DoubleSide });

      const worldGroup = new THREE.Group();
      scene.add(worldGroup);

      const capsuleGroup = new THREE.Group();
      const r = 0.92, halfLen = 1.04;
      const topCyl = new THREE.Mesh(new THREE.CylinderGeometry(r, r, halfLen, 48), emeraldMat);
      topCyl.position.y = halfLen / 2;
      capsuleGroup.add(topCyl);
      const topDome = new THREE.Mesh(new THREE.SphereGeometry(r, 48, 32, 0, Math.PI * 2, 0, Math.PI / 2), emeraldMat);
      topDome.position.y = halfLen;
      capsuleGroup.add(topDome);

      const rBot = r * 0.965;
      const botCyl = new THREE.Mesh(new THREE.CylinderGeometry(rBot, rBot, halfLen, 48), pearlMat);
      botCyl.position.y = -halfLen / 2;
      capsuleGroup.add(botCyl);
      const botDome = new THREE.Mesh(new THREE.SphereGeometry(rBot, 48, 32, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), pearlMat);
      botDome.position.y = -halfLen;
      capsuleGroup.add(botDome);

      const silverSeam = new THREE.Mesh(new THREE.TorusGeometry(r * 0.992, 0.038, 20, 64), silverSeamMat);
      silverSeam.rotation.x = Math.PI / 2;
      capsuleGroup.add(silverSeam);

      capsuleGroup.rotation.set(0.28, -0.35, -0.52);
      worldGroup.add(capsuleGroup);

      const ring1 = new THREE.Mesh(new THREE.TorusGeometry(2.36, 0.022, 20, 120), ringMat1);
      ring1.rotation.set(1.18, 0.42, 0.15);
      worldGroup.add(ring1);
      const ring2 = new THREE.Mesh(new THREE.TorusGeometry(2.84, 0.015, 16, 120), ringMat2);
      ring2.rotation.set(-0.85, 0.55, 0.65);
      worldGroup.add(ring2);

      function createCross(scale, mat) {
        const s = new THREE.Shape();
        const w = 0.18, l = 0.52;
        s.moveTo(-w, l); s.lineTo(w, l); s.lineTo(w, w); s.lineTo(l, w);
        s.lineTo(l, -w); s.lineTo(w, -w); s.lineTo(w, -l); s.lineTo(-w, -l);
        s.lineTo(-w, -w); s.lineTo(-l, -w); s.lineTo(-l, w); s.lineTo(-w, w);
        s.closePath();
        const g = new THREE.ExtrudeGeometry(s, { depth: 0.16, bevelEnabled: true, bevelSegments: 4, steps: 1, bevelSize: 0.045, bevelThickness: 0.045 });
        g.center();
        const m = new THREE.Mesh(g, mat);
        m.scale.setScalar(scale);
        return m;
      }

      function createTablet(rad, mat) {
        const grp = new THREE.Group();
        grp.add(new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, rad * 0.44, 36), mat));
        const rim = new THREE.Mesh(new THREE.TorusGeometry(rad * 0.92, rad * 0.09, 12, 36), mat);
        rim.rotation.x = Math.PI / 2;
        rim.position.y = rad * 0.18;
        grp.add(rim);
        const score = new THREE.Mesh(new THREE.BoxGeometry(rad * 1.4, rad * 0.06, rad * 0.07), darkGrooveMat);
        score.position.y = rad * 0.23;
        grp.add(score);
        return grp;
      }

      const satellites = [
        { obj: createCross(0.75, emeraldMat), base: [-2.45, 1.35, -0.55], rot: [0.35, 0.55, 0.18], amp: 0.22, spd: 1.3, ph: 0.2 },
        { obj: createCross(0.54, pearlMat), base: [2.55, -1.25, -0.35], rot: [-0.28, 0.42, 0.24], amp: 0.19, spd: 1.5, ph: 2.1 },
        { obj: createTablet(0.42, pearlMat), base: [2.35, 1.35, 0.45], rot: [0.45, 0.35, -0.30], amp: 0.24, spd: 1.15, ph: 1.0 },
        { obj: createTablet(0.36, emeraldMat), base: [-2.25, -1.45, 0.55], rot: [-0.32, -0.44, 0.28], amp: 0.20, spd: 1.4, ph: 3.4 },
        { obj: createTablet(0.28, pearlMat), base: [0.55, 2.25, -1.10], rot: [0.22, 0.50, 0.15], amp: 0.16, spd: 1.25, ph: 4.5 },
        { obj: createCross(0.42, emeraldMat), base: [-0.85, -2.15, -0.85], rot: [0.30, -0.38, 0.22], amp: 0.18, spd: 1.1, ph: 5.2 }
      ];
      satellites.forEach(s => { s.obj.position.set(...s.base); worldGroup.add(s.obj); });

      let camMode = 'orbit';
      const targetCamPos = new THREE.Vector3(0, 0.35, 7.6);
      const targetLook = new THREE.Vector3(0, 0, 0);
      const currLook = new THREE.Vector3(0, 0, 0);
      let mouseX = 0, mouseY = 0, dragging = false, prevX = 0, prevY = 0;
      let dragY = 0, dragX = 0, tDragY = 0, tDragX = 0;

      stage.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button')) return;
        dragging = true; prevX = e.clientX; prevY = e.clientY;
      });
      window.addEventListener('pointermove', (e) => {
        const rect = stage.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          mouseX = Math.max(-1.2, Math.min(1.2, ((e.clientX - rect.left) / rect.width - 0.5) * 2));
          mouseY = Math.max(-1.2, Math.min(1.2, ((e.clientY - rect.top) / rect.height - 0.5) * 2));
        }
        if (dragging) {
          tDragY += (e.clientX - prevX) * 0.0085;
          tDragX = Math.max(-0.85, Math.min(0.85, tDragX + (e.clientY - prevY) * 0.0065));
          prevX = e.clientX; prevY = e.clientY;
        }
      }, { passive: true });
      window.addEventListener('pointerup', () => { dragging = false; });

      const modeBtns = document.querySelectorAll('.cam-mode-btn');
      function setCamMode(mode) {
        camMode = mode;
        modeBtns.forEach(b => {
          const sel = b.getAttribute('data-cam-mode') === mode;
          b.classList.toggle('bg-fm-black', sel);
          b.classList.toggle('text-white', sel);
          b.classList.toggle('text-fm-ink', !sel);
        });
        const narrow = stage.clientWidth < 440;
        if (mode === 'focus') {
          targetCamPos.set(0.55, 0.22, narrow ? 5.2 : 4.7);
        } else if (mode === 'reset') {
          targetCamPos.set(0, 0.35, narrow ? 8.6 : 7.6);
          tDragX = 0; tDragY = 0;
          setTimeout(() => { if (camMode === 'reset') setCamMode('orbit'); }, 900);
        } else {
          targetCamPos.set(0, 0.35, narrow ? 8.6 : 7.6);
        }
      }
      modeBtns.forEach(b => b.addEventListener('click', () => setCamMode(b.getAttribute('data-cam-mode'))));

      function resize() {
        const w = stage.clientWidth, h = stage.clientHeight;
        if (!w || !h) return;
        camera.aspect = w / h;
        if (camMode !== 'focus') targetCamPos.z = w < 440 ? 8.6 : 7.6;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
      }
      resize();
      if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(stage);
      else window.addEventListener('resize', resize);

      const clock = new THREE.Clock();
      function animate() {
        requestAnimationFrame(animate);
        const t = clock.getElapsedTime();
        dragY += (tDragY - dragY) * 0.08;
        dragX += (tDragX - dragX) * 0.08;
        capsuleGroup.position.y = Math.sin(t * 1.45) * 0.22;
        capsuleGroup.rotation.y = -0.35 + t * 0.42;
        capsuleGroup.rotation.z = -0.52 + Math.sin(t * 0.9) * 0.08;
        ring1.rotation.z = 0.15 + t * 0.22;
        ring2.rotation.z = 0.65 - t * 0.16;
        satellites.forEach(s => {
          s.obj.position.y = s.base[1] + Math.sin(t * s.spd + s.ph) * s.amp;
          s.obj.rotation.x += s.rot[0] * 0.012;
          s.obj.rotation.y += s.rot[1] * 0.012;
        });
        const swayX = camMode === 'orbit' ? Math.sin(t * 0.42) * 0.52 : 0;
        const swayY = camMode === 'orbit' ? Math.cos(t * 0.35) * 0.20 : 0;
        camera.position.x += (targetCamPos.x + swayX + mouseX * 0.46 - camera.position.x) * 0.055;
        camera.position.y += (targetCamPos.y + swayY - mouseY * 0.30 - camera.position.y) * 0.055;
        camera.position.z += (targetCamPos.z - camera.position.z) * 0.06;
        worldGroup.rotation.y = dragY + mouseX * 0.14;
        worldGroup.rotation.x = dragX + mouseY * 0.10;
        currLook.lerp(targetLook, 0.06);
        camera.lookAt(currLook);
        renderer.render(scene, camera);
      }
      animate();
    } catch (_) {
      if (fallback) fallback.classList.remove('hidden');
    }
  }

  /* =====================================================================
     EVENT WIRING & BOOTSTRAP
     ===================================================================== */
  function initAllEvents() {
    document.getElementById('db-retry-btn').addEventListener('click', loadLiveDatabaseState);
    document.getElementById('header-cart-btn').addEventListener('click', openCartDrawer);
    document.getElementById('mobile-bar-open-cart').addEventListener('click', openCartDrawer);
    document.getElementById('cart-drawer-close').addEventListener('click', closeCartDrawer);
    document.getElementById('cart-drawer-backdrop').addEventListener('click', closeCartDrawer);
    document.getElementById('drawer-proceed-billing').addEventListener('click', () => {
      closeCartDrawer();
      setTimeout(() => document.getElementById('billing').scrollIntoView({ behavior: 'smooth' }), 200);
    });

    const catSearch = document.getElementById('catalog-search');
    const catClear = document.getElementById('catalog-search-clear');
    catSearch.addEventListener('input', () => {
      state.searchQuery = catSearch.value;
      catClear.classList.toggle('hidden', !catSearch.value);
      renderMedicineGrid();
    });
    catClear.addEventListener('click', () => {
      catSearch.value = '';
      state.searchQuery = '';
      catClear.classList.add('hidden');
      renderMedicineGrid();
    });
    document.getElementById('catalog-type-filter').addEventListener('change', (e) => {
      state.typeFilter = e.target.value;
      renderMedicineGrid();
    });
    document.getElementById('catalog-sort').addEventListener('change', (e) => {
      state.sortBy = e.target.value;
      renderMedicineGrid();
    });
    document.getElementById('reset-catalog-btn').addEventListener('click', () => {
      state.searchQuery = '';
      state.activeCategory = 'All';
      state.typeFilter = 'all';
      state.sortBy = 'featured';
      catSearch.value = '';
      document.getElementById('catalog-type-filter').value = 'all';
      document.getElementById('catalog-sort').value = 'featured';
      catClear.classList.add('hidden');
      renderCategoryPills();
      renderMedicineGrid();
    });

    document.getElementById('compare-select').addEventListener('change', (e) => {
      selectItemForComparison(e.target.value, false);
    });

    document.getElementById('modal-close-btn').addEventListener('click', closeMedicineModal);
    document.getElementById('modal-backdrop').addEventListener('click', closeMedicineModal);
    document.getElementById('modal-open-compare').addEventListener('click', () => {
      const id = state.modalMedId;
      closeMedicineModal();
      if (id) selectItemForComparison(id, true);
    });
    document.getElementById('modal-go-billing').addEventListener('click', () => {
      closeMedicineModal();
      setTimeout(() => document.getElementById('billing').scrollIntoView({ behavior: 'smooth' }), 200);
    });

    document.getElementById('billing-clear-cart-btn').addEventListener('click', clearCart);
    document.getElementById('promo-apply-btn').addEventListener('click', () => applyPromoCode(document.getElementById('promo-input').value));
    document.getElementById('promo-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); applyPromoCode(e.target.value); }
    });
    document.querySelectorAll('[data-quick-promo]').forEach(btn => {
      btn.addEventListener('click', () => applyPromoCode(btn.getAttribute('data-quick-promo')));
    });
    document.getElementById('promo-remove-btn').addEventListener('click', () => {
      state.promoCode = null;
      document.getElementById('promo-input').value = '';
      document.getElementById('promo-feedback').classList.add('hidden');
      syncAllCartViews(false);
    });

    document.getElementById('confirm-order-btn').addEventListener('click', submitDemoOrder);
    document.getElementById('conf-print-btn').addEventListener('click', () => window.print());
    document.getElementById('conf-new-order-btn').addEventListener('click', closeConfirmModal);

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeMedicineModal();
        closeCartDrawer();
        closeConfirmModal();
      }
    });
  }

  window.addEventListener('DOMContentLoaded', () => {
    const yr = document.getElementById('footer-year');
    if (yr) yr.textContent = String(new Date().getFullYear());

    loadCart();
    initLanguageSwitcher();
    initNavigation();
    initHeroSearch();
    initAllEvents();
    initOrderLookup();
    initScrollAnimations();
    initHero3DScene();
    initAuth();
    loadLiveDatabaseState();
  });
})();
