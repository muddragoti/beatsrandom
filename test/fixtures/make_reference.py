"""Independent reference values for the statistics. Needs numpy, scipy and scikit-learn.

DeLong is computed here from its O(m*n) definition, not the fast rank method the package uses, so a
shared mistake would have to be made twice in different code.
    python test/fixtures/make_reference.py > test/fixtures/reference.json
"""
import json, sys
import numpy as np, scipy, sklearn
from scipy.stats import norm
from sklearn.metrics import roc_auc_score

def parts(s, y):
    p, q = s[y == 1], s[y == 0]
    k = (p[:, None] > q[None, :]) + 0.5 * (p[:, None] == q[None, :])
    return k.mean(), k.mean(axis=1), k.mean(axis=0)

def delong(s, y):
    a, v10, v01 = parts(s, y)
    return a, np.sqrt(v10.var(ddof=1) / len(v10) + v01.var(ddof=1) / len(v01))

def paired(a, b, y):
    x, z = parts(a, y), parts(b, y)
    m, n = len(x[1]), len(x[2])
    c10, c01 = np.cov(x[1], z[1]), np.cov(x[2], z[2])
    v = (c10[0, 0] + c10[1, 1] - 2 * c10[0, 1]) / m + (c01[0, 0] + c01[1, 1] - 2 * c01[0, 1]) / n
    d = z[0] - x[0]
    return d, np.sqrt(v), 2 * norm.sf(abs(d) / np.sqrt(v))

def on_logit(s, y):
    """AUC and standard error on the logit scale. A flawless ranking gets half a wrong pair and the Hanley-McNeil (1982) error."""
    a, se = delong(s, y)
    if a in (0, 1):
        m, n = int((y == 1).sum()), int((y == 0).sum())
        t = 1 - .5 / (m * n)
        q1, q2 = t / (2 - t), 2 * t * t / (1 + t)
        se = np.sqrt((t * (1 - t) + (m - 1) * (q1 - t * t) + (n - 1) * (q2 - t * t)) / (m * n))
        a = t if a == 1 else 1 - t
    return np.log(a / (1 - a)), se / (a * (1 - a))

def independent(one, two):
    (x, sx), (z, sz) = on_logit(*one), on_logit(*two)
    return 2 * norm.sf(abs(x - z) / np.hypot(sx, sz))

def separate(cases):
    """Two different sets of leads: each case against the next, and a flawless small one against the first."""
    sets = [(np.array(c["score"]), np.array(c["won"])) for c in cases]
    flawless = (np.arange(30.), (np.arange(30) >= 18).astype(int))
    return dict(neighbours=[independent(sets[i], sets[i + 1]) for i in range(len(sets) - 1)], flawless=independent(flawless, sets[0]))

def by_pairs(s, y, stratum, cluster):
    """AUC over the pairs that share a stratum, and its error when the leads of a cluster end alike. Every pair is looked at."""
    k, own = [], np.zeros(len(s))
    pairs = [(i, j) for i in np.flatnonzero(y == 1) for j in np.flatnonzero(y == 0) if stratum[i] == stratum[j]]
    k = np.array([1. if s[i] > s[j] else .5 if s[i] == s[j] else 0. for i, j in pairs])
    a = k.mean()
    for (i, j), v in zip(pairs, k):
        own[i] += (v - a) / len(pairs)
        own[j] += (v - a) / len(pairs)
    sums = np.array([own[cluster == c].sum() for c in np.unique(cluster)])
    return a, np.sqrt((sums ** 2).sum() * len(sums) / (len(sums) - 1))

def paired_by_company(a, b, y, cluster):
    """The difference between two scores on the same leads, and its error when colleagues end alike. Every pair is looked at."""
    pairs = [(i, j) for i in np.flatnonzero(y == 1) for j in np.flatnonzero(y == 0)]
    win = lambda s, i, j: 1. if s[i] > s[j] else .5 if s[i] == s[j] else 0.
    k = np.array([win(b, i, j) - win(a, i, j) for i, j in pairs])
    d, own = k.mean(), np.zeros(len(a))
    for (i, j), v in zip(pairs, k):
        own[i] += (v - d) / len(pairs)
        own[j] += (v - d) / len(pairs)
    sums = np.array([own[cluster == c].sum() for c in np.unique(cluster)])
    return d, np.sqrt((sums ** 2).sum() * len(sums) / (len(sums) - 1))

def grouped(cases):
    """The first cases again, in made-up companies and months."""
    out = []
    for i, c in enumerate(cases[:4]):
        s, y, n = np.array(c["score"]), np.array(c["won"]), len(c["won"])
        company, month = np.arange(n) % (31 + 6 * i), (np.arange(n) * 7 // 3) % 5
        one, alone = np.zeros(n), np.arange(n)
        out.append(dict(company=company.tolist(), month=month.tolist(), by_company=by_pairs(s, y, one, company),
            by_month=by_pairs(s, y, month, alone), by_both=by_pairs(s, y, month, company),
            paired=paired_by_company(s, np.array(c["other"]), y, company)))
    return out

rng = np.random.default_rng(7)
cases = []
for name, n, rate, gap, step in [("smooth", 200, .3, .8, None), ("heavy ties", 300, .2, .6, 1.0), ("few wins", 400, .08, 1.0, .5), ("useless", 250, .4, 0, .25), ("backwards", 180, .35, -.9, None), ("strong", 220, .3, 2.6, None)]:
    y = (rng.random(n) < rate).astype(int)
    s = rng.normal(size=n) + gap * y
    t = 0.6 * s + rng.normal(size=n) * .9 + .3 * y
    if step: s = np.round(s / step) * step
    s, t = np.round(s, 6), np.round(t, 6)
    a, se = delong(s, y)
    z = norm.ppf(.975)
    lo, hi = (1 / (1 + np.exp(-(np.log(a / (1 - a)) + k * z * se / (a * (1 - a))))) for k in (-1, 1))
    d, dse, p = paired(s, t, y)
    cases.append(dict(name=name, score=s.tolist(), other=t.tolist(), won=y.tolist(), auc_sklearn=roc_auc_score(y, s), se=se, low=lo, high=hi, difference=d, difference_se=dse, p=p))
wil = []
for w, n in [(0, 10), (3, 10), (45, 120), (120, 120), (17, 1000)]:
    ci = scipy.stats.binomtest(w, n).proportion_ci(method="wilson")
    wil.append([w, n, ci.low, ci.high])
json.dump(dict(versions=dict(numpy=np.__version__, scipy=scipy.__version__, sklearn=sklearn.__version__), cases=cases,
    normal=[[z, 2 * norm.sf(z)] for z in (0, .1, .5, 1, 1.96, 2.49, 2.51, 3, 5, 8)], wilson=wil, independent=separate(cases), grouped=grouped(cases)), sys.stdout)
