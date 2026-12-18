// Conta + login no SERVIDOR (função serverless + Vercel Blob privado).
//
// Antes tudo morava no localStorage de um navegador só. Agora a conta e os
// dados da conta ficam no banco (Blob privado do projeto) e sincronizam
// entre aparelhos: cria a conta no PC, entra com o mesmo e-mail/senha no
// celular e os dados tão lá. Senha: scrypt+salt no servidor, sessão em
// cookie HttpOnly — o navegador não guarda senha, token nem dado da conta.
//
// Migração: quem já tinha conta/dados neste navegador (era localStorage)
// não perde nada — no primeiro login/cadastro com o mesmo e-mail, se o
// servidor ainda não tem dados pra conta, os dados locais antigos sobem
// pro banco e as chaves antigas são limpas (ver lerDadosLocaisAntigos).

export interface Usuario {
  id: string;
  nome: string;
  email: string;
}

/** Contrato mínimo do localStorage — só pra ler/limpar os dados antigos. */
export interface Armazenamento {
  getItem(chave: string): string | null;
  setItem(chave: string, valor: string): void;
  removeItem(chave: string): void;
}

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizarEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validarCadastro(nome: string, email: string, senha: string): string[] {
  const erros: string[] = [];
  if (nome.trim().length < 2) erros.push("Coloca teu nome (pelo menos 2 letras).");
  if (!EMAIL_RE.test(normalizarEmail(email))) erros.push("Esse e-mail não parece válido.");
  if (senha.length < 8) erros.push("A senha precisa de pelo menos 8 caracteres.");
  return erros;
}

export class ErroApi extends Error {
  status: number;
  constructor(mensagem: string, status: number) {
    super(mensagem);
    this.status = status;
  }
}

async function chamarApi<T>(
  fetchFn: FetchFn,
  acao: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  let resposta: Response;
  try {
    resposta = await fetchFn(`/api/conta?acao=${acao}`, {
      method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
      credentials: "same-origin",
      headers: init.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new ErroApi("Sem conexão com o servidor. Confere a internet e tenta de novo.", 0);
  }
  const dados = (await resposta.json().catch(() => ({}))) as { erro?: string } & T;
  if (!resposta.ok) throw new ErroApi(dados.erro || "Deu ruim no servidor. Tenta de novo.", resposta.status);
  return dados;
}

export interface DadosLocaisAntigos {
  dados: unknown;
  /** Apaga as chaves antigas — só chamar depois de salvar no servidor. */
  limpar: () => void;
}

export function criarAuth(
  namespace: string,
  opcoes: { fetchFn?: FetchFn; armazenamento?: Armazenamento } = {},
) {
  const fetchFn: FetchFn = opcoes.fetchFn ?? ((url, init) => fetch(url, init));
  const store: Armazenamento = opcoes.armazenamento ?? {
    getItem: (chave) => localStorage.getItem(chave),
    setItem: (chave, valor) => localStorage.setItem(chave, valor),
    removeItem: (chave) => localStorage.removeItem(chave),
  };
  const chaveContas = `${namespace}:contas:v1`;
  const chavesSessaoAntiga = [`${namespace}:sessoes:v1`, `${namespace}:sessao-atual:v1`];

  function limparSessaoAntiga() {
    try { for (const chave of chavesSessaoAntiga) store.removeItem(chave); } catch { /* segue */ }
  }

  return {
    async cadastrar(nome: string, email: string, senha: string): Promise<{ usuario: Usuario }> {
      const erros = validarCadastro(nome, email, senha);
      if (erros.length) throw new Error(erros.join(" "));
      const r = await chamarApi<{ usuario: Usuario }>(fetchFn, "cadastrar", {
        body: { nome: nome.trim(), email: normalizarEmail(email), senha },
      });
      limparSessaoAntiga();
      return { usuario: r.usuario };
    },

    async entrar(email: string, senha: string): Promise<Usuario> {
      const r = await chamarApi<{ usuario: Usuario }>(fetchFn, "entrar", {
        body: { email: normalizarEmail(email), senha },
      });
      limparSessaoAntiga();
      return r.usuario;
    },

    /** Usuário da sessão (cookie HttpOnly), ou null se não tem sessão. */
    async sessaoAtual(): Promise<Usuario | null> {
      try {
        const r = await chamarApi<{ usuario: Usuario }>(fetchFn, "eu");
        return r.usuario;
      } catch (e) {
        if (e instanceof ErroApi && e.status === 401) return null;
        throw e;
      }
    },

    async sair(): Promise<void> {
      await chamarApi(fetchFn, "sair", { body: {} }).catch(() => undefined);
    },

    /** Dados da conta no banco, ou null se a conta ainda não salvou nada. */
    async carregarDados<T>(): Promise<T | null> {
      const r = await chamarApi<{ dados: T | null }>(fetchFn, "dados");
      return r.dados;
    },

    async salvarDados(dados: unknown): Promise<void> {
      await chamarApi(fetchFn, "salvar", { method: "PUT", body: { dados } });
    },

    /**
     * Dados da era localStorage pra migrar: os da conta local com o mesmo
     * e-mail, ou os da chave legada pré-login. Retorna null se não há nada.
     * NÃO apaga nada aqui — `limpar()` só depois do salvamento confirmado.
     */
    lerDadosLocaisAntigos(email: string, chaveLegada?: string): DadosLocaisAntigos | null {
      try {
        const emailNorm = normalizarEmail(email);
        const brutoContas = store.getItem(chaveContas);
        const contas = brutoContas ? (JSON.parse(brutoContas) as { id: string; email: string }[]) : [];
        const contaAntiga = Array.isArray(contas)
          ? contas.find((c) => normalizarEmail(c.email ?? "") === emailNorm)
          : undefined;
        if (contaAntiga) {
          const chaveDados = `${namespace}:dados:${contaAntiga.id}:v1`;
          const bruto = store.getItem(chaveDados);
          if (bruto) {
            return {
              dados: JSON.parse(bruto) as unknown,
              limpar: () => {
                store.removeItem(chaveDados);
                const restantes = contas.filter((c) => c.id !== contaAntiga.id);
                if (restantes.length) store.setItem(chaveContas, JSON.stringify(restantes));
                else store.removeItem(chaveContas);
                limparSessaoAntiga();
              },
            };
          }
        }
        if (chaveLegada) {
          const bruto = store.getItem(chaveLegada);
          if (bruto) {
            return {
              dados: JSON.parse(bruto) as unknown,
              limpar: () => { store.removeItem(chaveLegada); limparSessaoAntiga(); },
            };
          }
        }
      } catch {
        /* dado antigo corrompido: nada pra migrar */
      }
      return null;
    },
  };
}

export type Auth = ReturnType<typeof criarAuth>;
