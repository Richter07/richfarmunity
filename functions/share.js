const SUPABASE_URL = "https://eablggolxlmnquryqztp.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_mz6zfBMh-JYYJpe5cVZ46g_bdmF-SWd";
const SITE_URL = "https://richfarmunity.com";
const DEFAULT_IMAGE = SITE_URL + "/icon-512.png";

function escapeHtml(str) {
  return String(str || "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function absolutePublicImage(value) {
  if (!value) return null;
  try {
    const url = new URL(value, SITE_URL);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const id = url.searchParams.get("id") || "";
  const typeParam = url.searchParams.get("type");
  const type = (typeParam === "formation" || typeParam === "publicite") ? typeParam : "publication";

  const view = type === "formation" ? "formations" : (type === "publicite" ? "formations" : "publications");
  const destinationUrl = new URL("/", SITE_URL);
  destinationUrl.searchParams.set("view", view);
  if (id) destinationUrl.searchParams.set(type === "publicite" ? "publicite" : "id", id);
  const destination = destinationUrl.toString();
  const canonicalUrl = new URL("/share", SITE_URL);
  if (type !== "publication") canonicalUrl.searchParams.set("type", type);
  if (id) canonicalUrl.searchParams.set("id", id);
  const shareUrl = canonicalUrl.toString();

  let titre = "Rĩch Farm Unity";
  let description = "Découvre Rĩch Farm Unity, la plateforme agricole béninoise.";
  if (type === "formation") description = "Découvre cette formation sur Rĩch Farm Unity, la plateforme agricole béninoise.";
  if (type === "publication") description = "Découvre cette annonce sur Rĩch Farm Unity, la plateforme agricole béninoise.";
  if (type === "publicite") description = "Une publicité partenaire sur Rĩch Farm Unity, la plateforme agricole béninoise.";
  let image = DEFAULT_IMAGE;

  if (id) {
    try {
      const table = type === "formation" ? "formations" : (type === "publicite" ? "publicites" : "publications");
      const selectFields = type === "formation"
        ? "titre,contenu,description,media_url,media_type,image_url,images,status,publish_at"
        : type === "publicite"
        ? "annonceur,image_url,lien"
        : "titre,description,prix,localisation,photos,photo_url,type_annonce,created_at";
      const expiration = `or=${encodeURIComponent(`(expire_at.is.null,expire_at.gt.${new Date().toISOString()})`)}`;
      const filtre = type === "publicite"
        ? `&actif=is.true&${expiration}`
        : (type === "formation"
          ? `&status=eq.published&publish_at=lte.${encodeURIComponent(new Date().toISOString())}`
          : `&approuve=is.true&statut_moderation=eq.publiee&${expiration}`);

      const res = await fetch(
        `${SUPABASE_URL}/rest/v1/${table}?id=eq.${encodeURIComponent(id)}&select=${selectFields}${filtre}`,
        { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` } }
      );
      if (res.ok) {
        const rows = await res.json();
        const p = rows && rows[0];
        if (p) {
          if (type === "formation") {
            titre = p.titre || titre;
            const shortDescription = p.description || p.contenu;
            if (shortDescription) description = String(shortDescription).replace(/\s+/g, " ").slice(0, 200);
            let images = p.images;
            if (typeof images === "string") {
              try { images = JSON.parse(images); } catch { images = []; }
            }
            const coverImage = Array.isArray(images) && images.length ? images[0] : p.image_url;
            image = absolutePublicImage(coverImage) ||
              (p.media_type !== "video" ? absolutePublicImage(p.media_url) : null) ||
              DEFAULT_IMAGE;
          } else if (type === "publicite") {
            titre = p.annonceur || titre;
            image = absolutePublicImage(p.image_url) || DEFAULT_IMAGE;
          } else {
            titre = p.titre || titre;
            const bits = [];
            if (p.prix) bits.push(`Prix : ${p.prix}`);
            if (p.localisation) bits.push(`Lieu : ${p.localisation}`);
            if (p.description) bits.push(p.description);
            if (bits.length) description = bits.join(" · ");
            const photos = Array.isArray(p.photos) ? p.photos : [];
            const photo = photos.length ? photos[0] : p.photo_url;
            image = absolutePublicImage(photo) || DEFAULT_IMAGE;
          }
        }
      }
    } catch (e) {
      console.error("Could not build the share preview", e);
    }
  }

  image = absolutePublicImage(image) || DEFAULT_IMAGE;
  const html = `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<title>${escapeHtml(titre)} — Rĩch Farm Unity</title>
<link rel="canonical" href="${escapeHtml(shareUrl)}">
<meta property="og:type" content="${type === "publicite" ? "website" : "article"}">
<meta property="og:site_name" content="Rĩch Farm Unity">
<meta property="og:title" content="${escapeHtml(titre)} — Rĩch Farm Unity">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:image" content="${escapeHtml(image)}">
<meta property="og:url" content="${escapeHtml(shareUrl)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(titre)} — Rĩch Farm Unity">
<meta name="twitter:description" content="${escapeHtml(description)}">
<meta name="twitter:image" content="${escapeHtml(image)}">
<script>window.location.replace(${JSON.stringify(destination).replace(/</g, "\\u003c")});</script>
</head>
<body>
<p>Redirection vers Rĩch Farm Unity… <a href="${escapeHtml(destination)}">Cliquez ici si rien ne se passe</a>.</p>
</body>
</html>`;

  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=UTF-8", "Cache-Control": "public, max-age=300" }
  });
}
