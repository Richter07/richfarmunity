alter table public.prix_marche
  add column if not exists statut text,
  add column if not exists is_validated boolean;

update public.prix_marche
set is_validated = coalesce(approuve, false),
    statut = case
      when coalesce(rejete, false) then 'refuse'
      when coalesce(approuve, false) then 'valide'
      else 'en_attente'
    end;

update public.prix_marche
set categorie = 'Céréales'
where lower(btrim(produit)) in ('sorgho','mais','maïs','riz','mil');

update public.prix_marche
set categorie = 'Légumes'
where lower(btrim(produit)) in ('oignon','tomate','piment','gombo','chou');

update public.prix_marche
set categorie = 'Tubercules'
where lower(btrim(produit)) in ('igname','manioc','patate','patate douce');

update public.prix_marche
set categorie = 'Légumineuses'
where lower(btrim(produit)) in ('haricot','soja','arachide','niébé','niebe');

create index if not exists prix_marche_statut_idx
  on public.prix_marche (statut);

create index if not exists prix_marche_is_validated_idx
  on public.prix_marche (is_validated);
