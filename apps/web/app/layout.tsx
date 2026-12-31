import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

const sans = localFont({ src: "./fonts/Geist-var.woff2", weight: "100 900", variable: "--font-sans" });
const mono = localFont({ src: "./fonts/plex-mono-400.woff2", weight: "400", variable: "--font-mono" });

// Every response carries a fresh script nonce, so no page can be prerendered.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Fancy — paste data, get a fancy API",
  description:
    "Paste a table and get a queryable REST API, private by default, with scoped access for AI agents over MCP. Self-hostable.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body className="min-h-screen font-sans text-[15px] text-ink antialiased">
        {children}
      </body>
    </html>
  );
}
