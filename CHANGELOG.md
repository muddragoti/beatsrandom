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
