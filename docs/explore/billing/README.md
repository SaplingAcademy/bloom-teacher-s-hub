# Exploração visual: página de assinatura Bloom Pro (2ª rodada)

Somente exploração visual. **Não é a tela oficial**: `/assinatura` e `ProCheckoutPage` continuam intactos, e isto não deve ser lançado como está.

## Como ver sem publicar
1. `npm install` (se necessário), depois `npx vite dev --port 8080`.
2. Galeria comparativa: http://localhost:8080/explorar/assinatura
3. Cada proposta: http://localhost:8080/explorar/assinatura?v=1 … `?v=5`. Com `&embed=1` o seletor de propostas some.

A rota renderiza só no navegador, tem `noindex` e responde 404 no domínio oficial (`bloomtool.com.br` e `www.bloomtool.com.br`, ver `src/lib/explore-host.ts`). Por isso, mesmo depois de um merge, as variantes não aparecem lá. Num deploy de preview da Vercel (fora do domínio oficial), a rota funciona igual ao localhost. Os CTAs não fazem nada, e nenhuma proposta chama checkout, Supabase, assinatura ou backend financeiro. Textos, preço (`BLOOM_PRO_MONTHLY_PRICE_CENTS.CARD`) e dias de teste (`BLOOM_PRO_TRIAL_DAYS`) vêm das mesmas fontes da tela real.

## Arte
Existe um único arquivo, `public/explore/billing/original.webp`, idêntico ao enviado (sha256 `d6e1bc74…2403`, conferido em `tests/explore-billing.test.ts`). As propostas só o recortam com `object-fit: cover` e `object-position`: sem filtros, sem sobreposições na imagem, sem versões derivadas. As artes geradas na 1ª rodada foram removidas.

## As 5 propostas
| # | Direção | Composição | Densidade | Uso da arte |
|---|---|---|---|---|
| 01 | Stripe | Duas colunas: resumo da assinatura (tingido) e decisão (branco) | Média | Miniatura 48px como imagem do produto |
| 02 | Paddle | Painel de assinatura com grade de dados, cronograma numerado e coluna de pagamento | Alta | Faixa no topo da coluna de pagamento |
| 03 | Linear | Coluna única escura, centralizada | Baixa | Ícone 36px ao lado da marca |
| 04 | Editorial | Assimétrica: tipografia grande à esquerda, placa da arte com 44% da largura | Média | Placa em altura total (faixa superior no celular) |
| 05 | Bloom Signature | Faixa vertical da arte, painel do plano e lista de condições lado a lado | Média | Faixa vertical de 140px (horizontal no celular) |

Referências e decisões: [REFERENCIAS.md](./REFERENCIAS.md). Screenshots (desktop 1366×768, celular 390×844 em página inteira) em `screenshots/`.
