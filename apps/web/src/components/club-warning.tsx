import { partialFailureMessage } from "@/lib/availability-copy";

export function ClubWarning({
  incomplete,
  clubs,
}: {
  incomplete: Array<{ clubId: string }>;
  clubs: Array<{ id: string; name: string }>;
}) {
  const message = partialFailureMessage(incomplete, clubs);
  if (!message) return null;
  return <p className="mt-8 text-[15px] leading-relaxed text-destructive">{message}</p>;
}
