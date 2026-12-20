import type { Config } from "tailwindcss";

export default {
  darkMode: ["class"],
  content: ["./client/index.html", "./client/src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["'Inter Variable'", "Inter", "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
        display: ["'Space Grotesk Variable'", "'Space Grotesk'", "'Inter Variable'", "system-ui", "sans-serif"],
        mono: ["'JetBrains Mono Variable'", "'JetBrains Mono'", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      colors: {
        ink: {
          950: "#050507",
          900: "#0A0A0F",
          850: "#101018",
          800: "#16161F",
          700: "#22222E",
          600: "#343444",
          500: "#4B4B5E",
        },
        mist: {
          50: "#F7F8FB",
          100: "#ECEEF4",
          200: "#D9DCE6",
          300: "#B9BFCE",
          400: "#9AA1B3",
          500: "#7C8396",
        },
        mint: {
          200: "#C8FFE6",
          300: "#A8F7D6",
          400: "#90FFCB",
          500: "#5FE6AE",
          600: "#34C68F",
        },
        orchid: {
          200: "#FFD1F5",
          300: "#FFA9EC",
          400: "#FF7AE0",
          500: "#F254CA",
          600: "#C71585",
        },
        danger: {
          400: "#FF7A8A",
          500: "#F43F5E",
        },
        amber: {
          400: "#FBBF24",
        },
      },
      boxShadow: {
        glow: "0 0 0 1px rgba(255,255,255,0.06), 0 24px 60px -24px rgba(242,84,202,0.35), 0 12px 40px -20px rgba(144,255,203,0.25)",
        "glow-sm": "0 10px 30px -12px rgba(242,84,202,0.4)",
        "glow-mint": "0 14px 40px -14px rgba(144,255,203,0.45)",
        inner: "inset 0 1px 0 rgba(255,255,255,0.06)",
      },
      keyframes: {
        "aurora-drift": {
          "0%, 100%": { transform: "translate3d(0,0,0) scale(1)" },
          "33%": { transform: "translate3d(4%, -3%, 0) scale(1.06)" },
          "66%": { transform: "translate3d(-3%, 4%, 0) scale(0.96)" },
        },
        "sonar-ring": {
          "0%": { transform: "scale(0.55)", opacity: "0.65" },
          "80%, 100%": { transform: "scale(1.6)", opacity: "0" },
        },
        shimmer: {
          "0%": { backgroundPosition: "-200% 0" },
          "100%": { backgroundPosition: "200% 0" },
        },
        float: {
          "0%, 100%": { transform: "translateY(0)" },
          "50%": { transform: "translateY(-6px)" },
        },
        "pulse-soft": {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.55" },
        },
        "toast-in": {
          "0%": { transform: "translate3d(0, 16px, 0) scale(0.97)", opacity: "0" },
          "100%": { transform: "translate3d(0, 0, 0) scale(1)", opacity: "1" },
        },
        "slide-up": {
          "0%": { transform: "translate3d(0, 12px, 0)", opacity: "0" },
          "100%": { transform: "translate3d(0, 0, 0)", opacity: "1" },
        },
      },
      animation: {
        aurora: "aurora-drift 22s ease-in-out infinite",
        "aurora-slow": "aurora-drift 34s ease-in-out infinite reverse",
        sonar: "sonar-ring 3.2s cubic-bezier(0.2, 0.6, 0.3, 1) infinite",
        shimmer: "shimmer 2.4s linear infinite",
        float: "float 6s ease-in-out infinite",
        "pulse-soft": "pulse-soft 2.4s ease-in-out infinite",
        "toast-in": "toast-in 260ms cubic-bezier(0.16, 1, 0.3, 1)",
        "slide-up": "slide-up 420ms cubic-bezier(0.16, 1, 0.3, 1) both",
      },
      transitionTimingFunction: {
        spring: "cubic-bezier(0.16, 1, 0.3, 1)",
      },
    },
  },
  plugins: [require("@tailwindcss/typography")],
} satisfies Config;
