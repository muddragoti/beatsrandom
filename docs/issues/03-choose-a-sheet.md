# Choose the sheet of a workbook

An Excel workbook is read from the visible sheet with the most rows (`readWorkbook` in `src/core/xlsx.ts`), and a note says which one that was. Someone who keeps one sheet per quarter wants to choose. Add `--sheet <name>` to the command, and a list to the page when there is more than one sheet.

**Done when:** both ways choose a sheet of `test/fixtures/excel.xlsx`, and a name that does not exist is answered with the names that do.
