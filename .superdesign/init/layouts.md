# Layouts

There is no navigation bar, sidebar, header, or footer. The only shared shell is the root layout: full-height page, Geist Sans and Geist Mono, background and foreground tokens, and a top-center toaster.

## RootLayout
- Path: `apps/web/src/app/layout.tsx`
- Renders the html/body shell and the toaster. It does not wrap children in a nav.

```tsx
import "@annie/ui/globals.css";

import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Toaster } from "@annie/ui/components/sonner";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Take Home",
  description: "Next.js, TypeScript, and Hono monorepo",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full">
      <body
        className={`${geistSans.variable} ${geistMono.variable} h-full bg-background text-foreground antialiased`}
      >
        {children}
        <Toaster position="top-center" />
      </body>
    </html>
  );
}
```

## Home page shell
- Path: `apps/web/src/app/page.tsx`
- A centered placeholder. The booking screens replace this.

```tsx
export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-3 p-8">
      <p className="text-sm text-muted-foreground">Turborepo</p>
      <h1 className="text-3xl font-semibold tracking-tight">Take-home shell</h1>
      <p className="text-muted-foreground">Next.js, TypeScript, and Hono.</p>
    </main>
  );
}
```
