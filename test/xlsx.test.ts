import { readFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { analyze, parseCsv, readTable } from "../src/core/index.js";

const file = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const text = (s: string) => new TextEncoder().encode(s);

/** A zip with the given files, the way a spreadsheet program writes one. */
function zip(files: Record<string, string>, packed = true): Uint8Array {
  const out: Buffer[] = [],
    list: Buffer[] = [];
  let at = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content),
      data = packed ? deflateRawSync(raw) : raw,
      local = Buffer.alloc(30),
      entry = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(packed ? 8 : 0, 8);
    local.writeUInt16LE(name.length, 26);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(packed ? 8 : 0, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(at, 42);
    out.push(local, Buffer.from(name), data);
    list.push(entry, Buffer.from(name));
    at += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(list.length / 2, 10);
  end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...out, ...list, end]));
}
const book = (rows: string, more: Record<string, string> = {}, packed = true) =>
  zip(
    {
      "xl/workbook.xml": '<workbook><sheets><sheet name="A" sheetId="1" r:id="r1"/></sheets></workbook>',
      "xl/_rels/workbook.xml.rels":
        '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>',
      "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${rows}</sheetData></worksheet>`,
      ...more,
    },
    packed,
  );
const inline = (...cells: string[]) =>
  `<row>${cells.map((c) => `<c t="inlineStr"><is><t>${c}</t></is></c>`).join("")}</row>`;

describe("Excel workbooks", () => {
  it.each(["excel.xlsx", "openpyxl.xlsx", "since1904.xlsx", "xlsxwriter.xlsx"])("reads %s", async (name) => {
    const t = await readTable(file(name));
    expect(t.headers).toEqual([
      ...["Lead Score", "Outcome", "Create Date", "Won At", "Company"],
      ...["Ratio", "Called", "Double", "Notes"],
    ]);
    expect(t.rows).toEqual([
      [
        "72",
        "Won",
        "2026-03-01",
        "2026-03-09 14:30:00",
        "Köln & Söhne <GmbH>",
        "0.3",
        "TRUE",
        "144",
        "two\nlines",
      ],
      // Not "1.234", which could be read as a thousand.
      ["15", "Lost", "2026-03-02", "", 'Málaga "Sol"', "1.2340", "FALSE", "30", ""],
      ["8.5", "Open", "2024-02-29", "", "🚀 Labs", "1234567.891", "FALSE", "17", "  spaces  "],
    ]);
    // The hidden sheet has more rows, and does not count.
    expect(t.warnings).toEqual([
      'This workbook has 2 sheets with something in them. Only "All & leads" was read, because it has the most rows.',
    ]);
  });

  it("gives the same report as the CSV", async () => {
    const csv = readFileSync(new URL("../demo/working-score.csv", import.meta.url), "utf8"),
      t = parseCsv(csv),
      safe = (c: string) => c.replace(/&/g, "&amp;").replace(/</g, "&lt;"),
      cell = (c: string) =>
        /^-?\d+(\.\d+)?$/.test(c) ? `<c><v>${c}</v></c>` : `<c t="str"><v>${safe(c)}</v></c>`,
      rows = [t.headers, ...t.rows].map((r) => `<row>${r.map(cell).join("")}</row>`).join("");
    expect(analyze(await readTable(book(rows)))).toEqual(analyze(t));
  });

  it("keeps cells in their columns when blank ones are missing", async () => {
    const t = await readTable(
      book(
        `${inline("Score", "Outcome", "Owner", "Source")}<row r="2"><c r="A2"><v>5</v></c><c r="B2" s="1"/><c r="D2" t="str"><v>Web</v></c></row><row r="3"/>`,
      ),
    );
    expect(t.rows).toEqual([["5", "", "", "Web"]]);
  });

  it("joins styled text, leaves phonetic hints out, and reads tags with a prefix and files that are not packed", async () => {
    const t = await readTable(
      book(
        '<x:row><x:c t="s"><x:v>0</x:v></x:c><x:c t="s"><x:v>1</x:v></x:c></x:row><x:row><x:c><x:v>7</x:v></x:c><x:c t="s"><x:v>2</x:v></x:c></x:row>',
        {
          "xl/sharedStrings.xml":
            "<x:sst><x:si><x:r><x:t>Lead </x:t></x:r><x:r><x:t>Score</x:t></x:r></x:si><x:si><x:t>Outcome</x:t><x:rPh><x:t>hint</x:t></x:rPh></x:si><x:si><x:t>Won&#32;it &amp;amp; more</x:t></x:si></x:sst>",
        },
        false,
      ),
    );
    expect(t.headers).toEqual(["Lead Score", "Outcome"]);
    expect(t.rows).toEqual([["7", "Won it &amp; more"]]);
  });

  it("never writes a number in a form that means something else", async () => {
    const t = await readTable(
      book(
        `${inline("A", "B", "C", "D")}<row><c><v>1.2345678901234E+16</v></c><c><v>1E-3</v></c><c><v>2.5000000000000001E-7</v></c><c t="e"><v>#N/A</v></c></row>`,
      ),
    );
    expect(t.rows[0]).toEqual(["12345678901234000", "0.0010", "0.00000025", ""]);
  });

  it.each([
    ["a zip that is no workbook", zip({ "a.txt": "hello" }), /could not be read/],
    ["a workbook that was cut off", file("excel.xlsx").slice(0, 6000), /could not be read/],
    [
      "a workbook with a damaged sheet",
      file("excel.xlsx").map((b, i) => (i > 1500 && i < 7000 ? 7 : b)),
      /could not/,
    ],
    ["an empty sheet", book(""), /empty/],
    ["an old or locked file", Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2]), /old Excel file/],
  ])("explains %s", async (_, bytes, words) => {
    await expect(readTable(bytes)).rejects.toThrow(words);
  });

  it("still reads text", async () => {
    expect((await readTable(text("Score,Outcome\n1,Won\n"))).rows).toEqual([["1", "Won"]]);
  });

  const names = "Lead Score,Outcome".split(","),
    lead = (cells: string) => `<row>${cells}</row>`;
  const table = async (cell: (i: number) => string, more = "", files = {}) =>
    readTable(
      book(
        inline("Lead Score", "Outcome", "Note") +
          Array.from({ length: 200 }, (_, i) =>
            lead(`${cell(i)}<c t="str"><v>${i % 3 ? "Lost" : "Won"}</v></c><c><v>${i}</v></c>`),
          ).join("") +
          more,
        files,
      ),
    );
  const later = {
    "xl/workbook.xml":
      '<workbook><sheets><sheet name="A" sheetId="1" r:id="r1"/></sheets><calcPr calcId="1" fullCalcOnLoad="1"/></workbook>',
  };
  it.each([
    ["nothing", "<c><f>1+1</f></c>", {}],
    ["an empty value", "<c><f>1+1</f><v></v></c>", {}],
    ["a short empty value", "<c><f>1+1</f><v/></c>", {}],
    ["0, by a program that leaves the calculating to Excel", "<c><f>1+1</f><v>0</v></c>", later],
  ])("asks for a saved file when the score is a formula with %s", async (_, cell, files) => {
    const t = await table(() => cell, "", files);
    expect(() => analyze(t)).toThrow(/^"Lead Score" holds formulas without a result.*save it, and try again/);
  });
  it("accepts formulas that have a result, or that nobody needs", async () => {
    const solved = await table((i) => `<c><f>1+1</f><v>${i % 7}</v></c>`, "", later);
    expect(solved.unsolved).toBeUndefined();
    expect(analyze(solved).leads).toBe(200);
    const total = await table((i) => `<c><v>${i % 7}</v></c>`, lead("<c><f>SUM(A:A)</f></c>"));
    expect(total.unsolved).toBeUndefined();
    const note = await readTable(
      book(
        inline("Lead Score", "Outcome", "Note") +
          Array.from({ length: 200 }, (_, i) =>
            lead(
              `<c><v>${i % 7}</v></c><c t="str"><v>${i % 3 ? "Lost" : "Won"}</v></c><c><f>1+1</f></c><c t="str"><f>""</f><v></v></c>`,
            ),
          ).join(""),
      ),
    );
    expect(note.unsolved).toEqual(["Note"]);
    expect(analyze(note).leads).toBe(200);
    expect(() => analyze(note, { mapping: { created: 2 } })).toThrow(/^"Note" holds formulas/);
  });
  /** Every cell of the last column is a formula without a result. */
  const unsolved = (...head: string[]) =>
    readTable(
      book(
        inline(...head) +
          Array.from({ length: 200 }, (_, i) =>
            lead(
              `<c><v>${i % 7}</v></c><c t="str"><v>${i % 3 ? "Lost" : "Won"}</v></c>${"<c><v>1</v></c>".repeat(head.length - 3)}<c><f>1+1</f></c>`,
            ),
          ).join(""),
      ),
    );
  it.each([
    "Calls in first week",
    "Number of calls",
    "Company",
    "Work Email",
    "Region",
    "Lead Source",
    "Created Date",
    "Close Date",
    "Deal Stage",
    "Lead Rating Score",
  ])("asks for a saved file when %s could have changed the answer", async (name) => {
    const t = await unsolved("Lead Score", "Converted", name);
    expect(() => analyze(t)).toThrow(`"${name}" holds formulas without a result`);
    expect(() => analyze(t)).toThrow("If you do not need this column, delete it.");
  });
  it.each(["Margin", "Notes", "Previous Score", "Expected close date"])(
    "goes on without %s, and says so",
    async (name) => {
      const x = analyze(await unsolved("Lead Score", "Outcome", name));
      expect(x.leads).toBe(200);
      expect(x.warnings.join()).toContain(
        `"${name}" holds formulas without a result, so it was read as blank`,
      );
    },
  );
  it("goes on when a person chose another column for the part", async () => {
    const t = await unsolved("Fit Score", "Outcome", "Lead Score");
    expect(() => analyze(t)).toThrow(/^"Lead Score" holds/);
    expect(() => analyze(t, { mapping: { score: 2 } })).toThrow(/^"Lead Score" holds/);
    const other = await unsolved("Fit Score", "Outcome", "Pages", "Lead Score");
    expect(() => analyze(other, { mapping: { score: 0 } })).toThrow(/^"Lead Score" holds/);
    expect(analyze(other, { mapping: { score: 2 } }).leads).toBe(200);
  });
  it("is not confused by a sign for greater in a name", async () => {
    const t = await readTable(
      book(inline(...names) + lead("<c><v>5</v></c><c><v>1</v></c>"), {
        "xl/workbook.xml": `<workbook><sheets><sheet name="A>B's" sheetId="1" r:id="r1"/></sheets></workbook>`,
      }),
    );
    expect(t.rows).toEqual([["5", "1"]]);
  });
  it("does not make every row as wide as one stray value", async () => {
    const rows = Array.from({ length: 5000 }, (_, i) =>
      lead(
        `<c r="A${i + 2}"><v>${i}</v></c><c r="B${i + 2}"><v>1</v></c>${i % 2 ? `<c r="XFD${i + 2}"><v>9</v></c>` : ""}`,
      ),
    );
    const t = await readTable(book(inline(...names) + rows.join("")));
    expect(t.headers).toEqual([...names, "Column 3"]);
    expect(t.rows[1]).toEqual(["1", "1", "9"]);
  });
  it("finds the texts where the workbook says they are, whatever the capitals", async () => {
    const rels = (target: string) => ({
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Type="http://x/relationships/sharedStrings" Target="${target}"/></Relationships>`,
    });
    const rows = `${lead('<c t="s"><v>0</v></c><c t="s"><v>1</v></c>')}${lead("<c><v>5</v></c><c><v>1</v></c>")}`,
      texts = "<sst><si><t>Lead Score</t></si><si><t><![CDATA[Won & <lost>]]></t></si></sst>";
    for (const [target, name] of [
      ["SharedStrings.xml", "xl/SharedStrings.xml"],
      ["sharedStrings.xml", "xl/SharedStrings.xml"],
      ["/other/texts.xml", "other/texts.xml"],
    ] as const)
      expect((await readTable(book(rows, { ...rels(target), [name]: texts }))).headers).toEqual([
        "Lead Score",
        "Won & <lost>",
      ]);
  });
  it("reads yes and no written as words, and passes over comments", async () => {
    const t = await readTable(
      book(inline(...names) + lead('<!-- a <c> > b --><c t="b"><v>true</v></c><c t="b"><v>false</v></c>')),
    );
    expect(t.rows).toEqual([["TRUE", "FALSE"]]);
  });
});
