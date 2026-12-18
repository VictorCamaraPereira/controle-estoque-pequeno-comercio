// Cliente da conta no servidor: fala com /api/conta (cookie HttpOnly),
// não guarda senha/dado no navegador, e sabe ler os dados antigos do
// localStorage pra migração (limpando só depois de salvar no banco).
import { describe, expect, it } from "vitest";
import { criarAuth, validarCadastro, type Armazenamento, type FetchFn } from "../lib/auth";

const NS = "caderneta-estoque";

function armazenamentoFalso(): Armazenamento & { mapa: Map<string, string> } {
  const mapa = new Map<string, string>();
  return {
    mapa,
    getItem: (chave) => mapa.get(chave) ?? null,
    setItem: (chave, valor) => void mapa.set(chave, valor),
    removeItem: (chave) => void mapa.delete(chave),
  };
}

function fetchFalso(respostas: Record<string, { status: number; corpo: unknown }>) {
  const chamadas: { url: string; init?: RequestInit }[] = [];
  const fetchFn: FetchFn = async (url, init) => {
    chamadas.push({ url, init });
    const acao = new URL(url, "http://local").searchParams.get("acao") ?? "";
    const r = respostas[acao] ?? { status: 404, corpo: { erro: "sem rota" } };
    return new Response(JSON.stringify(r.corpo), {
      status: r.status,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { fetchFn, chamadas };
}

describe("auth no servidor (cliente da API)", () => {
  it("cadastra e entra chamando a API, sem guardar senha no navegador", async () => {
    const store = armazenamentoFalso();
    store.setItem(`${NS}:sessao-atual:v1`, "token-antigo");
    const { fetchFn, chamadas } = fetchFalso({
      cadastrar: { status: 201, corpo: { usuario: { id: "u-1", nome: "Ana", email: "ana@exemplo.com" } } },
      entrar: { status: 200, corpo: { usuario: { id: "u-1", nome: "Ana", email: "ana@exemplo.com" } } },
    });
    const auth = criarAuth(NS, { fetchFn, armazenamento: store });
    const { usuario } = await auth.cadastrar("Ana", "Ana@Exemplo.com", "senha-forte-1");
    expect(usuario.email).toBe("ana@exemplo.com");
    expect(chamadas[0].url).toContain("acao=cadastrar");
    expect(JSON.parse(String(chamadas[0].init?.body)).email).toBe("ana@exemplo.com");
    expect(chamadas[0].init?.credentials).toBe("same-origin");
    // sessão antiga local some; nada de senha persistida no navegador
    expect(store.mapa.has(`${NS}:sessao-atual:v1`)).toBe(false);
    expect([...store.mapa.values()].join("")).not.toContain("senha-forte-1");
    await auth.entrar("ana@exemplo.com", "senha-forte-1");
    expect(chamadas[1].url).toContain("acao=entrar");
  });

  it("erro do servidor vira mensagem pro usuário; 401 em 'eu' = sem sessão", async () => {
    const { fetchFn } = fetchFalso({
      entrar: { status: 401, corpo: { erro: "E-mail ou senha não conferem." } },
      eu: { status: 401, corpo: { erro: "Sem sessão aberta." } },
    });
    const auth = criarAuth(NS, { fetchFn, armazenamento: armazenamentoFalso() });
    await expect(auth.entrar("ana@exemplo.com", "errada-123")).rejects.toThrow("não conferem");
    expect(await auth.sessaoAtual()).toBeNull();
    expect(validarCadastro("", "a@b.com", "12345678").length).toBeGreaterThan(0);
    expect(validarCadastro("Nome", "a@b.com", "12345678")).toEqual([]);
    await expect(auth.cadastrar("X", "email-torto", "curta")).rejects.toThrow();
  });

  it("carrega e salva os dados da conta pela API", async () => {
    const { fetchFn, chamadas } = fetchFalso({
      dados: { status: 200, corpo: { dados: [{ id: "1" }] } },
      salvar: { status: 200, corpo: { ok: true } },
    });
    const auth = criarAuth(NS, { fetchFn, armazenamento: armazenamentoFalso() });
    expect(await auth.carregarDados()).toEqual([{ id: "1" }]);
    await auth.salvarDados([{ id: "2" }]);
    expect(chamadas[1].init?.method).toBe("PUT");
    expect(JSON.parse(String(chamadas[1].init?.body))).toEqual({ dados: [{ id: "2" }] });
  });

  it("migração: lê dados da conta local com o mesmo e-mail e limpa só no limpar()", () => {
    const store = armazenamentoFalso();
    store.setItem(`${NS}:contas:v1`, JSON.stringify([
      { id: "velha1", email: "ana@exemplo.com" },
      { id: "velha2", email: "beto@exemplo.com" },
    ]));
    store.setItem(`${NS}:dados:velha1:v1`, JSON.stringify([{ item: "da Ana" }]));
    store.setItem(`${NS}:dados:velha2:v1`, JSON.stringify([{ item: "do Beto" }]));
    const auth = criarAuth(NS, { armazenamento: store });
    const antigos = auth.lerDadosLocaisAntigos("ANA@exemplo.com", `${NS}-legado`);
    expect(antigos?.dados).toEqual([{ item: "da Ana" }]);
    // ainda não apagou nada (só depois de salvar no servidor)
    expect(store.mapa.has(`${NS}:dados:velha1:v1`)).toBe(true);
    antigos?.limpar();
    expect(store.mapa.has(`${NS}:dados:velha1:v1`)).toBe(false);
    // conta do Beto continua intacta pra migrar quando ele entrar
    expect(store.mapa.has(`${NS}:dados:velha2:v1`)).toBe(true);
    expect(JSON.parse(store.mapa.get(`${NS}:contas:v1`)!)).toHaveLength(1);
    expect(auth.lerDadosLocaisAntigos("ninguem@exemplo.com")).toBeNull();
  });

  it("migração: chave legada pré-login também sobe", () => {
    const store = armazenamentoFalso();
    store.setItem(`${NS}-legado`, JSON.stringify([{ item: "antes do login" }]));
    const auth = criarAuth(NS, { armazenamento: store });
    const antigos = auth.lerDadosLocaisAntigos("ana@exemplo.com", `${NS}-legado`);
    expect(antigos?.dados).toEqual([{ item: "antes do login" }]);
    antigos?.limpar();
    expect(store.mapa.has(`${NS}-legado`)).toBe(false);
  });
});
