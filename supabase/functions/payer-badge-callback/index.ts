import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const jsonHeaders = { "Content-Type": "application/json" };
const ADMIN_WHATSAPP = "2290146471497";

Deno.serve(async (req) => {
  try {
    if (req.method !== "GET" && req.method !== "POST") {
      return new Response(JSON.stringify({ ok: false, error: "Méthode non autorisée" }), {
        status: 405,
        headers: { ...jsonHeaders, Allow: "GET, POST" },
      });
    }

    const payload = req.method === "POST" ? await req.json() : {};
    const query = new URL(req.url).searchParams;
    const received = payload.transaction || payload.data?.transaction || payload.data || payload;
    const transactionId = String(
      received.id ||
        received.transaction_id ||
        payload.transaction_id ||
        payload.entity?.id ||
        payload.object?.id ||
        payload.id ||
        query.get("id") ||
        query.get("transaction_id") ||
        "",
    );
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(transactionId)) {
      return new Response(JSON.stringify({ ok: false, error: "Identifiant de transaction invalide" }), {
        status: 400,
        headers: jsonHeaders,
      });
    }

    const fedapaySecret = Deno.env.get("FEDAPAY_SECRET_KEY");
    if (!fedapaySecret) throw new Error("FEDAPAY_SECRET_KEY manquant");

    const verificationResponse = await fetch(
      `https://api.fedapay.com/v1/transactions/${encodeURIComponent(transactionId)}`,
      { headers: { Authorization: `Bearer ${fedapaySecret}`, Accept: "application/json" } },
    );
    const verificationBody = await verificationResponse.json();
    if (!verificationResponse.ok) {
      console.error("FedaPay transaction verification failed", verificationResponse.status);
      return new Response(JSON.stringify({ ok: false, error: "Vérification du paiement impossible" }), {
        status: 502,
        headers: jsonHeaders,
      });
    }

    const transaction =
      verificationBody["v1/transaction"] || verificationBody.transaction || verificationBody;
    const status = String(transaction.status || "").toLowerCase();
    const amount = Number(transaction.amount);
    const currency =
      typeof transaction.currency === "string" ? transaction.currency : transaction.currency?.iso;

    if (
      status !== "approved" ||
      amount !== 2000 ||
      String(currency).toUpperCase() !== "XOF"
    ) {
      return new Response(JSON.stringify({ ok: false, error: "Transaction non valide pour ce badge" }), {
        status: 403,
        headers: jsonHeaders,
      });
    }

    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: payment, error: paymentError } = await supabase
      .from("badge_payment_transactions")
      .select("user_id, amount, currency, status")
      .eq("transaction_id", transactionId)
      .maybeSingle();
    if (paymentError) throw paymentError;
    if (!payment || payment.amount !== 2000 || payment.currency !== "XOF") {
      return new Response(JSON.stringify({ ok: false, error: "Transaction de paiement inconnue" }), {
        status: 403,
        headers: jsonHeaders,
      });
    }

    const userId = payment.user_id;
    const userName = String(transaction.custom_metadata?.user_name || transaction.metadata?.user_name || "Utilisateur");
    if (payment.status !== "approved") {
      const { error: paymentUpdateError } = await supabase
        .from("badge_payment_transactions")
        .update({ status: "approved", paid_at: new Date().toISOString() })
        .eq("transaction_id", transactionId)
        .eq("status", "pending");
      if (paymentUpdateError) throw paymentUpdateError;
    }
    const { data: updatedProfile, error } = await supabase
      .from("profiles")
      .update({ badge_verifie: true, badge_paye_le: new Date().toISOString() })
      .eq("id", userId)
      .select("id")
      .maybeSingle();
    if (error) throw error;
    if (!updatedProfile) {
      return new Response(JSON.stringify({ ok: false, error: "Profil associé introuvable" }), {
        status: 404,
        headers: jsonHeaders,
      });
    }

    if (req.method === "GET") {
      const message = `Bonjour, je viens de payer 2000F pour le badge vérifié sur Rich Farm Unity. Je suis prêt pour la vérification. Mon nom : ${userName} - Mon ID : ${userId}`;
      return Response.redirect(
        `https://wa.me/${ADMIN_WHATSAPP}?text=${encodeURIComponent(message)}`,
        302,
      );
    }

    return new Response(JSON.stringify({ ok: true }), { headers: jsonHeaders });
  } catch (error) {
    console.error("payer-badge-callback error:", error);
    return new Response(JSON.stringify({ ok: false, error: "Erreur interne" }), {
      status: 500,
      headers: jsonHeaders,
    });
  }
});
