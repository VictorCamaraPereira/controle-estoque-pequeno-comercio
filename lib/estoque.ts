// Lógica pura do controle de estoque — sem React, sem navegador.
// Tudo aqui é testável isolado (tests/estoque.test.ts).

export type StatusEstoque = "zerado" | "baixo" | "ok";
export type TipoMovimento = "entrada" | "saida" | "ajuste";

export interface Produto {
  id: string;
  nome: string;
  categoria: string;
  sku: string;
  quantidade: number;
  estoqueMinimo: number;
  precoCusto: number; // R$ por unidade
  precoVenda: number; // R$ por unidade
  unidade: string; // un, kg, cx, pct...
}

export interface Movimento {
  id: string;
  produtoId: string;
  produtoNome: string;
  tipo: TipoMovimento;
  quantidade: number; // sempre positiva; o sinal vem do tipo (ajuste = saldo novo)
  motivo: string;
  dataISO: string;
}

export const CATEGORIAS = [
  "Mercearia",
  "Bebidas",
  "Limpeza",
  "Higiene",
  "Padaria",
  "Frios",
  "Outros",
] as const;

export function statusEstoque(p: Produto): StatusEstoque {
  if (p.quantidade <= 0) return "zerado";
  if (p.quantidade <= p.estoqueMinimo) return "baixo";
  return "ok";
}

export function valorEmEstoque(produtos: Produto[]): number {
  return arredondar(produtos.reduce((s, p) => s + p.quantidade * p.precoCusto, 0));
}

export function valorPotencialVenda(produtos: Produto[]): number {
  return arredondar(produtos.reduce((s, p) => s + p.quantidade * p.precoVenda, 0));
}

/** Margem bruta percentual sobre o preço de venda. 0 se venda for 0. */
export function margemPercentual(p: Produto): number {
  if (p.precoVenda <= 0) return 0;
  return arredondar(((p.precoVenda - p.precoCusto) / p.precoVenda) * 100);
}

export function lucroPorUnidade(p: Produto): number {
  return arredondar(p.precoVenda - p.precoCusto);
}

export function totalUnidades(produtos: Produto[]): number {
  return produtos.reduce((s, p) => s + p.quantidade, 0);
}

export interface ResumoCategoria {
  categoria: string;
  produtos: number;
  unidades: number;
  valorCusto: number;
}

export function resumoPorCategoria(produtos: Produto[]): ResumoCategoria[] {
  const mapa = new Map<string, ResumoCategoria>();
  for (const p of produtos) {
    const atual =
      mapa.get(p.categoria) ??
      { categoria: p.categoria, produtos: 0, unidades: 0, valorCusto: 0 };
    atual.produtos += 1;
    atual.unidades += p.quantidade;
    atual.valorCusto = arredondar(atual.valorCusto + p.quantidade * p.precoCusto);
    mapa.set(p.categoria, atual);
  }
  return [...mapa.values()].sort((a, b) => b.valorCusto - a.valorCusto);
}

export interface SugestaoReposicao {
  produto: Produto;
  status: StatusEstoque;
  sugestaoCompra: number; // pra voltar a 2x o mínimo (ou ao mínimo, se mínimo=0)
  custoEstimado: number;
}

/** Produtos zerados ou abaixo do mínimo, com sugestão de compra. */
export function produtosParaRepor(produtos: Produto[]): SugestaoReposicao[] {
  return produtos
    .filter((p) => statusEstoque(p) !== "ok")
    .map((p) => {
      const alvo = Math.max(p.estoqueMinimo * 2, 1);
      const sugestaoCompra = Math.max(alvo - p.quantidade, 0);
      return {
        produto: p,
        status: statusEstoque(p),
        sugestaoCompra,
        custoEstimado: arredondar(sugestaoCompra * p.precoCusto),
      };
    })
    .sort((a, b) => a.produto.quantidade - b.produto.quantidade);
}

export type ResultadoMovimento =
  | { ok: true; produto: Produto; movimento: Movimento }
  | { ok: false; erro: string };

/**
 * Aplica entrada/saída/ajuste sem mutar o produto original.
 * Saída maior que o saldo é recusada (estoque não fica negativo).
 * Ajuste define o saldo novo direto (contagem física da prateleira).
 */
export function aplicarMovimento(
  produto: Produto,
  tipo: TipoMovimento,
  quantidade: number,
  motivo: string,
  agoraISO: string,
  idMovimento: string,
): ResultadoMovimento {
  if (!Number.isFinite(quantidade) || quantidade < 0) {
    return { ok: false, erro: "Quantidade inválida." };
  }
  if (tipo !== "ajuste" && quantidade === 0) {
    return { ok: false, erro: "Quantidade precisa ser maior que zero." };
  }
  let novaQuantidade: number;
  if (tipo === "entrada") novaQuantidade = produto.quantidade + quantidade;
  else if (tipo === "saida") {
    if (quantidade > produto.quantidade) {
      return {
        ok: false,
        erro: `Saída de ${quantidade} maior que o saldo (${produto.quantidade} ${produto.unidade}).`,
      };
    }
    novaQuantidade = produto.quantidade - quantidade;
  } else novaQuantidade = quantidade;

  return {
    ok: true,
    produto: { ...produto, quantidade: novaQuantidade },
    movimento: {
      id: idMovimento,
      produtoId: produto.id,
      produtoNome: produto.nome,
      tipo,
      quantidade,
      motivo: motivo.trim() || motivoPadrao(tipo),
      dataISO: agoraISO,
    },
  };
}

function motivoPadrao(tipo: TipoMovimento): string {
  if (tipo === "entrada") return "Compra / reposição";
  if (tipo === "saida") return "Venda";
  return "Contagem de prateleira";
}

export interface FiltroProdutos {
  busca?: string;
  categoria?: string; // "" ou "todas" = sem filtro
  status?: StatusEstoque | "todos";
}

function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

export function filtrarProdutos(produtos: Produto[], filtro: FiltroProdutos): Produto[] {
  const busca = normalizar(filtro.busca ?? "");
  return produtos.filter((p) => {
    if (filtro.categoria && filtro.categoria !== "todas" && p.categoria !== filtro.categoria)
      return false;
    if (filtro.status && filtro.status !== "todos" && statusEstoque(p) !== filtro.status)
      return false;
    if (!busca) return true;
    return (
      normalizar(p.nome).includes(busca) ||
      normalizar(p.sku).includes(busca) ||
      normalizar(p.categoria).includes(busca)
    );
  });
}

export type Ordenacao = "nome" | "quantidade-asc" | "quantidade-desc" | "valor-desc" | "margem-desc";

export function ordenarProdutos(produtos: Produto[], ordenacao: Ordenacao): Produto[] {
  const copia = [...produtos];
  switch (ordenacao) {
    case "nome":
      return copia.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
    case "quantidade-asc":
      return copia.sort((a, b) => a.quantidade - b.quantidade);
    case "quantidade-desc":
      return copia.sort((a, b) => b.quantidade - a.quantidade);
    case "valor-desc":
      return copia.sort((a, b) => b.quantidade * b.precoCusto - a.quantidade * a.precoCusto);
    case "margem-desc":
      return copia.sort((a, b) => margemPercentual(b) - margemPercentual(a));
  }
}

export interface NovoProduto {
  nome: string;
  categoria: string;
  sku: string;
  quantidade: number;
  estoqueMinimo: number;
  precoCusto: number;
  precoVenda: number;
  unidade: string;
}

/** Retorna lista de erros (vazia = válido). SKU duplicado também é erro. */
export function validarNovoProduto(novo: NovoProduto, existentes: Produto[]): string[] {
  const erros: string[] = [];
  if (!novo.nome.trim()) erros.push("Nome é obrigatório.");
  if (!novo.categoria.trim()) erros.push("Categoria é obrigatória.");
  if (novo.quantidade < 0 || !Number.isFinite(novo.quantidade))
    erros.push("Quantidade não pode ser negativa.");
  if (novo.estoqueMinimo < 0 || !Number.isFinite(novo.estoqueMinimo))
    erros.push("Estoque mínimo não pode ser negativo.");
  if (novo.precoCusto < 0 || !Number.isFinite(novo.precoCusto))
    erros.push("Preço de custo inválido.");
  if (novo.precoVenda < 0 || !Number.isFinite(novo.precoVenda))
    erros.push("Preço de venda inválido.");
  const sku = novo.sku.trim().toLowerCase();
  if (sku && existentes.some((p) => p.sku.trim().toLowerCase() === sku)) {
    erros.push(`SKU "${novo.sku.trim()}" já existe na caderneta.`);
  }
  return erros;
}

/** Gera SKU simples a partir do nome + contador, ex.: "arroz-branco-5kg" -> "ARR-004". */
export function gerarSku(nome: string, existentes: Produto[]): string {
  const letras = normalizar(nome).replace(/[^a-z]/g, "").slice(0, 3).toUpperCase() || "PRD";
  let n = existentes.length + 1;
  let sku = `${letras}-${String(n).padStart(3, "0")}`;
  while (existentes.some((p) => p.sku === sku)) {
    n += 1;
    sku = `${letras}-${String(n).padStart(3, "0")}`;
  }
  return sku;
}

export function formatarBRL(valor: number): string {
  return valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function escaparCsv(campo: string): string {
  // Anti fórmula do Excel: campo começando com = + - @ (ou tab/CR) viraria
  // fórmula ao abrir o CSV — prefixa apóstrofo pra virar texto.
  const seguro = /^[=+\-@\t\r]/.test(campo) ? `'${campo}` : campo;
  return /[";\n]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro;
}

/** CSV com ; (abre direto no Excel pt-BR). */
export function exportarCsv(produtos: Produto[]): string {
  const cabecalho = "SKU;Produto;Categoria;Quantidade;Unidade;Estoque mínimo;Preço custo;Preço venda;Status";
  const linhas = ordenarProdutos(produtos, "nome").map((p) =>
    [
      p.sku,
      p.nome,
      p.categoria,
      String(p.quantidade),
      p.unidade,
      String(p.estoqueMinimo),
      p.precoCusto.toFixed(2).replace(".", ","),
      p.precoVenda.toFixed(2).replace(".", ","),
      statusEstoque(p),
    ]
      .map(escaparCsv)
      .join(";"),
  );
  return [cabecalho, ...linhas].join("\n");
}

export function arredondar(valor: number): number {
  // Epsilon corrige o float: 1.005 * 100 = 100.4999... arredondava pra 1,00.
  return Math.round((valor + Number.EPSILON) * 100) / 100;
}

/**
 * Lê número do jeito que brasileiro digita: "1.234,56", "12,90", "12.90",
 * "1.234" (milhar), "R$ 7,99". Retorna null se não der pra entender —
 * nunca vira 0 em silêncio (preço "1.234,56" antes salvava como R$ 0!).
 */
export function parseNumeroBR(texto: string): number | null {
  const limpo = texto.trim().replace(/^R\$\s*/i, "").replace(/\s/g, "");
  if (!limpo) return null;
  let normalizado: string;
  if (limpo.includes(",")) {
    // vírgula é o decimal; ponto é milhar
    normalizado = limpo.replace(/\./g, "").replace(",", ".");
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(limpo)) {
    normalizado = limpo.replace(/\./g, ""); // só milhar: 1.234 = 1234
  } else {
    normalizado = limpo;
  }
  if (!/^-?\d+(\.\d+)?$/.test(normalizado)) return null;
  const valor = Number(normalizado);
  return Number.isFinite(valor) ? valor : null;
}

/**
 * Estado salvo no navegador pode estar corrompido/editado: filtra item
 * inválido em vez de deixar a tela quebrar (ex.: quantidade como string
 * derrubava as contas). Retorna null se nem o formato básico conferir.
 */
export function sanitizarEstadoSalvo(
  valor: unknown,
): { produtos: Produto[]; movimentos: Movimento[] } | null {
  if (typeof valor !== "object" || valor === null) return null;
  const obj = valor as { produtos?: unknown; movimentos?: unknown };
  if (!Array.isArray(obj.produtos) || !Array.isArray(obj.movimentos)) return null;
  const numero = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
  const produtos = obj.produtos.filter((p): p is Produto => {
    if (typeof p !== "object" || p === null) return false;
    const x = p as Partial<Produto>;
    return typeof x.id === "string" && typeof x.nome === "string"
      && typeof x.categoria === "string" && typeof x.sku === "string"
      && typeof x.unidade === "string"
      && numero(x.quantidade) && numero(x.estoqueMinimo)
      && numero(x.precoCusto) && numero(x.precoVenda);
  });
  const movimentos = obj.movimentos.filter((m): m is Movimento => {
    if (typeof m !== "object" || m === null) return false;
    const x = m as Partial<Movimento>;
    return typeof x.id === "string" && typeof x.produtoId === "string"
      && typeof x.produtoNome === "string" && typeof x.motivo === "string"
      && typeof x.dataISO === "string" && numero(x.quantidade)
      && (x.tipo === "entrada" || x.tipo === "saida" || x.tipo === "ajuste");
  });
  return { produtos, movimentos };
}

// ---------------------------------------------------------------------------
// Dados de exemplo — 100% fictícios, só pra demonstrar a tela.
// ---------------------------------------------------------------------------

export const PRODUTOS_EXEMPLO: Produto[] = [
  { id: "p1", nome: "Arroz branco 5kg", categoria: "Mercearia", sku: "ARR-001", quantidade: 24, estoqueMinimo: 10, precoCusto: 18.9, precoVenda: 24.99, unidade: "pct" },
  { id: "p2", nome: "Feijão carioca 1kg", categoria: "Mercearia", sku: "FEI-002", quantidade: 8, estoqueMinimo: 12, precoCusto: 5.4, precoVenda: 7.99, unidade: "pct" },
  { id: "p3", nome: "Café torrado 500g", categoria: "Mercearia", sku: "CAF-003", quantidade: 0, estoqueMinimo: 6, precoCusto: 14.2, precoVenda: 19.9, unidade: "pct" },
  { id: "p4", nome: "Refrigerante cola 2L", categoria: "Bebidas", sku: "REF-004", quantidade: 36, estoqueMinimo: 12, precoCusto: 6.1, precoVenda: 8.99, unidade: "un" },
  { id: "p5", nome: "Suco de laranja 1L", categoria: "Bebidas", sku: "SUC-005", quantidade: 15, estoqueMinimo: 8, precoCusto: 4.8, precoVenda: 7.49, unidade: "un" },
  { id: "p6", nome: "Detergente neutro 500ml", categoria: "Limpeza", sku: "DET-006", quantidade: 42, estoqueMinimo: 15, precoCusto: 1.65, precoVenda: 2.99, unidade: "un" },
  { id: "p7", nome: "Sabão em pó 800g", categoria: "Limpeza", sku: "SAB-007", quantidade: 5, estoqueMinimo: 8, precoCusto: 9.7, precoVenda: 13.99, unidade: "cx" },
  { id: "p8", nome: "Shampoo 350ml", categoria: "Higiene", sku: "SHA-008", quantidade: 18, estoqueMinimo: 6, precoCusto: 8.3, precoVenda: 12.9, unidade: "un" },
  { id: "p9", nome: "Pão de forma 500g", categoria: "Padaria", sku: "PAO-009", quantidade: 11, estoqueMinimo: 10, precoCusto: 4.1, precoVenda: 6.99, unidade: "pct" },
  { id: "p10", nome: "Queijo muçarela fatiado 200g", categoria: "Frios", sku: "QUE-010", quantidade: 3, estoqueMinimo: 6, precoCusto: 7.9, precoVenda: 11.49, unidade: "pct" },
  { id: "p11", nome: "Leite integral 1L", categoria: "Frios", sku: "LEI-011", quantidade: 48, estoqueMinimo: 24, precoCusto: 3.85, precoVenda: 5.29, unidade: "un" },
  { id: "p12", nome: "Açúcar refinado 1kg", categoria: "Mercearia", sku: "ACU-012", quantidade: 30, estoqueMinimo: 10, precoCusto: 3.2, precoVenda: 4.79, unidade: "pct" },
];

export const MOVIMENTOS_EXEMPLO: Movimento[] = [
  { id: "m1", produtoId: "p1", produtoNome: "Arroz branco 5kg", tipo: "entrada", quantidade: 30, motivo: "Compra no atacadão (exemplo)", dataISO: "2026-12-15T09:12:00" },
  { id: "m2", produtoId: "p3", produtoNome: "Café torrado 500g", tipo: "saida", quantidade: 6, motivo: "Venda balcão (exemplo)", dataISO: "2026-12-16T17:40:00" },
  { id: "m3", produtoId: "p11", produtoNome: "Leite integral 1L", tipo: "entrada", quantidade: 48, motivo: "Entrega do fornecedor (exemplo)", dataISO: "2026-12-17T07:05:00" },
];
