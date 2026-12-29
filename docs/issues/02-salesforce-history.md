# Rebuild past scores from Salesforce

Add `beatsrandom pull salesforce`, reading `LeadHistory`. Field history must be switched on for the score field, and is kept for a limited time.

**Files:** a new `src/cli/salesforce.ts`, modelled on `hubspot.ts`. **Done when:** it passes the same kinds of tests, and leaves out leads whose history starts too late.
