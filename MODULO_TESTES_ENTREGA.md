# Módulo de Controle de Testes — Entrega

## 1. Arquivos criados

### Banco de dados (local)
- `supabase/migrations/20260827000000_create_tests.sql` — 4 tabelas + bucket de storage + flags padrão seed

### API / dados
- `src/api/windsorAccounts.ts` — fetch Windsor com suporte a duas contas (`principal` / `lab`), com cache próprio
- `src/api/tests.ts` — CRUD completo: tests, test_flags, test_flag_links, test_activity + ações compostas (aprovar, pausar, reativar, concluir, lembrete, trocar status) + upload de anexo

### Hooks
- `src/hooks/useTestMetrics.ts` — calcula métricas diárias (spend, impressions, clicks, MQLs, CPM, CPC, CTR, CPMql) filtrando por linked_codes e conta Windsor, sem snapshot em banco

### Componentes
- `src/components/tests/types.ts` — re-exporta tipos de tests.ts para conveniência dos componentes
- `src/components/tests/TestMetricsChart.tsx` — ComposedChart: linha de investimento + linha de métrica + scatter de marcos de atividade
- `src/components/tests/TestActivityFeed.tsx` — feed de atividade com composer (comentário + upload de arquivo)
- `src/components/tests/TestFlagModal.tsx` — modal de sinalização com checkbox + criar flag inline
- `src/components/tests/TestDetail.tsx` — detalhe inline: cabeçalho, barra de ações, gráfico de métricas, feed de atividade
- `src/components/tests/TestCard.tsx` — card do board: dot de status, conta, códigos, flags, alerta de estagnação
- `src/components/tests/TestBoard.tsx` — board com filtro conta/status, toggle Board / Para revisar, expansão inline do detalhe
- `src/components/tests/TestsSection.tsx` — section principal: carrega testes + dados, botão "Novo teste", botão de refresh

### Scripts
- `scripts/seed_tests.ts` — insere os 5 testes da reunião de 26/08 com atividades iniciais

### Config
- `.env.example` — documenta todas as variáveis de ambiente, incluindo as novas de Windsor

---

## 2. Modificações manuais necessárias

Dois arquivos existentes não puderam ser modificados pelo Claude (restrição de permissão macOS).
Faça as alterações abaixo manualmente antes de rodar:

---

### A. `src/api/windsor.ts` — adicionar campo `account` à interface WindsorRow

Encontre a interface `WindsorRow` (provavelmente próximo do topo do arquivo) e adicione a linha marcada:

```typescript
export interface WindsorRow {
  // ... campos existentes (date, campaign, adset, ad, spend, etc.) ...
  account?: 'principal' | 'lab'   // ← ADICIONAR esta linha
}
```

Se preferir não poluir a interface existente, não é estritamente necessário: `windsorAccounts.ts` cria seu próprio tipo `WindsorRowTagged` que inclui o campo. Mas ter `account?` no WindsorRow original torna as coisas mais consistentes caso o código principal do Windsor seja refatorado futuramente.

---

### B. `src/App.tsx` — adicionar aba "Testes"

**1. Importe o componente** (no bloco de imports, junto dos outros componentes):
```typescript
import TestsSection from './components/tests/TestsSection'
```

**2. Adicione `'tests'` ao tipo Tab** (onde estão os outros tabs como `'dashboard'`, `'conversions'`, etc.):
```typescript
type Tab = 'dashboard' | 'conversions' | 'tests'
// (adicione | 'tests' ao tipo existente)
```

**3. Adicione o botão da aba** (na barra de tabs, junto dos outros TabButtons):
```tsx
<TabButton tab="tests" label="Testes" />
```

**4. Adicione o render condicional** (onde os outros `activeTab === '...'` renderizam):
```tsx
{activeTab === 'tests' && <TestsSection />}
```

---

## 3. Comandos para rodar localmente

### 3a. Aplicar a migration no Supabase local

Se você já tem o Supabase CLI configurado e um ambiente local rodando:

```bash
supabase db reset
```

Ou, para aplicar apenas a nova migration sem resetar:

```bash
supabase migration up
```

### 3b. Rodar o seed

Precisa do `tsx` instalado (já deve estar como devDependency ou instale com `npm i -D tsx`):

```bash
npx tsx scripts/seed_tests.ts
```

> O script lê `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` do `.env` via `dotenv/config`.
> Também precisa do pacote `dotenv` — se não tiver: `npm i -D dotenv`

### 3c. Iniciar o dev server

```bash
npm run dev
```

---

## 4. Roteiro de validação manual

### 4a. Aba Testes aparece
- Abra http://localhost:5173
- Verifique que a aba **"Testes"** aparece na barra de navegação
- Clique nela — deve exibir a lista com os 5 testes do seed

### 4b. Board e filtros
- **Filtro de conta:** selecione "Lab" → apenas "Lookalike F003 compartilhado" aparece
- **Filtro de status:** selecione o dot laranja → apenas "Campanha segmento Indústria" aparece
- **Volte para "Todas / Todos"**

### 4c. Card
- O card "OpenAI Ads" deve mostrar: dot vermelho, badge "principal", sem linked_codes (vazio), flag "Bloqueio externo"
- O card "Formulário simplificado" deve mostrar: dot verde, badge "principal", código `financial-c`

### 4d. Detalhe inline
- Clique em "Evento MQL como otimização" → o detalhe expande abaixo do card
- Deve ver: badges de status amarelo + aprovado, hipótese, códigos F177 e F175, atividade "Aprovado" e comentário
- Clique no badge amarelo → dropdown de status deve aparecer → escolha "Verde" → badge muda, atividade "Status alterado" registrada no feed

### 4e. Ações
- Clique **Concluir** → dropdown com Vitória / Derrota / Inconclusivo → escolha Vitória → badge muda para "concluído", feed registra conclusão
- Clique **Sinalizar** → modal abre com a lista de flags → marque "Revisar amanhã" → Salvar → badge da flag aparece no detalhe

### 4f. Comentário
- No feed do detalhe, escreva um comentário no composer e pressione **Cmd+Enter** → aparece no feed imediatamente

### 4g. Para revisar
- Clique em **Para revisar** (no toggle de visão) → deve aparecer pelo menos os testes amarelos/vermelhos que têm mais de 4 dias sem atividade
- O badge numérico ao lado do botão indica quantos precisam de atenção

### 4h. Novo teste
- Clique em **Novo teste** → prompt pede título → preencha → teste criado e aparece no topo da lista com status verde / proposto

---

## 5. Decisões de design não especificadas

| # | Decisão | Motivo |
|---|---------|--------|
| 1 | `windsorAccounts.ts` como módulo separado (em vez de modificar `windsor.ts`) | Arquivo `windsor.ts` não pôde ser modificado por restrição de permissão. O módulo separado também é mais limpo: isola a lógica multi-conta sem afetar o dashboard principal. |
| 2 | `fetchActivity` em paralelo para todos os testes no `TestsSection` | O "Para revisar" e o card precisam saber a data da última atividade. Carregar lazy por teste criaria delays ao abrir o board. Com testes em quantidade pequena (dezenas), o custo de N requests paralelos é aceitável. |
| 3 | `window.prompt` para criação rápida de teste | Nenhuma UI de criação de teste foi especificada. Usar `prompt` mantém o código mínimo — a tela de criação completa pode ser adicionada depois sem alterar o board. |
| 4 | Alerta de "estagnado" só para `amarelo` e `vermelho` | Testes `verde` saudáveis não precisam de urgência. Laranja está entre os dois — optei por não alertar laranja, pois o próprio badge visual já sinaliza. Pode ser ajustado em `STALE_DAYS` no topo de `TestCard.tsx`. |
| 5 | `useTestMetrics` usa `start_date` e `target_end_date` como janela de datas | Se ambos forem `null`, usa hoje como from e to (resultando em 1 ponto de dado). Alternativa seria uma janela fixa (últimos 30 dias), mas usar as datas do teste é mais fiel à intenção de medir o período do experimento. |
| 6 | Activities inseridas em ordem reversa no seed | PostgREST retorna por `created_at` e insere com timestamp de `now()`. Para simular ordem cronológica, o seed inverte o array antes de inserir (as mais antigas ficam com timestamp menor). Diferença pode ser de milissegundos. |
| 7 | `TestDetail` usa `'Você'` como `author` hardcoded | Não há sistema de autenticação de usuário ativo. A string pode ser substituída por uma prop ou um contexto de "usuário logado" quando isso for implementado. |
