import type { TableSection } from "./pdf";

// Reads the figures a report view already shows — its summary cards (`.staff-stats`), tables
// (`table.staff-table`) and ranked lists (`.insight-list`) — and returns them as plain table sections
// for the branded PDF / Excel export. Only text is taken (labels, numbers, names), never pixels, so the
// export is a clean data document like shifted-cafe-v2's, not a picture of the screen. Used by the
// Reports desk, whose eleven report layouts would otherwise each need a hand-written copy.

const SELECTOR = ".staff-stats, table.staff-table, table.review-table, ul.insight-list";

function clean(text: string | null | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

/** A cell's text; a cell holding several labelled parts (name + SKU) reads "Name · SKU". */
function cellText(cell: Element): string {
  const parts = Array.from(cell.children)
    .filter((child) => !child.matches("button, svg, .insight-bar, [aria-hidden='true']"))
    .map((child) => clean(child.textContent))
    .filter(Boolean);
  if (parts.length > 1) return parts.join(" · ");
  return clean(cell.textContent);
}

/** The heading of the card an element sits in (its section title). */
function headingFor(element: Element): string | undefined {
  const card = element.closest(".staff-card, .daily-detail");
  const heading = card?.querySelector(".staff-card__head h2, .staff-card__head h3, h2, h3");
  const text = clean(heading?.textContent);
  return text || undefined;
}

export interface DomSectionLabels {
  /** Column headings for the two-column summary / list sections. */
  item: string;
  value: string;
}

export function sectionsFromDom(root: Element | null, labels: DomSectionLabels): TableSection[] {
  if (!root) return [];
  const sections: TableSection[] = [];
  for (const element of Array.from(root.querySelectorAll(SELECTOR))) {
    const title = headingFor(element);
    if (element.matches(".staff-stats")) {
      const body = Array.from(element.querySelectorAll(".staff-stat"))
        .map((stat) => {
          const label = clean(stat.querySelector("span")?.textContent);
          const value = clean(stat.querySelector("strong")?.textContent);
          return label || value ? [label, value] : null;
        })
        .filter((row): row is string[] => row !== null);
      if (body.length) {
        sections.push({
          ...(title ? { title } : {}),
          head: [labels.item, labels.value],
          body,
          alignEnd: [1],
        });
      }
      continue;
    }
    if (element.matches("ul.insight-list")) {
      const body = Array.from(element.querySelectorAll(".insight-list__row"))
        .map((row) => Array.from(row.children).map((child) => clean(child.textContent)))
        .filter((row) => row.some(Boolean))
        .map((row) => (row.length >= 2 ? [row[0]!, row.slice(1).join(" · ")] : [row[0] ?? "", ""]));
      if (body.length) {
        sections.push({
          ...(title ? { title } : {}),
          head: [labels.item, labels.value],
          body,
          alignEnd: [1],
        });
      }
      continue;
    }
    // A table: header cells give the columns (and which ones are numeric, via the "end" class).
    const headCells = Array.from(element.querySelectorAll("thead th"));
    const head = headCells.map((cell) => clean(cell.textContent));
    const alignEnd = headCells
      .map((cell, index) => (cell.classList.contains("end") ? index : -1))
      .filter((index) => index >= 0);
    const body = Array.from(element.querySelectorAll("tbody tr"))
      .map((row) => Array.from(row.querySelectorAll("td")).map(cellText))
      .filter((row) => row.length > 0 && row.some(Boolean));
    const footRow = element.querySelector("tfoot tr");
    const foot = footRow ? Array.from(footRow.querySelectorAll("td, th")).map(cellText) : undefined;
    if (body.length) {
      sections.push({
        ...(title ? { title } : {}),
        head,
        body,
        ...(alignEnd.length ? { alignEnd } : {}),
        ...(foot && foot.some(Boolean) ? { foot } : {}),
      });
    }
  }
  return sections;
}
