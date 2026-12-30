import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "NagarDrishti | India's civic issues, seen and solved",
  description: "Report civic issues across Indian cities and towns, track action, and help your neighbourhood get heard.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}