/**
 * FAIR MED — Server-Side Demo Order Email Notification Function (Netlify)
 *
 * Uses Resend HTTP API via Netlify Environment Variables:
 *   - RESEND_API_KEY : Your Resend API key (NEVER expose in frontend code)
 *   - ADMIN_EMAIL    : Destination admin inbox for demo order alerts
 *   - EMAIL_FROM     : Verified sender address (defaults to Resend onboarding sender)
 *
 * Honest Error Handling:
 *   - Never claims an email was sent if env vars are missing or Resend returns an error.
 *   - Returns structured JSON `{ sent: boolean, emailId?, error? }` with accurate HTTP status.
 */

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function validatePayload(body) {
  if (!body || typeof body !== 'object') {
    return 'Request body must be a valid JSON object.';
  }
  if (!body.orderCode || typeof body.orderCode !== 'string' || body.orderCode.trim().length < 4) {
    return 'Missing or invalid orderCode.';
  }
  if (!body.customerName || typeof body.customerName !== 'string' || body.customerName.trim().length < 2) {
    return 'Missing or invalid customerName.';
  }
  if (!body.customerPhone || !/^\d{10}$/.test(String(body.customerPhone).trim())) {
    return 'Missing or invalid 10-digit customerPhone.';
  }
  if (!Array.isArray(body.items) || body.items.length === 0) {
    return 'Order must include at least one permitted demo supply item.';
  }
  for (const item of body.items) {
    if (!item || !item.name || !Number.isFinite(Number(item.qty)) || Number(item.qty) <= 0) {
      return 'Each item must include a valid name and positive quantity.';
    }
    if (item.itemType === 'medicine_demo' || item.isOrderable === false) {
      return 'Demo-only medicine reference entries cannot be submitted in demo orders.';
    }
  }
  return null;
}

exports.handler = async function (event) {
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store'
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers, body: '' };
  }

  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ sent: false, error: 'Method Not Allowed. Use POST.' })
    };
  }

  let payload;
  try {
    payload = JSON.parse(event.body || '{}');
  } catch (_err) {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ sent: false, error: 'Malformed JSON request body.' })
    };
  }

  const validationError = validatePayload(payload);
  if (validationError) {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ sent: false, error: validationError })
    };
  }

  const apiKey = process.env.RESEND_API_KEY;
  const adminEmail = process.env.ADMIN_EMAIL;
  const fromEmail = process.env.EMAIL_FROM || 'FAIR MED Prototype <onboarding@resend.dev>';

  if (!apiKey || !adminEmail) {
    return {
      statusCode: 503,
      headers,
      body: JSON.stringify({
        sent: false,
        error: 'Email service is not configured on Netlify. Set RESEND_API_KEY and ADMIN_EMAIL environment variables.'
      })
    };
  }

  const itemRowsHtml = payload.items
    .map((item) => {
      const qty = Number(item.qty);
      const unitPrice = Number(item.unitPrice || 0);
      const lineTotal = (qty * unitPrice).toFixed(2);
      return `
        <tr>
          <td style="padding:8px 12px;border-bottom:1px solid #E2E8E5;font-weight:600;color:#111111;">${escapeHtml(item.name)}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #E2E8E5;text-align:center;color:#555A57;">${qty}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #E2E8E5;text-align:right;color:#555A57;">₹${unitPrice.toFixed(2)}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #E2E8E5;text-align:right;font-weight:700;color:#111111;">₹${lineTotal}</td>
        </tr>`;
    })
    .join('');

  const disasterLine = payload.disasterModeActive
    ? `<p style="margin:0 0 12px;padding:10px 14px;background:#EBFBF4;border:1px solid #00C878;border-radius:10px;color:#007E4B;font-weight:700;font-size:13px;">Disaster Mode Active: ${escapeHtml(payload.disasterEventName || 'Admin-Activated Event')}</p>`
    : '';

  const htmlBody = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:620px;margin:0 auto;background:#FFFFFF;border:1px solid #E2E8E5;border-radius:16px;overflow:hidden;">
      <div style="background:#111111;color:#FFFFFF;padding:22px 24px;">
        <div style="font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:#00C878;font-weight:700;">FAIR MED · SDG Innovation Challenge 2026</div>
        <h2 style="margin:6px 0 0;font-size:20px;color:#FFFFFF;">New Educational Demo Order: ${escapeHtml(payload.orderCode)}</h2>
      </div>
      <div style="padding:22px 24px;color:#1E2321;font-size:14px;line-height:1.5;">
        ${disasterLine}
        <p style="margin:0 0 12px;color:#555A57;font-size:12px;"><strong>Prototype Notice:</strong> This is an educational demo supply order. No real payment, medicine sale, or physical shipment occurred.</p>
        <p style="margin:0 0 6px;"><strong>Recipient:</strong> ${escapeHtml(payload.customerName)}</p>
        <p style="margin:0 0 6px;"><strong>Phone:</strong> +91 ${escapeHtml(payload.customerPhone)}</p>
        <p style="margin:0 0 14px;"><strong>Demo Address:</strong> ${escapeHtml(payload.deliveryAddress || '')}, ${escapeHtml(payload.city || '')} — ${escapeHtml(payload.pincode || '')}</p>
        <table style="width:100%;border-collapse:collapse;border:1px solid #E2E8E5;font-size:13px;">
          <thead>
            <tr style="background:#F6F8F7;">
              <th style="padding:8px 12px;text-align:left;color:#555A57;">Supply Item</th>
              <th style="padding:8px 12px;text-align:center;color:#555A57;">Qty</th>
              <th style="padding:8px 12px;text-align:right;color:#555A57;">Demo Rate</th>
              <th style="padding:8px 12px;text-align:right;color:#555A57;">Subtotal</th>
            </tr>
          </thead>
          <tbody>${itemRowsHtml}</tbody>
        </table>
        <p style="margin:14px 0 0;font-size:16px;font-weight:800;color:#111111;text-align:right;">
          Demo Total: ₹${Number(payload.grandTotal || 0).toFixed(2)}
        </p>
      </div>
    </div>
  `;

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [adminEmail],
        subject: `[FAIR MED Demo Order] ${payload.orderCode} — ${payload.customerName}`,
        html: htmlBody
      })
    });

    const result = await response.json().catch(() => ({}));

    if (!response.ok) {
      return {
        statusCode: 502,
        headers,
        body: JSON.stringify({
          sent: false,
          error: result.message || result.error || `Email provider returned HTTP ${response.status}.`
        })
      };
    }

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        sent: true,
        emailId: result.id || null,
        message: 'Admin notification email sent via Resend.'
      })
    };
  } catch (err) {
    return {
      statusCode: 502,
      headers,
      body: JSON.stringify({
        sent: false,
        error: `Failed to reach email provider: ${err.message || 'Network error'}`
      })
    };
  }
};
