import { describe, expect, it } from "vitest";

import { cellKey, existingGrid, planGridVariants, withOptionNames } from "./colour-size-grid";

describe("colour × size grid", () => {
  it("plans one item per colour × size with its quantity, all under one product", () => {
    const planned = planGridVariants({
      base: "Wool Jacket",
      colours: ["Black", "Camel"],
      sizes: ["M", "L"],
      quantities: { [cellKey("Black", "M")]: "3", [cellKey("Camel", "L")]: "2" },
    });
    expect(planned.map((v) => [v.sku, v.displayName, v.quantity])).toEqual([
      ["WOOL-JACKET-BLACK-M", "M / Black", 3],
      ["WOOL-JACKET-BLACK-L", "L / Black", 0],
      ["WOOL-JACKET-CAMEL-M", "M / Camel", 0],
      ["WOOL-JACKET-CAMEL-L", "L / Camel", 2],
    ]);
    expect(planned[0]!.options).toEqual([
      { name: "Size", value: "M" },
      { name: "Colour", value: "Black" },
    ]);
  });

  it("makes one plain item when there are no colours and no sizes", () => {
    expect(
      planGridVariants({
        base: "Belt",
        colours: [],
        sizes: [],
        quantities: { [cellKey(null, null)]: "4" },
      }),
    ).toEqual([
      { colour: null, size: null, sku: "BELT", displayName: null, options: [], quantity: 4 },
    ]);
  });

  it("skips cells the product has and never reuses a SKU", () => {
    const planned = planGridVariants({
      base: "JKT",
      colours: ["Black", "Navy"],
      sizes: ["M"],
      quantities: {},
      existingCells: new Set([cellKey("Black", "M")]),
      takenSkus: new Set(["JKT-NAVY-M"]),
    });
    expect(planned.map((v) => v.sku)).toEqual(["JKT-NAVY-M-2"]);
  });

  it("reads what a product already has, keeping its own option names", () => {
    const grid = existingGrid({
      options: [
        {
          id: "o1",
          name: "Size",
          values: [
            { id: "s1", value: "M", position: 0 },
            { id: "s2", value: "L", position: 1 },
          ],
        },
        { id: "o2", name: "Color", values: [{ id: "c1", value: "Black", position: 0 }] },
      ],
      variants: [
        {
          id: "v1",
          sku: "J-M",
          displayName: "M / Black",
          status: "active",
          optionValues: [
            { optionId: "o1", valueId: "s1" },
            { optionId: "o2", valueId: "c1" },
          ],
        },
        {
          id: "v2",
          sku: "J-L",
          displayName: "L",
          status: "active",
          optionValues: [{ optionId: "o1", valueId: "s2" }],
        },
      ],
    });
    expect(grid.colours).toEqual(["Black"]);
    expect(grid.sizes).toEqual(["M", "L"]);
    expect(grid.cells).toEqual(new Set([cellKey("Black", "M"), cellKey(null, "L")]));
    expect(grid.withoutColour).toEqual([
      { variantId: "v2", options: [{ name: "Size", value: "L" }] },
    ]);
    const [navy] = withOptionNames(
      planGridVariants({ base: "J", colours: ["Navy"], sizes: ["M"], quantities: {} }),
      grid,
    );
    expect(navy!.options).toEqual([
      { name: "Size", value: "M" },
      { name: "Color", value: "Navy" },
    ]);
  });
});
