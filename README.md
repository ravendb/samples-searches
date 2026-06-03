# RavenDB — AI-Powered Product Search Demo

A self-contained demo that shows **full-text keyword search** and **vector (semantic) search** running against a RavenDB database, with relevance-score ranking built entirely inside a RavenDB index.

---

## What this demo does

The demo lets you search a furniture product catalog two ways, toggled by a pill at the top of the search bar:

| Mode | How it works |
|------|-------------|
| **Keyword Search** | `search(Name, "*term*")` — wildcard full-text search on the product name |
| **Vector Search** | `vector.search(NameVector, "term", 0.75, 20)` — semantic similarity using built-in `embedding.text_i8` embeddings (RavenDB 7.0+) |

Both modes return results ranked by a **RelevanceScore** computed inside the index:

```
RelevanceScore = (IsOnPromotion ? 500 : 0)
               + ViewCount        × 0.10
               + UnitsInStock     × 2.0
               + SoldLast6Months  × 3.0
```

Results are then sorted by: `IsOnPromotion desc → SoldLast6Months desc → ViewCount desc → UnitsInStock desc → CreatedAt desc`.

### What you'll see in the UI

- **Live RQL panel** — the exact RavenDB Query Language sent on every keystroke, syntax-highlighted
- **Wildcard hint** — shows the `*term*` expansion in keyword mode
- **Ranking signal badges** — Promotion · Sales 6m · Views · Stock · Newness
- **Expandable description rows** — click ▶ on any row to reveal the product description
- **Server-side pagination** — Prev/Next + numbered pages with ellipsis, "Showing X–Y of Z"
- **PROMO badge** — promoted products highlighted in purple

---

## Prerequisites

- [Node.js](https://nodejs.org) (any LTS version)
- RavenDB running locally on `http://127.0.0.1:8010`
- A database named **`Furniture`** with the dump imported (see below)

---

## 1. Import the database dump

1. Open **RavenDB Studio** → `http://127.0.0.1:8010`
2. Create a new database named **`Furniture`**
3. Go to **Tasks → Import Data → From file**
4. Select `dump/Dump of furniture.ravendbdump`
5. Click **Import** — this loads the products, categories, and the `Products/ByRelevanceScore` index

---

## 2. Configure the AI Connection String

Vector search uses RavenDB's built-in embedding pipeline, which requires an AI connection string pointing to a chat-capable LLM.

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

> **Why `GenAI` / `genai`?** The `Products/ByRelevanceScore` index uses `createVector(p.Name)` which resolves the embedding call through this named connection. The identifier must match exactly — `genai` — or the index will fail to build the vector field.

---

## 3. Run the demo

**Double-click `start-demo.bat`** — it will:
1. Check that Node.js is installed
2. Ping RavenDB to confirm it's reachable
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
| `dump/Dump of furniture.ravendbdump` | RavenDB database dump with sample data and index |

---

## Index: `Products/ByRelevanceScore`

Type: **JavaScript Map** | Search engine: **Corax**

```javascript
map('Products', function(p) {
    var cat = load(p.Category, 'Categories');
    var score =
        (p.IsOnPromotion        ? 500 : 0) +
        ((p.ViewCount        || 0) * 0.10) +
        ((p.UnitsInStock     || 0) * 2.0)  +
        ((p.SoldLast6Months  || 0) * 3.0);
    return {
        Name:            p.Name,
        NameVector:      createVector(p.Name),   // vector field for semantic search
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

The `NameVector` field uses `createVector(p.Name)` which maps to `embedding.text_i8` — RavenDB's built-in text embedding. No external ML service required.

---

## RQL examples

```sql
-- Keyword search
from index 'Products/ByRelevanceScore'
where search(Name, "*sofa*")
order by IsOnPromotion desc, SoldLast6Months as long desc, ViewCount as long desc, UnitsInStock as long desc, CreatedAt as alphaNumeric desc
select Name, CategoryName, Description, PricePerUnit, UnitsInStock, CreatedAt, IsOnPromotion, ViewCount, SoldLast6Months, RelevanceScore
limit 10 offset 0

-- Vector search (RavenDB 7.0+)
from index 'Products/ByRelevanceScore'
where vector.search(NameVector, "comfortable living room seating", 0.75, 20)
order by IsOnPromotion desc, SoldLast6Months as long desc, ViewCount as long desc, UnitsInStock as long desc, CreatedAt as alphaNumeric desc
select Name, CategoryName, Description, PricePerUnit, UnitsInStock, CreatedAt, IsOnPromotion, ViewCount, SoldLast6Months, RelevanceScore
limit 10 offset 0
```

---

## Notes

- Vector search requires **RavenDB 7.0+** with the Corax search engine
- The proxy strips `Origin` and `Referer` headers to bypass RavenDB's CSRF guard — this is intentional for local demo use only
- `RelevanceScore` is returned as a stored string from the index; the UI parses it with `parseFloat()` before display
