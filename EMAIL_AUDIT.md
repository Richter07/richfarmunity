# Audit des envois d’emails

Audit du dépôt RichFarmUnity réalisé le 12 décembre 2026.

## Fichiers et flux concernés

- `index.html`
  - Inscription : `sb.auth.signUp` laisse Supabase Auth envoyer le message de confirmation.
  - Mot de passe oublié : `sb.auth.resetPasswordForEmail` envoie le lien de réinitialisation demandé par l’utilisateur.
  - Nouvelle annonce d’achat : appel authentifié à `admin-notify`. Il ne fournit aucun destinataire au navigateur.
  - Aucun autre envoi d’email applicatif n’est présent dans l’interface.
- `supabase/config.toml`
  - Active la confirmation email à l’inscription. Cette configuration doit aussi être appliquée au projet Supabase hébergé.
- `supabase/functions/admin-notify/index.ts`
  - Seul envoi applicatif : aux adresses de profils `is_admin = true`, pour une nouvelle annonce d’achat, une inscription ou une demande institutionnelle.
  - Nécessite `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `ADMIN_NOTIFY_WEBHOOK_SECRET` et des emails administrateur valides dans `profiles`.
- `supabase/migrations/20261212000100_scheduled_formations_notifications.sql`
  - Appelle `admin-notify` à la création d’un profil ou d’une annonce d’achat via `pg_net`. Le secret partagé doit être enregistré dans Supabase Vault sous `admin_notify_webhook_secret` et comme secret Edge Function `ADMIN_NOTIFY_WEBHOOK_SECRET`.

Les autres emails liés à l’authentification (confirmation d’adresse et réinitialisation de mot de passe) sont conservés : ce sont les seuls emails destinés aux utilisateurs, nécessaires à la sécurité du compte. Aucun email marketing ou de notification ordinaire n’est envoyé aux utilisateurs. Les notifications fonctionnelles sont internes au site.

## Mise en service

1. Appliquer les migrations Supabase et déployer les fonctions `admin-notify` et `publish-scheduled-formations`.
2. Activer « Confirm email » pour le fournisseur Email Supabase Auth, déployer `supabase/config.toml`, puis vérifier la configuration des URLs de redirection et du modèle de confirmation.
3. Configurer `RESEND_API_KEY`, `RESEND_FROM_EMAIL` et le même secret aléatoire `ADMIN_NOTIFY_WEBHOOK_SECRET` dans les secrets Edge Functions.
4. Enregistrer ce secret dans Supabase Vault avec le nom `admin_notify_webhook_secret`.
5. Vérifier que les profils des administrateurs ont un champ `email` valide et que le domaine expéditeur est autorisé par Resend.

Le dépôt ne contient pas les secrets du fournisseur email et aucun déploiement distant n’a été effectué pendant cet audit.
