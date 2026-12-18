// Autenticação local, sem servidor nem serviço externo (projeto de portfólio).
//
// Como funciona, na moral:
// - A senha NUNCA é salva em texto puro: guardamos só o hash PBKDF2-SHA256
//   (WebCrypto) com salt aleatório de 16 bytes por conta e 120 mil iterações.
// - Login cria uma sessão: token aleatório de 32 bytes guardado no navegador;
//   no registro de sessões fica só o HASH (SHA-256) do token, com validade de
//   7 dias. Sair apaga a sessão (o token para de valer na hora).
// - Cada conta tem os próprios dados numa chave separada do localStorage:
//   "<namespace>:dados:<id-do-usuario>:v1" — uma conta não enxerga a outra.
// - Limitação honesta: sem backend, tudo mora neste navegador. Quem tem acesso
//   físico ao navegador consegue ler o localStorage; isto organiza e isola as
//   contas no uso normal, não substitui um servidor com banco de dados.
// - WebCrypto exige contexto seguro: funciona em localhost e HTTPS.

export interface Usuario {
  id: string;
  nome: string;
  email: string;
}

interface ContaSalva {
  id: string;
  nome: string;
  email: string;
  salt: string; // hex, aleatório por conta
  hash: string; // hex, PBKDF2-SHA256(senha, salt)
  iteracoes: number;
  criadoEm: string;
}

interface SessaoSalva {
  tokenHash: string; // SHA-256 do token (o token puro fica só na sessão atual)
  usuarioId: string;
  expiraEm: number; // epoch ms
}

/** Contrato mínimo do localStorage — injetável pra testar sem navegador. */
export interface Armazenamento {
  getItem(chave: string): string | null;
  setItem(chave: string, valor: string): void;
  removeItem(chave: string): void;
}

const ITERACOES = 120_000;
const DURACAO_SESSAO_MS = 7 * 24 * 60 * 60 * 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function paraHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function deHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function bytesAleatorios(n: number): Uint8Array {
  const bytes = new Uint8Array(n);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

function exigirWebCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error(
      "Este navegador/contexto não liberou a criptografia (WebCrypto). Abre o app em localhost ou HTTPS pra criar conta e entrar.",
    );
  }
  return subtle;
}

async function derivarHashSenha(senha: string, saltHex: string, iteracoes: number): Promise<string> {
  const subtle = exigirWebCrypto();
  const chave = await subtle.importKey("raw", new TextEncoder().encode(senha), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: deHex(saltHex) as BufferSource, iterations: iteracoes },
    chave,
    256,
  );
  return paraHex(new Uint8Array(bits));
}

async function hashDoToken(token: string): Promise<string> {
  const digest = await exigirWebCrypto().digest("SHA-256", new TextEncoder().encode(token));
  return paraHex(new Uint8Array(digest));
}

/** Comparação em tempo constante (não vaza onde o hash difere). */
function iguaisEmTempoConstante(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diferenca = 0;
  for (let i = 0; i < a.length; i++) diferenca |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diferenca === 0;
}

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

export function criarAuth(namespace: string, armazenamento?: Armazenamento) {
  // Acesso preguiçoso ao localStorage: importar este módulo no servidor
  // (pré-renderização) não pode quebrar.
  const store: Armazenamento = armazenamento ?? {
    getItem: (chave) => localStorage.getItem(chave),
    setItem: (chave, valor) => localStorage.setItem(chave, valor),
    removeItem: (chave) => localStorage.removeItem(chave),
  };
  const chaveContas = `${namespace}:contas:v1`;
  const chaveSessoes = `${namespace}:sessoes:v1`;
  const chaveSessaoAtual = `${namespace}:sessao-atual:v1`;

  function lerContas(): ContaSalva[] {
    try {
      const bruto = store.getItem(chaveContas);
      const lista = bruto ? (JSON.parse(bruto) as ContaSalva[]) : [];
      return Array.isArray(lista) ? lista : [];
    } catch {
      return [];
    }
  }

  function lerSessoes(): SessaoSalva[] {
    try {
      const bruto = store.getItem(chaveSessoes);
      const lista = bruto ? (JSON.parse(bruto) as SessaoSalva[]) : [];
      return Array.isArray(lista) ? lista : [];
    } catch {
      return [];
    }
  }

  async function abrirSessao(usuarioId: string): Promise<void> {
    const token = paraHex(bytesAleatorios(32));
    const agora = Date.now();
    const sessoes = lerSessoes().filter((s) => s.expiraEm > agora);
    sessoes.push({ tokenHash: await hashDoToken(token), usuarioId, expiraEm: agora + DURACAO_SESSAO_MS });
    store.setItem(chaveSessoes, JSON.stringify(sessoes));
    store.setItem(chaveSessaoAtual, token);
  }

  const publico = (conta: ContaSalva): Usuario => ({ id: conta.id, nome: conta.nome, email: conta.email });

  return {
    /** Chave onde moram os dados DESTA conta — é o isolamento entre usuários. */
    chaveDados(usuarioId: string): string {
      return `${namespace}:dados:${usuarioId}:v1`;
    },

    totalContas(): number {
      return lerContas().length;
    },

    /**
     * Cria a conta (senha só como hash+salt) e já entra.
     * `primeiraConta` = true quando é a primeira conta do navegador; só ela
     * pode herdar os dados antigos (de antes de existir login).
     */
    async cadastrar(
      nome: string,
      email: string,
      senha: string,
    ): Promise<{ usuario: Usuario; primeiraConta: boolean }> {
      const erros = validarCadastro(nome, email, senha);
      if (erros.length) throw new Error(erros.join(" "));
      const emailNorm = normalizarEmail(email);
      const contas = lerContas();
      if (contas.some((c) => c.email === emailNorm)) {
        throw new Error("Já existe uma conta com esse e-mail neste navegador. Entra com ela aí.");
      }
      const salt = paraHex(bytesAleatorios(16));
      const conta: ContaSalva = {
        id: `u-${paraHex(bytesAleatorios(8))}`,
        nome: nome.trim(),
        email: emailNorm,
        salt,
        hash: await derivarHashSenha(senha, salt, ITERACOES),
        iteracoes: ITERACOES,
        criadoEm: new Date().toISOString(),
      };
      const primeiraConta = contas.length === 0;
      store.setItem(chaveContas, JSON.stringify([...contas, conta]));
      await abrirSessao(conta.id);
      return { usuario: publico(conta), primeiraConta };
    },

    async entrar(email: string, senha: string): Promise<Usuario> {
      const conta = lerContas().find((c) => c.email === normalizarEmail(email));
      // Erro genérico de propósito: não entrega se o e-mail existe ou não.
      if (!conta) throw new Error("E-mail ou senha não conferem.");
      const hash = await derivarHashSenha(senha, conta.salt, conta.iteracoes);
      if (!iguaisEmTempoConstante(hash, conta.hash)) {
        throw new Error("E-mail ou senha não conferem.");
      }
      await abrirSessao(conta.id);
      return publico(conta);
    },

    /** Usuário da sessão atual, ou null se não há sessão / ela expirou. */
    async sessaoAtual(): Promise<Usuario | null> {
      const token = store.getItem(chaveSessaoAtual);
      if (!token) return null;
      const tokenHash = await hashDoToken(token);
      const sessao = lerSessoes().find((s) => iguaisEmTempoConstante(s.tokenHash, tokenHash));
      if (!sessao || sessao.expiraEm <= Date.now()) {
        store.removeItem(chaveSessaoAtual);
        return null;
      }
      const conta = lerContas().find((c) => c.id === sessao.usuarioId);
      return conta ? publico(conta) : null;
    },

    /** Encerra a sessão: o token atual deixa de valer na hora. */
    async sair(): Promise<void> {
      const token = store.getItem(chaveSessaoAtual);
      store.removeItem(chaveSessaoAtual);
      if (!token) return;
      const tokenHash = await hashDoToken(token);
      store.setItem(
        chaveSessoes,
        JSON.stringify(lerSessoes().filter((s) => !iguaisEmTempoConstante(s.tokenHash, tokenHash))),
      );
    },

    /**
     * Move os dados da era pré-login (chave antiga única) pra conta indicada.
     * Só chamar pra primeira conta criada — senão um usuário herdaria dado
     * que não é dele. Retorna true se migrou algo.
     */
    migrarLegado(usuarioId: string, chaveLegada: string): boolean {
      const legado = store.getItem(chaveLegada);
      if (!legado) return false;
      if (store.getItem(this.chaveDados(usuarioId))) return false;
      store.setItem(this.chaveDados(usuarioId), legado);
      store.removeItem(chaveLegada);
      return true;
    },
  };
}

export type Auth = ReturnType<typeof criarAuth>;
