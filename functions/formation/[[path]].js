const SUPABASE_URL = "https://eablggolxlmnquryqztp.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_mz6zfBMh-JYYJpe5cVZ46g_bdmF-SWd";
const DEFAULT_IMAGE = "https://richfarmunity.com/photo-hero-1.jpg";

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[character]));
}

function publicImage(value) {
  if (!value) return null;
  try {
    const image = new URL(value);
    if (image.protocol !== "https:" || !/\.(jpe?g|png)$/i.test(image.pathname)) return null;
    return image.href;
  } catch {
    return null;
  }
}

export async function onRequestGet(context) {
  const requestUrl = new URL(context.request.url);
  const routeSegments = context.params.path;
  const routePath = Array.isArray(routeSegments) && routeSegments.length === 1 ? routeSegments[0] : "";
  if (!routePath.endsWith(".html")) {
    return new Response("Formation introuvable.", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=UTF-8" }
    });
  }
  const formationId = routePath.slice(0, -".html".length);
  if (!formationId) {
    return new Response("Formation introuvable.", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=UTF-8" }
    });
  }
  const destinationUrl = new URL("/", requestUrl.origin);
  destinationUrl.searchParams.set("view", "formations");
  destinationUrl.searchParams.set("id", formationId);

  let title = "Formation — Rĩch Farm Unity";
  let description = "Découvrez cette formation sur Rĩch Farm Unity.";
  let image = DEFAULT_IMAGE;
  const query = new URLSearchParams({
    id: `eq.${formationId}`,
    select: "titre,description,contenu,image_url,images,media_url,media_type,status,publish_at",
    status: "eq.published",
    publish_at: `lte.${new Date().toISOString()}`
  });

  try {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/formations?${query}`, {
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`
      }
    });
    if (!response.ok) throw new Error(`Supabase a répondu avec le statut ${response.status}`);
    const rows = await response.json();
    const formation = rows[0];
    if (!formation) {
      return new Response("Formation introuvable.", {
        status: 404,
        headers: { "Content-Type": "text/plain; charset=UTF-8" }
      });
    }

    title = formation.titre || title;
    description = String(formation.description || formation.contenu || description)
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 500);
    let images = formation.images;
    if (typeof images === "string") {
      try { images = JSON.parse(images); }
      catch (error) {
        console.error("La liste des images de formation est invalide", error);
        images = [];
      }
    }
    const candidates = [
      ...(Array.isArray(images) ? images : []),
      formation.image_url,
      formation.media_type !== "video" ? formation.media_url : null
    ];
    image = candidates.map(publicImage).find(Boolean) || DEFAULT_IMAGE;
  } catch (error) {
    console.error("Impossible de générer l’aperçu Open Graph de la formation", error);
    return new Response("Aperçu de formation temporairement indisponible.", {
      status: 502,
      headers: { "Content-Type": "text/plain; charset=UTF-8", "Cache-Control": "no-store" }
    });
  }

  const html = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} — Rĩch Farm Unity</title>
<meta property="og:type" content="article">
<meta property="og:site_name" content="Rĩch Farm Unity">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:image" content="${escapeHtml(image)}">
<meta property="og:url" content="${escapeHtml(requestUrl.href)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(title)}">
<meta name="twitter:description" content="${escapeHtml(description)}">
<meta name="twitter:image" content="${escapeHtml(image)}">
<script>window.location.replace(${JSON.stringify(destinationUrl.href).replace(/</g, "\\u003c")});</script>
</head>
<body>
<p>Redirection vers la formation… <a href="${escapeHtml(destinationUrl.href)}">Ouvrir cette formation</a>.</p>
</body>
</html>`;

  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=UTF-8",
      "Cache-Control": "public, max-age=300"
    }
  });
}
