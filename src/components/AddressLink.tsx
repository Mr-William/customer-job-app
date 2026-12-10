"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { getNavigationOptions } from "@/lib/navigation";

export default function AddressLink({
  address,
  children,
}: {
  address: string | null | undefined;
  children?: ReactNode;
}) {
  const options = getNavigationOptions(address);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  if (!options.length) return children ?? null;

  return (
    <span className="dr-address-picker" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="dr-address-link"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`Choose a navigation app for ${address}`}
        onClick={() => setOpen((current) => !current)}
      >
        {children ?? address}
      </button>
      {open && (
        <span className="dr-navigation-menu" id={menuId} role="group" aria-label={`Open ${address} with`}>
          <span className="dr-navigation-menu__title">Open in</span>
          {options.map((option) => (
            <a
              key={option.name}
              className="dr-navigation-menu__option"
              href={option.href}
              onClick={() => setOpen(false)}
            >
              {option.name}
            </a>
          ))}
        </span>
      )}
    </span>
  );
}
