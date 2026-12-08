alter table public.msads_config
  add column if not exists oauth_state text,
  add column if not exists oauth_state_at timestamptz,
  add column if not exists oauth_return_url text;
