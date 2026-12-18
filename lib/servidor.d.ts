// Tipos do servidor da conta (lib/servidor.js, CommonJS).
export interface RespostaServidor { status: number; headers: Record<string, string>; corpo: string }
export interface ServidorConta {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  processar: (r: any) => Promise<RespostaServidor>;
  backend: { nome: string };
}
export declare function criarServidor(backend?: unknown): ServidorConta;
export declare function backendMemoria(): { nome: string; mapa: Map<string, string> };
export declare function backendBlob(): { nome: string };
export declare function criarHandler(backend?: unknown): unknown;
