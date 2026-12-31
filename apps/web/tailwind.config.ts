import type { Config } from "tailwindcss";

/** Colors live in app/globals.css, where they change between day and night. */
const color = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

const config: Config = {
  content: ["./app/**/*.{js,ts,jsx,tsx,mdx}", "./components/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: Object.fromEntries(
        ["canvas", "ink", "muted", "card", "wash", "rule", "signal", "link", "good", "warn", "bad"].map((name) => [name, color(name)]),
      ),
      fontFamily: {
        sans: ["var(--font-sans)", "Arial", "sans-serif"],
        mono: ["var(--font-mono)", "monospace"],
      },
      borderRadius: { lg: "8px", xl: "10px" },
    },
  },
  plugins: [],
};

export default config;
