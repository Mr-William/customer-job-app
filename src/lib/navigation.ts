/** Build a native geo URI so the device can hand the address to an installed map app. */
export function getNavigationHref(address: string | null | undefined): string | null {
  const query = address?.trim();
  if (!query) return null;
  return `geo:0,0?q=${encodeURIComponent(query)}`;
}
