# Exploração visual — página de assinatura Bloom Pro

Somente exploração visual. **Não é a tela oficial** (`/assinatura` / `ProCheckoutPage` continuam intactos) e não deve ser lançada como está.

Preview: `/explorar/assinatura?v=1` … `?v=5` (rota pública, `noindex`, estática; o CTA não faz nada e não chama checkout, assinatura ou backend financeiro). Textos, preço (`BLOOM_PRO_MONTHLY_PRICE_CENTS.CARD`) e dias de teste (`BLOOM_PRO_TRIAL_DAYS`) vêm das mesmas fontes da tela real.

Todas as artes derivam de `public/explore/billing/original.webp`.

| # | Direção | Arte | Ideia |
|---|---------|------|-------|
| 1 | Editorial | `1-editorial-duotone.webp` | Revista: duotone verde/creme, serifa Fraunces, preço gigante, lista numerada 01–05, CTA reto escuro. |
| 2 | Minimalista | `2-minimal-mist.webp` | Branco, arte esmaecida no topo, coluna única de 440px, card com linha fina, CTA verde arredondado. |
| 3 | Ousada | `3-bold-kaleido.webp` | Caleidoscópio saturado de fundo, "4 DIAS GRÁTIS" gigante, card neo-brutalista com sombra dura, CTA rosa. |
| 4 | Orgânica | `4-organic-arch.webp` | Blush quente, arte em arco, card bem arredondado, tom acolhedor ("Que bom ter você aqui"), CTA terracota. |
| 5 | Luxo discreto | `5-luxe-linework.webp` | Fundo quase preto com traço dourado, card de vidro, Cormorant Garamond, CTA champanhe. |

Screenshots (1440×900 e 390×844, `.webp`) em `screenshots/`. Nas capturas mobile de página inteira o seletor fixo aparece no meio por causa da captura; no navegador ele fica no rodapé.
