# Consistent filter for apartments without dates

**Problem:** the same ad was accepted in one group and rejected in others.

**Root cause:** the filter prompt required a long-term stay in spring 2027 but did not say what to do when an ad gives no date or lease length, so the model guessed.

**Fix:** reject on dates only when the ad states incompatible ones. Also clarified: "2 chambres" with one price is a full apartment, per-room prices and 3+ bedrooms are rejected, Boston and Cambridge are rejected.

**Result** (3 real full-apartment ads, alone and mixed with 38 other real posts, 3 rounds, same model):

| | Real ads accepted | Unsuitable housing accepted |
|---|---|---|
| Before | 3 of 18 | 0 |
| After | 17 of 18 | 1 (a January to February studio, in 1 of 3 rounds) |

**Known limit:** small test set, and the model still varies slightly between runs.
