import { useState } from "react";
import type { GrowInput } from "../ai/growthTypes.ts";
import { templatesByCategory, templateArtUrl } from "../data/templates.ts";

interface TemplatePickerProps {
  disabled?: boolean;
  growingCounts: ReadonlyMap<string, number>;
  onSelect: (input: GrowInput) => void;
}

const groups = templatesByCategory();

export function TemplatePicker({
  disabled,
  growingCounts,
  onSelect,
}: TemplatePickerProps) {
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const matches = groups
    .map(group => ({
      ...group,
      templates: group.templates.filter(t =>
        [t.name, t.scientific, t.season, ...t.colors].some(term =>
          term.toLowerCase().includes(query),
        ),
      ),
    }))
    .filter(group => group.templates.length);
  return (
    <div className="template-picker">
      <label>
        <span className="sr-only">Search known flowers</span>
        <input
          type="search"
          className="field"
          placeholder="Search known flowers"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
      </label>
      {matches.length === 0 && (
        <p className="caption">
          No flowers found. Try a name, color or season.
        </p>
      )}
      {matches.map(group => (
        <section key={group.category}>
          <h3>{group.label}</h3>
          <div className="template-grid">
            {group.templates.map(t => {
              const count = growingCounts.get(t.name) ?? 0;
              return (
                <button
                  type="button"
                  key={t.name}
                  className="template-tile"
                  disabled={disabled}
                  aria-busy={count > 0}
                  onClick={() =>
                    onSelect({ prompt: t.name, templateName: t.name })
                  }
                >
                  <img src={templateArtUrl(t)} loading="lazy" alt="" />
                  <span>{t.name}</span>
                  {count > 0 && (
                    <span className="template-tile__badge">
                      <span className="growing-dot" />{" "}
                      {count === 1 ? "Growing" : `Growing (${count})`}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
