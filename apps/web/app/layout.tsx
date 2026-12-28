import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "NagarDrishti | Civic issues, seen and solved",
  description: "Report local civic issues, track action, and help your neighborhood get heard.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}