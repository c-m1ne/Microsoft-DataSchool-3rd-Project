/** Share one row list between source cards and connection coordinates. */
export function visibleMappingSources<T extends { name: string }>(sources: T[], connectedNames: Array<string | null>, expanded: boolean): T[] {
  if (expanded) return sources;
  const used = new Set(connectedNames.filter(Boolean));
  return sources.filter(source => used.has(source.name));
}
