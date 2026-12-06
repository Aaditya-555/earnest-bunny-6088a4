# FAIR MED — Healthcare Without Disaster Pricing (SDG Innovation Challenge 2026)

> **Educational Prototype Notice:** FAIR MED is an educational prototype built for the SDG Innovation Challenge 2026. It demonstrates pre-disaster reference pricing, disaster-resilient healthcare supply tracking, and database-backed workflows. **No real medicine purchases, prescription processing, payments, or physical deliveries occur on this website.**

## What Was Rebuilt & Fixed
- **Original Visual Design 100% Preserved:** Exact Pure White (`#FFFFFF`), Deep Black (`#111111`), and Emerald Green (`#00C878`) palette (zero blue), `Plus Jakarta Sans` + `Inter` typography, Three.js 3D floating capsule hero, scroll reveals, 3D card hover tilt, and responsive mobile/tablet/desktop layouts.
- **Single Source of Truth — Exactly 50 Unique Demo Items:**
  - **30 Permitted Healthcare & First-Aid Supplies** (`item_type = 'supply'`, `is_orderable = true`) enabled for interactive demo checkout and stock management.
  - **20 Demo-Only Medicine Reference Entries** (`item_type = 'medicine_demo'`, `is_orderable = false`) strictly labeled as educational references (no ordering, no fake prescription uploads).
  - Homepage counter, catalogue heading (`50 / 50 Items`), comparator, and Admin Dashboard all read dynamically from the same catalogue.
- **Supabase PostgreSQL + Row Level Security (RLS):** Connected to `https://mksyiafslxsxtgvrubyf.supabase.co` using only the public publishable key. Includes `products`, `orders`, `order_items`, `disaster_settings`, `admin_users`, atomic `create_demo_order` RPC (with duplicate-order idempotency protection), and `lookup_demo_order` RPC.
- **Protected Admin Dashboard (`admin.html`):** Supabase Auth-protected (Email/Password or Google OAuth) + `admin_users` RLS check. Live KPIs, stock editing, editable low-stock threshold (default `5`), low-stock alerts, pre-disaster & demo price records, admin-only Disaster Mode with verification details, and `Confirmed → Processing → Dispatched → Delivered` order tracking.
- **Bilingual Customer Storefront (`index.html`):** English & Hindi (`EN / हिं`) language toggle, optional Google Sign-In, Guest Browsing, live search/category filters, demo checkout for permitted supplies, guest order lookup, and authenticated customer order history.
- **Server-Side Email Notifications (`netlify/functions/send-order-email.js`):** Secure Netlify Function using Resend API with environment variables and honest success/failure reporting.

---

## Step-by-Step Deployment Guide

### Step 1: Set Up Supabase Database
1. Open your Supabase Dashboard for project `https://mksyiafslxsxtgvrubyf.supabase.co`.
2. Go to **SQL Editor → New Query**.
3. Copy the entire contents of `supabase/schema.sql` and click **Run**.
4. Verify in **Table Editor** that:
   - `products` has **50 rows** (30 supplies + 20 medicine demo references).
   - `disaster_settings` has **1 row** (`id = 1`, `is_active = false`, `low_stock_threshold = 5`).
   - `orders`, `order_items`, and `admin_users` tables exist with **RLS Enabled**.

### Step 2: Configure Supabase Authentication (Email & Optional Google OAuth)
1. In Supabase Dashboard, go to **Authentication → Providers**:
   - Ensure **Email** is enabled (for Admin login).
   - (Optional) Enable **Google** and add your Google Cloud OAuth Client ID and Client Secret.
2. Go to **Authentication → URL Configuration**:
   - Set **Site URL** to your Netlify URL (e.g., `https://your-site-name.netlify.app`).
   - Add Redirect URLs:
     - `https://your-site-name.netlify.app/index.html`
     - `https://your-site-name.netlify.app/admin.html`

### Step 3: Create & Promote Your Admin User
1. In Supabase Dashboard → **Authentication → Users**, click **Add user → Create new user** (or sign in once via Google OAuth on your deployed site).
2. Run this query in **SQL Editor** (replace with your actual email):
   ```sql
   INSERT INTO public.admin_users (user_id, email)
   SELECT id, email FROM auth.users WHERE email = 'YOUR_ADMIN_EMAIL@example.com'
   ON CONFLICT (user_id) DO NOTHING;
   ```
3. Only users listed in `public.admin_users` can access `admin.html` or write to `products`, `disaster_settings`, and `orders`.

### Step 4: Configure Resend Email Notifications on Netlify
1. Create a free account at [Resend](https://resend.com) and generate an API key.
2. In **Netlify Dashboard → Site configuration → Environment variables**, add:
   - `RESEND_API_KEY` = `re_...` (your Resend API key)
   - `ADMIN_EMAIL` = `your-admin-email@example.com`
   - `EMAIL_FROM` = `FAIR MED Prototype <onboarding@resend.dev>` (or your verified Resend domain sender)
3. **Never** put `RESEND_API_KEY` or your Supabase `service_role` key in any HTML or JS file.

### Step 5: Deploy to Netlify
1. Push the contents of this project folder to GitHub and connect the repo in Netlify (recommended so Netlify Functions deploy automatically), **or** deploy via Netlify CLI (`netlify deploy --prod`).
2. Netlify will automatically read `netlify.toml`, publish the root directory, and deploy `netlify/functions/send-order-email.js` to `/.netlify/functions/send-order-email`.

### Step 6: Run Local Automated QA Checks
```bash
npm test
```
This runs `tests/qa-audit.mjs` to validate all 50 unique products, SQL schema integrity, Netlify Function success/error handling, secret exposure checks, and HTML/JS syntax.
