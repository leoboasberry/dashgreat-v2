-- Público "Clientes Ativos" sincronizado no Meta (briefing de 25/11/2026).
-- A lista vem do CRM (eventos em public.events): deal_won ativa o cliente; eventos de
-- cancelamento (ver cancel_event_types) desativam.

create table if not exists public.crm_clients (
  client_key     text primary key,            -- conta do CRM (deal.account) ou deal_id
  status         text not null default 'active' check (status in ('active', 'cancelled')),
  company        text,
  city           text,
  state          text,
  zip            text,
  deal_ids       text[] not null default '{}',
  won_at         timestamptz,
  cancelled_at   timestamptz,
  contacts_count int not null default 0,
  synced_at      timestamptz not null default now()
);
create index if not exists crm_clients_status_idx on public.crm_clients (status);

create table if not exists public.crm_client_contacts (
  id          bigserial primary key,
  client_key  text not null references public.crm_clients(client_key) on delete cascade,
  email       text,
  phone_e164  text,
  first_name  text,
  last_name   text,
  source      text not null,                   -- deal_contacts | deal_lead | crm_event | lp_lead | enrichment
  unique (client_key, email, phone_e164, first_name, last_name)
);
create index if not exists crm_client_contacts_client_idx on public.crm_client_contacts (client_key);

create table if not exists public.meta_audience_config (
  id                 int primary key default 1 check (id = 1),
  enabled            boolean not null default false,
  access_token       text,
  graph_version      text not null default 'v24.0',
  audience_name      text not null default '[AUTO] Clientes Ativos - CRM',
  cancel_event_types text[] not null default array['contract_cancelled', 'contract_canceled', 'churn', 'client_churned', 'customer_churned', 'cancelamento'],
  max_drop_pct       int not null default 20,
  alert_webhook_url  text,
  last_run_at        timestamptz,
  updated_at         timestamptz not null default now()
);
insert into public.meta_audience_config (id) values (1) on conflict do nothing;

create table if not exists public.meta_audience_accounts (
  ad_account_id  text primary key,
  name           text not null,
  enabled        boolean not null default true,
  audience_id    text,
  last_status    text,
  last_error     text,
  last_sync_at   timestamptz,
  last_num_received        int,
  last_num_invalid_entries int
);
insert into public.meta_audience_accounts (ad_account_id, name) values
  ('1913550466715487', 'Berry Consult Lab'),
  ('1092752566499988', '00 - Captação & Remarketing'),
  ('1747561469696269', '01 - Nutrição'),
  ('1614598560336320', '02 - Distribuição'),
  ('358949595095229',  'Anúncios Berry Consultoria')
on conflict do nothing;

create table if not exists public.meta_audience_runs (
  id              bigserial primary key,
  started_at      timestamptz not null default now(),
  finished_at     timestamptz,
  trigger         text not null,               -- cron | manual | preview
  mode            text not null,               -- preview | sync
  status          text not null default 'running', -- running | success | partial | blocked | error | preview
  active_clients  int,
  contacts_rows   int,
  coverage        jsonb,                       -- % de linhas com cada identificador
  accounts        jsonb,                       -- resultado por conta
  alert           text,
  error           text
);
create index if not exists meta_audience_runs_started_idx on public.meta_audience_runs (started_at desc);

alter table public.crm_clients enable row level security;
alter table public.crm_client_contacts enable row level security;
alter table public.meta_audience_config enable row level security;   -- sem política: só service role
alter table public.meta_audience_accounts enable row level security;
alter table public.meta_audience_runs enable row level security;

drop policy if exists crm_clients_anon_read on public.crm_clients;
create policy crm_clients_anon_read on public.crm_clients for select to anon, authenticated using (true);
drop policy if exists meta_audience_accounts_anon_read on public.meta_audience_accounts;
create policy meta_audience_accounts_anon_read on public.meta_audience_accounts for select to anon, authenticated using (true);
drop policy if exists meta_audience_runs_anon_read on public.meta_audience_runs;
create policy meta_audience_runs_anon_read on public.meta_audience_runs for select to anon, authenticated using (true);
-- crm_client_contacts (dados pessoais) fica sem política: o dash lê só agregados pela função.

-- Rotina diária às 06:00 BRT (09:00 UTC).
select cron.unschedule('meta-audience-daily') where exists (select 1 from cron.job where jobname = 'meta-audience-daily');
select cron.schedule('meta-audience-daily', '0 9 * * *', $$
  select net.http_post(
    url     := 'https://nujbmgzimpizxiehfzos.supabase.co/functions/v1/meta-audience-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im51amJtZ3ppbXBpenhpZWhmem9zIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzM5MzA5NDksImV4cCI6MjA4OTUwNjk0OX0.180HgC6Ybs6ysVDdBy1tlumSu2Ef6lW8qx2GpioUfG0'
    ),
    body    := '{"action":"sync","trigger":"cron"}'::jsonb,
    timeout_milliseconds := 150000
  );
$$);
