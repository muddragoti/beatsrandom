# Read Excel files

Today an `.xlsx` file gets a polite refusal (`src/core/csv.ts`). Read the first sheet instead, without adding a dependency to the core.

**Done when:** the same data gives the same report as CSV and as XLSX, and the web app stays small for people who only use CSV.
