-- Microsoft Ads: leads do Bing vindos das Smart LPs + conversões offline disparadas pelo CRM.

create table if not exists bing_leads (
  id              uuid        primary key default gen_random_uuid(),
  id_formulario   text        unique,
  received_at     timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  lead_at         timestamptz,
  msclkid         text,
  email           text,
  email_norm      text,
  phone           text,
  phone_e164      text,
  name            text,
  company         text,
  segment         text,
  revenue         text,
  challenge       text,
  employees_band  text,
  product         text,
  pagina          text,
  origin          text,
  variation_slug  text,
  url             text,
  referer         text,
  ip              text,
  user_agent      text,
  os              text,
  country         text,
  state           text,
  city            text,
  utm_source      text,
  utm_medium      text,
  utm_campaign    text,
  utm_content     text,
  utm_term        text,
  gclid           text,
  fbclid          text,
  raw             jsonb       not null default '{}'
);

create index if not exists bing_leads_email_idx   on bing_leads (email_norm);
create index if not exists bing_leads_phone_idx   on bing_leads (phone_e164);
create index if not exists bing_leads_msclkid_idx on bing_leads (msclkid);
create index if not exists bing_leads_lead_at_idx on bing_leads (lead_at desc);

alter table bing_leads enable row level security;
create policy "anon_select" on bing_leads for select to anon using (true);
grant select on bing_leads to anon;

-- Configuração única. Sem policy para anon: credenciais só são lidas pelas Edge Functions.
create table if not exists msads_config (
  id                   int         primary key default 1 check (id = 1),
  enabled              boolean     not null default false,
  auto_dispatch        boolean     not null default true,
  customer_id          text,
  account_id           text,
  developer_token      text,
  client_id            text,
  client_secret        text,
  refresh_token        text,
  event_mapping        jsonb       not null default '{"mql":"MQL"}',
  currency             text        not null default 'BRL',
  lookback_days        int         not null default 30,
  last_dispatched_at   timestamptz,
  updated_at           timestamptz not null default now()
);

insert into msads_config (id) values (1) on conflict (id) do nothing;
alter table msads_config enable row level security;

-- Um registro por evento do CRM: garante envio único e mostra o resultado no dash.
create table if not exists msads_sent (
  event_id         text        primary key,
  event_type       text        not null,
  conversion_name  text        not null,
  event_ts         timestamptz,
  email_norm       text,
  bing_lead_id     uuid        references bing_leads(id) on delete set null,
  msclkid          text,
  match_keys       text[]      not null default '{}',
  status           text        not null check (status in ('success','error')),
  error            text,
  request          jsonb,
  response         jsonb,
  attempts         int         not null default 1,
  sent_at          timestamptz not null default now()
);

create index if not exists msads_sent_sent_at_idx on msads_sent (sent_at desc);

alter table msads_sent enable row level security;
create policy "anon_select" on msads_sent for select to anon using (true);
grant select on msads_sent to anon;

-- Rede de segurança: a cada 15 min reprocessa MQLs que chegaram por outro caminho ou falharam.
select cron.schedule(
  'msads-auto-dispatch',
  '*/15 * * * *',
  $$
  select net.http_post(
    url     := 'https://nujbmgzimpizxiehfzos.supabase.co/functions/v1/msads-dispatch',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im51amJtZ3ppbXBpenhpZWhmem9zIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzM5MzA5NDksImV4cCI6MjA4OTUwNjk0OX0.180HgC6Ybs6ysVDdBy1tlumSu2Ef6lW8qx2GpioUfG0'
    ),
    body    := '{"action":"auto"}'::jsonb
  );
  $$
);
