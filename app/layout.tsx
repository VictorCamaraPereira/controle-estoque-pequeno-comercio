import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Caderneta de Estoque · Controle pra pequeno comércio",
  description:
    "Controle de estoque pra pequeno comércio em Next.js + TypeScript: saldo, alerta de reposição, margem, lista de compra e exportação CSV. Dados fictícios, salvos só no navegador.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
