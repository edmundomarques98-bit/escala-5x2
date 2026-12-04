# Controle de Escala 5x2 · 42h

Sistema web para o RH acompanhar e editar a escala fixa 5x2 dos colaboradores das 23 filiais (loja e depósito), com meta de 42h semanais.

- **Painel**: quantos estão dentro, abaixo e acima de 42h, almoço fora da regra e sem setor, por filial.
- **Escalas**: incluir, editar e excluir colaboradores — horários de cada dia, folga, setor, filial e unidade — com a carga calculada na hora.
- **Histórico**: cada alteração fica registrada com quem fez, quando e o que mudou.
- **Relatórios**: geral, por filial e por setor, para imprimir ou salvar em PDF.
- **Equipe RH** (administradores): liberar ou remover acessos e importar um CSV.

O site é estático (GitHub Pages). Login e dados ficam no Supabase, protegidos por regras de acesso: sem login liberado, ninguém vê nada.

## Regras de cálculo

- Horas do dia = saída − entrada − almoço.
- Meta de 42h na semana, com tolerância de 10 min.
- Jornada acima de 6h: almoço entre 1h e 2h.
- Jornada de até 6h: sem intervalo, ou intervalo de 15 min (que não conta como hora trabalhada).
- Domingo é folga para todos.

## Estrutura

```
index.html            telas do sistema
app.js                lógica (login, painel, edição, histórico, relatórios)
styles.css            visual
config.js             URL e chave pública do Supabase
supabase/schema.sql   tabelas, regras de acesso, histórico e filiais
```

## Configuração (uma vez)

1. **GitHub → Settings → Pages**: *Deploy from a branch*, branch `main`, pasta `/ (root)`.
2. **Supabase → Authentication → URL Configuration**: em *Site URL* e *Redirect URLs*, coloque `https://edmundomarques98-bit.github.io/escala-5x2/`.
3. Abra o site, clique em **Criar login**, confirme o e-mail e entre. **O primeiro login do sistema vira administrador** — faça isso antes de divulgar o link.

## Dar acesso a alguém do RH

1. A pessoa abre o site e clica em **Criar login** (nome, e-mail e senha) e confirma o e-mail.
2. Um administrador adiciona o mesmo e-mail na aba **Equipe RH** (marque *administrador* se ela também puder liberar acessos).
3. A pessoa clica em **Verificar de novo** (ou entra outra vez) e já acessa.

Qualquer um pode criar um login, mas sem estar na lista da Equipe RH não vê nem altera nada.
Para tirar o acesso: remova o e-mail na aba Equipe RH.

## Banco de dados

`supabase/schema.sql` cria tudo do zero e pode ser rodado de novo sem perder dados (SQL Editor → Run). As escalas ficam só no Supabase — nunca neste repositório.
