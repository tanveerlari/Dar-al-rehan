/**
 * Secure Fast2SMS WhatsApp Business Template Sender
 * Internal server-side module only (not a public Netlify HTTP endpoint).
 */

const FAST2SMS_WA_ENDPOINT = "https://www.fast2sms.com/dev/whatsapp";
const REQUEST_TIMEOUT_MS = 5000;

/**
 * Mask a phone number for safe logging (never log full PII).
 * @param {string} phone - 10-digit phone number
 * @returns {string}
 */
function maskPhone(phone) {
  return `******${phone.slice(-4)}`;
}

/**
 * Sanitize template variable values to prevent Fast2SMS `|` delimiter injection
 * or control-character issues.
 * @param {string} value
 * @param {string} fallback
 * @returns {string}
 */
function sanitizeVariable(value, fallback = "Valued Guest") {
  const cleaned = String(value || "")
    .replace(/[|\r\n\t]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 50);

  return cleaned || fallback;
}

/**
 * Validate that a media URL (if provided) is a safe HTTPS URL.
 * @param {string} rawUrl
 * @returns {string}
 */
function sanitizeMediaUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" ? parsed.toString() : "";
  } catch {
    return "";
  }
}

/**
 * Send a pre-approved Dar Al Rehan WhatsApp welcome template via Fast2SMS.
 * Designed to fail gracefully so OTP verification is never blocked.
 *
 * @param {{ phone: string, name?: string }} params
 * @returns {Promise<{ sent: boolean, skipped?: boolean, requestId?: string }>}
 */
export async function sendWhatsAppWelcomeTemplate({ phone, name = "" }) {
  const cleanPhone = String(phone || "").replace(/\D/g, "").slice(-10);
  if (!/^\d{10}$/.test(cleanPhone)) {
    return { sent: false, skipped: true };
  }

  const apiKey = (process.env.FAST2SMS_API_KEY || "").trim();
  const phoneNumberId = (process.env.FAST2SMS_WA_PHONE_NUMBER_ID || "").trim();
  const messageId = (process.env.FAST2SMS_WA_TEMPLATE_ID || "").trim();
  const mediaUrl = sanitizeMediaUrl(process.env.FAST2SMS_WA_MEDIA_URL);

  // Skip gracefully if WhatsApp template credentials are not yet configured
  if (!apiKey || !phoneNumberId || !messageId) {
    console.info("[WhatsApp Welcome] Skipped: Fast2SMS WhatsApp env vars not configured.");
    return { sent: false, skipped: true };
  }

  const customerName = sanitizeVariable(name, "Valued Guest");

  const query = new URLSearchParams({
    message_id: messageId,
    phone_number_id: phoneNumberId,
    numbers: cleanPhone,
    variables_values: customerName,
  });

  if (mediaUrl) {
    query.set("media_url", mediaUrl);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${FAST2SMS_WA_ENDPOINT}?${query.toString()}`, {
      method: "GET",
      headers: {
        authorization: apiKey,
        Accept: "application/json",
      },
      signal: controller.signal,
    });

    const data = await response.json().catch(() => ({}));

    if (response.ok && (data.status === true || data.return === true)) {
      console.info(
        `[WhatsApp Welcome] Sent to ${maskPhone(cleanPhone)} (request_id: ${data.request_id || "n/a"})`
      );
      return { sent: true, requestId: data.request_id || undefined };
    }

    console.warn(
      `[WhatsApp Welcome] Provider rejected for ${maskPhone(cleanPhone)} (HTTP ${response.status})`
    );
    return { sent: false };
  } catch (err) {
    const reason = err?.name === "AbortError" ? "timeout" : "network_error";
    console.warn(`[WhatsApp Welcome] Failed for ${maskPhone(cleanPhone)}: ${reason}`);
    return { sent: false };
  } finally {
    clearTimeout(timeoutId);
  }
}
