# HubSpot: putting back the score of day one

Export your contacts today and each has the score it has today. Many scores go on rising while a deal moves along, so today's score already knows who bought. What you want to test is the score a rep saw when choosing whom to call. HubSpot keeps past values, and there are two ways to use them.

Neither way has been tried on a real HubSpot account yet. The first is tested against a local stand-in server that pages, throttles and fails on purpose. The second follows [HubSpot's help page](https://knowledge.hubspot.com/properties/export-property-history), read on 30 December 2026, which describes the file but does not show its header row.

## With two files, in the browser or the terminal

1. Export your contacts as a CSV with Record ID, Create Date, Became a Customer Date, Lifecycle Stage, Lead Status and your score. Without the customer date, deals won on the first day cannot be taken out, and the report warns you.
2. In HubSpot, open Settings, then Properties. Hover over your score, choose More, then **Export property history**. It needs the permissions to export and to edit all contacts, and the file arrives by email.
3. Check the contacts file on the page. Under "Is this the score from the day each lead arrived?", open "On HubSpot?" and choose the history file. Or run:

```sh
node dist/cli/main.js contacts.csv --history score-history.csv --days 1
```

Each lead gets the score it had one day after it was created. Leads won or lost by then, or without a created date, are left out and counted. HubSpot has no standard date for a lost lead, so one lost on the first day stays in unless your list has such a column.

HubSpot says the file has one row for each record, with values from newest to oldest and the time of each change in UTC. It does not name the columns. So they are told apart by what they hold: numbers are scores, dates are times. One row for each change is read as well. The file is refused if fewer than half of the scored leads are in it, or if fewer than 80% of its newest scores match your contacts file, because then it is probably the history of another score. (`src/core/history.ts`)

## With a read-only key, in the terminal

```sh
export HUBSPOT_TOKEN=...            # a service key with the scope crm.objects.contacts.read
node dist/cli/main.js pull hubspot --score-property <your_score_property> --days 1 \
  --lost-property hs_lead_status --lost unqualified,bad_timing --out leads.csv
node dist/cli/main.js leads.csv
```

The internal name of your score is in HubSpot under Settings, Properties. A service key is made under Settings, Integrations. It replaces the older private app token, which also works. The command only reads. The token comes from the environment and is kept out of messages.

You say which values mean lost. Name every status your team uses for a lead that is lost, above all the ones for good prospects who said no. If "unqualified" is the only one, the report can only say whether the score spots bad fits. Every contact that is neither won nor lost is marked open and stays out of the result.

A win counts if it lasted at least a day, even if the customer left later. One undone sooner is treated as a slip. A loss counts only if it still stands, because a lead that was reopened is not lost. If no contact has a value for a property you named, the command stops and asks you to check the spelling.

HubSpot keeps [up to 45 past values per contact property](https://knowledge.hubspot.com/properties/export-property-history). Where the old score or stage may be gone, the contact is left out and counted instead of guessed. Contacts made by a merge are left out too, because [a merge joins both histories](https://knowledge.hubspot.com/records/merge-records). An extra column you ask for with `--include` is dropped when its past value is gone for more than 5% of contacts.
