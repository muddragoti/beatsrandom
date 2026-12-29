import type { Report } from "./types.js";
import { listed } from "./share.js";
import { picks } from "./verdict.js";

const count = (n: number) => n.toLocaleString("en-US");
/** Beyond this many times the leads at hand, waiting for more is no plan. */
const TOO_LONG = 10;

/** One thing to do with the answer. Empty when the verdict already asks for something. */
export function nextStep(r: Report): string {
  const { result: x, verdict: v } = r;
  if (!x) return "";
  const c = r.challenger,
    table =
      c && c.verdict === "challenger-wins" && c.challenger.low > 0.5
        ? ` The points table further down did better on ${c.split === "time" ? "the newest leads" : "leads it never saw"}, ${picks(c.challenger.auc)} against ${picks(c.score.auc)}. It uses ${listed(c.rules.map((x) => `"${x.column}"`))}. If ${c.rules.length > 1 ? "all of these are" : "this is"} known the day a lead arrives, try it beside your score on new leads.`
        : "";
  if (r.cutAt !== null && ["barely", "no-better", "cannot-tell", "backwards"].includes(v.kind))
    return `Check again with every lead, including those that score below ${r.cutAt}. Change nothing until then.`;
  if (r.top)
    return `Call the ${count(r.top.leads)} best-scored leads first and treat the rest as equal. If reps also worked those harder than the rest, that alone may be why.${table}`;
  switch (v.kind) {
    case "strong":
    case "useful":
      return `Call the best-scored leads first${r.exceptions.length ? `, but not by this score for ${listed(r.exceptions.slice(0, 3))}` : ""}.${table || " Call a few low scores each week too, or the next check has nothing to compare with."}`;
    case "barely":
      return `Do not reorder a call list for this.${table || " Look for information the score does not use yet."}`;
    case "no-better":
      return `Stop sorting the call list by this score. Call the newest leads first instead. That is common practice, not something this file shows.${table}`;
    case "cannot-tell": {
      const gap = Math.abs(x.auc - 0.5),
        times = ((x.high - x.low) / 2 / gap) ** 2,
        more = Math.ceil(((times - 1) * r.leads) / 50) * 50;
      return times < TOO_LONG && gap > 0
        ? `Keep the call list as it is and check again with about ${count(more)} more finished leads. That settles it if the score goes on as it does now.`
        : "Treat it as a coin for now. If there is an edge, it is too small to show without many times more leads.";
    }
    case "backwards":
      return `Do not call by this score until someone has found out why.${table}`;
    case "too-good":
    case "too-bad":
      return "Get the score as it stood on the day each lead arrived, and check that. For HubSpot, this tool can rebuild it.";
    case "fit-not-buyers":
      return v.title.startsWith("It only knows")
        ? `Find out when those scores were set. Until then, do not choose by this score whom to call first.${table}`
        : `Use it to drop bad fits. Do not use it to choose whom to call first among the rest.${table}`;
    case "groups-not-leads":
      return `Do not use it to order the leads of one group. Somebody who calls all groups can start with those that win most, and needs no score for that.${table}`;
    case "calls-or-score":
      return `Add the number of calls each lead got in its first week, and check again. Without that figure, have reps work some leads in random order for a few weeks, all to the same plan, then check those.${table}`;
    case "called-not-buyers":
      return `Have reps work some leads in random order for a few weeks, all to the same plan, then check those.${table}`;
    default:
      return "";
  }
}
