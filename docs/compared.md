# How Beats Random compares

- **scikit-learn or a notebook** has all the statistics and more. Use it if you have an analyst. This is for the sales or operations lead who does not.
- **[lead-scoring-lab](https://github.com/kunal-martech/lead-scoring-lab)** scores leads with its own model, then backtests that model. Beats Random checks the score you already have.
- **Tools that build a score also grade it.** [Dynamics 365](https://learn.microsoft.com/en-us/dynamics365/sales/scoring-model-accuracy) shows the same measure used here, AUC, for its own model, checked on its most recent 20% of leads. Salesforce Einstein reports conversion rate by score. ¹ [MadKudu, now HG Insights](https://help.hginsights.com/docs/recall-and-precision-how-is-the-performance-of-a-prediction-model-measured) reports how many conversions its top groups caught. If you only use one of them, start there. Beats Random is for any score, from any tool or a hand-made points table, and puts them on one scale. It adds a likely range and a check for columns that knew the answer. The two linked pages mention neither, though we did not try the products.
- **HubSpot's [score performance page](https://knowledge.hubspot.com/scoring/lead-score-history-and-performance)** shows how scores are spread and how their average moves. The help page describes nothing that compares scores with who was won.
- **An AI assistant** such as ChatGPT or Claude can work out an AUC from a CSV. The arithmetic is the easy part. What changes the answer is which leads count as lost, whether colleagues count as separate results, and whether the score was cleared or followed the calls. Here those rules are written down, tested, and the same every time. We have not measured how often an assistant gets them right.
- **A pivot table** of win rate by score band answers half the question in five minutes, and is worth doing. It does not say whether the gap is luck, whether open leads were counted as lost, or whether bad fits do all the work.

¹ From search results of Salesforce's training site. We could not open the page.

People often say that sales teams distrust lead scores. We looked for a rigorous study of how often scores fail and did not find one, so no such figure appears here.
