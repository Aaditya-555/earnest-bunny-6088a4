/**
 * FAIR MED — Admin Operations Controller
 *
 * Strictly database-backed via Supabase Auth + Row Level Security.
 * Never fakes local admin stats or bypasses server-side admin verification.
 */
(function () {
  'use strict';

  const DB = window.FAIRMED_DB;
  const CFG = window.FAIRMED_CONFIG;

  const adminState = {
    session: null,
    isAdmin: false,
    products: [],
    orders: [],
    disasterSettings: null,
    productSearch: '',
    productTypeFilter: 'all',
    orderStatusFilter: 'all',
    toastTimer: null
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg) {
    const toast = document.getElementById('fm-toast');
    const text = document.getElementById('fm-toast-text');
    if (!toast || !text) return;
    text.textContent = msg;
    toast.classList.remove('toast-exit');
    toast.classList.add('toast-enter');
    clearTimeout(adminState.toastTimer);
    adminState.toastTimer = setTimeout(() => {
      toast.classList.remove('toast-enter');
      toast.classList.add('toast-exit');
    }, 2800);
  }

  function toDatetimeLocal(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  /* =====================================================================
     AUTH & ACCESS VERIFICATION
     ===================================================================== */
  function showView(viewName) {
    document.getElementById('admin-auth-gate').classList.toggle('hidden', viewName !== 'auth');
    document.getElementById('admin-denied-panel').classList.toggle('hidden', viewName !== 'denied');
    document.getElementById('admin-dashboard-main').classList.toggle('hidden', viewName !== 'dashboard');
    document.getElementById('admin-refresh-btn').classList.toggle('hidden', viewName !== 'dashboard');
    document.getElementById('admin-signout-btn').classList.toggle('hidden', viewName === 'auth');
  }

  async function evaluateSession(session) {
    adminState.session = session;
    const errBox = document.getElementById('admin-auth-error');
    if (errBox) errBox.classList.add('hidden');

    if (!session || !session.user) {
      adminState.isAdmin = false;
      showView('auth');
      return;
    }

    try {
      const allowed = await DB.checkIsAdmin();
      adminState.isAdmin = allowed;
      if (!allowed) {
        const email = session.user.email || 'unknown@user';
        document.getElementById('admin-denied-email').textContent = `Signed in as: ${email}`;
        document.getElementById('admin-promote-sql').textContent =
          `INSERT INTO public.admin_users (user_id, email)\nSELECT id, email FROM auth.users WHERE email = '${email}'\nON CONFLICT (user_id) DO NOTHING;`;
        showView('denied');
        return;
      }

      document.getElementById('admin-user-banner').textContent =
        `Verified Admin: ${session.user.email} · Live Supabase PostgreSQL data`;
      showView('dashboard');
      await refreshAllAdminData();
    } catch (err) {
      showView('auth');
      if (errBox) {
        errBox.textContent = `Admin verification failed: ${err.message || 'Make sure supabase/schema.sql has been executed.'}`;
        errBox.classList.remove('hidden');
      }
    }
  }

  /* =====================================================================
     LOAD LIVE DATA FROM SUPABASE
     ===================================================================== */
  async function refreshAllAdminData() {
    try {
      const [products, orders, disasterSettings] = await Promise.all([
        DB.fetchProducts(),
        DB.adminFetchAllOrders(),
        DB.fetchDisasterSettings()
      ]);

      adminState.products = products || [];
      adminState.orders = orders || [];
      adminState.disasterSettings = disasterSettings || {
        is_active: false,
        event_name: '',
        affected_location: '',
        verification_source: '',
        verified_at: null,
        low_stock_threshold: CFG.DEFAULT_LOW_STOCK_THRESHOLD
      };

      document.getElementById('admin-last-sync').textContent =
        `Synced: ${new Date().toLocaleTimeString('en-IN')}`;

      renderKPIs();
      renderDisasterForm();
      renderLowStockAlerts();
      renderOrdersTable();
      renderProductsTable();
    } catch (err) {
      showToast(`Failed to sync Supabase: ${err.message}`);
    }
  }

  /* =====================================================================
     RENDER KPIS, DISASTER FORM, LOW STOCK, ORDERS, PRODUCTS
     ===================================================================== */
  function getLowStockThreshold() {
    const val = Number(adminState.disasterSettings?.low_stock_threshold);
    return Number.isFinite(val) ? val : CFG.DEFAULT_LOW_STOCK_THRESHOLD;
  }

  function getLowStockItems() {
    const threshold = getLowStockThreshold();
    return adminState.products.filter(
      p => p.item_type === 'supply' && Number(p.stock_qty) <= threshold
    );
  }

  function renderKPIs() {
    const totalOrders = adminState.orders.length;
    const pendingOrders = adminState.orders.filter(o => o.status !== 'Delivered').length;
    const totalProducts = adminState.products.length;
    const threshold = getLowStockThreshold();
    const lowStockCount = getLowStockItems().length;

    document.getElementById('kpi-total-orders').textContent = String(totalOrders);
    document.getElementById('kpi-pending-orders').textContent = String(pendingOrders);
    document.getElementById('kpi-total-products').textContent = String(totalProducts);
    document.getElementById('kpi-low-stock').textContent = String(lowStockCount);
    document.getElementById('kpi-threshold-label').textContent = `Threshold: ≤ ${threshold} units`;
  }

  function renderDisasterForm() {
    const ds = adminState.disasterSettings || {};
    document.getElementById('adm-disaster-active').checked = Boolean(ds.is_active);
    document.getElementById('adm-event-name').value = ds.event_name || '';
    document.getElementById('adm-affected-location').value = ds.affected_location || '';
    document.getElementById('adm-verification-source').value = ds.verification_source || '';
    document.getElementById('adm-verified-at').value = ds.verified_at ? toDatetimeLocal(ds.verified_at) : '';
    document.getElementById('adm-low-stock-threshold').value = String(getLowStockThreshold());
  }

  function renderLowStockAlerts() {
    const listEl = document.getElementById('low-stock-list');
    const pill = document.getElementById('low-stock-pill');
    const items = getLowStockItems();
    pill.textContent = `${items.length} ${items.length === 1 ? 'Alert' : 'Alerts'}`;

    if (items.length === 0) {
      listEl.innerHTML = `<div class="p-6 rounded-2xl bg-fm-emeraldSoft/60 border border-fm-emeraldBorder text-center text-xs font-semibold text-fm-emeraldDeep">All permitted demo supplies are above the low-stock threshold (${getLowStockThreshold()}).</div>`;
      return;
    }

    listEl.innerHTML = items.map(p => `
      <div class="p-3.5 rounded-2xl bg-fm-dangerSoft/60 border border-fm-danger/30 flex items-center justify-between gap-3">
        <div class="min-w-0">
          <strong class="block text-xs font-bold text-fm-black truncate">${escapeHtml(p.name)}</strong>
          <span class="text-[11px] text-fm-danger font-semibold">${escapeHtml(p.sku)} · Stock: ${p.stock_qty} units</span>
        </div>
        <button type="button" data-quick-restock="${escapeHtml(p.id)}" class="px-3 py-1.5 rounded-xl bg-fm-black text-white hover:bg-fm-emerald text-[11px] font-bold flex-shrink-0 transition-colors">
          +10 Restock
        </button>
      </div>
    `).join('');

    listEl.querySelectorAll('[data-quick-restock]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-quick-restock');
        const p = adminState.products.find(x => x.id === id);
        if (!p) return;
        btn.disabled = true;
        try {
          await DB.adminUpdateProduct(id, {
            stock_qty: Number(p.stock_qty) + 10,
            demo_price: Number(p.demo_price),
            pre_disaster_price: Number(p.pre_disaster_price)
          });
          showToast(`Restocked ${p.name} (+10 units)`);
          await refreshAllAdminData();
        } catch (err) {
          showToast(`Restock failed: ${err.message}`);
          btn.disabled = false;
        }
      });
    });
  }

  function renderOrdersTable() {
    const tbody = document.getElementById('adm-orders-tbody');
    const filtered = adminState.orderStatusFilter === 'all'
      ? adminState.orders
      : adminState.orders.filter(o => o.status === adminState.orderStatusFilter);

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" class="py-8 text-center text-xs text-fm-muted">No demo orders found for this filter.</td></tr>`;
      return;
    }

    const statuses = ['Confirmed', 'Processing', 'Dispatched', 'Delivered'];
    tbody.innerHTML = filtered.map(o => `
      <tr>
        <td class="py-3 px-3 align-top">
          <strong class="font-display text-fm-black block">${escapeHtml(o.order_code)}</strong>
          <span class="text-[11px] text-fm-muted">${new Date(o.created_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}</span>
          ${o.disaster_mode_active ? '<span class="inline-block mt-1 px-2 py-0.5 rounded-full bg-fm-emeraldSoft text-fm-emeraldDeep text-[10px] font-bold">Disaster Mode</span>' : ''}
        </td>
        <td class="py-3 px-3 align-top">
          <strong class="block text-fm-black">${escapeHtml(o.customer_name)}</strong>
          <span class="text-[11px] text-fm-muted">+91 ${escapeHtml(o.customer_phone)} · ${escapeHtml(o.city)} (${escapeHtml(o.pincode)})</span>
        </td>
        <td class="py-3 px-3 align-top text-xs text-fm-ink">
          ${(o.order_items || []).map(i => `<div>${escapeHtml(i.product_name)} × <strong>${i.quantity}</strong></div>`).join('')}
        </td>
        <td class="py-3 px-3 align-top text-right font-display font-bold text-fm-black">
          ₹${Number(o.grand_total).toFixed(2)}
        </td>
        <td class="py-3 px-3 align-top">
          <select data-order-status="${escapeHtml(o.id)}" class="px-3 py-1.5 rounded-xl bg-fm-surface border border-fm-border text-xs font-bold text-fm-black focus:border-fm-emerald">
            ${statuses.map(s => `<option value="${s}" ${o.status === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('[data-order-status]').forEach(sel => {
      sel.addEventListener('change', async () => {
        const orderId = sel.getAttribute('data-order-status');
        const nextStatus = sel.value;
        sel.disabled = true;
        try {
          await DB.adminUpdateOrderStatus(orderId, nextStatus);
          showToast(`Order status updated to ${nextStatus}`);
          await refreshAllAdminData();
        } catch (err) {
          showToast(`Status update failed: ${err.message}`);
          sel.disabled = false;
        }
      });
    });
  }

  function renderProductsTable() {
    const tbody = document.getElementById('adm-products-tbody');
    const q = adminState.productSearch.trim().toLowerCase();
    const threshold = getLowStockThreshold();

    const filtered = adminState.products.filter(p => {
      const typeOk = adminState.productTypeFilter === 'all' || p.item_type === adminState.productTypeFilter;
      const queryOk = !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || p.category.toLowerCase().includes(q);
      return typeOk && queryOk;
    });

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="py-8 text-center text-xs text-fm-muted">No matching products found.</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map(p => {
      const isLow = p.item_type === 'supply' && Number(p.stock_qty) <= threshold;
      const surgeFlag = Number(p.demo_price) > Number(p.pre_disaster_price);
      return `
        <tr class="${isLow ? 'bg-fm-dangerSoft/35' : ''}">
          <td class="py-2.5 px-3">
            <strong class="block text-fm-black">${escapeHtml(p.name)}</strong>
            <span class="text-[11px] text-fm-muted">${escapeHtml(p.sku)} · ${escapeHtml(p.category)}</span>
            ${surgeFlag ? '<span class="inline-block ml-1 px-1.5 py-0.5 rounded bg-fm-dangerSoft text-fm-danger text-[10px] font-bold">Above Pre-Disaster Price</span>' : ''}
          </td>
          <td class="py-2.5 px-2">
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${p.item_type === 'supply' ? 'bg-fm-emeraldSoft text-fm-emeraldDark' : 'bg-fm-black text-white'}">
              ${p.item_type === 'supply' ? 'Supply' : 'Demo Ref'}
            </span>
          </td>
          <td class="py-2.5 px-2 text-right">
            <input type="number" min="0" value="${Number(p.stock_qty)}" data-edit-stock="${escapeHtml(p.id)}" class="w-20 px-2 py-1.5 rounded-lg border border-fm-border bg-white text-right font-bold text-fm-black" />
          </td>
          <td class="py-2.5 px-2 text-right">
            <input type="number" min="0" step="0.5" value="${Number(p.pre_disaster_price)}" data-edit-predisaster="${escapeHtml(p.id)}" class="w-24 px-2 py-1.5 rounded-lg border border-fm-border bg-white text-right font-semibold text-fm-ink" />
          </td>
          <td class="py-2.5 px-2 text-right">
            <input type="number" min="0" step="0.5" value="${Number(p.demo_price)}" data-edit-price="${escapeHtml(p.id)}" class="w-24 px-2 py-1.5 rounded-lg border border-fm-border bg-white text-right font-bold text-fm-black" />
          </td>
          <td class="py-2.5 px-3 text-right">
            <button type="button" data-save-product="${escapeHtml(p.id)}" class="px-3 py-1.5 rounded-lg bg-fm-black hover:bg-fm-emerald text-white font-bold transition-colors">
              Save
            </button>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('[data-save-product]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-save-product');
        const stockVal = Number(tbody.querySelector(`[data-edit-stock="${id}"]`).value);
        const preVal = Number(tbody.querySelector(`[data-edit-predisaster="${id}"]`).value);
        const priceVal = Number(tbody.querySelector(`[data-edit-price="${id}"]`).value);

        if (!Number.isInteger(stockVal) || stockVal < 0 || preVal < 0 || priceVal < 0) {
          showToast('Invalid stock or price value.');
          return;
        }

        btn.disabled = true;
        btn.textContent = '...';
        try {
          await DB.adminUpdateProduct(id, {
            stock_qty: stockVal,
            pre_disaster_price: preVal,
            demo_price: priceVal
          });
          showToast('Product updated in Supabase');
          await refreshAllAdminData();
        } catch (err) {
          showToast(`Update failed: ${err.message}`);
          btn.disabled = false;
          btn.textContent = 'Save';
        }
      });
    });
  }

  /* =====================================================================
     EVENTS & BOOTSTRAP
     ===================================================================== */
  function initAdminEvents() {
    document.getElementById('admin-login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = document.getElementById('admin-email').value.trim();
      const password = document.getElementById('admin-password').value;
      const errBox = document.getElementById('admin-auth-error');
      const submitBtn = document.getElementById('admin-login-submit');
      errBox.classList.add('hidden');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Verifying...';
      try {
        const { session } = await DB.signInWithEmail(email, password);
        await evaluateSession(session);
      } catch (err) {
        errBox.textContent = err.message || 'Invalid credentials.';
        errBox.classList.remove('hidden');
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Sign In with Email';
      }
    });

    document.getElementById('admin-google-btn').addEventListener('click', async () => {
      try {
        await DB.signInWithGoogle('/admin.html');
      } catch (err) {
        const errBox = document.getElementById('admin-auth-error');
        errBox.textContent = `Google OAuth error: ${err.message}`;
        errBox.classList.remove('hidden');
      }
    });

    const handleSignOut = async () => {
      await DB.signOut();
      await evaluateSession(null);
      showToast('Signed out');
    };
    document.getElementById('admin-signout-btn').addEventListener('click', handleSignOut);
    document.getElementById('admin-denied-signout').addEventListener('click', handleSignOut);
    document.getElementById('admin-recheck-btn').addEventListener('click', async () => {
      const session = await DB.getSession();
      await evaluateSession(session);
    });
    document.getElementById('admin-refresh-btn').addEventListener('click', refreshAllAdminData);

    document.getElementById('disaster-settings-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const msgEl = document.getElementById('disaster-form-msg');
      const isActive = document.getElementById('adm-disaster-active').checked;
      const eventName = document.getElementById('adm-event-name').value.trim();
      const affectedLocation = document.getElementById('adm-affected-location').value.trim();
      const verificationSource = document.getElementById('adm-verification-source').value.trim();
      const verifiedAtRaw = document.getElementById('adm-verified-at').value;
      const threshold = Number(document.getElementById('adm-low-stock-threshold').value);

      if (!Number.isInteger(threshold) || threshold < 0 || threshold > 500) {
        msgEl.textContent = 'Low-stock threshold must be an integer between 0 and 500.';
        msgEl.className = 'text-xs font-semibold text-fm-danger';
        return;
      }

      if (isActive && (!eventName || !affectedLocation || !verificationSource)) {
        msgEl.textContent = 'To activate Disaster Mode, you must record Event Name, Affected Location, and Verification Source.';
        msgEl.className = 'text-xs font-semibold text-fm-danger';
        return;
      }

      const verifiedAt = verifiedAtRaw
        ? new Date(verifiedAtRaw).toISOString()
        : (isActive ? new Date().toISOString() : null);

      try {
        await DB.adminUpdateDisasterSettings({
          is_active: isActive,
          event_name: eventName,
          affected_location: affectedLocation,
          verification_source: verificationSource,
          verified_at: verifiedAt,
          low_stock_threshold: threshold
        });
        msgEl.textContent = 'Disaster Mode & threshold settings saved to Supabase.';
        msgEl.className = 'text-xs font-semibold text-fm-emeraldDark';
        showToast('Settings saved to Supabase');
        await refreshAllAdminData();
      } catch (err) {
        msgEl.textContent = `Save failed: ${err.message}`;
        msgEl.className = 'text-xs font-semibold text-fm-danger';
      }
    });

    document.getElementById('adm-order-filter').addEventListener('change', (e) => {
      adminState.orderStatusFilter = e.target.value;
      renderOrdersTable();
    });

    document.getElementById('adm-product-search').addEventListener('input', (e) => {
      adminState.productSearch = e.target.value;
      renderProductsTable();
    });

    document.getElementById('adm-product-type').addEventListener('change', (e) => {
      adminState.productTypeFilter = e.target.value;
      renderProductsTable();
    });
  }

  window.addEventListener('DOMContentLoaded', async () => {
    initAdminEvents();
    try {
      const session = await DB.getSession();
      await evaluateSession(session);
      DB.onAuthStateChange((nextSession) => evaluateSession(nextSession));
    } catch (err) {
      showView('auth');
      const errBox = document.getElementById('admin-auth-error');
      errBox.textContent = `Unable to connect to Supabase: ${err.message}`;
      errBox.classList.remove('hidden');
    }
  });
})();
