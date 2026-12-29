# Changelog

## 0.1.0, unreleased

First version: verdict with range, wins found by leads worked, win rate by score, leak check, points table, results over time and by group, calibration, share card, Markdown and JSON export, command line, and HubSpot history pull (not yet tried on a real account).

Fixed before release, after an independent review:

- Scores such as "1,234" in tab, semicolon and European files are read correctly. If the format cannot be settled and matters, there is no verdict.
- Day-first dates (31/01/2026) are recognised everywhere, including in the after-the-sale check.
- A column of won and lost words is chosen over a date that is sometimes blank. Two possible outcome columns that disagree give a question, not a verdict. "Churned" no longer counts as lost.
- When many leads are too new to judge, the report leaves them out and says so.
- `pull hubspot` needs `--lost`. Contacts that are neither won nor lost are marked open. Early losses are treated like early wins. Merged contacts, contacts HubSpot did not send, and lost history are counted.
- A score near 0 is called suspicious instead of backwards.
- "Keep it" is only said about a score that clearly beats a coin.
- One blank date no longer turns the test on newer leads into a random split.
- Leaking columns are found in files as small as 30 wins and 30 losses.
- Group comparisons raise fewer false alarms for strong scores, and no longer call an untested gap luck.
- A quote mark that is never closed stops the file with its line number. Exact copies of a row are counted once.
- Ranges no longer read "99 to 99".
- The page can no longer load images from its own host.

Fixed before release, after a second review:

- An unrelated yes or no column, such as "Do Not Call", is never taken for the outcome. Salesforce's "Closed - Converted" and "Closed - Not Converted" are understood.
- Open leads marked with a plain "no" are left out when a "Closed" or stage column shows them. Without one, the report warns.
- An expected or mistyped close date in the future no longer switches off the check for leads that are too new.
- "Create Date" and "Close Date" are chosen over "Last Activity Date" and "First Conversion Date". Every report names the columns and dates it used.
- Two possible score columns that disagree give a question, not a verdict. All possible outcome columns are compared, not only the second.
- Every group with enough results is compared, not only the 12 largest. Groups left out are counted. Two groups are compared once, not twice.
- A stray quote mark that closes again hundreds of rows later stops the file with its line number.
- Words, grades and 1 to 10 scores are no longer compared with win rates as if they were percentages.
- `pull hubspot` ignores a win undone within a day, and stops at a property that no contact has a value for.
- "NA" can be a region. A narrow space can mark thousands.
- Results over time are in the terminal and the Markdown report too.
- The page works without a connection once it has loaded. A question about columns now comes before the columns.

Fixed before release, after a fourth review:

- "Target Account", "Subscribed to Newsletter" and "Payment Status" are no longer taken for the outcome. "Booked", "Signed" and similar names are asked about.
- "Closed Lost - No budget" and "7 - Closed Won" are understood. Unknown endings such as "Ghosted" lead to a question when they change the answer.
- Lost leads can be marked in another column (`--lost-column`). HubSpot exports with customers in the lifecycle stage and losses in the lead status are read without help.
- A rank that looks backwards says that 1 may be the best.
- The lead's own created date is chosen over the account's.
- The points table is never built from another score. A column that repeats the outcome is no longer listed as a likely leak.

Fixed before release, after a third review:

- A "Lead Status" that only says who was qualified no longer decides which leads are open. Lost leads were being dropped, which made weak scores look strong.
- "Won/Lost Date", "Submission Date", "Date Opened" and other common date names are recognised. "Est. Close Date" and "Payment Received Date" are not mistaken for them. If only one of the two dates is found, the report says so.
- Yes or no columns called "Sold", "Win", "Signed" and similar are taken for the outcome.
- A column called "Lead Score" is used without a question. Another score that would give a different answer is named in a note.
- A score that is blank for the oldest leads is still found.
- HubSpot changes with the same timestamp keep their order.
