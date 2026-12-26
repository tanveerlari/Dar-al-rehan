import { createClient } from "@supabase/supabase-js";

const FAST2SMS_WALLET_ENDPOINT = "https://www.fast2sms.com/dev/wallet";
const REQUEST_TIMEOUT_MS = 5000;

export async function handler(event) {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Content-Type": "application/json",
  };

  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 200, headers, body: JSON.stringify({ message: "OK" }) };
  }

  if (event.httpMethod !== "GET" && event.httpMethod !== "POST") {
    return { statusCode: 405, headers, body: JSON.stringify({ success: false, error: "Method Not Allowed" }) };
  }

  try {
    // Require authenticated Admin session
    const authHeader = event.headers?.authorization || event.headers?.Authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

    if (!token) {
      return {
        statusCode: 401,
        headers,
        body: JSON.stringify({ success: false, message: "Unauthorized." }),
      };
    }

    const supabaseUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "").trim();
    const supabaseKey = (
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      ""
    ).trim();

    if (!supabaseUrl || !supabaseKey) {
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({ success: false, message: "Server auth configuration missing." }),
      };
    }

    const supabase = createClient(supabaseUrl, supabaseKey);
    const { data: userData, error: authError } = await supabase.auth.getUser(token);
    if (authError || !userData?.user) {
      return {
        statusCode: 401,
        headers,
        body: JSON.stringify({ success: false, message: "Invalid or expired admin session." }),
      };
    }

    const apiKey = (process.env.FAST2SMS_API_KEY || "").trim();
    if (!apiKey) {
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({ success: false, message: "FAST2SMS_API_KEY is not configured." }),
      };
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(FAST2SMS_WALLET_ENDPOINT, {
        method: "POST",
        headers: {
          authorization: apiKey,
          Accept: "application/json",
        },
        signal: controller.signal,
      });

      const data = await response.json().catch(() => ({}));
      const walletAmount = Number(data?.wallet);

      if (!response.ok || data?.return === false || Number.isNaN(walletAmount)) {
        console.warn(`[sms-balance] Fast2SMS rejected wallet check (HTTP ${response.status})`);
        return {
          statusCode: 502,
          headers,
          body: JSON.stringify({ success: false, message: "Unable to fetch SMS wallet balance." }),
        };
      }

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          wallet: walletAmount,
        }),
      };
    } finally {
      clearTimeout(timeoutId);
    }
  } catch (err) {
    const reason = err?.name === "AbortError" ? "timeout" : "server_error";
    console.error(`[sms-balance] Error: ${reason}`);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ success: false, message: "Failed to check SMS wallet balance." }),
    };
  }
}
