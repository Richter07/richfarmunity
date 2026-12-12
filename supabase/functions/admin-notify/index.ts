import { createClient } from "npm:@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type AdminNotificationRequest = {
  event?: string;
  profile_id?: string;
  publication_id?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function response(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, { status, headers: corsHeaders });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return response({ error: "Method not allowed" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const resendApiKey = Deno.env.get("RESEND_API_KEY");
  const fromEmail = Deno.env.get("RESEND_FROM_EMAIL");
  const webhookSecret = Deno.env.get("ADMIN_NOTIFY_WEBHOOK_SECRET");
  if (!supabaseUrl || !serviceRoleKey || !anonKey || !resendApiKey || !fromEmail) {
    console.error("Required admin email secrets are missing");
    return response({ error: "Admin email is not configured" }, 500);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch (error) {
    console.error("Invalid admin email request JSON", error);
    return response({ error: "Invalid JSON payload" }, 400);
  }
  if (!isRecord(rawBody)) {
    return response({ error: "Expected a JSON object" }, 400);
  }
  const payload = rawBody as AdminNotificationRequest;

  const authorization = request.headers.get("authorization") ?? "";
  const isWebhook = Boolean(webhookSecret) &&
    authorization === `Bearer ${webhookSecret}`;
  let authenticatedUserId: string | null = null;
  if (!isWebhook) {
    if (!authorization.startsWith("Bearer ")) {
      return response({ error: "Unauthorized" }, 401);
    }
    const userClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } },
    });
    const { data, error } = await userClient.auth.getUser();
    if (error || !data.user) {
      return response({ error: "Unauthorized" }, 401);
    }
    authenticatedUserId = data.user.id;
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  let subject = "";
  let text = "";

  if (payload.event === "purchase_moderation" && payload.publication_id && !isWebhook) {
    const { data: publication, error } = await supabase
      .from("publications")
      .select("id, user_id, titre, categorie, type_annonce, statut_moderation")
      .eq("id", payload.publication_id)
      .maybeSingle();
    if (error) {
      console.error("Could not load announcement for admin email", error);
      return response({ error: "Could not load announcement" }, 500);
    }
    if (!publication || publication.user_id !== authenticatedUserId ||
      publication.type_annonce !== "achat" ||
      publication.statut_moderation !== "en_attente") {
      return response({ error: "Announcement is not eligible for moderation email" }, 403);
    }
    subject = "Nouvelle annonce d’achat à valider";
    text = `Une annonce d’achat attend votre validation.\nTitre : ${publication.titre}\nCatégorie : ${publication.categorie}\nOuvrir la modération : https://richfarmunity.com/?view=moderation-achats`;
  } else if (isWebhook && payload.profile_id &&
    (payload.event === "new_registration" || payload.event === "institution_request")) {
    const { data: profile, error } = await supabase
      .from("profiles")
      .select("id, prenom, nom, email, type_acteur")
      .eq("id", payload.profile_id)
      .maybeSingle();
    if (error) {
      console.error("Could not load profile for admin email", error);
      return response({ error: "Could not load profile" }, 500);
    }
    if (!profile) {
      return response({ error: "Profile not found" }, 404);
    }
    const institutionRequest = payload.event === "institution_request";
    subject = institutionRequest
      ? "Demande de membre d’institution à valider"
      : "Nouvelle inscription sur Rich Farm Unity";
    text = `Un nouveau compte a été créé.\nNom : ${[profile.prenom, profile.nom].filter(Boolean).join(" ") || "Non renseigné"}\nEmail : ${profile.email || "Non renseigné"}\nType : ${profile.type_acteur || "Non renseigné"}\nOuvrir le tableau de bord : https://richfarmunity.com/?view=${institutionRequest ? "moderation" : "membres"}`;
  } else {
    return response({ error: "Unsupported admin notification event" }, 400);
  }

  const { data: admins, error: adminsError } = await supabase
    .from("profiles")
    .select("email")
    .eq("is_admin", true);
  if (adminsError) {
    console.error("Could not load administrator email addresses", adminsError);
    return response({ error: "Could not load administrators" }, 500);
  }
  const recipients = [...new Set((admins ?? [])
    .map(({ email }) => email)
    .filter((email): email is string => typeof email === "string" && email.includes("@")))];
  if (!recipients.length) {
    console.error("No administrator email address is configured in profiles");
    return response({ error: "No administrator email recipient is configured" }, 500);
  }

  const mailResponse = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from: fromEmail, to: recipients, subject, text }),
  });
  if (!mailResponse.ok) {
    const errorBody = await mailResponse.text();
    console.error("Administrator email provider rejected the request", mailResponse.status, errorBody);
    return response({ error: "Email provider rejected the request" }, 502);
  }

  return response({ status: "sent", recipients: recipients.length });
});
