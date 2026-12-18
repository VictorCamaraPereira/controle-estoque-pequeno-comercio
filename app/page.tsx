"use client";

import { useEffect, useMemo, useState } from "react";
import {
  aplicarMovimento,
  CATEGORIAS,
  exportarCsv,
  filtrarProdutos,
  formatarBRL,
  gerarSku,
  margemPercentual,
  ordenarProdutos,
  produtosParaRepor,
  resumoPorCategoria,
  statusEstoque,
  totalUnidades,
  validarNovoProduto,
  valorEmEstoque,
  valorPotencialVenda,
  MOVIMENTOS_EXEMPLO,
  PRODUTOS_EXEMPLO,
  type Movimento,
  type Ordenacao,
  type Produto,
  type StatusEstoque,
  type TipoMovimento,
} from "../lib/estoque";
import { criarAuth, type Usuario } from "../lib/auth";

/** Chave antiga (antes do login): a primeira conta criada herda esses dados. */
const CHAVE_LEGADA = "caderneta-estoque-v1";
const auth = criarAuth("caderneta-estoque");

interface Estado {
  produtos: Produto[];
  movimentos: Movimento[];
}

const ROTULO_STATUS: Record<StatusEstoque, string> = {
  zerado: "ACABOU",
  baixo: "REPOR",
  ok: "ok",
};

export default function Pagina() {
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [pronto, setPronto] = useState(false);
  const [modoAuth, setModoAuth] = useState<"entrar" | "cadastrar">("entrar");
  const [authForm, setAuthForm] = useState({ nome: "", email: "", senha: "" });
  const [erroAuth, setErroAuth] = useState("");
  const [ocupadoAuth, setOcupadoAuth] = useState(false);
  const [produtos, setProdutos] = useState<Produto[]>(PRODUTOS_EXEMPLO);
  const [movimentos, setMovimentos] = useState<Movimento[]>(MOVIMENTOS_EXEMPLO);
  const [busca, setBusca] = useState("");
  const [categoria, setCategoria] = useState("todas");
  const [status, setStatus] = useState<StatusEstoque | "todos">("todos");
  const [ordenacao, setOrdenacao] = useState<Ordenacao>("nome");
  const [aviso, setAviso] = useState("");
  const [mostrarForm, setMostrarForm] = useState(false);
  const [form, setForm] = useState({
    nome: "", categoria: "Mercearia", quantidade: "0", estoqueMinimo: "5",
    precoCusto: "", precoVenda: "", unidade: "un",
  });
  const [movForm, setMovForm] = useState<{ produtoId: string; tipo: TipoMovimento; quantidade: string; motivo: string } | null>(null);

  // Abre a caderneta DA CONTA: só os produtos/movimentos dela. Conta nova
  // (sem dados salvos) começa com os exemplos fictícios pra demonstrar.
  function abrirConta(u: Usuario, primeiraConta: boolean) {
    if (primeiraConta) auth.migrarLegado(u.id, CHAVE_LEGADA);
    let carregou = false;
    try {
      const salvo = localStorage.getItem(auth.chaveDados(u.id));
      if (salvo) {
        const estado = JSON.parse(salvo) as Estado;
        if (Array.isArray(estado.produtos) && Array.isArray(estado.movimentos)) {
          setProdutos(estado.produtos);
          setMovimentos(estado.movimentos);
          carregou = true;
        }
      }
    } catch {
      /* dado corrompido: fica o exemplo fictício */
    }
    if (!carregou) {
      setProdutos(PRODUTOS_EXEMPLO);
      setMovimentos(MOVIMENTOS_EXEMPLO);
    }
    setUsuario(u);
    setPronto(true);
  }

  // Sessão salva neste navegador? Volta direto pra caderneta da conta.
  useEffect(() => {
    auth
      .sessaoAtual()
      .then((u) => {
        if (u) abrirConta(u, false);
      })
      .catch(() => {
        /* sem WebCrypto/sessão: fica na tela de entrada */
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Salva só na chave da conta logada, e só depois de carregar os dados dela
  // (senão o exemplo sobrescreveria a caderneta de verdade).
  useEffect(() => {
    if (!usuario || !pronto) return;
    try {
      localStorage.setItem(
        auth.chaveDados(usuario.id),
        JSON.stringify({ produtos, movimentos } satisfies Estado),
      );
    } catch {
      /* navegador sem espaço/permissão: segue sem salvar */
    }
  }, [produtos, movimentos, usuario, pronto]);

  async function enviarAuth(e: React.FormEvent) {
    e.preventDefault();
    setErroAuth("");
    setOcupadoAuth(true);
    try {
      if (modoAuth === "cadastrar") {
        const { usuario: u, primeiraConta } = await auth.cadastrar(
          authForm.nome,
          authForm.email,
          authForm.senha,
        );
        abrirConta(u, primeiraConta);
        setAviso(
          primeiraConta
            ? `Conta criada, ${u.nome.split(" ")[0]}! Se já tinha anotações neste navegador, elas vieram pra tua caderneta.`
            : `Conta criada, ${u.nome.split(" ")[0]}! Tua caderneta começa com exemplos fictícios — apaga e anota os teus.`,
        );
      } else {
        const u = await auth.entrar(authForm.email, authForm.senha);
        abrirConta(u, false);
        setAviso(`Bem-vindo de volta, ${u.nome.split(" ")[0]}!`);
      }
      setAuthForm({ nome: "", email: "", senha: "" });
    } catch (erro) {
      setErroAuth(erro instanceof Error ? erro.message : "Não deu pra entrar. Tenta de novo aí.");
    } finally {
      setOcupadoAuth(false);
    }
  }

  async function sair() {
    await auth.sair();
    setUsuario(null);
    setPronto(false);
    setProdutos(PRODUTOS_EXEMPLO);
    setMovimentos(MOVIMENTOS_EXEMPLO);
    setAviso("");
    setModoAuth("entrar");
  }

  const visiveis = useMemo(
    () => ordenarProdutos(filtrarProdutos(produtos, { busca, categoria, status }), ordenacao),
    [produtos, busca, categoria, status, ordenacao],
  );
  const reposicao = useMemo(() => produtosParaRepor(produtos), [produtos]);
  const categorias = useMemo(() => resumoPorCategoria(produtos), [produtos]);
  const custoReposicao = reposicao.reduce((s, r) => s + r.custoEstimado, 0);

  function adicionarProduto(e: React.FormEvent) {
    e.preventDefault();
    const novo = {
      nome: form.nome,
      categoria: form.categoria,
      sku: "",
      quantidade: Number(form.quantidade) || 0,
      estoqueMinimo: Number(form.estoqueMinimo) || 0,
      precoCusto: Number(form.precoCusto.replace(",", ".")) || 0,
      precoVenda: Number(form.precoVenda.replace(",", ".")) || 0,
      unidade: form.unidade,
    };
    const erros = validarNovoProduto(novo, produtos);
    if (erros.length) {
      setAviso(erros.join(" "));
      return;
    }
    const produto: Produto = {
      ...novo,
      id: `p-${Date.now()}`,
      sku: gerarSku(novo.nome, produtos),
    };
    setProdutos((atual) => [...atual, produto]);
    setForm({ nome: "", categoria: "Mercearia", quantidade: "0", estoqueMinimo: "5", precoCusto: "", precoVenda: "", unidade: "un" });
    setMostrarForm(false);
    setAviso(`"${produto.nome}" anotado na caderneta com SKU ${produto.sku}.`);
  }

  function registrarMovimento(e: React.FormEvent) {
    e.preventDefault();
    if (!movForm) return;
    const produto = produtos.find((p) => p.id === movForm.produtoId);
    if (!produto) return;
    const resultado = aplicarMovimento(
      produto,
      movForm.tipo,
      Number(movForm.quantidade),
      movForm.motivo,
      new Date().toISOString(),
      `m-${Date.now()}`,
    );
    if (!resultado.ok) {
      setAviso(resultado.erro);
      return;
    }
    setProdutos((atual) => atual.map((p) => (p.id === produto.id ? resultado.produto : p)));
    setMovimentos((atual) => [resultado.movimento, ...atual]);
    setMovForm(null);
    setAviso(
      `${produto.nome}: saldo agora é ${resultado.produto.quantidade} ${produto.unidade}.`,
    );
  }

  function baixarCsv() {
    const blob = new Blob(["﻿" + exportarCsv(produtos)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "estoque.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  function restaurarExemplo() {
    setProdutos(PRODUTOS_EXEMPLO);
    setMovimentos(MOVIMENTOS_EXEMPLO);
    setAviso("Caderneta restaurada pros produtos fictícios de exemplo.");
  }

  const cabecalho = (
    <header className="cabecalho">
      <div>
        <p className="selo">MERCEARIA · CADERNETA DIGITAL</p>
        <h1>Caderneta de Estoque</h1>
        <p className="subtitulo">
          Controle de estoque pra pequeno comércio: o que tem na prateleira, o que tá
          acabando e quanto vale tudo — sem planilha bagunçada.
        </p>
      </div>
      <div className="carimbo" aria-hidden="true">
        DADOS
        <br />
        FICTÍCIOS
      </div>
    </header>
  );

  if (!usuario) {
    return (
      <main className="folha">
        {cabecalho}
        <section className="cartao-login" aria-label={modoAuth === "entrar" ? "Entrar" : "Criar conta"}>
          <h2>{modoAuth === "entrar" ? "Abre tua caderneta" : "Cria a conta da tua loja"}</h2>
          <p className="login-texto">
            Cada loja tem a própria caderneta: uma conta não enxerga o estoque da outra.
            A senha fica guardada só como hash com salt (nunca em texto puro), neste
            navegador, sem servidor.
          </p>
          <form className="formulario-login" onSubmit={enviarAuth}>
            {modoAuth === "cadastrar" && (
              <label>
                Nome da loja / teu nome
                <input
                  required
                  autoComplete="name"
                  value={authForm.nome}
                  onChange={(e) => setAuthForm({ ...authForm, nome: e.target.value })}
                  placeholder="Ex.: Mercearia da Ana"
                />
              </label>
            )}
            <label>
              E-mail
              <input
                required
                type="email"
                autoComplete="email"
                value={authForm.email}
                onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
                placeholder="loja@exemplo.com"
              />
            </label>
            <label>
              Senha
              <input
                required
                type="password"
                autoComplete={modoAuth === "cadastrar" ? "new-password" : "current-password"}
                value={authForm.senha}
                onChange={(e) => setAuthForm({ ...authForm, senha: e.target.value })}
                placeholder={modoAuth === "cadastrar" ? "pelo menos 8 caracteres" : "tua senha"}
              />
            </label>
            {erroAuth && (
              <p className="erro-auth" role="alert">
                {erroAuth}
              </p>
            )}
            <button type="submit" className="botao-principal" disabled={ocupadoAuth}>
              {ocupadoAuth
                ? "Conferindo…"
                : modoAuth === "entrar"
                  ? "Entrar na caderneta"
                  : "Criar conta e abrir a caderneta"}
            </button>
          </form>
          <button
            type="button"
            className="alternar-auth"
            onClick={() => {
              setModoAuth(modoAuth === "entrar" ? "cadastrar" : "entrar");
              setErroAuth("");
            }}
          >
            {modoAuth === "entrar"
              ? "Primeira vez aqui? Cria a conta da tua loja"
              : "Já tem conta? Entra aí"}
          </button>
        </section>
        <footer>
          Projeto de portfólio do Victor · Next.js + TypeScript · contas e dados salvos só
          neste navegador.
        </footer>
      </main>
    );
  }

  return (
    <main className="folha">
      {cabecalho}

      <p className="barra-usuario">
        <span>
          Caderneta de <strong>{usuario.nome}</strong> ({usuario.email}) — só esta conta vê
          estes produtos.
        </span>
        <button type="button" onClick={sair}>
          Sair
        </button>
      </p>

      <p className="nota-exemplo">
        ⚠ Conta nova começa com <strong>produtos fictícios</strong> de exemplo. Tudo que
        você anotar fica salvo só neste navegador (localStorage), na tua conta, sem servidor.
      </p>

      <section className="resumo" aria-label="Resumo do estoque">
        <div className="cartao-resumo">
          <span>Valor em estoque (custo)</span>
          <strong>{formatarBRL(valorEmEstoque(produtos))}</strong>
        </div>
        <div className="cartao-resumo">
          <span>Se vender tudo</span>
          <strong>{formatarBRL(valorPotencialVenda(produtos))}</strong>
        </div>
        <div className="cartao-resumo">
          <span>Produtos / unidades</span>
          <strong>
            {produtos.length} / {totalUnidades(produtos)}
          </strong>
        </div>
        <div className={`cartao-resumo ${reposicao.length ? "alerta" : ""}`}>
          <span>Precisa repor</span>
          <strong>
            {reposicao.length} {reposicao.length === 1 ? "item" : "itens"}
            {reposicao.length > 0 && ` · ${formatarBRL(custoReposicao)}`}
          </strong>
        </div>
      </section>

      {aviso && (
        <p className="aviso" role="status">
          {aviso}
        </p>
      )}

      <section className="ferramentas">
        <input
          type="search"
          placeholder="Buscar produto ou SKU… (ex.: arroz, ARR-001)"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          aria-label="Buscar produto"
        />
        <select value={categoria} onChange={(e) => setCategoria(e.target.value)} aria-label="Categoria">
          <option value="todas">Todas as categorias</option>
          {CATEGORIAS.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value as StatusEstoque | "todos")}
          aria-label="Situação"
        >
          <option value="todos">Qualquer situação</option>
          <option value="ok">Em dia</option>
          <option value="baixo">Pra repor</option>
          <option value="zerado">Acabou</option>
        </select>
        <select
          value={ordenacao}
          onChange={(e) => setOrdenacao(e.target.value as Ordenacao)}
          aria-label="Ordenar"
        >
          <option value="nome">Ordenar: nome</option>
          <option value="quantidade-asc">Ordenar: menos estoque</option>
          <option value="quantidade-desc">Ordenar: mais estoque</option>
          <option value="valor-desc">Ordenar: maior valor parado</option>
          <option value="margem-desc">Ordenar: maior margem</option>
        </select>
        <button type="button" className="botao-principal" onClick={() => setMostrarForm((v) => !v)}>
          {mostrarForm ? "Fechar" : "+ Anotar produto"}
        </button>
        <button type="button" onClick={baixarCsv}>
          Exportar CSV
        </button>
        <button type="button" onClick={restaurarExemplo}>
          Restaurar exemplo
        </button>
      </section>

      {mostrarForm && (
        <form className="formulario" onSubmit={adicionarProduto}>
          <label>
            Nome do produto
            <input required value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} placeholder="Ex.: Óleo de soja 900ml" />
          </label>
          <label>
            Categoria
            <select value={form.categoria} onChange={(e) => setForm({ ...form, categoria: e.target.value })}>
              {CATEGORIAS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label>
            Quantidade inicial
            <input type="number" min="0" value={form.quantidade} onChange={(e) => setForm({ ...form, quantidade: e.target.value })} />
          </label>
          <label>
            Estoque mínimo
            <input type="number" min="0" value={form.estoqueMinimo} onChange={(e) => setForm({ ...form, estoqueMinimo: e.target.value })} />
          </label>
          <label>
            Preço de custo (R$)
            <input inputMode="decimal" value={form.precoCusto} onChange={(e) => setForm({ ...form, precoCusto: e.target.value })} placeholder="5,40" />
          </label>
          <label>
            Preço de venda (R$)
            <input inputMode="decimal" value={form.precoVenda} onChange={(e) => setForm({ ...form, precoVenda: e.target.value })} placeholder="7,99" />
          </label>
          <label>
            Unidade
            <select value={form.unidade} onChange={(e) => setForm({ ...form, unidade: e.target.value })}>
              {["un", "pct", "cx", "kg", "L"].map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="botao-principal">
            Anotar na caderneta
          </button>
        </form>
      )}

      <div className="colunas">
        <section className="livro" aria-label="Produtos">
          <h2>Prateleira ({visiveis.length})</h2>
          {visiveis.length === 0 ? (
            <p className="vazio">Nenhum produto com esse filtro. Confere a busca aí, mano.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Produto</th>
                  <th>Saldo</th>
                  <th>Custo → Venda</th>
                  <th>Margem</th>
                  <th>Situação</th>
                  <th>Mexer</th>
                </tr>
              </thead>
              <tbody>
                {visiveis.map((p) => {
                  const st = statusEstoque(p);
                  return (
                    <tr key={p.id} className={st !== "ok" ? `linha-${st}` : ""}>
                      <td>
                        <strong>{p.nome}</strong>
                        <small>
                          {p.sku} · {p.categoria} · mínimo {p.estoqueMinimo} {p.unidade}
                        </small>
                      </td>
                      <td className="numero">
                        {p.quantidade} {p.unidade}
                      </td>
                      <td className="numero">
                        {formatarBRL(p.precoCusto)} → {formatarBRL(p.precoVenda)}
                      </td>
                      <td className="numero">{margemPercentual(p)}%</td>
                      <td>
                        <span className={`etiqueta etiqueta-${st}`}>{ROTULO_STATUS[st]}</span>
                      </td>
                      <td>
                        <button
                          type="button"
                          onClick={() =>
                            setMovForm({ produtoId: p.id, tipo: "entrada", quantidade: "", motivo: "" })
                          }
                        >
                          Entrada/Saída
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {movForm && (
            <form className="formulario movimento" onSubmit={registrarMovimento}>
              <strong>
                Mexer no estoque: {produtos.find((p) => p.id === movForm.produtoId)?.nome}
              </strong>
              <label>
                Tipo
                <select
                  value={movForm.tipo}
                  onChange={(e) => setMovForm({ ...movForm, tipo: e.target.value as TipoMovimento })}
                >
                  <option value="entrada">Entrada (compra/reposição)</option>
                  <option value="saida">Saída (venda/perda)</option>
                  <option value="ajuste">Ajuste (contagem da prateleira)</option>
                </select>
              </label>
              <label>
                {movForm.tipo === "ajuste" ? "Saldo contado" : "Quantidade"}
                <input
                  type="number"
                  min="0"
                  required
                  value={movForm.quantidade}
                  onChange={(e) => setMovForm({ ...movForm, quantidade: e.target.value })}
                />
              </label>
              <label>
                Motivo (opcional)
                <input
                  value={movForm.motivo}
                  onChange={(e) => setMovForm({ ...movForm, motivo: e.target.value })}
                  placeholder="Ex.: compra no atacadão"
                />
              </label>
              <div className="acoes-form">
                <button type="submit" className="botao-principal">
                  Registrar
                </button>
                <button type="button" onClick={() => setMovForm(null)}>
                  Cancelar
                </button>
              </div>
            </form>
          )}
        </section>

        <aside className="lateral">
          <section className="bloco-reposicao" aria-label="Lista de reposição">
            <h2>🛒 Lista de compra</h2>
            {reposicao.length === 0 ? (
              <p>Prateleira em dia. Nada pra repor. 🎉</p>
            ) : (
              <>
                <ul>
                  {reposicao.map((r) => (
                    <li key={r.produto.id}>
                      <span>
                        {r.produto.nome}
                        <small>
                          tem {r.produto.quantidade}, mínimo {r.produto.estoqueMinimo}
                        </small>
                      </span>
                      <strong>
                        comprar {r.sugestaoCompra} {r.produto.unidade}
                        <small>{formatarBRL(r.custoEstimado)}</small>
                      </strong>
                    </li>
                  ))}
                </ul>
                <p className="total-reposicao">
                  Custo estimado da compra: <strong>{formatarBRL(custoReposicao)}</strong>
                </p>
              </>
            )}
          </section>

          <section className="bloco-categorias" aria-label="Resumo por categoria">
            <h2>Valor parado por categoria</h2>
            <ul>
              {categorias.map((c) => (
                <li key={c.categoria}>
                  <span>
                    {c.categoria}
                    <small>
                      {c.produtos} produtos · {c.unidades} un
                    </small>
                  </span>
                  <strong>{formatarBRL(c.valorCusto)}</strong>
                </li>
              ))}
            </ul>
          </section>

          <section className="bloco-historico" aria-label="Últimos movimentos">
            <h2>Últimas anotações</h2>
            {movimentos.length === 0 ? (
              <p>Nenhum movimento ainda.</p>
            ) : (
              <ul>
                {movimentos.slice(0, 8).map((m) => (
                  <li key={m.id}>
                    <span className={`sinal sinal-${m.tipo}`}>
                      {m.tipo === "entrada" ? "+" : m.tipo === "saida" ? "−" : "="}
                      {m.quantidade}
                    </span>
                    <span>
                      {m.produtoNome}
                      <small>
                        {m.motivo} ·{" "}
                        {new Date(m.dataISO).toLocaleString("pt-BR", {
                          day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
                        })}
                      </small>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>

      <footer>
        Projeto de portfólio do Victor · Next.js + TypeScript · dados fictícios, salvos só no
        teu navegador.
      </footer>
    </main>
  );
}
