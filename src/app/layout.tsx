import type { Metadata } from "next";
import { Geist, Geist_Mono, Manrope } from "next/font/google";
import "./globals.css";
import "./brand.css";
import { getLook, lookHtmlProps } from "@/lib/brand/look";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// T-BRAND: the new look's font. next/font downloads it at build time and serves it from our own files (no request to Google from
// the browser). preload is off and the class is added only while the New look switch is ON, so with the switch OFF nothing is loaded.
const manrope = Manrope({
  variable: "--font-manrope",
  subsets: ["latin"],
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  title: "Grannis Kitchen CRM",
  description: "Customer retention and call center CRM for Grannis Kitchen.",
};

// Runs before React hydrates so there's no flash of the wrong theme. Reads
// the persisted preference, falling back to the OS preference on first
// visit, and sets the `dark` class ThemeToggle also manages at runtime.
const themeInitScript = `
(function () {
  try {
    var stored = localStorage.getItem("theme");
    var theme = stored || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    document.documentElement.classList.toggle("dark", theme === "dark");
  } catch (e) {}
})();
`;

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // T-BRAND: with the New look switch OFF this adds nothing to <html>.
  const lookState = await getLook();
  const look = lookHtmlProps(lookState);
  return (
    <html
      lang="en"
      suppressHydrationWarning
      {...look}
      className={`${geistSans.variable} ${geistMono.variable} ${lookState.on ? manrope.variable : ""} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="flex min-h-full flex-col bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
