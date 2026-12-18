import { describe, expect, it } from "vitest";
import { criarAuth, validarCadastro, type Armazenamento } from "../lib/auth";

function armazenamentoFalso(): Armazenamento & { mapa: Map<string, string> } {
  const mapa = new Map<string, string>();
  return {
    mapa,
    getItem: (chave) => mapa.get(chave) ?? null,
    setItem: (chave, valor) => void mapa.set(chave, valor),
    removeItem: (chave) => void mapa.delete(chave),
  };
}

describe("auth local (criar conta + login + isolamento)", () => {
  it("cadastra, já entra com sessão válida e NÃO salva a senha em texto puro", async () => {
    const store = armazenamentoFalso();
    const auth = criarAuth("caderneta-estoque", store);
    const { usuario, primeiraConta } = await auth.cadastrar("Loja da Ana", "Ana@Exemplo.com", "senha-forte-1");
    expect(primeiraConta).toBe(true);
    expect(usuario.email).toBe("ana@exemplo.com");
    expect((await auth.sessaoAtual())?.id).toBe(usuario.id);
    const tudoSalvo = [...store.mapa.values()].join("\n");
    expect(tudoSalvo).not.toContain("senha-forte-1");
    const contas = JSON.parse(store.mapa.get("caderneta-estoque:contas:v1")!);
    expect(contas[0].salt).toMatch(/^[0-9a-f]{32}$/);
    expect(contas[0].hash).toMatch(/^[0-9a-f]{64}$/);
    expect(contas[0].iteracoes).toBeGreaterThanOrEqual(100_000);
  });

  it("mesma senha em duas contas gera salt e hash diferentes", async () => {
    const store = armazenamentoFalso();
    const auth = criarAuth("caderneta-estoque", store);
    await auth.cadastrar("Um", "um@exemplo.com", "mesma-senha-1");
    const segunda = await auth.cadastrar("Dois", "dois@exemplo.com", "mesma-senha-1");
    expect(segunda.primeiraConta).toBe(false);
    const contas = JSON.parse(store.mapa.get("caderneta-estoque:contas:v1")!);
    expect(contas[0].salt).not.toBe(contas[1].salt);
    expect(contas[0].hash).not.toBe(contas[1].hash);
  });

  it("recusa e-mail duplicado (sem diferenciar maiúsculas) e cadastro inválido", async () => {
    const auth = criarAuth("caderneta-estoque", armazenamentoFalso());
    await auth.cadastrar("Um", "um@exemplo.com", "senha-forte-1");
    await expect(auth.cadastrar("Outro", "UM@exemplo.com", "outra-senha-1")).rejects.toThrow(/já existe/i);
    await expect(auth.cadastrar("X", "email-torto", "curta")).rejects.toThrow();
    expect(validarCadastro("", "a@b.com", "12345678").length).toBeGreaterThan(0);
    expect(validarCadastro("Nome", "a@b.com", "1234567").length).toBeGreaterThan(0);
    expect(validarCadastro("Nome", "a@b.com", "12345678")).toEqual([]);
  });

  it("login certo entra; senha errada e e-mail inexistente dão o mesmo erro genérico", async () => {
    const auth = criarAuth("caderneta-estoque", armazenamentoFalso());
    await auth.cadastrar("Um", "um@exemplo.com", "senha-forte-1");
    await auth.sair();
    expect(await auth.sessaoAtual()).toBeNull();
    await expect(auth.entrar("um@exemplo.com", "senha-errada-1")).rejects.toThrow("E-mail ou senha não conferem.");
    await expect(auth.entrar("ninguem@exemplo.com", "senha-forte-1")).rejects.toThrow("E-mail ou senha não conferem.");
    const usuario = await auth.entrar(" UM@exemplo.com ", "senha-forte-1");
    expect(usuario.nome).toBe("Um");
    expect((await auth.sessaoAtual())?.email).toBe("um@exemplo.com");
  });

  it("sessão expirada não vale e sair invalida o token na hora", async () => {
    const store = armazenamentoFalso();
    const auth = criarAuth("caderneta-estoque", store);
    await auth.cadastrar("Um", "um@exemplo.com", "senha-forte-1");
    const sessoes = JSON.parse(store.mapa.get("caderneta-estoque:sessoes:v1")!);
    sessoes[0].expiraEm = Date.now() - 1000;
    store.mapa.set("caderneta-estoque:sessoes:v1", JSON.stringify(sessoes));
    expect(await auth.sessaoAtual()).toBeNull();

    await auth.entrar("um@exemplo.com", "senha-forte-1");
    expect(await auth.sessaoAtual()).not.toBeNull();
    await auth.sair();
    expect(await auth.sessaoAtual()).toBeNull();
    expect(store.mapa.has("caderneta-estoque:sessao-atual:v1")).toBe(false);
  });

  it("isolamento: cada conta lê/escreve só na própria chave de dados", async () => {
    const store = armazenamentoFalso();
    const auth = criarAuth("caderneta-estoque", store);
    const a = (await auth.cadastrar("Conta A", "a@exemplo.com", "senha-forte-1")).usuario;
    store.setItem(auth.chaveDados(a.id), JSON.stringify(["estoque da conta A"]));
    const b = (await auth.cadastrar("Conta B", "b@exemplo.com", "senha-forte-2")).usuario;
    expect(auth.chaveDados(a.id)).not.toBe(auth.chaveDados(b.id));
    // B não enxerga nada de A: a chave dela nem existe ainda.
    expect(store.getItem(auth.chaveDados(b.id))).toBeNull();
    store.setItem(auth.chaveDados(b.id), JSON.stringify(["estoque da conta B"]));
    expect(store.getItem(auth.chaveDados(a.id))).toContain("conta A");
    expect(store.getItem(auth.chaveDados(b.id))).toContain("conta B");
    // E a sessão troca junto: logada como B, depois volta pra A sem misturar.
    expect((await auth.sessaoAtual())?.id).toBe(b.id);
    await auth.entrar("a@exemplo.com", "senha-forte-1");
    expect((await auth.sessaoAtual())?.id).toBe(a.id);
  });

  it("migração do legado: só move uma vez e apaga a chave antiga", async () => {
    const store = armazenamentoFalso();
    const auth = criarAuth("caderneta-estoque", store);
    store.setItem("caderneta-estoque-legado-v1", JSON.stringify(["dado de antes do login"]));
    const a = (await auth.cadastrar("Conta A", "a@exemplo.com", "senha-forte-1")).usuario;
    expect(auth.migrarLegado(a.id, "caderneta-estoque-legado-v1")).toBe(true);
    expect(store.getItem(auth.chaveDados(a.id))).toContain("antes do login");
    expect(store.getItem("caderneta-estoque-legado-v1")).toBeNull();
    const b = (await auth.cadastrar("Conta B", "b@exemplo.com", "senha-forte-2")).usuario;
    expect(auth.migrarLegado(b.id, "caderneta-estoque-legado-v1")).toBe(false);
    expect(store.getItem(auth.chaveDados(b.id))).toBeNull();
  });
});
