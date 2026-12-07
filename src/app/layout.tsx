import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Toaster } from "@/components/toaster";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
// Mono sets only short tokens (course code chips, the quiz timer), so it is not preloaded: on
// a 4 Mbps phone link its preload competed with Geist Sans, which sets the page H1 (the LCP
// element), and delayed that heading's swap (T3-B-5). It still loads when first used.
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"], preload: false });

export const metadata: Metadata = {
  title: { default: "eduWave", template: "%s · eduWave" },
  description: "eduWave: an open-source learning management system for universities. Courses, assignments, quizzes, grades, discussions and live classes.",
};

// Applies the saved theme before first paint, so dark-mode users don't see a white flash.
// Also marks Save-Data (navigator.connection.saveData) so screenshots and motion are skipped
// on every page, signed in or not (DESIGN_PLAN.md §4.7; the server checks the header too).
const themeScript = `try{var t=localStorage.getItem("theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}try{if(navigator.connection&&navigator.connection.saveData)document.documentElement.dataset.saveData="on"}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-full flex flex-col font-sans">
        {children}
        <Toaster />
      </body>
    </html>
  );
}
