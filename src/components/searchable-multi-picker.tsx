"use client";

import { ChevronDown, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

export type SearchableMultiPickerOption = {
  id: string;
  label: string;
};

export function SearchableMultiPicker({
  label,
  allLabel,
  options,
  selected,
  allSelected,
  onToggle,
  onToggleAll,
  className = "",
}: {
  label: string;
  allLabel: string;
  options: SearchableMultiPickerOption[];
  selected: string[];
  allSelected: boolean;
  onToggle: (id: string) => void;
  onToggleAll: () => void;
  className?: string;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [search, setSearch] = useState("");
  const filteredOptions = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query
      ? options.filter((option) => option.label.toLowerCase().includes(query))
      : options;
  }, [options, search]);

  useEffect(() => {
    function closeOnOutside(event: PointerEvent) {
      const element = detailsRef.current;
      if (
        element?.open &&
        event.target instanceof Node &&
        !element.contains(event.target)
      )
        element.open = false;
    }

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && detailsRef.current?.open) {
        detailsRef.current.open = false;
        detailsRef.current.querySelector("summary")?.focus();
      }
    }

    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  return (
    <div className={`searchable-multi-picker ${className}`.trim()}>
      <span className="searchable-multi-label">{label}</span>
      <details ref={detailsRef}>
        <summary className="searchable-multi-trigger">
          <strong>{allSelected ? allLabel : `${selected.length} selected`}</strong>
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <div className="searchable-multi-menu">
          <label className="searchable-multi-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              aria-label={`Search ${label.toLowerCase()}`}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={`Search ${label.toLowerCase()}`}
            />
          </label>
          <label className="searchable-multi-option searchable-multi-select-all">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={onToggleAll}
            />
            <span>Select All</span>
          </label>
          <div className="searchable-multi-options">
            {filteredOptions.map((option) => (
              <label className="searchable-multi-option" key={option.id}>
                <input
                  type="checkbox"
                  checked={allSelected || selected.includes(option.id)}
                  onChange={() => onToggle(option.id)}
                />
                <span>{option.label}</span>
              </label>
            ))}
            {!filteredOptions.length && (
              <span className="searchable-multi-empty">
                No matching options.
              </span>
            )}
          </div>
        </div>
      </details>
    </div>
  );
}
