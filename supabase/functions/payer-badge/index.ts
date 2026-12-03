const allowedOrigins = new Set([
  "https://richfarmunity.com",
  "https://www.richfarmunity.com",
]);

function corsHeaders(origin: string | null) {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json",
  };
  if (origin && allowedOrigins.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers.Vary = "Origin";
  }
  return headers;
}

const ADMIN_WHATSAPP = "2290146471497";

function verificationMessage(name: string, userId: string) {
  return `Bonjour, je viens de payer 2000F pour le badge vérifié sur Rich Farm Unity. Je suis prêt pour la vérification. Mon nom : ${name || "Utilisateur"} - Mon ID : ${userId}`;
}

function json(data: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(data), { status, headers: corsHeaders(origin) });
}

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  try {
    if (origin && !allowedOrigins.has(origin)) return json({ error: "Origine non autorisée" }, 403, origin);
    if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(origin) });
    if (req.method !== "POST") return json({ error: "Méthode non autorisée" }, 405, origin);

    const secret = Deno.env.get("FEDAPAY_SECRET_KEY");
    if (!secret) throw new Error("FEDAPAY_SECRET_KEY manquant");

    const authorization = req.headers.get("Authorization");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!authorization || !supabaseUrl || !supabaseAnonKey) {
      return json({ error: "Authentification requise" }, 401, origin);
    }
    const authClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authorization } },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser();
    if (authError || !authData.user) return json({ error: "Authentification requise" }, 401, origin);

    const userId = authData.user.id;
    const userName = String(
      authData.user.user_metadata?.prenom ||
      authData.user.user_metadata?.full_name ||
      authData.user.user_metadata?.name ||
      "Utilisateur"
    )
      .trim()
      .slice(0, 120);
    const webhookUrl = "https://eablggolxlmnquryqztp.supabase.co/functions/v1/payer-badge-callback";
    const whatsappRedirect = `https://wa.me/${ADMIN_WHATSAPP}?text=${encodeURIComponent(verificationMessage(userName, userId))}`;

    const response = await fetch("https://api.fedapay.com/v1/transactions", {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        description: "Badge vérifié Rich Farm Unity",
        amount: 2000,
        currency: { iso: "XOF" },
        callback_url: webhookUrl,
        return_url: whatsappRedirect,
        custom_metadata: { user_id: userId, user_name: userName },
      }),
    });
    const created = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(created?.message || JSON.stringify(created));

    const transactionId = created?.["v1/transaction"]?.id || created?.id || created?.transaction?.id;
    if (!transactionId) throw new Error("Identifiant de transaction FedaPay manquant");

    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!serviceRoleKey) throw new Error("SUPABASE_SERVICE_ROLE_KEY manquant");
    const serviceClient = createClient(supabaseUrl, serviceRoleKey);
    const { error: transactionError } = await serviceClient.from("badge_payment_transactions").insert({
      transaction_id: String(transactionId),
      user_id: userId,
      amount: 2000,
      currency: "XOF",
      status: "pending",
    });
    if (transactionError) throw new Error("Impossible d’enregistrer le paiement en attente.");

    const tokenResponse = await fetch(`https://api.fedapay.com/v1/transactions/${transactionId}/token`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
    });
    const tokenData = await tokenResponse.json().catch(() => ({}));
    if (!tokenResponse.ok) throw new Error(tokenData?.message || JSON.stringify(tokenData));

    const paymentUrl = tokenData?.url || tokenData?.token?.url;
    if (!paymentUrl) throw new Error("URL de paiement FedaPay manquante");

    return json({ url: paymentUrl }, 200, origin);
  } catch (error) {
    console.error("payer-badge error:", error);
    return json({ error: error instanceof Error ? error.message : String(error) }, 502, origin);
  }
});
