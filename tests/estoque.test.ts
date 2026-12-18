import { describe, expect, it } from "vitest";
import {
  aplicarMovimento,
  exportarCsv,
  filtrarProdutos,
  formatarBRL,
  gerarSku,
  lucroPorUnidade,
  margemPercentual,
  ordenarProdutos,
  parseNumeroBR,
  produtosParaRepor,
  sanitizarEstadoSalvo,
  resumoPorCategoria,
  statusEstoque,
  totalUnidades,
  validarNovoProduto,
  valorEmEstoque,
  valorPotencialVenda,
  PRODUTOS_EXEMPLO,
  type Produto,
} from "../lib/estoque";

const base: Produto = {
  id: "x", nome: "Teste", categoria: "Mercearia", sku: "TES-001",
  quantidade: 10, estoqueMinimo: 4, precoCusto: 6, precoVenda: 10, unidade: "un",
};
const prod = (extra: Partial<Produto>): Produto => ({ ...base, ...extra });

describe("statusEstoque", () => {
  it("zerado quando quantidade é 0", () => expect(statusEstoque(prod({ quantidade: 0 }))).toBe("zerado"));
  it("baixo quando igual ao mínimo", () => expect(statusEstoque(prod({ quantidade: 4 }))).toBe("baixo"));
  it("baixo quando abaixo do mínimo", () => expect(statusEstoque(prod({ quantidade: 1 }))).toBe("baixo"));
  it("ok quando acima do mínimo", () => expect(statusEstoque(prod({ quantidade: 5 }))).toBe("ok"));
  it("mínimo 0 e quantidade 1 é ok", () => expect(statusEstoque(prod({ quantidade: 1, estoqueMinimo: 0 }))).toBe("ok"));
});

describe("valores", () => {
  it("valorEmEstoque soma custo x quantidade", () => {
    expect(valorEmEstoque([prod({ quantidade: 10, precoCusto: 6 }), prod({ id: "y", quantidade: 2, precoCusto: 5 })])).toBe(70);
  });
  it("valorEmEstoque vazio é 0", () => expect(valorEmEstoque([])).toBe(0));
  it("valorPotencialVenda usa preço de venda", () => expect(valorPotencialVenda([base])).toBe(100));
  it("margem percentual sobre a venda", () => expect(margemPercentual(base)).toBe(40));
  it("margem com venda 0 é 0 (sem divisão por zero)", () => expect(margemPercentual(prod({ precoVenda: 0 }))).toBe(0));
  it("margem negativa quando custo > venda", () => expect(margemPercentual(prod({ precoCusto: 12 }))).toBe(-20));
  it("lucro por unidade", () => expect(lucroPorUnidade(base)).toBe(4));
  it("total de unidades", () => expect(totalUnidades([base, prod({ id: "y", quantidade: 3 })])).toBe(13));
  it("arredonda centavos", () => expect(valorEmEstoque([prod({ quantidade: 3, precoCusto: 0.333 })])).toBe(1));
});

describe("resumoPorCategoria", () => {
  it("agrupa e ordena por valor", () => {
    const r = resumoPorCategoria([
      prod({ categoria: "Bebidas", quantidade: 2, precoCusto: 5 }),
      prod({ id: "y", categoria: "Mercearia", quantidade: 10, precoCusto: 6 }),
      prod({ id: "z", categoria: "Bebidas", quantidade: 1, precoCusto: 5 }),
    ]);
    expect(r[0].categoria).toBe("Mercearia");
    expect(r[1]).toEqual({ categoria: "Bebidas", produtos: 2, unidades: 3, valorCusto: 15 });
  });
  it("lista vazia devolve vazio", () => expect(resumoPorCategoria([])).toEqual([]));
});

describe("produtosParaRepor", () => {
  it("só inclui baixo/zerado", () => {
    const r = produtosParaRepor([base, prod({ id: "y", quantidade: 2 }), prod({ id: "z", quantidade: 0 })]);
    expect(r.map((i) => i.produto.id)).toEqual(["z", "y"]); // zerado primeiro
  });
  it("sugestão volta a 2x o mínimo", () => {
    const [r] = produtosParaRepor([prod({ quantidade: 2, estoqueMinimo: 4, precoCusto: 6 })]);
    expect(r.sugestaoCompra).toBe(6);
    expect(r.custoEstimado).toBe(36);
  });
  it("mínimo 0 zerado sugere pelo menos 1", () => {
    const [r] = produtosParaRepor([prod({ quantidade: 0, estoqueMinimo: 0 })]);
    expect(r.sugestaoCompra).toBe(1);
  });
  it("tudo ok devolve vazio", () => expect(produtosParaRepor([base])).toEqual([]));
});

describe("aplicarMovimento", () => {
  const agora = "2026-12-18T10:00:00";
  it("entrada soma", () => {
    const r = aplicarMovimento(base, "entrada", 5, "compra", agora, "m1");
    expect(r.ok && r.produto.quantidade).toBe(15);
  });
  it("saída subtrai", () => {
    const r = aplicarMovimento(base, "saida", 3, "venda", agora, "m1");
    expect(r.ok && r.produto.quantidade).toBe(7);
  });
  it("saída igual ao saldo zera", () => {
    const r = aplicarMovimento(base, "saida", 10, "", agora, "m1");
    expect(r.ok && r.produto.quantidade).toBe(0);
  });
  it("saída maior que saldo é recusada", () => {
    const r = aplicarMovimento(base, "saida", 11, "", agora, "m1");
    expect(r.ok).toBe(false);
  });
  it("ajuste define saldo novo (contagem)", () => {
    const r = aplicarMovimento(base, "ajuste", 7, "", agora, "m1");
    expect(r.ok && r.produto.quantidade).toBe(7);
    expect(r.ok && r.movimento.motivo).toBe("Contagem de prateleira");
  });
  it("ajuste pra zero é permitido", () => {
    const r = aplicarMovimento(base, "ajuste", 0, "acabou", agora, "m1");
    expect(r.ok && r.produto.quantidade).toBe(0);
  });
  it("entrada zero é recusada", () => expect(aplicarMovimento(base, "entrada", 0, "", agora, "m").ok).toBe(false));
  it("quantidade negativa é recusada", () => expect(aplicarMovimento(base, "entrada", -2, "", agora, "m").ok).toBe(false));
  it("NaN é recusado", () => expect(aplicarMovimento(base, "entrada", NaN, "", agora, "m").ok).toBe(false));
  it("não muta o produto original", () => {
    aplicarMovimento(base, "entrada", 5, "", agora, "m1");
    expect(base.quantidade).toBe(10);
  });
  it("motivo vazio ganha padrão por tipo", () => {
    const r = aplicarMovimento(base, "saida", 1, "  ", agora, "m1");
    expect(r.ok && r.movimento.motivo).toBe("Venda");
  });
  it("movimento guarda nome e data", () => {
    const r = aplicarMovimento(base, "entrada", 1, "x", agora, "m9");
    expect(r.ok && r.movimento).toMatchObject({ id: "m9", produtoNome: "Teste", dataISO: agora });
  });
});

describe("filtrarProdutos", () => {
  const lista = [
    prod({ id: "1", nome: "Açúcar refinado", sku: "ACU-001", categoria: "Mercearia" }),
    prod({ id: "2", nome: "Refrigerante cola", sku: "REF-002", categoria: "Bebidas", quantidade: 0 }),
    prod({ id: "3", nome: "Suco de uva", sku: "SUC-003", categoria: "Bebidas", quantidade: 2 }),
  ];
  it("busca ignora acento e caixa", () => expect(filtrarProdutos(lista, { busca: "acucar" }).map((p) => p.id)).toEqual(["1"]));
  it("busca por SKU", () => expect(filtrarProdutos(lista, { busca: "ref-002" }).map((p) => p.id)).toEqual(["2"]));
  it("filtro por categoria", () => expect(filtrarProdutos(lista, { categoria: "Bebidas" })).toHaveLength(2));
  it("categoria 'todas' não filtra", () => expect(filtrarProdutos(lista, { categoria: "todas" })).toHaveLength(3));
  it("filtro por status zerado", () => expect(filtrarProdutos(lista, { status: "zerado" }).map((p) => p.id)).toEqual(["2"]));
  it("filtro por status baixo", () => expect(filtrarProdutos(lista, { status: "baixo" }).map((p) => p.id)).toEqual(["3"]));
  it("busca sem resultado devolve vazio", () => expect(filtrarProdutos(lista, { busca: "xyz" })).toEqual([]));
  it("sem filtro devolve tudo", () => expect(filtrarProdutos(lista, {})).toHaveLength(3));
});

describe("ordenarProdutos", () => {
  const lista = [
    prod({ id: "1", nome: "Banana", quantidade: 5, precoCusto: 2, precoVenda: 4 }),
    prod({ id: "2", nome: "Abacaxi", quantidade: 20, precoCusto: 3, precoVenda: 4 }),
    prod({ id: "3", nome: "Caju", quantidade: 1, precoCusto: 12, precoVenda: 13 }),
  ];
  it("por nome", () => expect(ordenarProdutos(lista, "nome").map((p) => p.id)).toEqual(["2", "1", "3"]));
  it("quantidade crescente", () => expect(ordenarProdutos(lista, "quantidade-asc").map((p) => p.id)).toEqual(["3", "1", "2"]));
  it("quantidade decrescente", () => expect(ordenarProdutos(lista, "quantidade-desc").map((p) => p.id)).toEqual(["2", "1", "3"]));
  it("valor em estoque decrescente", () => expect(ordenarProdutos(lista, "valor-desc").map((p) => p.id)).toEqual(["2", "3", "1"]));
  it("margem decrescente", () => expect(ordenarProdutos(lista, "margem-desc").map((p) => p.id)).toEqual(["1", "2", "3"]));
  it("não muta a lista original", () => {
    ordenarProdutos(lista, "nome");
    expect(lista[0].id).toBe("1");
  });
});

describe("validarNovoProduto / gerarSku", () => {
  const novo = { nome: "Novo", categoria: "Mercearia", sku: "", quantidade: 1, estoqueMinimo: 1, precoCusto: 1, precoVenda: 2, unidade: "un" };
  it("válido sem erros", () => expect(validarNovoProduto(novo, [base])).toEqual([]));
  it("nome vazio é erro", () => expect(validarNovoProduto({ ...novo, nome: " " }, []).length).toBeGreaterThan(0));
  it("quantidade negativa é erro", () => expect(validarNovoProduto({ ...novo, quantidade: -1 }, []).length).toBeGreaterThan(0));
  it("preço negativo é erro", () => expect(validarNovoProduto({ ...novo, precoVenda: -1 }, []).length).toBeGreaterThan(0));
  it("SKU duplicado (ignora caixa) é erro", () =>
    expect(validarNovoProduto({ ...novo, sku: "tes-001" }, [base]).join(" ")).toContain("já existe"));
  it("gerarSku usa 3 letras do nome", () => expect(gerarSku("Arroz branco", [])).toBe("ARR-001"));
  it("gerarSku evita colisão", () => {
    const existentes = [prod({ sku: "ARR-002" })];
    expect(gerarSku("Arroz", existentes)).not.toBe("ARR-002");
  });
  it("gerarSku com nome sem letras usa PRD", () => expect(gerarSku("123", [])).toBe("PRD-001"));
});

describe("CSV e formatação", () => {
  it("CSV tem cabeçalho e uma linha por produto", () => {
    const csv = exportarCsv([base, prod({ id: "y", nome: "Outro" })]);
    expect(csv.split("\n")).toHaveLength(3);
    expect(csv).toContain("SKU;Produto");
  });
  it("CSV usa vírgula decimal pt-BR", () => expect(exportarCsv([base])).toContain("6,00"));
  it("CSV escapa ponto e vírgula no nome", () => {
    expect(exportarCsv([prod({ nome: "A;B" })])).toContain('"A;B"');
  });
  it("formatarBRL formata em reais", () => {
    expect(formatarBRL(1234.5)).toContain("1.234,50");
  });
});

describe("dados de exemplo fictícios", () => {
  it("tem produto zerado, baixo e ok pra demonstrar", () => {
    const status = new Set(PRODUTOS_EXEMPLO.map(statusEstoque));
    expect(status).toEqual(new Set(["zerado", "baixo", "ok"]));
  });
  it("SKUs únicos", () => {
    expect(new Set(PRODUTOS_EXEMPLO.map((p) => p.sku)).size).toBe(PRODUTOS_EXEMPLO.length);
  });
});

describe("regressões da revisão 10x", () => {
  it("parseNumeroBR entende milhar+decimal e não vira 0 em silêncio", () => {
    expect(parseNumeroBR("1.234,56")).toBe(1234.56);
    expect(parseNumeroBR("12,90")).toBe(12.9);
    expect(parseNumeroBR("12.90")).toBe(12.9);
    expect(parseNumeroBR("1.234")).toBe(1234);
    expect(parseNumeroBR("R$ 7,99")).toBe(7.99);
    expect(parseNumeroBR("abc")).toBeNull();
    expect(parseNumeroBR("")).toBeNull();
    expect(parseNumeroBR("1,2,3")).toBeNull();
  });
  it("CSV neutraliza fórmula do Excel", () => {
    const csv = exportarCsv([{ ...base, nome: "=2+5", sku: "+SKU" }]);
    expect(csv).toContain("'=2+5");
    expect(csv).toContain("'+SKU");
    expect(csv).not.toContain(";=");
  });
  it("sanitizarEstadoSalvo filtra item corrompido sem quebrar", () => {
    const estado = sanitizarEstadoSalvo({
      produtos: [base, { id: "y", nome: "Quebrado", quantidade: "dez" }, null],
      movimentos: [{ id: "m", produtoId: "x", produtoNome: "Teste", tipo: "entrada", quantidade: 1, motivo: "", dataISO: "2026-12-18" }, { tipo: "hack" }],
    });
    expect(estado?.produtos).toHaveLength(1);
    expect(estado?.movimentos).toHaveLength(1);
    expect(sanitizarEstadoSalvo("lixo")).toBeNull();
    expect(sanitizarEstadoSalvo({ produtos: [] })).toBeNull();
  });
});
