# Product Search

## Overview

Product Search shows how **full-text, fuzzy and vector search can run against one database**. There is no external search service to deploy and keep in sync with your data: RavenDB indexes the product catalog and answers all three kinds of queries itself.

The app also **ranks results by business relevance computed inside the index**. Promotions, recent sales, stock levels, views and product age are combined when a document is indexed, so ranking adds no work at query time and behaves the same in every search mode. A **typeahead query** runs next to the main search to suggest product names while the user is still typing.

The data is RavenDB's **Northwind sample database**, with product names and categories changed to a furniture catalog. The indexes, the ranking formula and the queries don't depend on the domain, so you can load any product catalog or inventory and use them as they are.

## Features used

The following RavenDB features are used to build the application:

1. [Full-text search](https://docs.ravendb.net/client-api/session/querying/text-search/full-text-search) - `search()` with wildcards, used for the main search and the typeahead suggestions
1. [Fuzzy search](https://docs.ravendb.net/client-api/session/querying/text-search/fuzzy-search) - `fuzzy()` with an adjustable similarity factor, used to tolerate typos
1. [Vector search in static indexes](https://docs.ravendb.net/ai-integration/vector-search/vector-search-using-static-index) - `createVector()` in the index and `vector.search()` in queries, used to find products by meaning
1. [JavaScript indexes](https://docs.ravendb.net/indexes/javascript-indexes) - the map function that computes the relevance score
1. [Indexing related documents](https://docs.ravendb.net/indexes/indexing-related-documents) - `load()` brings the category name into the product index
1. [Storing data in index](https://docs.ravendb.net/indexes/storing-data-in-index) - stored fields returned through `select` projections
1. [Corax](https://docs.ravendb.net/indexes/search-engine/corax) and Lucene search engines - one index per engine, because `fuzzy()` needs Lucene

## Technologies

The following technologies were used to build this application:

1. [RavenDB 7.0+](https://ravendb.net)
1. [Node.js](https://nodejs.org) - a small proxy that serves the page and forwards requests to RavenDB
1. HTML, CSS and JavaScript - the whole UI is a single file with no build step

## Search modes

### Full-text search (`search()`)

Uses RavenDB's **Corax** engine. The standard analyzer tokenizes both the document and the query on whitespace and punctuation, then matches tokens.

Use it for exact or wildcard matches when users know the product name.

The wildcard picker controls how the term is sent:

| Picker | Query sent | Matches |
|--------|-----------|---------|
| `*term*` | `search(Name, "*sofa*")` | any token containing "sofa" |
| `term*` | `search(Name, "sofa*")` | tokens starting with "sofa" |
| `*term` | `search(Name, "*sofa")` | tokens ending with "sofa" |
| `term` | `search(Name, "sofa")` | exact token match |

Example query:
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

### Typeahead suggestions

Available in full-text mode only, and can be turned off with the **Suggestions** toggle in the options bar. The toggle is disabled in fuzzy and vector modes, because prefix suggestions only make sense for token-based search.

When it's on, a second, smaller query runs in parallel with the main search, with a shorter debounce (50 ms instead of 350 ms). It sends a prefix query to the same Corax index and asks only for the `Name` field:

```sql
from index 'Products/ByRelevanceScore'
where search(Name, "sofa*") or search(NameVariants, "sofa*")
select Name
limit 8
```

Suggestions show up in a dropdown below the search bar. Clicking one fills the input and runs the full search right away, without waiting for the debounce.

The suggestions use their own request instead of reusing the main results because the main query is heavier: it sorts, projects all fields and pages. The suggestion query skips all of that, so it comes back quickly. The two requests don't wait for each other.

Keyboard navigation:

| Key | Action |
|-----|--------|
| `↓` / `↑` | Move through suggestions |
| `Enter` | Select focused suggestion |
| `Escape` | Dismiss dropdown |

### Fuzzy search (`fuzzy()`)

Uses a separate **Lucene** index (`Products/ByRelevanceScore-Lucene`), because Corax does not support `fuzzy()`.

It applies Levenshtein distance between the query term and each indexed token. A `factor` between 0.0 and 1.0 controls how strict the match is:

```
similarity = 1 - (editDistance / maxLength)
```

A factor of `0.75` means at most 25% of the characters can differ.

Use it when users know roughly what they want but may misspell it.

The **Fuzziness** slider sets the factor: lower values (down to 0.1) match more loosely, higher values (up to 0.9) only match close spellings.

The **+ Wildcards** toggle adds `search(Name, "*term*")` and `search(NameVariants, "*term*")` clauses next to the fuzzy ones, to catch substring matches that are too far off for the fuzzy threshold.

Example query (without wildcards):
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

`fuzzy()` doesn't tokenize the query. `fuzzy(Name = "furni-pro", 0.75)` compares the whole 9-character string with the indexed tokens `"furni"` and `"pro"`, which scores about 0.56 and 0.33, both under 0.75. The `search(Name, ...)` clause in the same query does tokenize the input, and that's what finds the product.

### Vector search (`vector.search()`)

Runs on the Corax index with `embedding.text_i8`, a built-in text embedding that uses the configured AI connection string. Requires RavenDB 7.0+.

Instead of matching tokens, it turns the query into a vector and finds products whose `NameVector` is close to it.

Use it for natural-language queries, synonyms, and searches where the user doesn't know the product name.

The **ANN / Exact** toggle switches between two query forms:

| Mode | RQL | Behaviour |
|------|-----|-----------|
| **ANN** (approximate nearest neighbour) | `vector.search(NameVector, $term, 0.75, 20)` | HNSW graph search, fast; similarity threshold 0.75, 20 candidates |
| **Exact** | `vector.search(NameVector, $term)` | Compares against every vector, slower, no threshold |

Example query (ANN):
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

## Relevance ranking

All three modes order results by the same business signals, computed inside the index:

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

| Signal | Weight | Reason |
|--------|--------|--------|
| `IsOnPromotion` | +500 flat | Promoted items come first |
| `SoldLast6Months` | ×3.0 | Proven demand |
| `UnitsInStock` | ×2.0 | Prefer items that are in stock |
| `newnessScore` | ×1.5 | Drops linearly from 730 to 0 over 2 years, favouring new products |
| `ViewCount` | ×0.10 | Weak signal: views, not purchases |

Queries sort by `IsOnPromotion desc`, then by `SoldLast6Months`, `ViewCount`, `UnitsInStock` and `CreatedAt`, all descending.

The score is computed when a document is indexed, not when it's queried, so it doesn't slow down any of the search modes.

## Indexes

The demo uses two indexes with the same map logic and scoring formula. They differ in search engine and in one field.

Corax supports `search()` and `vector.search()` but not `fuzzy()`, which needs Lucene. Each index uses a single engine, so a separate Lucene index runs next to the Corax one.

| | `Products/ByRelevanceScore` | `Products/ByRelevanceScore-Lucene` |
|---|---|---|
| **Engine** | Corax | Lucene |
| **Used for** | Full-text search, vector search | Fuzzy search |
| **`NameVector`** | `createVector(p.Name)` | Not included |
| **`fuzzy()` support** | No | Yes |
| **`vector.search()` support** | Yes | No |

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

Fields tab configuration:

| Field | Store | Full-Text Search | Indexing | Notes |
|-------|-------|-----------------|----------|-------|
| `NameVariants` | Inherit (No) | Yes | Search | Raven Standard Analyzer, enables `search(NameVariants, ...)` |
| `NameVector` | No | - | - | Source: Text, Destination: Int8 (`embedding.text_i8`) |
| `RelevanceScore` | **Yes** | No | Inherit (Default) | Must be stored to be returned by a `select` projection |
| `CategoryName` | **Yes** | No | Inherit (Default) | Stored for `select`, not searched |

`Name` doesn't need an entry in the Fields tab. Corax indexes it from the map output.

### `Products/ByRelevanceScore-Lucene` (Lucene)

Same map as the Corax index, without `NameVector` (vector search only runs on the Corax index):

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

Fields tab configuration:

| Field | Store | Full-Text Search | Indexing | Notes |
|-------|-------|-----------------|----------|-------|
| `NameVariants` | Inherit (No) | Yes | Search | Raven Standard Analyzer, enables `fuzzy(NameVariants, ...)` and `search(NameVariants, ...)` |
| `Name` | **Yes** | Yes | Search | Raven Standard Analyzer, must be stored in Lucene for `select` projections |
| `RelevanceScore` | **Yes** | No | Inherit (Default) | Must be stored to be returned by a `select` projection |
| `CategoryName` | **Yes** | Yes | Search | Raven Standard Analyzer, stored and searchable |

Unlike Corax, Lucene needs every field returned by a `select` projection to be stored. Set **Store** to **Yes** for those fields.

### The `NameVariants` field

Both indexes include `NameVariants: p.Name.replace(/-/g, '')` to handle brand names written with or without a hyphen.

The standard analyzer splits `"Furni-Pro"` into `["furni", "pro"]`, so `"furnipro"` never matches `Name`. With the hyphen stripped, `NameVariants` holds the token `"furnipro"`. Every query searches both fields:

| User types | Matches via |
|------------|-------------|
| `furni-pro` | `search(Name)`, tokenized to `["furni", "pro"]` |
| `furni pro` | `search(Name)`, same tokens |
| `furnipro` | `search(NameVariants)` |
| `furnipru` (typo) | `fuzzy(NameVariants = "furnipru", 0.75)`, similarity 0.875 |

## Demo walkthrough

### Setup check

Open the demo and check that the status badge in the top right says "RavenDB Connected" with the document count. A green dot means the database is reachable and indexed. Clicking the badge opens RavenDB Studio.

### Full-text search and typeahead suggestions

This part shows token-based matching, wildcard control and the typeahead query.

1. Switch to **Full-text Search** (the default). The **Suggestions** toggle is on by default.
2. Type `sofa` slowly. After the 2nd character a dropdown shows up to 8 product names.
3. Use `↓` / `↑` to move through the suggestions and `Enter` to pick one. The input fills and the full search runs straight away.
4. Turn the **Suggestions** toggle off and type again. The dropdown no longer appears, but the main search still runs.
5. Turn suggestions back on and change the wildcard picker to `term*`. The RQL updates and suggestions still appear, because they always use a prefix query regardless of the picker.
6. Type `furni-pro`. The dropdown shows the "Furni-Pro" products, and the RQL includes `or search(NameVariants, ...)`, so both fields are searched.

Suggestions and main results are two independent queries with different debounce times (50 ms and 350 ms). The suggestion query has no `order by`, returns only `Name` and is limited to 8 results, so it comes back before the ranked results.

### Fuzzy search

This part shows typo tolerance and when fuzzy search is the right choice.

1. Switch to **Fuzzy Search**.
2. Type `sofa`. Results come back, and the RQL contains `fuzzy(Name = "sofa", 0.75)`.
3. Type `sofe` (a typo). Sofas still come back: edit distance = 1, similarity = 0.80 > 0.75.
4. Type `soffa` (double f). Edit distance = 1, so it still matches.
5. Type `sfoa` (scrambled). Edit distance = 2 on a 4-character word, similarity = 0.50, so there are 0 results.
6. Drag the **Fuzziness** slider left to 0.45 and `sfoa` matches. Drag it right to 0.9 and only very close matches are left.
7. Type `furni-pro` and look at the RQL. `fuzzy()` treats `"furni-pro"` as one 9-character token, and its similarity to `"furni"` is about 0.56, below the threshold.
8. The `search(Name, ...)` and `search(NameVariants, ...)` clauses in the same query still find the product, so results do appear.
9. Turn on **+ Wildcards**. The RQL gains `search(Name, "*furni-pro*")` and `search(NameVariants, "*furni-pro*")`, which catch substring matches beyond the fuzzy threshold.

Fuzzy search handles character-level typos within a single token. It doesn't tokenize the query, so for hyphenated or multi-word brand names the `search()` clauses in the same query are what find the result.

### Vector search

This part shows searching by meaning instead of keywords.

1. Switch to **Vector Search**.
2. Type `comfortable seating`. Sofas and chairs come back even though those words aren't in most product names.
3. Type `place to sleep`. Beds or loungers may come back.
4. Type `storage`. Shelving, cabinets and wardrobes come back based on meaning.
5. Type `furnipro`. "Furni-Pro" products come back even though that token doesn't exist, because the embedding treats both spellings as close.
6. Switch between **ANN** and **Exact** and compare the RQL. ANN adds `, 0.75, 20` (threshold and candidates), Exact compares against every vector.
7. Try a longer phrase, such as `"modern dining furniture for a small apartment"`, and see how the results group around related categories.

Vector search matches meaning, not tokens, so it handles spelling variants, synonyms and intent. It needs an AI connection string and RavenDB 7.0+, and it can return unexpected results when a query is ambiguous.

### Comparing modes

Try the same query in all three modes:

| Query | Full-text | Fuzzy | Vector |
|-------|-----------|-------|--------|
| `sofa` | exact token match | same, plus typo tolerance | by meaning, may return "couch" or "seating" |
| `sofe` | 0 results | matches "sofa" | likely matches "sofa" through the embedding |
| `comfortable` | 0 results (not a token in names) | 0 results | returns results by meaning |
| `furnipro` | found through `NameVariants` | found through fuzzy and `NameVariants` | found through the embedding |

## Run locally

If you want to run the application locally, please follow the steps:

1. Check out the GIT repository
1. Install prerequisites:
   1. [Node.js](https://nodejs.org) (any LTS version)
   1. [RavenDB 7.0+](https://ravendb.net/download) running on `http://127.0.0.1:8724`
1. [Import the database dump](#import-the-database-dump) into a database named **`Furniture`**
1. [Configure the AI connection string](#configure-the-ai-connection-string)
1. [Start the demo](#start-the-demo) and open http://localhost:5500

### Import the database dump

1. Open **RavenDB Studio** at `http://127.0.0.1:8724`
2. Create a new database named **`Furniture`**
3. Go to **Tasks → Import Data → From file**
4. Select `dump/Dump of furniture.ravendbdump`
5. Click **Import**. This loads the products, categories and the `Products/ByRelevanceScore` index.

### Create the Lucene index

Fuzzy search needs a separate Lucene index. The database dump includes it, but if you need to recreate it:

1. Go to **Indexes → New Index**
2. Name: `Products/ByRelevanceScore-Lucene`
3. Search engine: **Lucene**
4. Paste the map function from the [Lucene index section](#productsbyrelevancescore-lucene-lucene) above
5. In the **Fields** tab, set up the fields as shown in the table for that index
6. Save and wait for indexing to finish

### Configure the AI connection string

Vector search uses RavenDB's built-in embedding pipeline, which needs an AI connection string.

1. In **RavenDB Studio**, go to **Manage Server → Integrations → AI Hub**
2. Click **Add connection** and fill in:

| Field | Value |
|-------|-------|
| **Name** | `GenAI` |
| **Identifier** | `genai` |
| **Type** | `Chat` |
| **Provider** | OpenAI (or any compatible provider) |
| **Model** | `gpt-4o-mini` |
| **API Key** | your OpenAI API key |

3. Save and check that the connection shows a green status

The `Products/ByRelevanceScore` index uses `createVector(p.Name)`, which goes through the named connection. The identifier must be exactly `genai`, otherwise the index can't build the vector field.

### Start the demo

Double-click `start-demo.bat`. It:
1. Checks that Node.js is installed
2. Pings RavenDB to make sure it's reachable
3. Starts the CORS proxy on `http://localhost:5500`
4. Opens the demo in your default browser

Or run it manually:

```bash
node proxy.js
# then open http://localhost:5500
```

## Project files

| File | Purpose |
|------|---------|
| `search-demo.html` | Single-file demo UI (all CSS and JS inline) |
| `proxy.js` | Node.js CORS proxy that serves the HTML and forwards API calls to RavenDB |
| `start-demo.bat` | One-click launcher for Windows |
| `dump/Dump of furniture.ravendbdump` | RavenDB database dump with sample data and the Corax index |

## Notes

- The data comes from RavenDB's built-in Northwind sample database (Studio → Databases → New Database → Sample Data), adapted to a furniture catalog
- Vector search requires RavenDB 7.0+ with the Corax search engine
- Fuzzy search requires the separate Lucene index, because Corax does not support `fuzzy()`
- The proxy strips the `Origin` and `Referer` headers to get past RavenDB's CSRF check. This is meant for local demo use only.
- `RelevanceScore` comes back from the index as a stored string, so the UI parses it with `parseFloat()` before displaying it
- `IsOnPromotion` must be sorted without a type hint in Corax (`IsOnPromotion desc`, not `as long desc`)

## Community & Support

If you spot a bug, have an idea or a question, please let us know by raising an issue or creating a pull request.

We do use a [Discord server](https://discord.gg/ravendb). If you have any doubts, don't hesitate to reach out!

## License

This project is licensed with the [MIT license](LICENSE).
