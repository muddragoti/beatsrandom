# Security

Please report problems privately, through "Report a vulnerability" on the repository's Security tab. Do not open a public issue, and do not attach real leads.

## What we promise

- The web app sends nothing. No code in it does, and its content security policy makes the browser refuse fetches, beacons, forms, images from any server, and scripts from other sites. A policy cannot stop a page from opening another address.
- The HubSpot command only reads. It takes the token from `HUBSPOT_TOKEN`, sends it only over https (or to your own machine), does not follow redirects, and removes it from error messages.
- The share card holds totals only.

The full report and the JSON export do include column and group names. Files written by `pull hubspot` hold contact IDs, so treat them as customer data. Cells that a spreadsheet could run as a formula are neutralised.

Only the latest version gets fixes.
