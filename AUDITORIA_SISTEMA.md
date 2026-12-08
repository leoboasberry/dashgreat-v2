# Auditoria Técnica do Sistema — Berry Dashboard de Performance

> **Data da auditoria:** 2026-08-26  
> **Repositório auditado:** `/Users/uptalk/Desktop/Clientes/Berry/Dashboard Lovable`  
> **Branch:** `main`  
> **Metodologia:** inspeção direta de todos os arquivos de código, migrações, Edge Functions e arquivos de configuração. O que não for inspecionável (estado de produção em tempo real, Supabase Vault, banco Railway além do schema) será declarado explicitamente.

---

## 1. Visão Geral do Sistema

### O que o sistema faz

O sistema é um **dashboard interno de performance de marketing e vendas** da Berry Consultoria. Ele consolida dados de três fontes em uma única interface:

1. **GreatPages** — páginas de captura (visitas, conversões, leads)
2. **Windsor.ai** — gastos em mídia paga (Meta Ads, Google Ads, e outros datasources)
3. **Supabase (tabela `events`)** — eventos de CRM (MQL, SQL, Oportunidade, Reunião, Ganho) importados via CSV ou webhook

O objetivo é cruzar investimento em mídia com resultados do funil de vendas, calcular métricas como CPMql, CPA, MRR, e disparar eventos de conversão para a Meta via CAPI (Conversions API).

### Usuários

Single-tenant: a instância serve exclusivamente a Berry Consultoria. Não existe conceito de multi-tenant no código — o `id_projeto`, `id_usuario`, pixel IDs e filtros estão hardcoded no `.env.local` (em produção, nas env vars da Railway) ou configurados manualmente via UI.

### Stack completa

| Camada | Tecnologia | Versão |
|---|---|---|
| Frontend framework | React | 18.3.1 |
| Build tool | Vite | 6.0.5 |
| Linguagem | TypeScript | ~5.7.2 |
| Estilização | Tailwind CSS | 3.4.17 |
| Gráficos | Recharts | 2.13.3 |
| Ícones | lucide-react | 0.469.0 |
| Servidor HTTP | Express | 5.2.1 |
| Runtime de scripts | tsx | 4.23.1 |
| Driver PostgreSQL | pg | 8.22.0 |
| Cron (server) | node-cron | 4.6.0 |
| Proxy HTTP | http-proxy-middleware | 4.2.0 |
| Edge Functions | Deno 2 (Supabase) | — |
| Banco 1 | Railway PostgreSQL | — |
| Banco 2 | Supabase (PostgreSQL) | project `nujbmgzimpizxiehfzos` |
| Hospedagem | Railway | — |
| Gerenciador de pacotes | npm | — |

### Domínios / subdomínios

Não há domínios customizados declarados no código. A aplicação é servida pelo domínio Railway da instância (URL Railway privada). O Supabase project ID é `nujbmgzimpizxiehfzos`.

### Single-tenant vs. multi-tenant

**Single-tenant, hardcoded.** O `id_usuario`, `id_projeto` e token do GreatPages são injetados via variáveis de ambiente (`VITE_GP_USER_ID`, `VITE_GP_PROJECT_ID`, `VITE_GP_TOKEN`) e usados diretamente em todas as chamadas de API. A senha de acesso ao dashboard (`VITE_GP_PASSWORD`) também é uma env var fixa. Não existe seleção de projeto, login OAuth, nem registro de usuários.

---

## 2. Banco de Dados

### 2a. Railway PostgreSQL (`DATABASE_URL`)

Gerenciado pelo servidor Express em `server/`. Schema definido em `server/schema.sql`.

#### Tabela `gp_leads`

| Coluna | Tipo | Constraint |
|---|---|---|
| `id` | TEXT | PRIMARY KEY — SHA-256 de `(page_id + sorted_fields_json)` |
| `page_id` | TEXT | NOT NULL |
| `fields` | JSONB | NOT NULL — todos os campos do formulário |
| `lead_date` | DATE | — |
| `lead_hour` | SMALLINT | — |
| `utm_source` | TEXT | — |
| `utm_campaign` | TEXT | — |
| `faturamento` | TEXT | — |
| `segmento` | TEXT | — |
| `synced_at` | TIMESTAMPTZ | DEFAULT NOW() |

#### Tabela `gp_sync_log`

| Coluna | Tipo | Constraint |
|---|---|---|
| `id` | BIGSERIAL | PRIMARY KEY |
| `type` | TEXT | NOT NULL — `'backfill'` ou `'daily'` |
| `pages_synced` | INTEGER | — |
| `leads_upserted` | INTEGER | — |
| `finished_at` | TIMESTAMPTZ | DEFAULT NOW() |

Nenhuma view, function/trigger ou RLS declarada nesta base (é Railway PostgreSQL plain, sem Supabase Auth).

---

### 2b. Supabase PostgreSQL (`VITE_SUPABASE_URL`)

#### Tabela `events`

Tabela central de eventos de CRM. **Schema não derivado de uma migration explícita** — populada pelo `scripts/import_crm_events.py` e por webhooks do CRM. Colunas inferidas do código:

| Coluna | Tipo | Observação |
|---|---|---|
| `event_id` | TEXT | PRIMARY KEY — formato `{deal_id}:{event_type}:{event_ts}` |
| `event_type` | TEXT | `mql`, `sql`, `opportunity`, `meeting_completed`, `deal_won`, `deal_lost`, `not_mql` |
| `event_ts` | TIMESTAMPTZ | timestamp exato do evento |
| `event_date` | DATE | data BRT do evento (coluna adicionada retroativamente por backfill) |
| `deal_id` | TEXT | ID do deal no CRM |
| `email_norm` | TEXT | e-mail do lead normalizado (lowercase) |
| `export_status` | TEXT | ex: `'csv_import'` |
| `payload` | JSONB | dados do deal (utmCampaign, utmSource, revenue, segment, platform, potentialNewMRR, etc.) |
| `utm_campaign` | TEXT | desnormalizado do payload para queries |

**RLS:** não está documentada em uma migration explícita no repositório auditado. A tabela é acessada com `anon key` no frontend e com `service_role` na Edge Function.

**Evidências:** `src/api/supabase.ts` (SELECT), `src/api/supabaseInsert.ts` (INSERT), `scripts/import_crm_events.py` (UPSERT on_conflict=event_id).

---

#### Tabela `api_cache`

Migration: `supabase/migrations/20260708000000_create_api_cache.sql`

| Coluna | Tipo | Constraint |
|---|---|---|
| `source` | TEXT | parte da PK composta |
| `cache_key` | TEXT | parte da PK composta |
| `data` | JSONB | dados cacheados |
| `cached_at` | TIMESTAMPTZ | — |
| `ttl_seconds` | INT | — |

**RLS:** `"anon_all"` — anon pode ler e escrever (using true / with check true).

Uso: cache compartilhado entre browsers para dados do Windsor.ai. Implementado em `src/api/supabaseCache.ts`.

---

#### Tabela `capi_pixels`

Migration: `supabase/migrations/20260717000000_create_capi_tables.sql`

Colunas inferidas do uso na Edge Function e no frontend:

| Coluna | Tipo | Observação |
|---|---|---|
| `id` | — | PK (uuid provável) |
| `pixel_id` | TEXT | ID do pixel Meta |
| `name` | TEXT | nome amigável |
| `enabled` | BOOLEAN | ativo/inativo |
| `auto_dispatch` | BOOLEAN | se deve ser disparado pelo pg_cron |
| `access_token` | TEXT | token de acesso Meta (armazenado em plaintext na DB) |
| `lookback_days` | INT | janela de lookback para buscar eventos |
| `interval_minutes` | INT | intervalo mínimo entre dispatches automáticos |
| `event_mapping` | JSONB | mapeamento event_type → nome Meta (ex: `mql → Lead`) |
| `filters` | JSONB | filtros por campaign, utmSource, segment, faturamento, MRR |
| `test_event_code` | TEXT | código de teste para Meta Events Manager |
| `last_dispatched_at` | TIMESTAMPTZ | última execução bem-sucedida |

**RLS:** declarada na migration mas a policy exata não foi lida. A Edge Function usa `service_role`.

---

#### Tabela `capi_sent`

Migration: `supabase/migrations/20260717000000_create_capi_tables.sql`

| Coluna | Tipo | Constraint |
|---|---|---|
| `pixel_id` | TEXT | parte da PK composta |
| `event_id` | TEXT | parte da PK composta |

Propósito: registro de deduplicação — evita enviar o mesmo evento duas vezes para o mesmo pixel.

---

#### Tabela `capi_dispatch_log`

Migration: `supabase/migrations/20260717000000_create_capi_tables.sql`

Colunas inferidas da Edge Function:

| Coluna | Tipo | Observação |
|---|---|---|
| `pixel_db_id` | — | FK para `capi_pixels.id` |
| `pixel_name` | TEXT | — |
| `events_attempted` | INT | — |
| `events_sent` | INT | — |
| `errors` | TEXT[] | lista de erros retornados pela API Meta |
| `created_at` | TIMESTAMPTZ | DEFAULT NOW() (provável) |

---

#### Tabela `lead_enrichments`

Migration: `supabase/migrations/20260718000000_create_lead_enrichments.sql` + `20260727000000_lead_enrichments_add_ip.sql`

| Coluna | Tipo | Constraint |
|---|---|---|
| `email_norm` | TEXT | PRIMARY KEY |
| `phone` | TEXT | — |
| `fn` | TEXT | primeiro nome |
| `ln` | TEXT | sobrenome |
| `city` | TEXT | — |
| `state` | TEXT | código 2 letras (BR) |
| `zip` | TEXT | — |
| `fbp` | TEXT | Facebook browser ID |
| `fbc` | TEXT | Facebook click ID |
| `fbclid` | TEXT | raw fbclid da URL |
| `lead_ts` | BIGINT | unix ms do lead (para construir fbc) |
| `ip` | TEXT | IP do lead (adicionado em 20260727) |
| `updated_at` | TIMESTAMPTZ | NOT NULL DEFAULT NOW() |

**RLS:** `"anon_all"` — anon pode ler e escrever (using true / with check true).

Populada pelo frontend quando o usuário carrega a aba CAPI Meta e a lógica de enriquecimento roda. A Edge Function lê desta tabela durante o auto-dispatch.

---

#### Tabela `settings`

Não há migration explícita no repositório. Colunas inferidas de `src/api/supabase.ts`:

| Coluna | Tipo | Observação |
|---|---|---|
| `key` | TEXT | PRIMARY KEY (upsert on_conflict=key) |
| `value` | JSONB | valor da configuração |
| `updated_at` | TIMESTAMPTZ | — |

Uso: sincronização de configurações de budget/metas entre browsers. Lida/escrita em `loadRemoteSetting` / `saveRemoteSetting` em `src/api/supabase.ts`.

---

### Extensions habilitadas no Supabase

Declaradas na migration `20260717000000_create_capi_tables.sql`:
- `pg_cron` — agenda o job `capi-auto-dispatch` a cada 30 minutos
- `pg_net` — permite chamadas HTTP de dentro do banco (para invocar a Edge Function)

O job pg_cron chama a Edge Function `capi-dispatch` via `pg_net.http_post` com o anon key hardcoded na migration SQL.

### Migrations em ordem cronológica

| Arquivo | O que fez |
|---|---|
| `20260708000000_create_api_cache.sql` | Cria `api_cache` para cache Windsor compartilhado entre browsers |
| `20260717000000_create_capi_tables.sql` | Cria `capi_pixels`, `capi_sent`, `capi_dispatch_log`; habilita `pg_cron` e `pg_net`; agenda job a cada 30 min |
| `20260718000000_create_lead_enrichments.sql` | Cria `lead_enrichments` com PII para matching na CAPI |
| `20260727000000_lead_enrichments_add_ip.sql` | Adiciona coluna `ip` em `lead_enrichments` |

### Views, Functions e Triggers

**Nenhuma view, stored procedure ou trigger declarada nas migrations do repositório.**

### Relacionamentos entre tabelas (Supabase)

Não existem foreign keys declaradas nas migrations. As relações são implícitas:
- `capi_dispatch_log.pixel_db_id` → `capi_pixels.id` (referência por valor, sem FK constraint)
- `capi_sent.(pixel_id, event_id)` → `capi_pixels.pixel_id` + `events.event_id` (sem FK constraint)
- `lead_enrichments.email_norm` → `events.email_norm` (sem FK constraint)

### Supabase Vault

Não utilizado. O `access_token` da Meta é armazenado em plaintext na coluna `capi_pixels.access_token`.

---

## 3. Edge Functions / Backend

### 3a. Edge Function: `capi-dispatch`

**Arquivo:** `supabase/functions/capi-dispatch/index.ts`

**Propósito:** Busca eventos CRM não enviados do Supabase, enriquece com PII da `lead_enrichments`, constrói payloads CAPI, e despacha em lotes de 50 para a Graph API da Meta.

**Gatilho:**
1. **Auto (pg_cron):** a cada 30 minutos, o pg_net faz POST com `{ auto: true }`. O body não inclui `pixelId`, então todos os pixels com `auto_dispatch = true` são processados, respeitando o `interval_minutes` de cada um.
2. **Manual (browser):** o componente `CapiSection.tsx` faz POST com `{ pixelId, dateFrom, dateTo, enrichData }`. Quando `pixelId` é especificado, processa apenas aquele pixel e ignora `auto_dispatch`.

**Payload de entrada:**
```json
{
  "auto": true,
  "pixelId": "string (opcional)",
  "dateFrom": "YYYY-MM-DD (opcional)",
  "dateTo": "YYYY-MM-DD (opcional)",
  "enrichData": {
    "email@norm": { "fn", "ln", "phone", "city", "state", "zip", "fbp", "fbc", "fbclid", "leadTs", "ip" }
  }
}
```

**Payload de saída:**
```json
{
  "ok": true,
  "dispatched": [{ "pixel": "nome", "attempted": 10, "sent": 8, "errors": [] }]
}
```

**Autenticação:** recebe anon key do Supabase. Não verifica o caller — qualquer um com a URL e o anon key pode invocar. Usa `SUPABASE_SERVICE_ROLE_KEY` (env var) para acessar o banco internamente.

**APIs externas chamadas:**
- `https://graph.facebook.com/v21.0/{pixelId}/events` — Meta Conversions API v21.0

**Env vars requeridas:**
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

**Lógica de prioridade de enriquecimento:**
1. `enrichData` do body (enviado pelo browser no modo manual)
2. `lead_enrichments` table (disponível no modo auto/pg_cron)
3. Payload do evento CRM (campos `name`, `phone`, `city`, `state`, `ip`, `fbc`, `fbp`, `fbclid`)

**Restrições:**
- Eventos com mais de 7 dias são descartados (limite da Meta CAPI — erro subcode 2804003)
- Eventos sem `em` (email hashed) e sem `ph` (phone hashed) são descartados (Meta rejeita sem matching parameters)

---

### 3b. Servidor Express (Railway) — `server/index.ts`

O servidor Express serve múltiplos propósitos na mesma instância Railway:

**Rotas de proxy:**
- `GET/POST /api/greatpages/**` → proxy para `https://api.greatpages.com.br/v1/**`
- `GET/POST /api/windsor/**` → proxy para `https://connectors.windsor.ai/**`

**Rotas próprias:**
- `GET/POST /mirror/**` → montado de `server/routes/leads.ts`

**Arquivos estáticos:**
- `GET /*` → serve `dist/index.html` (SPA fallback)

**Cron:**
- `0 5 * * *` (UTC) = 02:00 BRT: executa `runDailySync()` de `server/sync.ts`

**Port:** `process.env.PORT` ou `4173`

---

### 3c. Rota `/mirror/leads` — `server/routes/leads.ts`

Endpoint da API de leads espelhados. Acessa a Railway PostgreSQL (`gp_leads`). Permite:
- `GET /mirror/leads?page_id=X&date_from=Y` — consultar leads por página e data

Implementa a lógica de leitura da `gp_leads` e retorna os campos do formulário.

---

## 4. Frontend — Telas e Funcionalidades

### Fluxo de autenticação

**Arquivo:** `src/App.tsx`

Dois modos coexistem:

**Modo env-var (produção Railway):** quando `VITE_GP_TOKEN` está definido, as credenciais da API são baked no build. A senha de acesso ao dashboard é `VITE_GP_PASSWORD` (plaintext na env var). O login compara a senha digitada com o valor da env var diretamente no browser — sem hash, sem backend. Sessão mantida em `sessionStorage` (chave `gp_session = '1'`).

**Modo localStorage (desenvolvimento):** sem env vars, o usuário configura credenciais via `ConfigScreen`. A senha é armazenada como SHA-256 em `localStorage` (chave `gp_password_hash`). Sessão em `sessionStorage`.

**Proteção de rotas:** não existe roteamento declarativo (React Router ausente). O App renderiza condicionalmente baseado nos estados `authenticated` e `passwordHash`.

**Header oculto:** `localStorage.getItem('__h') === '1'` oculta logo e título — flag de debug não documentada para uso interno.

---

### Tab: Conversões (`src/components/conversions/ConversionsSection.tsx`)

**Dados:** Windsor.ai (investimento) + Supabase `events` (funil CRM). Carregados pelo hook `useConversionsData`.

**O que mostra:**
- Seletor de período (date range picker)
- Filtros multi-select: Canal, Campanha, Conjunto, Anúncio, LP, Faturamento, Segmento
- Filtros de exclusão: campanhas excluídas (`useExcludedCampaigns`), UTMs excluídas (`useExcludedUtms`)
- KPI cards: Investimento, MQLs, SQLs, Oportunidades, Reuniões, Ganhos, CPMql, CPA, MRR — com pacing de orçamento diário
- Funil de conversão com taxas entre etapas
- Gráfico de investimento por canal (InvestmentChart)
- Gráfico diário MQL + spend (DailyFunnelChart)
- Tabela por canal (ChannelTable)
- Tabela por campanha (CampaignTable)
- Tabela por conjunto (AdSetModal)
- Tabela por anúncio (AdTable)
- Seção de métricas de qualidade (QualityMetricsSection — frequência, CPM, CTR, taxa LP, retenção de vídeo)
- Seção de pacing (PacingSection)
- Modal de drilldown de MQLs por dia (DailyFunnelChart — abre lista de deals)

**Ações disponíveis:**
- Download JSON completo dos dados da tela (botão discreto no topo)
- Download CSV por etapa do funil (ícone em cada bubble do funil — MQL, SQL, Oportunidade, Reunião, Ganho)
- Abrir modal de drilldown de MQLs por dia

**Função central de cálculo:** `computeMetrics()` em `src/utils/computeMetrics.ts`

---

### Tab: Leads do Dia (`src/components/leads/LeadsSection.tsx`)

**Dados:** GreatPages (páginas + leads)

**O que mostra:** Lista de leads recebidos nas últimas 24h por página do GreatPages.

**Dependência:** só aparece na tab bar quando `pages.length > 0`.

---

### Tab: Visão Geral (`src/App.tsx`, overview block)

**Dados:** GreatPages

**O que mostra:** KPIs totais (visitas, conversões, taxa de conversão, leads), gráfico de barras 7 dias (`SummaryChart`), lista de páginas expansíveis (`PageRow`).

---

### Tab: Origem & Campanhas (`src/components/campaigns/CampaignsSection.tsx`)

**Dados:** GreatPages (leads com UTMs)

**O que mostra:** Tabelas de origens, campanhas, posicionamentos com breakdown de leads por faturamento/segmento. Gráficos de leads por segmento, heatmap de leads por hora/dia, timeline de leads.

---

### Tab: Backfill CRM (`src/components/backfill/BackfillSection.tsx`)

**Dados:** GreatPages (lead list para extração de PII)

**O que faz:** Interface para importar eventos históricos de CRM via CSV. Usa `scripts/import_crm_events.py` externamente. A tela permite configurar o mapeamento e iniciar o processo via UI ou mostrar o comando para rodar o script Python.

---

### Tab: Audiências Meta (`src/components/audiences/AudiencesSection.tsx`)

**Dados:** GreatPages (leads) + Supabase (lead_enrichments)

**O que faz:** Exporta listas de leads como Custom Audiences para Meta. A lógica de export está em `src/utils/audienceExport.ts`. Hasha PII antes de exportar.

---

### Tab: CAPI Meta (`src/components/capi/CapiSection.tsx`)

**Dados:** Supabase (`capi_pixels`, `lead_enrichments`, `events`)

**O que mostra:**
- Lista de pixels configurados (lido de `capi_pixels`)
- Status do último dispatch para cada pixel
- Configuração de pixel (modal `PixelConfigModal.tsx`): event_mapping, filtros, token, lookback
- Botão de dispatch manual com seleção de período e pixel

**O que faz:**
- Lê leads do GreatPages para popular `lead_enrichments` (enriquecimento de PII)
- Dispara manualmente a Edge Function `capi-dispatch`

---

### Componentes reutilizáveis centrais

| Componente | Arquivo | O que faz |
|---|---|---|
| `MetricCard` | `src/components/MetricCard.tsx` | Card de KPI com label/valor/subtítulo |
| `MultiSelect` | `src/components/conversions/MultiSelect.tsx` | Dropdown multi-seleção com busca |
| `GoalsDrawer` | `src/components/conversions/GoalsDrawer.tsx` | Drawer de configuração de metas/budget |
| `ExcludedCampaignsFilter` | `src/components/conversions/ExcludedCampaignsFilter.tsx` | Gerencia lista de campanhas excluídas |
| `ExcludedUtmsFilter` | `src/components/conversions/ExcludedUtmsFilter.tsx` | Gerencia lista de UTMs excluídas |
| `CeaConfigDrawer` | `src/components/conversions/CeaConfigDrawer.tsx` | Configuração de análise custo-efetividade |

---

## 5. Tracking e Atribuição

### Parâmetros capturados

O dashboard **não captura** parâmetros diretamente do visitante — ele **lê** parâmetros já capturados pelas plataformas upstream (GreatPages para leads, CRM para eventos de funil).

**Parâmetros provenientes do GreatPages (via API):**
- `utm_source`, `utm_campaign` — dos campos do formulário
- `faturamento`, `segmento` — campos customizados do formulário
- Campos do formulário completos (no JSONB `fields` da `gp_leads`)

**Parâmetros provenientes do CRM (via import CSV / webhook, no JSONB `payload` da `events`):**
- `utmSource`, `utmCampaign` — do deal no CRM
- `platform` — inferido do utmSource (`meta`, `google`, `linkedin`, `tiktok`, `bing`)
- `revenue` (faturamento), `segment`, `pagina`
- `potentialNewMRR` — valor de contrato (deal_won)
- `name`, `phone`, `city`, `state`, `ip`, `fbc`, `fbp`, `fbclid` — PII para CAPI

**Parâmetros capturados pelo frontend para CAPI (via GreatPages leads API):**
- `fbp`, `fbc`, `fbclid` — buscados dos campos de formulário GreatPages
- `ip` — buscado do formulário GreatPages ou inferido
- `fn`, `ln`, `phone`, `city`, `state`, `zip` — dos campos de formulário

Todos esses são armazenados em `lead_enrichments` (Supabase).

### Deduplicação

**Supabase events:** deduplicação por `event_id` (formato `{deal_id}:{event_type}:{event_ts}`). O import CSV usa `on_conflict=event_id` com `resolution=ignore-duplicates`.

**Funil de conversão:** `computeMetrics()` conta deals únicos por etapa usando `Set<string>` de `deal_id`. Um deal pode aparecer múltiplas vezes na tabela `events` (ex: MQL repetido) — apenas o set de deal_ids distintos é contado.

**CAPI deduplicação:** tabela `capi_sent` (pixel_id + event_id) garante que cada evento é enviado uma única vez por pixel. Adicionalmente, o campo `event_id` é enviado para a Meta como chave de dedup.

### Modelo de atribuição

**Não existe modelo de atribuição sofisticado.** A lógica é:

1. Cada evento CRM carrega `utmCampaign` e `utmSource` (payload do deal)
2. `parseCampaign()` (`src/utils/parseLeads.ts`) extrai códigos estruturados: `campaign` (ex: `F186`), `adSet` (ex: `F186C2`), `ad` (ex: `F186C2AD5`)
3. `normalizeCrmChannel()` (`src/utils/channelNorm.ts`) mapeia `platform` + `utmSource` para um canal canônico (`Meta`, `Google`, `LinkedIn`, `TikTok`, `Bing`, `Outras Origens`)
4. Spend do Windsor é cruzado com eventos CRM pelo código estruturado da campanha — sem cookie matching, sem fingerprinting, sem view-through

**O que conta como conversão em cada etapa:** a presença de um `deal_id` em um evento do tipo correspondente (`mql`, `sql`, `opportunity`, `meeting_completed`, `deal_won`).

### Cookies e sessão

O dashboard em si não gerencia cookies de rastreamento do visitante. A sessão do usuário no dashboard é mantida via `sessionStorage` (tab-specific, expira ao fechar a aba).

---

## 6. Integrações com Plataformas de Mídia

### Meta Ads / CAPI

**Status: funcional em produção** (após fix do erro Deno operator precedence em 2026-08-26).

- **Pixel:** configurável via UI na aba CAPI Meta (`capi_pixels` table)
- **Eventos enviados:** mapeáveis por pixel — os disponíveis são os event_types da tabela `events` (`mql`, `sql`, `opportunity`, `meeting_completed`, `deal_won`)
- **Hashing de PII:** SHA-256, implementado tanto no browser (`src/api/metaCapi.ts`) quanto na Edge Function (`supabase/functions/capi-dispatch/index.ts`). Campos hashed: email, phone, fn, ln, city, state, zip, country, external_id. `fbc` e `fbp` são enviados sem hash (conforme spec Meta).
- **Deduplicação:** `event_id` enviado para a Meta; tabela `capi_sent` previne reenvio
- **action_source:** `"system_generated"` (Edge Function) ou `"crm"` (browser — `src/api/metaCapi.ts`)
- **Limitação 7 dias:** a Edge Function descarta eventos com `event_time` > 7 dias atrás antes do envio

### Google Ads

**Status: não implementado no código auditado.** O Windsor.ai retorna dados de spend do Google (datasource `google`), mas não há integração de conversões (Enhanced Conversions, Google Ads API). Nenhum código para Google Ads Conversion Import ou `gtag` foi encontrado.

### Windsor.ai

**Status: funcional.**

- Integração via API REST (`src/api/windsor.ts`)
- Campos buscados: `date`, `datasource`, `source`, `campaign`, `adset_name`, `ad_name`, `spend`, `clicks`, `campaign_status`, `status`, `campaign_daily_budget`, `adset_daily_budget`, `campaign_budget`, e métricas de qualidade (frequency, impressions, cpm, ctr, link_clicks, video_* etc.)
- Autenticação: `VITE_WINDSOR_API_KEY` + `VITE_WINDSOR_ACCOUNT_IDS`
- Proxy: `/api/windsor` → `https://connectors.windsor.ai`
- Cache: 3 camadas — memória (Map), localStorage (30 min TTL), Supabase `api_cache` (compartilhado entre browsers)

### Outras plataformas

O `channelNorm.ts` reconhece: `Meta`, `Google`, `LinkedIn`, `TikTok`, `Bing`. O Windsor retorna dados de qualquer fonte configurada na conta Windsor do cliente. Não existe integração direta (além de Windsor) com LinkedIn, TikTok ou Bing.

---

## 7. Integrações com CRM

### CRM suportado

**CRM próprio não identificado.** O sistema integra com CRMs via dois mecanismos:

1. **Import CSV manual** (`scripts/import_crm_events.py`): importa exports de qualquer CRM que gere CSV com as colunas esperadas (`Key do Deal`, `Data de criação`, `utmSource`, `utmCampaign`, `Faixa de faturamento`, `Segmento`, `Email do contato`, `Valor do contrato`, etc.). Suporta os tipos: `mql`, `not_mql`, `sql`, `opportunity`, `meeting_completed`, `deal_won`, `deal_lost`.

2. **Inserção direta via API Supabase** (`src/api/supabaseInsert.ts`): o frontend pode inserir eventos diretamente na tabela `events` via PostgREST.

**Nenhuma integração nativa com HubSpot, RD Station ou Salesforce foi encontrada no código.**

### Mapeamento de campos

**Fixo, implementado no script Python:**

| Campo CRM (CSV) | Campo Supabase |
|---|---|
| `Key do Deal` | `deal_id` |
| Coluna de data por tipo | `event_date` + `event_ts` |
| `utmSource` | `payload.utmSource` |
| `utmCampaign` | `payload.deal.utmCampaign` |
| `Faixa de faturamento` | `payload.deal.revenue` |
| `Segmento` | `payload.deal.segment` |
| `Email do contato` | `email_norm` |
| `Valor do contrato` | `payload.deal.potentialNewMRR` |

A coluna de data usada por evento tem defaults hardcoded no script (`DEFAULT_DATE_COL` no `import_crm_events.py`), sobrescrivível via `--date-col`.

### Fluxo completo de envio de lead (GreatPages → dashboard)

1. Visitante preenche formulário na landing page do GreatPages
2. GreatPages armazena o lead com campos + UTMs
3. O servidor Railway chama `runDailySync()` às 02:00 BRT (ou backfill manual via `npm run backfill`)
4. `server/sync.ts` busca leads via `GET /api/greatpages/pages/{page_id}/leads/` e faz UPSERT em `gp_leads`
5. O frontend, na aba "Leads do Dia", lê via `/mirror/leads?page_id=X`

**Fluxo de evento CRM:**
1. Vendedor move deal no CRM
2. Operador exporta CSV do CRM e executa `python3 scripts/import_crm_events.py --file X.csv --type mql`
3. Script insere na tabela `events` do Supabase

**Pontos incompletos:** não existe webhook real-time do CRM para o Supabase — o processo é manual (CSV export + script).

---

## 8. Configurações e Credenciais

### Telas de configuração existentes

| Tela | Arquivo | O que configura |
|---|---|---|
| `ConfigScreen` | `src/components/ConfigScreen.tsx` | Token GreatPages, id_usuario, id_projeto, TTL de cache, senha — apenas no modo localStorage (dev) |
| `GoalsDrawer` | `src/components/conversions/GoalsDrawer.tsx` | Metas mensais de MQL, SQL, Reuniões, Ganhos, e budget diário por canal |
| `CeaConfigDrawer` | `src/components/conversions/CeaConfigDrawer.tsx` | Configuração de análise custo-efetividade |
| `PixelConfigModal` | `src/components/capi/PixelConfigModal.tsx` | Pixel ID, access token Meta, event_mapping, filtros, lookback, test code |
| `ExcludedCampaignsFilter` | `src/components/conversions/ExcludedCampaignsFilter.tsx` | Lista de campanhas excluídas dos filtros |
| `ExcludedUtmsFilter` | `src/components/conversions/ExcludedUtmsFilter.tsx` | Lista de UTMs excluídas |

### Onde cada credencial é armazenada

| Credencial | Onde armazenada | Como exposta |
|---|---|---|
| Token GreatPages | `VITE_GP_TOKEN` (env var Railway, baked no build) | Acessível no bundle JS (frontend-side) |
| id_usuario, id_projeto | `VITE_GP_USER_ID`, `VITE_GP_PROJECT_ID` | Idem |
| Senha do dashboard | `VITE_GP_PASSWORD` | Plaintext no bundle JS — comparada no browser |
| Windsor API Key | `VITE_WINDSOR_API_KEY` | Baked no bundle JS |
| Windsor Account IDs | `VITE_WINDSOR_ACCOUNT_IDS` | Baked no bundle JS |
| Supabase URL | `VITE_SUPABASE_URL` | Baked no bundle JS |
| Supabase Anon Key | `VITE_SUPABASE_ANON_KEY` | Baked no bundle JS |
| Meta Access Token (por pixel) | `capi_pixels.access_token` (Supabase DB) | Plaintext na tabela; lido com anon key via PostgREST |
| Database URL Railway | `DATABASE_URL` (server-side) | Não exposta ao browser |
| Supabase Service Role Key | `SUPABASE_SERVICE_ROLE_KEY` (Edge Function env) | Não exposta ao browser |

**Nota de segurança (apenas documentação, sem recomendação):** As credenciais GreatPages, Windsor, Supabase anon key e senha do dashboard são baked no bundle Vite e visíveis para qualquer pessoa que inspecione o JS. O access token Meta fica na tabela `capi_pixels` acessível via PostgREST com anon key.

### Fontes de verdade divergentes

- **Config de credenciais:** em produção vem das env vars; em dev pode vir do `localStorage` (ConfigScreen). A lógica de resolução está em `src/App.tsx:24-31` — env var tem prioridade.
- **Metas de budget:** salvas em `localStorage` + replicadas em `settings` (Supabase) via `saveRemoteSetting`. O `loadRemoteSetting` é chamado no hook `useGoalsConfig` na inicialização. Se a leitura Supabase falhar, o localStorage é usado. A data de `updated_at` não é usada para resolver conflitos.

---

## 9. Multi-tenant / Clientes

**Single-tenant.** Não existe isolamento por cliente em nenhuma camada:

- Todas as tabelas do Supabase são globais (sem coluna `client_id`, `tenant_id` ou equivalente)
- O `id_projeto` e `id_usuario` são fixos nas env vars (um único projeto GreatPages)
- O `VITE_WINDSOR_ACCOUNT_IDS` pode conter múltiplas contas Windsor, mas são todas da Berry
- Os pixels CAPI em `capi_pixels` são da Berry

**Cliente atendido identificável no código:** Berry Consultoria (único). O nome aparece em `VITE_GP_TOKEN` (baked) e no header do App (`"Controle Geral Performance Berry - Consultoria"`).

O `supabase/config.toml` define `project_id = "Dashboard_Lovable"` — nome do projeto local de desenvolvimento.

---

## 10. Testes e Qualidade

### Frameworks de teste

**Nenhum framework de teste está instalado.** O `package.json` não contém Jest, Vitest, Playwright, Cypress, ou equivalentes. Não existe diretório `__tests__`, `test`, `spec`, ou arquivos `*.test.ts` / `*.spec.ts` no repositório.

### Cobertura

**Zero.** Não há nenhum teste automatizado.

### Resultado da suíte

Não há suíte para rodar.

### Type checking

O comando `npx tsc --noEmit` (TypeScript strict) está disponível e foi executado com sucesso (sem erros) durante a sessão de desenvolvimento.

### Linting

`eslint .` está configurado no script `lint`. Não há arquivo `.eslintrc` ou `eslint.config.*` visível na raiz do repositório (pode estar em subdiretório ou ser configuração padrão do `@vitejs/plugin-react`).

---

## 11. Débitos Técnicos e Itens Conhecidos como Quebrados/Incompletos

### TODOs e comentários de pendência encontrados no código

- **`src/api/windsor.ts:45`:** comentário `// Bump this when WINDSOR_FIELDS changes to auto-invalidate stale cache entries` — instrução manual de versionamento de cache, sem automação.

- **`supabase/functions/capi-dispatch/index.ts`:** o anon key para a chamada pg_cron está hardcoded na migration SQL (`20260717000000_create_capi_tables.sql`) — qualquer rotação do anon key exige reescrita da migration e reaplicação.

### Funcionalidades pela metade

1. **Import CRM real-time:** o fluxo de CRM → Supabase é manual (CSV + script Python). Não existe webhook ou integração automática.

2. **`start-berry-sync-desk.sh`:** referencia `../berry-sync-desk` — um projeto separado (`berry-sync-desk`) que não faz parte do repositório auditado. A relação entre esses dois projetos não é documentada no código.

3. **`_totalLeadsFromGP` no `useConversionsData`:** parâmetro recebido mas prefixado com `_` (não utilizado). Evidência: `src/hooks/useConversionsData.ts:18` — `_totalLeadsFromGP?: number`.

4. **Supabase `events` sem migration explícita:** a tabela `events` não tem uma migration `CREATE TABLE` no diretório `supabase/migrations/`. Foi criada diretamente via Studio ou por script não versionado.

5. **`settings` table sem migration:** idem — tabela `settings` não tem migration no repositório.

6. **Meta `access_token` em plaintext:** o access token Meta é armazenado sem criptografia na tabela `capi_pixels.access_token`, acessível via PostgREST com anon key.

7. **Senha do dashboard em plaintext no bundle:** `VITE_GP_PASSWORD` é comparada diretamente no browser — qualquer usuário com acesso ao bundle JS pode ver a senha.

8. **Cache de Windsor no Supabase (`api_cache`) sem cleanup:** não há TTL enforcement no banco — rows antigas não são deletadas automaticamente. O cleanup depende do frontend verificar `cached_at + ttl_seconds`.

9. **`computeMetrics` duplicado em `ConversionsSection`:** a função `getChannelFilteredEvents()` em `src/components/conversions/ConversionsSection.tsx` replica manualmente a lógica de filtragem interna do `computeMetrics()` para gerar os CSVs por etapa — há risco de divergência se a lógica de filtragem mudar em um lugar mas não no outro.

10. **Sem Google Ads integration:** dados de spend do Google são exibidos (via Windsor) mas não há conversões enviadas de volta para o Google Ads.

### Inconsistências entre comentários e código

- **`capi-dispatch/index.ts:8`:** o comentário de JSDoc lista `enrichData` como `Record<email_norm, {...}>`, sem mencionar que a Edge Function também lê de `lead_enrichments` (adicionado posteriormente). O comentário descreve apenas o modo browser, não o modo auto-dispatch.

---

## 12. Dependências Externas

### `package.json` — dependencies (runtime)

| Pacote | Versão | Uso |
|---|---|---|
| `react` | ^18.3.1 | Framework UI principal |
| `react-dom` | ^18.3.1 | Renderização DOM do React |
| `recharts` | ^2.13.3 | Gráficos de barras, linhas e área nas telas de Conversões e Visão Geral |
| `lucide-react` | ^0.469.0 | Ícones SVG em todos os componentes |
| `express` | ^5.2.1 | Servidor HTTP (Railway) — proxy e static files |
| `http-proxy-middleware` | ^4.2.0 | Proxy reverso para GreatPages e Windsor no servidor Express |
| `node-cron` | ^4.6.0 | Cron job diário de sync de leads (02:00 BRT) no servidor Express |
| `pg` | ^8.22.0 | Driver PostgreSQL para Railway DB (`gp_leads`, `gp_sync_log`) |
| `tsx` | ^4.23.1 | Executa scripts TypeScript sem build (server, migrate, backfill) |

### `package.json` — devDependencies (build/tipo)

| Pacote | Versão | Uso |
|---|---|---|
| `vite` | ^6.0.5 | Build tool e dev server do frontend |
| `@vitejs/plugin-react` | ^4.3.4 | Plugin Vite para React (fast refresh, JSX transform) |
| `typescript` | ~5.7.2 | Compilador TypeScript |
| `tailwindcss` | ^3.4.17 | Framework CSS utility-first |
| `autoprefixer` | ^10.4.20 | PostCSS plugin para prefixos CSS (requerido pelo Tailwind) |
| `postcss` | ^8.5.1 | Processador CSS (requerido pelo Tailwind) |
| `@types/react` | ^18.3.18 | Tipos TypeScript para React |
| `@types/react-dom` | ^18.3.5 | Tipos TypeScript para ReactDOM |
| `@types/express` | ^5.0.6 | Tipos TypeScript para Express |
| `@types/node` | ^25.9.3 | Tipos TypeScript para Node.js |
| `@types/pg` | ^8.20.0 | Tipos TypeScript para node-postgres |

### Dependências externas (sem pacote npm — chamadas diretas)

| Serviço | Como acessado | Autenticação |
|---|---|---|
| GreatPages API | Proxy `/api/greatpages` → `https://api.greatpages.com.br/v1` | Header `X-GreatPages-Token` |
| Windsor.ai | Proxy `/api/windsor` → `https://connectors.windsor.ai` | Query param `api_key` |
| Supabase PostgREST | Direto do browser via `VITE_SUPABASE_URL` | Header `apikey` + `Authorization: Bearer <anon key>` |
| Meta Graph API | Direto da Edge Function e do browser | Query param `access_token` |
| Supabase Edge Functions | Direto do browser | Header `apikey` |
| Railway PostgreSQL | `server/` via `pg` driver | `DATABASE_URL` (env var servidor) |

### Dependências da Edge Function (Deno)

| Pacote | Versão | Uso |
|---|---|---|
| `@supabase/supabase-js` | @2 (via esm.sh) | Cliente Supabase para acessar tabelas na Edge Function |

---

*Fim da auditoria. Todas as seções foram preenchidas com base na inspeção direta do código. Itens que dependem de acesso ao estado de produção em tempo real (ex: dados nas tabelas, logs do pg_cron, estado atual das campanhas Windsor) não puderam ser verificados e estão ausentes.*
