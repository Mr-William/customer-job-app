import type { ReactNode } from "react";
import { getNavigationHref } from "@/lib/navigation";

export default function AddressLink({
  address,
  children,
}: {
  address: string | null | undefined;
  children?: ReactNode;
}) {
  const href = getNavigationHref(address);
  if (!href) return children ?? null;

  return (
    <a className="dr-address-link" href={href} aria-label={`Open ${address} in a navigation app`}>
      {children ?? address}
    </a>
  );
}
