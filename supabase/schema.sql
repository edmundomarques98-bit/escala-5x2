-- Controle de Escala 5x2 · 42h
-- Cole este arquivo inteiro no Supabase: SQL Editor → New query → Run.
-- O primeiro login no sistema vira administrador automaticamente.

create extension if not exists pgcrypto;

-- Filiais -------------------------------------------------------------
create table if not exists public.filiais (
  codigo text primary key,
  nome   text not null unique,
  ordem  int  not null default 0
);

-- Quem pode entrar no sistema (RH). Login sem e-mail nesta lista não vê nada.
create table if not exists public.rh_usuarios (
  email     text primary key,
  nome      text,
  admin     boolean not null default false,
  criado_em timestamptz not null default now()
);

-- Colaboradores: uma linha por pessoa, com a escala fixa da semana em "dias".
-- dias = {"Seg": ["07:00","11:00","13:00","17:30"], ..., "Sáb": ["07:00","","","13:00"]}
-- Dia ausente = folga. Domingo é folga para todos.
create table if not exists public.colaboradores (
  id             uuid primary key default gen_random_uuid(),
  filial         text not null references public.filiais (nome) on update cascade,
  unidade        text not null default 'Loja' check (unidade in ('Loja', 'Depósito')),
  setor          text not null default '',
  nome           text not null,
  dias           jsonb not null default '{}'::jsonb,
  atualizado_em  timestamptz not null default now(),
  atualizado_por text,
  unique (filial, unidade, nome)
);

-- Histórico de alterações (preenchido automaticamente).
create table if not exists public.historico (
  id             bigint generated always as identity primary key,
  em             timestamptz not null default now(),
  por            text,
  acao           text not null,
  colaborador_id uuid,
  filial         text,
  unidade        text,
  nome           text,
  antes          jsonb,
  depois         jsonb
);
create index if not exists historico_em_idx on public.historico (em desc);

-- Permissões ------------------------------------------------------------
create or replace function public.is_rh() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from rh_usuarios where lower(email) = lower(auth.jwt() ->> 'email'));
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from rh_usuarios where lower(email) = lower(auth.jwt() ->> 'email') and admin);
$$;

-- Carimbo de quem alterou + histórico ----------------------------------
create or replace function public.colab_carimbo() returns trigger
language plpgsql as $$
begin
  new.atualizado_em := now();
  new.atualizado_por := auth.jwt() ->> 'email';
  return new;
end $$;

create or replace function public.colab_historico() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if tg_op = 'UPDATE' and to_jsonb(old) - 'atualizado_em' - 'atualizado_por' = to_jsonb(new) - 'atualizado_em' - 'atualizado_por' then
    return null;
  end if;
  insert into historico (por, acao, colaborador_id, filial, unidade, nome, antes, depois)
  values (auth.jwt() ->> 'email',
          case tg_op when 'INSERT' then 'incluiu' when 'UPDATE' then 'alterou' else 'excluiu' end,
          r.id, r.filial, r.unidade, r.nome,
          case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end);
  return null;
end $$;

drop trigger if exists colab_carimbo on public.colaboradores;
create trigger colab_carimbo before insert or update on public.colaboradores
  for each row execute function public.colab_carimbo();

drop trigger if exists colab_historico on public.colaboradores;
create trigger colab_historico after insert or update or delete on public.colaboradores
  for each row execute function public.colab_historico();

-- Row Level Security ------------------------------------------------------
alter table public.filiais       enable row level security;
alter table public.rh_usuarios   enable row level security;
alter table public.colaboradores enable row level security;
alter table public.historico     enable row level security;

drop policy if exists filiais_ler on public.filiais;
create policy filiais_ler on public.filiais for select to authenticated using (public.is_rh());
drop policy if exists filiais_admin on public.filiais;
create policy filiais_admin on public.filiais for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists rh_ler on public.rh_usuarios;
create policy rh_ler on public.rh_usuarios for select to authenticated using (public.is_rh());
drop policy if exists rh_admin on public.rh_usuarios;
create policy rh_admin on public.rh_usuarios for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists colab_ler on public.colaboradores;
create policy colab_ler on public.colaboradores for select to authenticated using (public.is_rh());
drop policy if exists colab_incluir on public.colaboradores;
create policy colab_incluir on public.colaboradores for insert to authenticated with check (public.is_rh());
drop policy if exists colab_alterar on public.colaboradores;
create policy colab_alterar on public.colaboradores for update to authenticated using (public.is_rh()) with check (public.is_rh());
drop policy if exists colab_excluir on public.colaboradores;
create policy colab_excluir on public.colaboradores for delete to authenticated using (public.is_rh());

drop policy if exists hist_ler on public.historico;
create policy hist_ler on public.historico for select to authenticated using (public.is_rh());

-- As 23 filiais -----------------------------------------------------------
insert into public.filiais (codigo, nome, ordem) values
  ('F01', 'Acopiara', 1), ('F02', 'Piquet Carneiro', 2), ('F03', 'Milhã', 3), ('F04', 'Solonópole', 4),
  ('F05', 'Irapuan Pinheiro', 5), ('F06', 'Catarina', 6), ('F07', 'Quixelô', 7), ('F08', 'Jucás', 8),
  ('F09', 'Pedra Branca', 9), ('F10', 'Cariús', 10), ('F11', 'Tauá', 11), ('F12', 'Saboeiro', 12),
  ('F13', 'Senador Pompeu', 13), ('F14', 'Quixeramobim', 14), ('F15', 'Iguatu', 15), ('F16', 'Várzea Alegre', 16),
  ('F17', 'Icó', 17), ('F18', 'Crato', 18), ('F19', 'Juazeiro do Norte I', 19), ('F20', 'Juazeiro do Norte II', 20),
  ('F21', 'Boa Viagem', 21), ('F22', 'Parambu', 22), ('F23', 'Mombaça', 23)
on conflict (codigo) do nothing;

-- Primeiro acesso: enquanto a lista do RH estiver vazia, o primeiro login vira administrador.
create or replace function public.reivindicar_admin() returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.jwt() ->> 'email' is null or exists (select 1 from rh_usuarios) then return false; end if;
  insert into rh_usuarios (email, nome, admin) values (lower(auth.jwt() ->> 'email'), 'Administrador', true);
  return true;
end $$;
revoke all on function public.reivindicar_admin() from public, anon;
grant execute on function public.reivindicar_admin() to authenticated;
