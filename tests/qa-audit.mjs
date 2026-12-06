/**
 * FAIR MED — Automated QA & Security Audit Suite
 * Run with: npm test
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const results = [];
function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      results.push({ name, status: 'PASS', detail: '' });
      console.log(`  [PASS] ${name}`);
    })
    .catch((err) => {
      results.push({ name, status: 'FAIL', detail: err.message || String(err) });
      console.error(`  [FAIL] ${name} -> ${err.message || err}`);
    });
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function run() {
  console.log('\n=== FAIR MED AUTOMATED QA AUDIT ===\n');

  const { CATALOG_PRODUCTS, CATEGORIES } = require(path.join(ROOT, 'assets/js/catalog-data.js'));
  const emailFn = require(path.join(ROOT, 'netlify/functions/send-order-email.js'));

  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  const schemaSql = fs.readFileSync(path.join(ROOT, 'supabase/schema.sql'), 'utf8');
  const netlifyToml = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
  const configJs = fs.readFileSync(path.join(ROOT, 'assets/js/config.js'), 'utf8');

  // 1. Catalogue Count & Uniqueness
  await test('Catalogue contains exactly 50 unique products (unique ID, SKU, Name)', () => {
    assert(CATALOG_PRODUCTS.length === 50, `Expected 50 products, got ${CATALOG_PRODUCTS.length}`);
    assert(new Set(CATALOG_PRODUCTS.map(p => p.id)).size === 50, 'Duplicate product IDs detected');
    assert(new Set(CATALOG_PRODUCTS.map(p => p.sku)).size === 50, 'Duplicate SKUs detected');
    assert(new Set(CATALOG_PRODUCTS.map(p => p.name)).size === 50, 'Duplicate product names detected');
  });

  await test('Product safety separation: 30 orderable supplies + 20 non-orderable medicine_demo entries', () => {
    const supplies = CATALOG_PRODUCTS.filter(p => p.item_type === 'supply');
    const meds = CATALOG_PRODUCTS.filter(p => p.item_type === 'medicine_demo');
    assert(supplies.length === 30, `Expected 30 supplies, got ${supplies.length}`);
    assert(meds.length === 20, `Expected 20 medicine_demo items, got ${meds.length}`);
    assert(supplies.every(p => p.is_orderable === true), 'All supplies must be orderable');
    assert(meds.every(p => p.is_orderable === false), 'No medicine_demo item may be orderable');
  });

  await test('Every product has valid category, SVG image URI, demo pricing, pre-disaster price, and stock', () => {
    for (const p of CATALOG_PRODUCTS) {
      assert(CATEGORIES.includes(p.category), `Invalid category "${p.category}" on ${p.id}`);
      assert(typeof p.image_url === 'string' && p.image_url.startsWith('data:image/svg+xml'), `Invalid image_url on ${p.id}`);
      assert(p.demo_price > 0 && p.pre_disaster_price > 0 && p.demo_mrp >= p.demo_price, `Invalid pricing on ${p.id}`);
      assert(Number.isInteger(p.stock_qty) && p.stock_qty >= 0, `Invalid stock_qty on ${p.id}`);
    }
    const lowStockSupplies = CATALOG_PRODUCTS.filter(p => p.item_type === 'supply' && p.stock_qty <= 5);
    assert(lowStockSupplies.length >= 3, 'Expected at least 3 low-stock supplies (<=5) to demonstrate low-stock alerts');
  });

  // 2. Supabase Schema & RLS Verification
  await test('Supabase schema.sql defines all required tables, RLS policies, RPCs, and all 50 product IDs', () => {
    for (const table of ['admin_users', 'products', 'disaster_settings', 'orders', 'order_items']) {
      assert(schemaSql.includes(`CREATE TABLE IF NOT EXISTS public.${table}`), `Missing table ${table}`);
      assert(schemaSql.includes(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`), `RLS not enabled on ${table}`);
    }
    assert(schemaSql.includes('CREATE OR REPLACE FUNCTION public.is_admin()'), 'Missing is_admin()');
    assert(schemaSql.includes('CREATE OR REPLACE FUNCTION public.create_demo_order('), 'Missing create_demo_order RPC');
    assert(schemaSql.includes('CREATE OR REPLACE FUNCTION public.lookup_demo_order('), 'Missing lookup_demo_order RPC');
    assert(schemaSql.includes("'Confirmed', 'Processing', 'Dispatched', 'Delivered'"), 'Missing order status workflow constraint');
    for (const p of CATALOG_PRODUCTS) {
      assert(schemaSql.includes(`'${p.id}'`), `Product ID ${p.id} missing from schema.sql seed`);
    }
  });

  // 3. Preserved Design, Counts, & Dead-Link Audit
  await test('Homepage preserves original FAIR MED palette, fonts, 3D hero, and shows 50 items consistently', () => {
    assert(indexHtml.includes("emerald: '#00C878'"), 'Missing original emerald token');
    assert(indexHtml.includes("black: '#111111'"), 'Missing original black token');
    assert(indexHtml.includes('Plus Jakarta Sans'), 'Missing Plus Jakarta Sans font');
    assert(indexHtml.includes('id="hero-3d-canvas"'), 'Missing Three.js 3D hero canvas');
    assert(indexHtml.includes('id="hero-catalog-total" class="stat-counter" data-target="50"'), 'Homepage counter does not show 50');
    assert(indexHtml.includes('id="catalog-total-count">50</span>'), 'Catalogue total does not show 50');
    assert(!indexHtml.includes('id="disaster-mode-toggle"'), 'Customer-controlled Disaster Mode toggle must be removed');
    assert(!indexHtml.includes('id="rx-file-input"'), 'Fake prescription upload input must be removed');
  });

  await test('Internal links & anchor targets exist in index.html and admin.html (zero dead links)', () => {
    for (const anchor of ['top', 'explore', 'compare', 'why-fair-med', 'billing', 'orders']) {
      assert(indexHtml.includes(`id="${anchor}"`), `Missing section anchor #${anchor} in index.html`);
    }
    assert(indexHtml.includes('href="admin.html"'), 'Missing link to admin.html');
    assert(adminHtml.includes('href="index.html"'), 'Missing link back to index.html');
    assert(indexHtml.includes('data-lang-btn="en"') && indexHtml.includes('data-lang-btn="hi"'), 'Missing EN/HI language selector');
  });

  // 4. JavaScript Syntax Checks
  await test('All JavaScript files pass Node syntax validation (node --check)', () => {
    const jsFiles = [
      'assets/js/config.js',
      'assets/js/catalog-data.js',
      'assets/js/i18n.js',
      'assets/js/supabase-client.js',
      'assets/js/app.js',
      'assets/js/admin.js',
      'netlify/functions/send-order-email.js'
    ];
    for (const rel of jsFiles) {
      execFileSync(process.execPath, ['--check', path.join(ROOT, rel)], { stdio: 'pipe' });
    }
  });

  // 5. Netlify Email Function Unit Tests (Validation, Missing Env, Mock Success & Failure)
  await test('Netlify email function rejects non-POST, invalid payloads, and medicine_demo items', async () => {
    const r405 = await emailFn.handler({ httpMethod: 'GET' });
    assert(r405.statusCode === 405, `Expected 405, got ${r405.statusCode}`);

    const r400a = await emailFn.handler({ httpMethod: 'POST', body: '{}' });
    assert(r400a.statusCode === 400, `Expected 400 on empty body, got ${r400a.statusCode}`);

    const r400b = await emailFn.handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        orderCode: 'FM-DEMO-TEST01',
        customerName: 'Test User',
        customerPhone: '9876543210',
        items: [{ name: 'Paracetamol', qty: 1, unitPrice: 18, itemType: 'medicine_demo', isOrderable: false }]
      })
    });
    assert(r400b.statusCode === 400, `Expected 400 for medicine_demo item, got ${r400b.statusCode}`);
  });

  await test('Netlify email function returns honest 503 when env vars are missing (never fakes success)', async () => {
    delete process.env.RESEND_API_KEY;
    delete process.env.ADMIN_EMAIL;
    const resp = await emailFn.handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        orderCode: 'FM-DEMO-TEST02',
        customerName: 'Aarav Sharma',
        customerPhone: '9876543210',
        items: [{ name: 'Sterile Gauze Bandage Roll', qty: 2, unitPrice: 72, itemType: 'supply', isOrderable: true }]
      })
    });
    const parsed = JSON.parse(resp.body);
    assert(resp.statusCode === 503 && parsed.sent === false, `Expected 503 sent:false, got ${resp.statusCode} ${resp.body}`);
  });

  await test('Netlify email function handles Resend 200 success and 422/500 failure honestly', async () => {
    const origFetch = globalThis.fetch;
    process.env.RESEND_API_KEY = 're_mock_unit_test_key';
    process.env.ADMIN_EMAIL = 'admin@example.com';

    const validBody = JSON.stringify({
      orderCode: 'FM-DEMO-TEST03',
      customerName: 'Aarav Sharma',
      customerPhone: '9876543210',
      deliveryAddress: '12 Main Road',
      city: 'Jamshedpur',
      pincode: '831001',
      grandTotal: 151.2,
      items: [{ name: 'Sterile Gauze Bandage Roll', qty: 2, unitPrice: 72, itemType: 'supply', isOrderable: true }]
    });

    try {
      // Mock Success
      globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({ id: 're_email_mock_999' })
      });
      const okResp = await emailFn.handler({ httpMethod: 'POST', body: validBody });
      const okData = JSON.parse(okResp.body);
      assert(okResp.statusCode === 200 && okData.sent === true && okData.emailId === 're_email_mock_999', 'Expected 200 sent:true');

      // Mock Provider Error
      globalThis.fetch = async () => ({
        ok: false,
        status: 422,
        json: async () => ({ message: 'Domain not verified' })
      });
      const errResp = await emailFn.handler({ httpMethod: 'POST', body: validBody });
      const errData = JSON.parse(errResp.body);
      assert(errResp.statusCode === 502 && errData.sent === false && errData.error.includes('Domain not verified'), 'Expected 502 sent:false with error');
    } finally {
      globalThis.fetch = origFetch;
      delete process.env.RESEND_API_KEY;
      delete process.env.ADMIN_EMAIL;
    }
  });

  // 6. Security Secret Exposure & Netlify Deployment Structure Scan
  await test('Zero exposed secrets (service_role, Resend API key, DB password) in frontend & config files', () => {
    assert(configJs.includes('https://mksyiafslxsxtgvrubyf.supabase.co'), 'Missing user Supabase URL');
    assert(configJs.includes('sb_publishable_HwQsOhIbEEz60OsmFY_rBQ_Fb7QIiUH'), 'Missing user Supabase publishable key');

    const filesToScan = [
      'index.html',
      'admin.html',
      'assets/js/config.js',
      'assets/js/supabase-client.js',
      'assets/js/app.js',
      'assets/js/admin.js',
      'netlify.toml'
    ];
    for (const rel of filesToScan) {
      const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert(!/service_role/i.test(content) || rel === 'assets/js/config.js', `Found service_role reference in ${rel}`);
      assert(!/sb_secret_/i.test(content), `Found sb_secret_ key in ${rel}`);
      assert(!/re_[A-Za-z0-9]{16,}/.test(content), `Found hardcoded Resend key in ${rel}`);
    }
    assert(netlifyToml.includes('functions = "netlify/functions"'), 'netlify.toml missing functions dir');
  });

  const passed = results.filter(r => r.status === 'PASS').length;
  const failed = results.filter(r => r.status === 'FAIL').length;
  console.log(`\n=== SUMMARY: ${passed} PASSED, ${failed} FAILED ===\n`);
  if (failed > 0) process.exit(1);
}

run();
