# Caderneta de Estoque — controle para pequeno comércio

Projeto de portfólio: a caderneta da mercearia transformada em sistema.
Next.js + TypeScript, dados **fictícios** de exemplo, conta e estoque salvos
no **banco** (Vercel Blob privado, sincroniza entre aparelhos):
  cada loja só enxerga o próprio estoque.

## O que faz

- **Prateleira completa**: produto, SKU, categoria, saldo, estoque mínimo, custo → venda e margem.
- **Situação automática**: `ok`, `REPOR` (no/abaixo do mínimo) e `ACABOU` (zerado), com a linha pintada.
- **Entrada / saída / ajuste**: compra, venda ou contagem física da prateleira, com motivo e histórico das últimas anotações. Saída maior que o saldo é recusada — estoque nunca fica negativo.
- **Lista de compra automática**: o que precisa repor, quanto comprar (volta a 2× o mínimo) e o custo estimado da compra.
- **Resumo do dinheiro parado**: valor em estoque pelo custo, valor se vender tudo, e quebra por categoria.
- **Busca sem acento** (digita "acucar", acha "Açúcar"), filtro por categoria/situação e ordenação (nome, saldo, valor parado, margem).
- **Anotar produto novo** com SKU gerado sozinho e validação (nome, preços, SKU duplicado).
- **Exportar CSV** (`;`, vírgula decimal — abre direto no Excel pt-BR).
- **Persistência no banco**: fecha, troca de aparelho, entra com a mesma conta e está tudo lá. O botão "Restaurar exemplo" volta para os dados fictícios.

## Identidade visual

Caderneta de mercearia: papel creme pautado, verde-garrafa, vermelho de carimbo
("DADOS FICTÍCIOS" carimbado torto no canto), fonte serifada de livro-caixa.
Nada de neon futurista.

## Como rodar

Pré-requisito: Node.js 20+ (já instalado no PC usado no desenvolvimento).

```powershell
cd C:\Users\joaov\Desktop\Projetos-Victor\Controle-Estoque-Pequeno-Comercio
npm.cmd install
npm.cmd run dev
```

Abra http://localhost:3000 no navegador. (`npm.cmd` porque o PowerShell dessa máquina
bloqueia o `npm.ps1` — no terminal comum, o `npm` normal funciona.)

## Testes e build

```powershell
npm.cmd test        # 72 testes (63 da lógica + 5 do cliente da API/migração + 4 do servidor/isolamento)
npm.cmd run build   # build de produção do Next.js
```

A lógica fica separada da tela em `lib/estoque.ts` (status, margem, reposição,
movimentos, filtros, CSV) e é coberta por `tests/estoque.test.ts` com Vitest.

## Estrutura

```
app/page.tsx     tela (client component)
app/api/conta/   rota da conta/dados (Next) -> lib/servidor.js
lib/auth.ts      cliente da API da conta + migração dos dados antigos
lib/servidor.js  conta/sessão/dados no Vercel Blob privado
app/layout.tsx   título/metadados
app/globals.css  identidade caderneta
lib/estoque.ts   regras de negócio + dados fictícios de exemplo
tests/           testes automatizados
```

## Limitações honestas

- É demonstração de portfólio: conta e dados no Vercel Blob privado (ver seção
  abaixo) — sem recuperação de senha por e-mail.
- Não emite nota, não controla validade/lote e não integra com caixa/PDV.
- Preço de custo/venda é por unidade; não há histórico de preço nem curva ABC.

## Conta, login e banco (Vercel Blob privado)

- **Criar conta / entrar** com nome, e-mail e senha (mínimo 8 caracteres). A conta
  e os produtos e movimentos moram num **Vercel Blob privado** conectado ao projeto (mesmo padrão
  do mini-SIEM/encurtador/uptime): sincroniza entre celular e PC, e limpar o
  navegador não apaga nada. Token do Blob é injetado pela Vercel — nenhuma
  credencial no código.
- Senha nunca em texto puro: **scrypt + salt por conta no servidor**
  (`lib/servidor.js + app/api/conta/route.ts`); sessão de 7 dias em **cookie HttpOnly** (no banco fica
  só o hash do token). "Sair" invalida a sessão na hora.
- **Cada conta só vê os próprios dados**: o servidor tira o dono da sessão, nunca
  do corpo da requisição. Conta nova começa com os exemplos fictícios.
- **Migração sem perda**: quem já tinha conta/dados neste navegador (era
  localStorage) entra com o **mesmo e-mail** — se o servidor ainda não tem dados
  para a conta, os dados locais sobem para o banco e as chaves antigas são limpas
  (ver `lib/auth.ts`). localStorage não guarda mais conta, sessão nem dado.
- Limitações honestas: Blob não é banco relacional (duas gravações simultâneas
  da mesma conta = última escrita vence; escala de verdade pede Postgres), sem
  recuperação de senha por e-mail, e rodando local sem o token do Blob a API usa
  memória temporária só para desenvolver (na Vercel sem store conectado, responde
  500 em vez de fingir que salvou). Conferir de fora: `GET /api/conta?acao=saude`.
