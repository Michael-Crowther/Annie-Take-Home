import { ThemeToggle } from "@annie/ui/components/theme-toggle";
import Link from "next/link";

export function Shell({
  title,
  href,
  linkLabel,
  children,
}: {
  title: string;
  href: string;
  linkLabel: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex h-dvh flex-col bg-background px-5 py-8 text-foreground md:px-8">
      <div className="mx-auto flex min-h-0 w-full max-w-[40rem] flex-1 flex-col">
        <header className="flex items-center justify-between gap-4">
          <h1 className="text-[1.75rem] font-semibold tracking-[-0.03em]">{title}</h1>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Link
              href={href}
              className="inline-flex h-10 shrink-0 cursor-pointer items-center rounded-[10px] border border-border bg-muted px-4 text-[15px] font-medium text-foreground"
            >
              {linkLabel}
            </Link>
          </div>
        </header>
        {children}
      </div>
    </div>
  );
}
