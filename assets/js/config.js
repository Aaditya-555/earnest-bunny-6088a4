/**
 * FAIR MED — Public Frontend Configuration
 *
 * SECURITY NOTICE:
 * Only the public Supabase Project URL and Publishable Key are stored here.
 * NEVER place Supabase service_role keys, database passwords, or Resend API keys
 * in frontend code. Those belong strictly in Netlify Environment Variables.
 */
window.FAIRMED_CONFIG = Object.freeze({
  SUPABASE_URL: 'https://mksyiafslxsxtgvrubyf.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_HwQsOhIbEEz60OsmFY_rBQ_Fb7QIiUH',
  EMAIL_FUNCTION_URL: '/.netlify/functions/send-order-email',
  CATALOG_EXPECTED_COUNT: 50,
  DEFAULT_LOW_STOCK_THRESHOLD: 5,
  PROTOTYPE_EDITION: 'SDG Innovation Challenge 2026 — Educational Prototype'
});
