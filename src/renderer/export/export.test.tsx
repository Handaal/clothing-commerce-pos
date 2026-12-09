// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./pdf", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./pdf")>();
  // html2canvas/jsPDF need a real canvas; the document HTML itself is tested below.
  return { ...actual, buildTablePdf: vi.fn(async () => new Uint8Array([37, 80, 68, 70])) };
});

import { I18nProvider } from "../shell/i18n";
import { sectionsFromDom } from "./dom-sections";
import { exportAs, toSheets, type ExportPayload } from "./export";
import { ExportButton } from "./ExportButton";
import { ExportProvider, useExportSource } from "./ExportContext";
import { buildTablePdf, documentHtml } from "./pdf";
import { buildXlsxBlob } from "./xlsx";

afterEach(() => {
  cleanup();
  delete (window as { view?: unknown }).view;
});

const payload: ExportPayload = {
  title: "Orders",
  subtitle: "All dates",
  filename: "Orders",
  sections: [
    {
      title: "All orders",
      head: ["Order", "Amount"],
      body: [
        ["21", "1,399.00"],
        ["22", "250.00"],
      ],
      alignEnd: [1],
      foot: ["Total", "1,649.00"],
    },
    { title: "Empty", head: ["A"], body: [] },
  ],
};

describe("export payload → files", () => {
  it("builds one worksheet per non-empty table, with the totals row last", () => {
    const sheets = toSheets(payload);
    expect(sheets).toHaveLength(1);
    expect(sheets[0]).toMatchObject({
      name: "All orders",
      head: ["Order", "Amount"],
      numCols: [1],
    });
    expect(sheets[0]!.rows.at(-1)).toEqual(["Total", "1,649.00"]);
  });

  it("stores POS money as real numbers and keeps the subtitle free of repeats", async () => {
    const sheets = toSheets({
      title: "Orders",
      subtitle: "All orders  ·  All dates",
      filename: "Orders",
      sections: [
        {
          title: "All orders",
          head: ["Order", "Amount", "Discount", "Rate"],
          body: [["18", "EGP 4,797.00", "−EGP 50.00", "45%"]],
          alignEnd: [1, 2, 3],
        },
      ],
    });
    expect(sheets[0]!.subtitle).toBe("All orders  ·  All dates");
    const blob = buildXlsxBlob(sheets);
    const text = new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()));
    expect(text).toContain("<v>4797</v>");
    expect(text).toContain("<v>-50</v>");
    // A percentage stays as the text the report shows.
    expect(text).toContain(">45%<");
  });

  it("writes a real .xlsx (zip) workbook", async () => {
    const bytes = new Uint8Array(await buildXlsxBlob(toSheets(payload)).arrayBuffer());
    // "PK" — the zip signature every .xlsx starts with.
    expect([bytes[0], bytes[1]]).toEqual([0x50, 0x4b]);
  });

  it("lays the PDF out as a branded table document built from the data, escaping text", () => {
    const html = documentHtml({
      branding: { name: "Zee Store", credit: "Shifted Retail" },
      title: "Orders",
      sections: [{ head: ["Name"], body: [["<b>Ali</b>"]] }],
      generatedLabel: "Generated",
    });
    expect(html).toContain("Zee Store");
    expect(html).toContain("<th");
    expect(html).toContain("&lt;b&gt;Ali&lt;/b&gt;");
    expect(html).not.toContain("<b>Ali</b>");
  });

  it("hands the bytes to the save bridge with a dated file name", async () => {
    const save = vi.fn<
      (request: {
        fileName: string;
        kind: string;
        bytes: Uint8Array;
      }) => Promise<{ saved: boolean }>
    >(async () => ({ saved: true }));
    const env = {
      branding: { name: "Zee Store" },
      generatedLabel: "Generated",
      locale: "en",
      rtl: false,
      save,
    };
    await exportAs("excel", payload, env);
    await exportAs("pdf", payload, env);
    expect(save.mock.calls[0]![0]).toMatchObject({ kind: "xlsx" });
    expect(save.mock.calls[0]![0].fileName).toMatch(/^Orders \d{4}-\d{2}-\d{2}$/);
    expect(save.mock.calls[1]![0]).toMatchObject({ kind: "pdf" });
    expect(buildTablePdf).toHaveBeenCalledWith(expect.objectContaining({ title: "Orders" }));
  });
});

describe("reading a report view's figures", () => {
  it("turns summary cards, tables and ranked lists into sections (text only)", () => {
    document.body.innerHTML = `
      <div id="root">
        <section class="staff-card">
          <div class="staff-card__head"><h2>Money in</h2></div>
          <div class="staff-stats">
            <div class="staff-stat"><span>Net sales</span><strong>EGP 5,000.00</strong></div>
            <div class="staff-stat"><span>Orders</span><strong>12</strong></div>
          </div>
          <ul class="insight-list"><li><div class="insight-list__row"><span>Cash</span><strong>EGP 3,000.00</strong></div></li></ul>
        </section>
        <section class="staff-card">
          <div class="staff-card__head"><h2>Best sellers</h2></div>
          <table class="staff-table">
            <thead><tr><th>Product</th><th class="end">Units</th></tr></thead>
            <tbody><tr><td><strong>Crew Tee</strong><small>SKU TEE-1</small></td><td class="end">7</td></tr></tbody>
          </table>
        </section>
      </div>`;
    const sections = sectionsFromDom(document.getElementById("root"), {
      item: "Item",
      value: "Value",
    });
    expect(sections).toEqual([
      {
        title: "Money in",
        head: ["Item", "Value"],
        body: [
          ["Net sales", "EGP 5,000.00"],
          ["Orders", "12"],
        ],
        alignEnd: [1],
      },
      {
        title: "Money in",
        head: ["Item", "Value"],
        body: [["Cash", "EGP 3,000.00"]],
        alignEnd: [1],
      },
      {
        title: "Best sellers",
        head: ["Product", "Units"],
        body: [["Crew Tee · SKU TEE-1", "7"]],
        alignEnd: [1],
      },
    ]);
  });
});

function Desk({ payload: data }: { payload: ExportPayload | null }) {
  useExportSource(data ? () => data : null);
  return <p>desk</p>;
}

function renderShell(data: ExportPayload | null) {
  return render(
    <I18nProvider>
      <ExportProvider>
        <ExportButton brand="Zee Store" />
        <Desk payload={data} />
      </ExportProvider>
    </I18nProvider>,
  );
}

describe("Export menu", () => {
  it("is hidden when the open desk offers nothing", () => {
    (window as { view?: unknown }).view = { setZoom: () => {}, saveExport: vi.fn() };
    renderShell(null);
    expect(screen.queryByTestId("export-button")).toBeNull();
  });

  it("offers PDF and Excel and saves the chosen format", async () => {
    const saveExport = vi.fn<
      (request: { fileName?: string; kind: string }) => Promise<{ saved: boolean }>
    >(async () => ({ saved: true }));
    (window as { view?: unknown }).view = { setZoom: () => {}, saveExport };
    renderShell(payload);
    fireEvent.click(await screen.findByTestId("export-button"));
    fireEvent.click(screen.getByTestId("export-excel"));
    await waitFor(() => expect(saveExport).toHaveBeenCalledTimes(1));
    expect(saveExport.mock.calls[0]![0]).toMatchObject({ kind: "xlsx" });
    expect(await screen.findByText("File saved")).toBeTruthy();
  });

  it("says so instead of saving an empty file", async () => {
    const saveExport = vi.fn();
    (window as { view?: unknown }).view = { setZoom: () => {}, saveExport };
    renderShell({ ...payload, sections: [{ head: ["A"], body: [] }] });
    fireEvent.click(await screen.findByTestId("export-button"));
    fireEvent.click(screen.getByTestId("export-pdf"));
    expect(await screen.findByText("Nothing to export yet")).toBeTruthy();
    expect(saveExport).not.toHaveBeenCalled();
  });
});
