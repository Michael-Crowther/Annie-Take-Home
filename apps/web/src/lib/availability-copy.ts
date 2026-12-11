export function partialFailureMessage(
  incomplete: Array<{ clubId: string }>,
  clubs: Array<{ id: string; name: string }>,
): string | null {
  const failed = incomplete[0];
  if (!failed) return null;
  const failedName = clubs.find((club) => club.id === failed.clubId)?.name ?? "One club";
  const available = clubs.filter((club) => !incomplete.some((item) => item.clubId === club.id));
  if (available.length === 0) return `${failedName} could not be checked.`;
  return `${failedName} could not be checked. These times are from ${available.map((club) => club.name).join(" and ")} only.`;
}
