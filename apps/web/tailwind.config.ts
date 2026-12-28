import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{js,ts,jsx,tsx}", "./components/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#12231e",
        leaf: "#28664c",
        mint: "#e9f4ed",
        sand: "#f6f5ef",
        amber: "#f1ac45",
      },
      boxShadow: {
        soft: "0 12px 35px rgba(27, 55, 42, .08)",
      },
    },
  },
  plugins: [],
};

export default config;