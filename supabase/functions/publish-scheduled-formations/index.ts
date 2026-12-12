import { createClient } from "npm:@supabase/supabase-js@2.49.1";

Deno.serve(async (request) => {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("Required scheduled-publication secrets are missing");
    return Response.json({ error: "Function is not configured" }, { status: 500 });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const now = new Date().toISOString();
  const { data: dueFormations, error: selectError } = await supabase
    .from("formations")
    .select("id")
    .eq("status", "scheduled")
    .lte("publish_at", now);

  if (selectError) {
    console.error("Could not load scheduled formations", selectError);
    return Response.json({ error: "Could not load scheduled formations" }, { status: 500 });
  }

  const ids = (dueFormations ?? []).map(({ id }) => id);
  if (!ids.length) {
    return Response.json({ status: "processed", published: 0 });
  }

  const { data: published, error: updateError } = await supabase
    .from("formations")
    .update({ status: "published" })
    .in("id", ids)
    .eq("status", "scheduled")
    .lte("publish_at", now)
    .select("id");

  if (updateError) {
    console.error("Could not publish due formations", updateError);
    return Response.json({ error: "Could not publish due formations" }, { status: 500 });
  }

  return Response.json({ status: "processed", published: published?.length ?? 0 });
});
