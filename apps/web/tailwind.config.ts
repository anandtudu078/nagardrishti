import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{js,ts,jsx,tsx}", "./components/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#0F172A",
        leaf: "#4F46E5",
        mint: "#EEF2FF",
        sand: "#F8FAFC",
        amber: "#F59E0B",
      },
      boxShadow: {
        soft: "0 8px 30px rgb(15 23 42 / 8%)",
        glass: "0 8px 30px rgb(15 23 42 / 8%)",
      },
    },
  },
  plugins: [],
};

export default config;