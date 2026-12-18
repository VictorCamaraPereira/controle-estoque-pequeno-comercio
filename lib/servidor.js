// Servidor da conta + dados do Caderneta de Estoque — função serverless da Vercel.
//
// Antes conta e dados moravam no localStorage de UM navegador. Agora moram
// num Vercel Blob PRIVADO conectado ao projeto (mesmo padrão do mini-SIEM,
// do encurtador e do monitor de uptime): a Vercel injeta
// BLOB_READ_WRITE_TOKEN no ambiente, nenhuma credencial vai no código.
//
//   caderneta-estoque/users/<sha256(email)>.json    conta (senha só scrypt+salt)
//   caderneta-estoque/sessions/<sha256(token)>.json sessão (só o hash do token)
//   caderneta-estoque/data/<id-do-usuario>.json     dados da conta (JSON do app)
//
// Sessão: token aleatório de 32 bytes em cookie HttpOnly de 7 dias; no Blob
// fica só o SHA-256 dele. Cada conta só lê/grava os PRÓPRIOS dados — o id
// vem da sessão, nunca do corpo da requisição.
//
// Sem token (rodando local/teste): backend em memória, só pra desenvolver —
// na Vercel sem o store conectado a API responde 500 em vez de fingir que
// salvou. Limitação honesta: Blob não é banco relacional; duas gravações
// simultâneas da mesma conta = última escrita vence (ok pra escala daqui,
// escala de verdade pede Postgres). Sem recuperação de senha por e-mail.
const { createHash, randomBytes, scryptSync, timingSafeEqual } = require("node:crypto");

const PREFIXO = "caderneta-estoque/";
const COOKIE = "caderneta_estoque_sessao";
const SESSAO_DIAS = 7;
const MAX_DADOS_BYTES = 900_000;

function sha256(texto) {
  return createHash("sha256").update(texto).digest("hex");
}
function normalizarEmail(email) {
  return typeof email === "string" ? email.trim().toLowerCase() : "";
}
function validarCadastro(nome, email, senha) {
  if (typeof nome !== "string" || nome.trim().length < 2 || nome.trim().length > 80)
    return "Coloca teu nome (de 2 a 80 letras).";
  if (normalizarEmail(email).length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalizarEmail(email)))
    return "Esse e-mail não parece válido. Confere aí, mano.";
  if (typeof senha !== "string" || senha.length < 8 || senha.length > 128)
    return "A senha precisa ter de 8 a 128 caracteres.";
  return null;
}
function hashSenha(senha) {
  const salt = randomBytes(16);
  const hash = scryptSync(senha, salt, 64, { N: 16384, r: 8, p: 1 });
  return { salt: salt.toString("hex"), hash: hash.toString("hex") };
}
function conferirSenha(senha, saltHex, hashHex) {
  const esperado = Buffer.from(hashHex, "hex");
  const calculado = scryptSync(senha, Buffer.from(saltHex, "hex"), esperado.length, {
    N: 16384, r: 8, p: 1,
  });
  return calculado.length === esperado.length && timingSafeEqual(calculado, esperado);
}
const publico = (u) => ({ id: u.id, nome: u.nome, email: u.email, criadoEm: u.criadoEm });
const caminhoUsuario = (email) => `${PREFIXO}users/${sha256(normalizarEmail(email))}.json`;
const caminhoSessao = (token) => `${PREFIXO}sessions/${sha256(token)}.json`;
const caminhoDados = (userId) => `${PREFIXO}data/${userId}.json`;

/** Backend em memória — só local/teste, nunca na Vercel. */
function backendMemoria() {
  const mapa = new Map();
  return {
    nome: "memoria-local",
    mapa,
    async ler(caminho) { return mapa.get(caminho) ?? null; },
    async gravar(caminho, corpo, { sobrescrever = true } = {}) {
      if (!sobrescrever && mapa.has(caminho)) throw new Error("ja-existe");
      mapa.set(caminho, corpo);
    },
    async apagar(caminho) { mapa.delete(caminho); },
  };
}

/** Backend de verdade: Vercel Blob privado (token injetado pela Vercel). */
function backendBlob() {
  return {
    nome: "vercel-blob-privado",
    async ler(caminho) {
      const { get } = await import("@vercel/blob");
      const resultado = await get(caminho, { access: "private" });
      if (!resultado || resultado.statusCode !== 200 || !resultado.stream) return null;
      return await new Response(resultado.stream).text();
    },
    async gravar(caminho, corpo, { sobrescrever = true } = {}) {
      const { put } = await import("@vercel/blob");
      await put(caminho, corpo, {
        access: "private",
        addRandomSuffix: false,
        allowOverwrite: sobrescrever,
        contentType: "application/json",
        cacheControlMaxAge: 60,
      });
    },
    async apagar(caminho) {
      const { del } = await import("@vercel/blob");
      await del(caminho);
    },
  };
}

function backendPadrao() {
  if (process.env.BLOB_READ_WRITE_TOKEN) return backendBlob();
  if (process.env.VERCEL) {
    const erro = () => { throw new Error("Banco (Vercel Blob privado) não conectado a este projeto."); };
    return { nome: "sem-banco", ler: erro, gravar: erro, apagar: erro };
  }
  return backendMemoria();
}

function tokenDoCookie(headers) {
  const bruto = headers.cookie || headers.Cookie || "";
  for (const parte of String(bruto).split(";")) {
    const [chave, ...resto] = parte.trim().split("=");
    if (chave === COOKIE) return resto.join("=") || null;
  }
  return null;
}
function cookieSessao(token, headers) {
  const seguro = headers["x-forwarded-proto"] === "https" || Boolean(process.env.VERCEL);
  return `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSAO_DIAS * 86400}${seguro ? "; Secure" : ""}`;
}
function cookieLimpo(headers) {
  const seguro = headers["x-forwarded-proto"] === "https" || Boolean(process.env.VERCEL);
  return `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${seguro ? "; Secure" : ""}`;
}
const resposta = (status, corpo, headers = {}) => ({
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  corpo: JSON.stringify(corpo),
});
const erro = (status, mensagem) => resposta(status, { erro: mensagem });

/**
 * Núcleo testável: recebe {method, url, headers, body} e devolve
 * {status, headers, corpo}. O adaptador HTTP (abaixo / rota do Next) só
 * traduz. `backend` é injetável pros testes usarem memória.
 */
function criarServidor(backend = backendPadrao()) {
  const tentativas = new Map(); // rate-limit simples de login por e-mail+ip

  async function lerJson(caminho) {
    const bruto = await backend.ler(caminho);
    if (!bruto) return null;
    try { return JSON.parse(bruto); } catch { return null; }
  }
  async function abrirSessao(usuario, headers) {
    const token = randomBytes(32).toString("base64url");
    const sessao = {
      userId: usuario.id,
      emailHash: sha256(usuario.email),
      expiraEm: Date.now() + SESSAO_DIAS * 86400_000,
    };
    await backend.gravar(caminhoSessao(token), JSON.stringify(sessao));
    return { "Set-Cookie": cookieSessao(token, headers) };
  }
  async function usuarioDaSessao(headers) {
    const token = tokenDoCookie(headers);
    if (!token) return null;
    const sessao = await lerJson(caminhoSessao(token));
    if (!sessao || sessao.expiraEm <= Date.now()) return null;
    const usuario = await lerJson(`${PREFIXO}users/${sessao.emailHash}.json`);
    return usuario && usuario.id === sessao.userId ? usuario : null;
  }

  async function processar({ method, url, headers = {}, body = null }) {
    try {
      const acao = new URL(url, "http://local").searchParams.get("acao") || body?.acao;
      if (method === "GET" && acao === "saude")
        return resposta(200, { ok: true, armazenamento: backend.nome });

      if (method === "POST" && acao === "cadastrar") {
        const problema = validarCadastro(body?.nome, body?.email, body?.senha);
        if (problema) return erro(400, problema);
        const email = normalizarEmail(body.email);
        if (await lerJson(caminhoUsuario(email)))
          return erro(409, "Já existe uma conta com esse e-mail. Entra com ela aí, mano.");
        const { salt, hash } = hashSenha(body.senha);
        const usuario = {
          id: `u-${randomBytes(9).toString("hex")}`,
          nome: body.nome.trim(), email, salt, hash,
          criadoEm: new Date().toISOString(),
        };
        try {
          await backend.gravar(caminhoUsuario(email), JSON.stringify(usuario), { sobrescrever: false });
        } catch {
          if (await lerJson(caminhoUsuario(email)))
            return erro(409, "Já existe uma conta com esse e-mail. Entra com ela aí, mano.");
          throw new Error("falha ao gravar a conta");
        }
        return resposta(201, { usuario: publico(usuario) }, await abrirSessao(usuario, headers));
      }

      if (method === "POST" && acao === "entrar") {
        const email = normalizarEmail(body?.email);
        const chaveLimite = `${email}|${headers["x-forwarded-for"] || ""}`;
        const agora = Date.now();
        const recentes = (tentativas.get(chaveLimite) || []).filter((t) => agora - t < 600_000);
        if (recentes.length >= 20) return erro(429, "Muitas tentativas. Espera uns minutos e tenta de novo.");
        const usuario = typeof body?.senha === "string" ? await lerJson(caminhoUsuario(email)) : null;
        // Erro genérico de propósito: não entrega se o e-mail existe ou não.
        if (!usuario || !conferirSenha(body.senha, usuario.salt, usuario.hash)) {
          tentativas.set(chaveLimite, [...recentes, agora]);
          return erro(401, "E-mail ou senha não conferem.");
        }
        tentativas.delete(chaveLimite);
        return resposta(200, { usuario: publico(usuario) }, await abrirSessao(usuario, headers));
      }

      if (method === "POST" && acao === "sair") {
        const token = tokenDoCookie(headers);
        if (token) await backend.apagar(caminhoSessao(token));
        return resposta(200, { ok: true }, { "Set-Cookie": cookieLimpo(headers) });
      }

      if (method === "GET" && acao === "eu") {
        const usuario = await usuarioDaSessao(headers);
        if (!usuario) return erro(401, "Sem sessão aberta.");
        return resposta(200, { usuario: publico(usuario) });
      }

      if (method === "GET" && acao === "dados") {
        const usuario = await usuarioDaSessao(headers);
        if (!usuario) return erro(401, "Sem sessão aberta.");
        const salvo = await lerJson(caminhoDados(usuario.id));
        return resposta(200, { dados: salvo ? salvo.dados : null });
      }

      if ((method === "PUT" || method === "POST") && acao === "salvar") {
        const usuario = await usuarioDaSessao(headers);
        if (!usuario) return erro(401, "Sem sessão aberta.");
        if (body?.dados === undefined || body.dados === null || typeof body.dados !== "object")
          return erro(400, "Dados inválidos.");
        const corpo = JSON.stringify({ dados: body.dados, atualizadoEm: new Date().toISOString() });
        if (Buffer.byteLength(corpo) > MAX_DADOS_BYTES)
          return erro(413, "Dados grandes demais pra salvar de uma vez.");
        await backend.gravar(caminhoDados(usuario.id), corpo);
        return resposta(200, { ok: true });
      }

      return erro(404, "Ação não encontrada.");
    } catch (e) {
      console.error("Falha no servidor da conta:", e);
      return erro(500, "Falha ao falar com o banco. Tenta de novo, mano.");
    }
  }

  return { processar, backend };
}

/** Adaptador Node (função serverless da Vercel): lê o corpo e responde. */
function criarHandler(backend) {
  const servidor = criarServidor(backend);
  return async (req, res) => {
    let body = null;
    if (req.method !== "GET" && req.method !== "HEAD") {
      const partes = [];
      let tamanho = 0;
      for await (const parte of req) {
        tamanho += parte.length;
        if (tamanho > 1_500_000) {
          res.writeHead(413, { "Content-Type": "application/json; charset=utf-8" });
          return res.end(JSON.stringify({ erro: "Corpo grande demais." }));
        }
        partes.push(parte);
      }
      const bruto = Buffer.concat(partes).toString("utf8");
      try { body = bruto ? JSON.parse(bruto) : null; } catch { body = null; }
    }
    const r = await servidor.processar({ method: req.method, url: req.url, headers: req.headers, body });
    res.writeHead(r.status, r.headers);
    res.end(r.corpo);
  };
}

module.exports = { backendMemoria, backendBlob, criarServidor, criarHandler };
