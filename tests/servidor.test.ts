// Testes do servidor da conta (Blob privado em produção; aqui backend em
// memória fiel ao mesmo contrato ler/gravar/apagar). Prova: conta persiste
// fora do navegador, senha nunca em texto puro, sessão por cookie HttpOnly,
// dados isolados por conta e sobrevivendo a "nova instância" (cold start).
import { describe, expect, it } from "vitest";
import { backendMemoria, criarServidor } from "../lib/servidor.js";

type Resp = { status: number; headers: Record<string, string>; corpo: string };
const json = (r: Resp) => JSON.parse(r.corpo);
const cookieDe = (r: Resp) => (r.headers["Set-Cookie"] || "").split(";")[0];

function chamar(
  servidor: { processar: (r: unknown) => Promise<Resp> },
  method: string,
  acao: string,
  body?: unknown,
  cookie?: string,
) {
  return servidor.processar({
    method,
    url: `/api/conta?acao=${acao}`,
    headers: cookie ? { cookie } : {},
    body: body ?? null,
  }) as Promise<Resp>;
}

describe("servidor da conta (banco, não localStorage)", () => {
  it("cadastra, entra, salva e lê os dados da conta — e sobrevive a nova instância", async () => {
    const backend = backendMemoria();
    const servidor = criarServidor(backend);
    const cadastro = await chamar(servidor, "POST", "cadastrar", {
      nome: "Victor", email: "Victor@Exemplo.com", senha: "senha-forte-1",
    });
    expect(cadastro.status).toBe(201);
    expect(json(cadastro).usuario.email).toBe("victor@exemplo.com");
    expect(cadastro.headers["Set-Cookie"]).toContain("HttpOnly");
    const cookie = cookieDe(cadastro);

    // senha nunca em texto puro no banco
    const tudo = [...backend.mapa.values()].join("\n");
    expect(tudo).not.toContain("senha-forte-1");
    expect(tudo).not.toContain(cookie.split("=")[1]); // só o hash do token

    expect(json(await chamar(servidor, "GET", "dados", undefined, cookie)).dados).toBeNull();
    const salvar = await chamar(servidor, "PUT", "salvar", { dados: { itens: [1, 2, 3] } }, cookie);
    expect(salvar.status).toBe(200);

    // "cold start": servidor novo, mesmo banco — sessão e dados intactos
    const servidor2 = criarServidor(backend);
    expect(json(await chamar(servidor2, "GET", "eu", undefined, cookie)).usuario.nome).toBe("Victor");
    expect(json(await chamar(servidor2, "GET", "dados", undefined, cookie)).dados)
      .toEqual({ itens: [1, 2, 3] });

    // outro aparelho: login com e-mail/senha enxerga os mesmos dados
    const login = await chamar(servidor2, "POST", "entrar", {
      email: "victor@exemplo.com", senha: "senha-forte-1",
    });
    expect(login.status).toBe(200);
    expect(json(await chamar(servidor2, "GET", "dados", undefined, cookieDe(login))).dados)
      .toEqual({ itens: [1, 2, 3] });
  });

  it("recusa duplicado, senha errada e e-mail inexistente com erro genérico", async () => {
    const servidor = criarServidor(backendMemoria());
    await chamar(servidor, "POST", "cadastrar", { nome: "Um", email: "um@exemplo.com", senha: "senha-forte-1" });
    const dup = await chamar(servidor, "POST", "cadastrar", {
      nome: "Outro", email: "UM@exemplo.com", senha: "outra-senha-1",
    });
    expect(dup.status).toBe(409);
    const errada = await chamar(servidor, "POST", "entrar", { email: "um@exemplo.com", senha: "senha-errada-1" });
    const inexistente = await chamar(servidor, "POST", "entrar", { email: "ninguem@exemplo.com", senha: "senha-forte-1" });
    expect(errada.status).toBe(401);
    expect(json(errada).erro).toBe(json(inexistente).erro);
    const invalido = await chamar(servidor, "POST", "cadastrar", { nome: "X", email: "torto", senha: "curta" });
    expect(invalido.status).toBe(400);
  });

  it("isolamento: uma conta não lê nem sobrescreve os dados da outra", async () => {
    const servidor = criarServidor(backendMemoria());
    const a = await chamar(servidor, "POST", "cadastrar", { nome: "Ana", email: "ana@exemplo.com", senha: "senha-forte-1" });
    const b = await chamar(servidor, "POST", "cadastrar", { nome: "Beto", email: "beto@exemplo.com", senha: "senha-forte-2" });
    await chamar(servidor, "PUT", "salvar", { dados: { segredo: "da Ana" } }, cookieDe(a));
    expect(json(await chamar(servidor, "GET", "dados", undefined, cookieDe(b))).dados).toBeNull();
    await chamar(servidor, "PUT", "salvar", { dados: { segredo: "do Beto" } }, cookieDe(b));
    expect(json(await chamar(servidor, "GET", "dados", undefined, cookieDe(a))).dados)
      .toEqual({ segredo: "da Ana" });
    // sem sessão: nada de dados
    expect((await chamar(servidor, "GET", "dados")).status).toBe(401);
    expect((await chamar(servidor, "PUT", "salvar", { dados: {} })).status).toBe(401);
  });

  it("sair invalida a sessão na hora; saúde informa o armazenamento", async () => {
    const servidor = criarServidor(backendMemoria());
    const a = await chamar(servidor, "POST", "cadastrar", { nome: "Ana", email: "ana@exemplo.com", senha: "senha-forte-1" });
    const cookie = cookieDe(a);
    expect((await chamar(servidor, "GET", "eu", undefined, cookie)).status).toBe(200);
    await chamar(servidor, "POST", "sair", {}, cookie);
    expect((await chamar(servidor, "GET", "eu", undefined, cookie)).status).toBe(401);
    const saude = await chamar(servidor, "GET", "saude");
    expect(json(saude)).toEqual({ ok: true, armazenamento: "memoria-local" });
  });
});
