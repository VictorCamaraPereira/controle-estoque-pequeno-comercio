// Rota da conta + dados: /api/conta?acao=cadastrar|entrar|sair|eu|dados|salvar|saude
// A lógica mora em lib/servidor.js (conta/sessão/dados no Vercel Blob privado).
import { criarServidor } from "../../../lib/servidor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const servidor = criarServidor();

async function tratar(req: Request): Promise<Response> {
  let body: unknown = null;
  if (req.method !== "GET" && req.method !== "HEAD") {
    const bruto = await req.text();
    if (bruto.length > 1_500_000)
      return Response.json({ erro: "Corpo grande demais." }, { status: 413 });
    try { body = bruto ? JSON.parse(bruto) : null; } catch { body = null; }
  }
  const headers: Record<string, string> = {};
  req.headers.forEach((valor, chave) => { headers[chave] = valor; });
  const r = await servidor.processar({ method: req.method, url: req.url, headers, body });
  return new Response(r.corpo, { status: r.status, headers: r.headers });
}

export const GET = tratar;
export const POST = tratar;
export const PUT = tratar;
