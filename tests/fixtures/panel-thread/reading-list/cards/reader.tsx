import type { PanelProps } from "@infinitary/contracts";
import { useState } from "react";

const books = [
  { id: "book-17", label: "The Left Hand of Darkness", snapshot: "Paperback; page 42" },
  { id: "book-22", label: "The Dispossessed", snapshot: "Hardcover; page 18" },
  ...Array.from({ length: 20 }, (_, index) => ({
    id: `book-${index + 30}`,
    label: `The reading list item ${index + 1}`,
    snapshot: "Reading list",
  })),
];

export default function Reader({ card }: PanelProps) {
  const [reversed, setReversed] = useState(false);
  const [filter, setFilter] = useState("");
  const shown = (reversed ? [...books].reverse() : books).filter((book) =>
    book.label.toLowerCase().includes(filter.toLowerCase()),
  );
  return (
    <section
      data-reading-list=""
      data-order={reversed ? "reversed" : "original"}
      style={{ padding: "20px", display: "grid", gap: "12px" }}
    >
      <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
        <label>
          Filter{" "}
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            style={{
              marginLeft: "8px",
              padding: "7px",
              border: "1px solid var(--line-1)",
              borderRadius: "6px",
              background: "var(--bg-1)",
              color: "var(--fg-1)",
            }}
          />
        </label>
        <button
          type="button"
          onClick={() => setReversed((value) => !value)}
          style={{
            padding: "7px 10px",
            border: "1px solid var(--line-1)",
            borderRadius: "6px",
            background: "var(--bg-1)",
            color: "var(--fg-1)",
          }}
        >
          Reverse
        </button>
      </div>
      {shown.map((book) => (
        <div
          key={book.id}
          ref={card?.rowRef?.(book.id)}
          data-reading-row={book.id}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            padding: "12px",
            border: "1px solid var(--line-1)",
            borderRadius: "8px",
          }}
        >
          <span>{book.label}</span>
          <button
            type="button"
            onClick={() => void card?.annotate?.(book)}
            aria-label={`Ask about ${book.label}`}
            style={{
              padding: "7px 10px",
              border: "1px solid var(--line-1)",
              borderRadius: "6px",
              background: "var(--bg-1)",
              color: "var(--fg-1)",
            }}
          >
            Ask
          </button>
        </div>
      ))}
    </section>
  );
}
