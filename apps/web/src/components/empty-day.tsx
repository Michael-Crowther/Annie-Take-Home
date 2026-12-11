export function EmptyDay({ dateLabel, otherSport }: { dateLabel: string; otherSport: string }) {
  return (
    <div className="mt-12 border-y border-border py-12">
      <p className="text-[1.35rem] font-medium tracking-[-0.03em]">Nothing open on {dateLabel}.</p>
      <p className="mt-2 text-[15px] text-muted-foreground">Try another day, or switch to {otherSport}.</p>
    </div>
  );
}
