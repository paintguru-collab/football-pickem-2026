import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "2026 Football Pick'em League",
  description:
    "NFL & NCAA football pick'em against the spread and totals with live scoring, per-game kickoff reveal, and commissioner audit log.",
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
