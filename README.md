# Caderneta de Estoque — controle pra pequeno comércio

Projeto de portfólio do Victor: a caderneta da mercearia virando sistema.
Next.js + TypeScript, dados **fictícios** de exemplo, tudo salvo só no navegador
(localStorage) — sem servidor e sem banco, mas com conta e login locais:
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
- **Persistência local**: fecha e abre o navegador que tá tudo lá. Botão "Restaurar exemplo" volta pros dados fictícios.

## Identidade visual

Caderneta de mercearia: papel creme pautado, verde-garrafa, vermelho de carimbo
("DADOS FICTÍCIOS" carimbado torto no canto), fonte serifada de livro-caixa.
Nada de neon futurista.

## Como rodar

Pré-requisito: Node.js 20+ (no PC do Victor já tem).

```powershell
cd C:\Users\joaov\Desktop\Projetos-Victor\Controle-Estoque-Pequeno-Comercio
npm.cmd install
npm.cmd run dev
```

Abre http://localhost:3000 no navegador. (`npm.cmd` porque o PowerShell dele
bloqueia o `npm.ps1` — no terminal comum, `npm` normal funciona.)

## Testes e build

```powershell
npm.cmd test        # 67 testes (60 da lógica em lib/estoque.ts + 7 de auth/isolamento)
npm.cmd run build   # build de produção do Next.js
```

A lógica fica separada da tela em `lib/estoque.ts` (status, margem, reposição,
movimentos, filtros, CSV) e é coberta por `tests/estoque.test.ts` com Vitest.

## Estrutura

```
app/page.tsx     tela (client component)
app/layout.tsx   título/metadados
app/globals.css  identidade caderneta
lib/estoque.ts   regras de negócio + dados fictícios de exemplo
tests/           testes automatizados
```

## Limitações honestas

- É demonstração de portfólio: login e contas são locais (sem banco de dados
  nem servidor) — os dados vivem no localStorage de um navegador só.
- Não emite nota, não controla validade/lote e não integra com caixa/PDV.
- Preço de custo/venda é por unidade; não há histórico de preço nem curva ABC.

## Conta, login e isolamento (auth local)

- **Criar conta / entrar** com nome, e-mail e senha (mínimo 8 caracteres). A senha
  nunca é salva em texto puro: fica só o hash **PBKDF2-SHA256** (WebCrypto, salt
  aleatório por conta, 120 mil iterações) — ver `lib/auth.ts`.
- **Sessão com token** aleatório, validade de 7 dias; no registro de sessões fica
  só o hash do token. "Sair" invalida o token na hora.
- **Cada conta só vê os próprios dados**: produtos e movimentos da loja moram numa chave separada do
  localStorage por usuário (`caderneta-estoque:dados:<id>:v1`). Conta nova começa com os
  exemplos fictícios; a primeira conta criada neste navegador herda os dados de
  antes do login (chave antiga é movida e apagada).
- Limitação honesta: sem backend, contas e dados vivem neste navegador (precisa
  de localhost/HTTPS pro WebCrypto). Quem tem acesso físico ao navegador lê o
  localStorage — pra produção de verdade, o próximo passo é um servidor.
