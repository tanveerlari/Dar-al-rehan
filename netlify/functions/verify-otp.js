import { createClient } from "@supabase/supabase-js";
import crypto from "crypto";
import { sendWhatsAppWelcomeTemplate } from "./_lib/whatsappWelcome.js";

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || "https://fxmyoxstqguhogrrqgha.supabase.co";
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZ4bXlveHN0cWd1aG9ncnJxZ2hhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg5Njk3NzEsImV4cCI6MjEwNDU0NTc3MX0.ZcS5cnKJke7xypI74lNMAXlg3XtQHvH7dXqA86bysXU";

function hashOtp(otp) {
  return crypto.createHash("sha256").update(otp).digest("hex");
}

export async function handler(event) {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json",
  };

  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 200, headers, body: JSON.stringify({ message: "OK" }) };
  }

  if (event.httpMethod !== "POST") {
    return { statusCode: 405, headers, body: JSON.stringify({ error: "Method Not Allowed" }) };
  }

  try {
    const { phone, otp, name } = JSON.parse(event.body || "{}");
    const cleanPhone = String(phone || "").replace(/\D/g, "").slice(-10);
    const cleanOtp = String(otp || "").trim();
    const customerName = String(name || "").trim();

    if (cleanPhone.length !== 10 || cleanOtp.length !== 6) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, message: "Invalid phone number or OTP format." }),
      };
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    // Fetch active OTP
    const { data: records, error } = await supabase
      .from("otp_codes")
      .select("*")
      .eq("phone", cleanPhone)
      .order("created_at", { ascending: false })
      .limit(1);

    if (error) {
      console.error("[Netlify verify-otp] DB read error:", error.code, error.message);
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({ success: false, message: "Server database error while verifying OTP." }),
      };
    }

    if (!records || records.length === 0) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, message: "No OTP request found for this number." }),
      };
    }

    const record = records[0];

    if (new Date(record.expires_at).getTime() < Date.now()) {
      await supabase.from("otp_codes").delete().eq("id", record.id);
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, message: "OTP has expired. Please request a new code." }),
      };
    }

    const inputHash = hashOtp(cleanOtp);
    if (inputHash !== record.otp_hash) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, message: "Invalid OTP code. Please check your SMS." }),
      };
    }

    // Success! Delete OTP
    await supabase.from("otp_codes").delete().eq("id", record.id);

    // Upsert verified customer with name
    const customerPayload = {
      phone: `+91${cleanPhone}`,
      status: "verified",
      last_verified_at: new Date().toISOString(),
    };
    if (customerName) {
      customerPayload.name = customerName;
    }

    const { error: upsertError } = await supabase.from("verified_customers").upsert(
      customerPayload,
      { onConflict: "phone" }
    );
    if (upsertError) {
      console.error("[Netlify verify-otp] verified_customers upsert error:", upsertError.code, upsertError.message);
    }

    // Send automated WhatsApp welcome template (non-blocking, server-side only)
    const whatsappResult = await sendWhatsAppWelcomeTemplate({
      phone: cleanPhone,
      name: customerName,
    });

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        success: true,
        message: "Phone number verified successfully!",
        phone: `+91${cleanPhone}`,
        whatsappSent: Boolean(whatsappResult?.sent),
      }),
    };
  } catch (error) {
    console.error("[Netlify verify-otp Error]:", error);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ success: false, message: error.message || "Server error verifying OTP." }),
    };
  }
}
