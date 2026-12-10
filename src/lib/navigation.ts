export interface NavigationOption {
  name: "Google Maps" | "Waze" | "Apple Maps";
  href: string;
}

/** Build direct, shareable map URLs for the navigation services offered in the UI. */
export function getNavigationOptions(address: string | null | undefined): NavigationOption[] {
  const query = address?.trim();
  if (!query) return [];

  const encoded = encodeURIComponent(query);
  return [
    { name: "Google Maps", href: `https://www.google.com/maps/search/?api=1&query=${encoded}` },
    { name: "Waze", href: `https://waze.com/ul?q=${encoded}&navigate=yes` },
    { name: "Apple Maps", href: `https://maps.apple.com/?q=${encoded}` },
  ];
}
