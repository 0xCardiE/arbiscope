import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ArbiScope — DEX Arbitrage Scanner",
  description: "Multi-chain DEX pair price monitor and arbitrage opportunity finder",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
