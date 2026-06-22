# RavenDB — Product Search Demo

A self-contained demo that showcases **three distinct search strategies** — full-text, fuzzy, and vector — running against a RavenDB furniture product catalog, with business-relevance ranking built entirely inside a RavenDB index.

---

## Purpose

This demo is designed to illustrate how RavenDB handles different real-world search requirements in a single application, without any external search service. The data is RavenDB's own **Northwind sample database** with product names and categories adapted to a furniture catalog — but the indexes, ranking formula, and all three search modes are domain-agnostic. Replace the data with any product catalog, HR records, or inventory and everything works without touching the index or query code.

It shows:

- How **full-text search** (`search()`) gives precise, token-based matching with wildcard control
- How **fuzzy search** (`fuzzy()`) tolerates typos and misspellings using Levenshtein distance
- How **vector search** (`vector.search()`) understands meaning, not just words, using built-in embeddings
- How a **relevance score** computed inside the index can blend business signals (promotions, sales, stock) with search results
- How `NameVariants` — a hyphen-stripped field — makes all three modes robust to brand-name formatting variants like `furni-pro`, `furni pro`, and `furnipro`
- How **preemptive (typeahead) search** can run as a parallel lightweight query to surface product name suggestions before the user finishes typing

---

## Search Modes

### Full-text Search (`search()`)

Uses RavenDB's **Corax** engine. The standard analyzer tokenizes both the document and the query on whitespace and punctuation, then matches tokens.

**What it's good for:** exact or wildcard matches on known words; structured catalog searches where users know product names.

**Wildcard options:**

| Picker | Query sent | Matches |
|--------|-----------|---------|
| `*term*` | `search(Name, "*sofa*")` | any token containing "sofa" |
| `term*` | `search(Name, "sofa*")` | tokens starting with "sofa" |
| `*term` | `search(Name, "*sofa")` | tokens ending with "sofa" |
| `term` | `search(Name, "sofa")` | exact token match |

**RQL example:**
```sql
from index 'Products/ByRelevanceScore'
where search(Name, "*sofa*") or search(NameVariants, "*sofa*")
order by IsOnPromotion desc, SoldLast6Months as long desc,
         ViewCount as long desc, UnitsInStock as long desc,
         CreatedAt as alphaNumeric desc
select Name, CategoryName, Description, PricePerUnit, UnitsInStock,
       CreatedAt, IsOnPromotion, ViewCount, SoldLast6Months, RelevanceScore
limit 10 offset 0
```

---

### Preemptive Search (Typeahead Suggestions)

Available in **Full-text Search mode only**. A toggle in the options bar enables or disables it.

When enabled, a **second lightweight query fires in parallel** with the main search — on a much shorter debounce (50ms vs 350ms for the main query). It sends a right-wildcard prefix query to the same Corax index, requesting only the `Name` field:

```sql
from index 'Products/ByRelevanceScore'
where search(Name, "sofa*") or search(NameVariants, "sofa*")
select Name
limit 8
```

Results appear in a **dropdown below the search bar** as the user types. Clicking a suggestion fills the input and immediately fires the full search (skipping the debounce).

**Why a separate parallel request instead of reusing the main results?**

The main query runs the full `ORDER BY`, `SELECT` with all fields, and pagination — it is heavier. The suggestion query drops all of that: no `order by`, one field, no pagination. It is ~10× cheaper and returns fast enough to feel instant. The two requests are independent and non-blocking.

**Keyboard navigation:**

| Key | Action |
|-----|--------|
| `↓` / `↑` | Move through suggestions |
| `Enter` | Select focused suggestion |
| `Escape` | Dismiss dropdown |

**Toggle:** The **Suggestions** pill toggle in the wildcard options bar turns the feature on (purple track) or off (grey track). Disabled when in Fuzzy or Vector mode — suggestions are only meaningful for token-based full-text search.

---

### Fuzzy Search (`fuzzy()`)

Uses a dedicated **Lucene** index (`Products/ByRelevanceScore-Lucene`). Lucene is required because Corax does not support `fuzzy()`.

Applies **Levenshtein distance** between the query term and each indexed token. A `factor` between 0.0 and 1.0 controls strictness:

```
similarity = 1 - (editDistance / maxLength)
```

A factor of `0.75` means at most 25% of the characters can differ.

**What it's good for:** tolerating user typos, misspellings, and phonetic variations — when users know roughly what they want but may not spell it correctly.

**Fuzziness slider:** drag toward 0.1 for loose matching (more results, less precise), toward 0.9 for strict matching (fewer results, closer to exact).

**`+ Wildcards` toggle:** when enabled, adds `search(Name, *term*)` and `search(NameVariants, *term*)` clauses alongside the fuzzy clauses, catching substring matches that fall outside the edit-distance threshold.

**RQL example (without wildcards):**
```sql
from index 'Products/ByRelevanceScore-Lucene'
where fuzzy(Name = "sofe", 0.75)
   or fuzzy(NameVariants = "sofe", 0.75)
   or search(Name, "sofe")
   or search(NameVariants, "sofe")
order by IsOnPromotion desc, SoldLast6Months as long desc,
         ViewCount as long desc, UnitsInStock as long desc,
         CreatedAt as alphaNumeric desc
select Name, CategoryName, Description, PricePerUnit, UnitsInStock,
       CreatedAt, IsOnPromotion, ViewCount, SoldLast6Months, RelevanceScore
limit 10 offset 0
```

> **Why `fuzzy()` fails on hyphenated terms without `NameVariants`:**
> `fuzzy(Name = "furni-pro", 0.75)` treats `"furni-pro"` as a single 9-character token and compares it against the indexed tokens `"furni"` (5 chars) and `"pro"` (3 chars). The similarity scores are ~0.56 and ~0.33 — both below 0.75. The `search(Name, ...)` fallback in the same query pre-tokenizes the query, giving the correct result.

---

### Vector Search (`vector.search()`)

Uses RavenDB's **Corax** engine with `embedding.text_i8` — a built-in text embedding that runs through a configured AI connection string. Requires **RavenDB 7.0+**.

Instead of matching tokens, it converts the query into a vector and finds documents whose `NameVector` embedding is geometrically close in the embedding space.

**What it's good for:** natural-language descriptions, intent-based queries, semantic synonyms, and searches where the user doesn't know the exact product name.

**ANN vs Exact toggle:**

| Mode | RQL | Behaviour |
|------|-----|-----------|
| **ANN** (Approximate Nearest Neighbour) | `vector.search(NameVector, $term, 0.75, 20)` | HNSW graph traversal — fast, threshold 0.75, 20 candidates |
| **Exact** | `vector.search(NameVector, $term)` | Linear scan across all vectors — slower, no threshold |

**RQL example (ANN):**
```sql
from index 'Products/ByRelevanceScore'
where vector.search(NameVector, "comfortable seating for a living room", 0.75, 20)
order by IsOnPromotion desc, SoldLast6Months as long desc,
         ViewCount as long desc, UnitsInStock as long desc,
         CreatedAt as alphaNumeric desc
select Name, CategoryName, Description, PricePerUnit, UnitsInStock,
       CreatedAt, IsOnPromotion, ViewCount, SoldLast6Months, RelevanceScore
limit 10 offset 0
```

---

## Relevance Ranking

All three modes return results ordered by the same business-relevance signals, computed inside the index at index time:

```javascript
var createdAt    = new Date(p.CreatedAt || '2020-01-01');
var ageInDays    = (Date.now() - createdAt) / 86400000;
var newnessScore = Math.max(0, 730 - ageInDays);   // decays to 0 after 2 years

RelevanceScore = (IsOnPromotion    ? 500 : 0)
               + ViewCount         * 0.10
               + UnitsInStock      * 2.0
               + SoldLast6Months   * 3.0
               + newnessScore      * 1.5
```

| Signal | Weight | Rationale |
|--------|--------|-----------|
| `IsOnPromotion` | +500 flat | Hard boost — promoted items always surface first |
| `SoldLast6Months` | ×3.0 | Strongest continuous signal — proven demand |
| `UnitsInStock` | ×2.0 | Availability — no point surfacing out-of-stock items |
| `newnessScore` | ×1.5 | Decays linearly from 730 to 0 over 2 years — rewards recent arrivals |
| `ViewCount` | ×0.10 | Weak signal — counts curiosity, not purchases |

Sort order: `IsOnPromotion desc → SoldLast6Months desc → ViewCount desc → UnitsInStock desc → CreatedAt desc`

This ranking is computed once at index time, not at query time, so it adds zero latency to any search — full-text, fuzzy, or vector.

---

## The Two Indexes

The demo uses two separate RavenDB indexes. They share the same map logic and scoring formula but differ in search engine and one key field.

### Why two indexes?

**Corax** is RavenDB's default search engine (7.0+). It supports `search()` and `vector.search()` but **does not support `fuzzy()`**. Fuzzy search requires **Lucene**, which is the older engine. Since an index is tied to a single search engine at creation time, there is no way to have all three capabilities in one index — so a dedicated Lucene index runs alongside the Corax one.

| | `Products/ByRelevanceScore` | `Products/ByRelevanceScore-Lucene` |
|---|---|---|
| **Engine** | Corax | Lucene |
| **Used for** | Full-text search, Vector search | Fuzzy search |
| **`NameVector`** | ✅ `createVector(p.Name)` | ❌ omitted (not needed) |
| **`fuzzy()` support** | ❌ | ✅ |
| **`vector.search()` support** | ✅ | ❌ |

---

### `Products/ByRelevanceScore` (Corax)

```javascript
map('Products', function(p) {
    if (p.Name == "" || p.IsFurniture === false)
        return;

    var cat = load(p.Category, 'Categories');
    var createdAt    = new Date(p.CreatedAt || '2020-01-01');
    var ageInDays    = (Date.now() - createdAt) / 86400000;
    var newnessScore = Math.max(0, 730 - ageInDays);

    var score =
        (p.IsOnPromotion   ? 500 : 0) +
        (p.ViewCount        * 0.10)   +
        (p.UnitsInStock     * 2.0)    +
        (p.SoldLast6Months  * 3.0)    +
        (newnessScore       * 1.5);

    return {
        Name:            p.Name,
        NameVariants:    p.Name.replace(/-/g, ''),
        NameVector:      createVector(p.Name),
        CategoryName:    cat != null ? cat.Name : '',
        Description:     p.Description || '',
        PricePerUnit:    p.PricePerUnit,
        UnitsInStock:    p.UnitsInStock,
        CreatedAt:       p.CreatedAt,
        IsOnPromotion:   p.IsOnPromotion,
        ViewCount:       p.ViewCount,
        SoldLast6Months: p.SoldLast6Months,
        RelevanceScore:  score
    };
});
```

**Fields tab configuration:**

| Field | Store | Full-Text Search | Indexing | Notes |
|-------|-------|-----------------|----------|-------|
| `NameVariants` | Inherit (No) | Yes | Search | Raven Standard Analyzer — enables `search(NameVariants, ...)` |
| `NameVector` | No | — | — | Source: Text · Destination: Int8 — built-in `embedding.text_i8` |
| `RelevanceScore` | **Yes** | No | Inherit (Default) | Must be stored to return via `SELECT` projection |
| `CategoryName` | **Yes** | No | Inherit (Default) | Stored for `SELECT` — not used in search predicates |

> `Name` does not need an explicit entry in the Fields tab — Corax indexes it automatically from the map output.

---

### `Products/ByRelevanceScore-Lucene` (Lucene)

Same map logic as the Corax index, with `NameVector` removed (embeddings are only needed for vector search, which only runs on Corax):

```javascript
map('Products', function(p) {
    if (p.Name == "" || p.IsFurniture === false)
        return;

    var cat = load(p.Category, 'Categories');
    var createdAt    = new Date(p.CreatedAt || '2020-01-01');
    var ageInDays    = (Date.now() - createdAt) / 86400000;
    var newnessScore = Math.max(0, 730 - ageInDays);

    var score =
        (p.IsOnPromotion   ? 500 : 0) +
        (p.ViewCount        * 0.10)   +
        (p.UnitsInStock     * 2.0)    +
        (p.SoldLast6Months  * 3.0)    +
        (newnessScore       * 1.5);

    return {
        Name:            p.Name,
        NameVariants:    p.Name.replace(/-/g, ''),
        CategoryName:    cat != null ? cat.Name : '',
        Description:     p.Description || '',
        PricePerUnit:    p.PricePerUnit,
        UnitsInStock:    p.UnitsInStock,
        CreatedAt:       p.CreatedAt,
        IsOnPromotion:   p.IsOnPromotion,
        ViewCount:       p.ViewCount,
        SoldLast6Months: p.SoldLast6Months,
        RelevanceScore:  score
    };
});
```

**Fields tab configuration:**

| Field | Store | Full-Text Search | Indexing | Notes |
|-------|-------|-----------------|----------|-------|
| `NameVariants` | Inherit (No) | Yes | Search | Raven Standard Analyzer — enables `fuzzy(NameVariants, ...)` and `search(NameVariants, ...)` |
| `Name` | **Yes** | Yes | Search | Raven Standard Analyzer — must be stored explicitly in Lucene for `SELECT` projections |
| `RelevanceScore` | **Yes** | No | Inherit (Default) | Must be stored to return via `SELECT` projection |
| `CategoryName` | **Yes** | Yes | Search | Raven Standard Analyzer — stored and searchable |

> Unlike Corax, Lucene requires fields used in `SELECT` projections to be **explicitly stored** in the Fields tab. Set `Store: Yes` on any field you want returned in results.

---

### The `NameVariants` field

Both indexes include `NameVariants: p.Name.replace(/-/g, '')`. This solves the brand-name separator problem.

The standard analyzer splits `"Furni-Pro"` on the hyphen into tokens `["furni", "pro"]`. The merged spelling `"furnipro"` doesn't exist in the `Name` token list — but after stripping hyphens, `"FurniPro"` produces token `"furnipro"` in `NameVariants`. Every query in every mode searches both fields:

| User types | Matches via |
|------------|-------------|
| `furni-pro` | `search(Name)` — tokenizes to `["furni", "pro"]` |
| `furni pro` | `search(Name)` — same tokens |
| `furnipro` | `search(NameVariants)` — matches the `"furnipro"` token |
| `furnipru` (typo) | `fuzzy(NameVariants = "furnipru", 0.75)` — similarity vs `"furnipro"` = 0.875 ✓ |

---

## Demo Walkthrough

### Setup check
Open the demo and confirm the **top-right status badge** shows "RavenDB Connected" with the document count. A green dot means the database is reachable and indexed. Clicking the badge opens RavenDB Studio.

---

### Full-text Search + Preemptive Suggestions

**Goal:** show precise token-based matching, wildcard control, and the parallel typeahead suggestion query.

1. Switch to **Full-text Search** (default on load) — the **Suggestions** toggle in the options bar is on by default
2. Start typing `sofa` slowly, one letter at a time — a dropdown appears after the 2nd character with up to 8 product name candidates
3. Use `↓` / `↑` to navigate the suggestions, `Enter` to select one — observe the input fills and the full search fires instantly (no debounce wait)
4. Click **Suggestions** toggle to turn it off (track goes grey) — type again and confirm the dropdown no longer appears; the main search still runs normally
5. Re-enable suggestions, change the wildcard picker to `term*` — note the RQL updates and suggestions still appear (they always use right-wildcard internally regardless of the picker)
6. Type `furni-pro` — observe the suggestion dropdown shows matching "Furni-Pro" products; note the RQL includes `or search(NameVariants, ...)` — both fields searched

**Key message:** suggestions and main results are two independent parallel queries with different debounce windows (50ms vs 350ms). The suggestion query is intentionally lightweight — no `order by`, only the `Name` field, limit 8 — so it returns fast enough to feel instant while the heavier ranked result set loads underneath.

---

### Fuzzy Search

**Goal:** show Levenshtein distance tolerance and explain when fuzzy is the right tool.

1. Switch to **Fuzzy Search**
2. Type `sofa` — should return results; observe the RQL with `fuzzy(Name = "sofa", 0.75)`
3. Type `sofe` (deliberate typo) — should still return sofas; edit distance = 1, similarity = 0.80 > 0.75
4. Type `soffa` (double-f typo) — edit distance = 1, should still match
5. Type `sfoa` (scrambled) — edit distance = 2 on a 4-char word, similarity = 0.50 — observe 0 results
6. Drag the **Fuzziness** slider left to 0.45 — `sfoa` now matches; drag right to 0.9 — only very close matches survive
7. Type `furni-pro` — observe **0 results** and read the RQL; explain why: `fuzzy()` treats `"furni-pro"` as one 9-char token, similarity vs `"furni"` ≈ 0.56, below threshold
8. The `search(Name, ...)` and `search(NameVariants, ...)` clauses in the same query rescue the result — confirm by checking results do appear
9. Enable **+ Wildcards** — observe the RQL gains `search(Name, "*furni-pro*")` and `search(NameVariants, "*furni-pro*")`; this catches substring matches that are beyond the fuzzy threshold

**Key message:** fuzzy is for character-level typos within a single token. It does not pre-tokenize the query. For hyphenated or multi-word brand names, the `search()` fallbacks in the combined query are what produce the result.

---

### Vector Search

**Goal:** show semantic understanding — finding products by meaning, not keywords.

1. Switch to **Vector Search**
2. Type `comfortable seating` — returns sofas and chairs even though neither word is in many product names
3. Type `place to sleep` — may return beds or loungers
4. Type `storage` — returns shelving, cabinets, wardrobes based on semantic proximity
5. Type `furnipro` — returns "Furni-Pro" products even though the token doesn't exist; the embedding model normalises the spelling
6. Switch between **ANN** and **Exact** — observe the RQL difference; ANN adds `, 0.75, 20` (threshold + candidates); Exact does a full linear scan
7. Try a long natural-language phrase: `"modern dining furniture for a small apartment"` — observe how results cluster around relevant categories

**Key message:** vector search doesn't match tokens — it matches meaning. It handles spelling variants, synonyms, and intent naturally. The trade-off is that it requires an AI connection string and RavenDB 7.0+, and it can surface unexpected results when the semantic space is ambiguous.

---

### Comparing modes side-by-side

Try the same query in all three modes to illustrate the differences:

| Query | Full-text | Fuzzy | Vector |
|-------|-----------|-------|--------|
| `sofa` | exact token match | same + typo tolerance | semantic — may return "couch", "seating" |
| `sofe` | 0 results | matches "sofa" | likely matches "sofa" via embedding |
| `comfortable` | 0 results (not a token in Names) | 0 results | returns results by meaning |
| `furnipro` | found via NameVariants | found via fuzzy + NameVariants | found via embedding |

---

## Prerequisites

- [Node.js](https://nodejs.org) (any LTS version)
- RavenDB running locally on `http://127.0.0.1:8724`
- A database named **`Furniture`** with the dump imported (see below)

---

## 1. Import the database dump

1. Open **RavenDB Studio** → `http://127.0.0.1:8724`
2. Create a new database named **`Furniture`**
3. Go to **Tasks → Import Data → From file**
4. Select `dump/Dump of furniture.ravendbdump`
5. Click **Import** — this loads the products, categories, and the `Products/ByRelevanceScore` index

---

## 2. Create the Lucene index

The fuzzy search mode requires a dedicated Lucene index. The database dump includes it, but if you need to recreate it:

1. Go to **Indexes → New Index**
2. Name: `Products/ByRelevanceScore-Lucene`
3. Search engine: **Lucene**
4. Paste the map function from the [Lucene index section](#productsbyrelevancescore-lucene-lucene) above
5. In the **Fields** tab, configure as shown in the fields table for that index
6. Save and wait for indexing to complete

---

## 3. Configure the AI Connection String

Vector search uses RavenDB's built-in embedding pipeline, which requires an AI connection string.

1. In **RavenDB Studio**, go to **Manage Server → Integrations → AI Hub**
2. Click **Add connection** and fill in:

| Field | Value |
|-------|-------|
| **Name** | `GenAI` |
| **Identifier** | `genai` |
| **Type** | `Chat` |
| **Provider** | OpenAI (or any compatible provider) |
| **Model** | `gpt-4o-mini` *(recommended — fast, cheap, sufficient for embeddings)* |
| **API Key** | your OpenAI API key |

3. Save and confirm the connection shows a green status

> **Why `genai`?** The `Products/ByRelevanceScore` index uses `createVector(p.Name)` which resolves through the named connection. The identifier must be exactly `genai` or the index will fail to build the vector field.

---

## 5. Run the demo

**Double-click `start-demo.bat`** — it will:
1. Check that Node.js is installed
2. Ping RavenDB to confirm it is reachable
3. Start the CORS proxy on `http://localhost:5500`
4. Open the demo in your default browser

Or manually:

```bash
node proxy.js
# then open http://localhost:5500
```

---

## Project files

| File | Purpose |
|------|---------|
| `search-demo.html` | Single-file demo UI (all CSS + JS inline) |
| `proxy.js` | Node.js CORS proxy — serves the HTML and forwards API calls to RavenDB |
| `start-demo.bat` | One-click launcher for Windows |
| `dump/Dump of furniture.ravendbdump` | RavenDB database dump with sample data and the Corax index |

---

## Notes

- **The database content is RavenDB's built-in Northwind sample database** (available in RavenDB Studio → Databases → New Database → Sample Data), with product names and categories adapted to a furniture catalog. The search infrastructure — indexes, ranking, and all three search modes — is not specific to furniture. Swap the data for any product catalog, HR records, or inventory and the demo works without changing a single line of index or query code. This is intentional: the goal is to show the reusability of RavenDB's search capabilities across any domain.
- Vector search requires **RavenDB 7.0+** with the Corax search engine
- Fuzzy search requires the dedicated **Lucene** index — Corax does not support `fuzzy()`
- The proxy strips `Origin` and `Referer` headers to bypass RavenDB's CSRF guard — intentional for local demo use only
- `RelevanceScore` is returned as a stored string from the index; the UI parses it with `parseFloat()` before display
- `IsOnPromotion` must sort without a type hint in Corax (`IsOnPromotion desc`, not `as long desc`)
