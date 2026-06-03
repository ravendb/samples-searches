# RavenDB Furniture Search Demo

## Project files
- `search-demo.html` — single-file demo UI (all CSS + JS inline)
- `proxy.js` — Node.js CORS proxy (serves HTML + forwards API to RavenDB)
- `start-demo.bat` — one-click launcher (checks Node, pings RavenDB, opens browser)
- `dump/Dump of furniture.ravendbdump` — RavenDB database dump with sample data and index

## To run
```
Double-click start-demo.bat
Open http://localhost:5500
```

---

## RavenDB
- URL: `http://127.0.0.1:8010`
- Database: `Furniture`
- ~77 products (Northwind-style sample data, patched with extra fields)
- Proxy strips `Origin` + `Referer` headers to bypass RavenDB's CSRF guard

## Patched fields on Products documents
Added via Studio Patch (fields don't exist in default Northwind):
- `CreatedAt` — ISO date string (simulated newness)
- `IsOnPromotion` — boolean (`PricePerUnit > 20`)
- `ViewCount` — integer 0–5000
- `SoldLast6Months` — integer 0–300

## Index: `Products/ByRelevanceScore`
Type: JavaScript Map | Search engine: Corax | References: Categories collection

### Map function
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

### Fields config (Studio → Fields tab)
| Field | Stored | Notes |
|---|---|---|
| `RelevanceScore` | Yes | must be stored to return in SELECT projection |
| `CategoryName` | Yes | resolved from linked Categories document |
| `Description` | Yes | nullable/blank is fine |
| `NameVector` | No | Vector field — Source: Text, Destination: Int8 (`text_i8`) |

---

## Query constants (search-demo.html)
```javascript
const BASE_URL  = 'http://localhost:5500';   // proxy
const DATABASE  = 'Furniture';
const INDEX     = 'Products/ByRelevanceScore';
const PAGE_SIZE = 10;

const ORDER_BY = `order by IsOnPromotion desc,
     SoldLast6Months as long desc,
     ViewCount as long desc,
     UnitsInStock as long desc,
     CreatedAt as alphaNumeric desc`;

const SELECT = `select Name, CategoryName, Description, PricePerUnit, UnitsInStock,
     CreatedAt, IsOnPromotion, ViewCount, SoldLast6Months, RelevanceScore`;
```

## RQL patterns
```sql
-- Keyword search
from index 'Products/ByRelevanceScore'
where search(Name, "*term*")
ORDER_BY
SELECT
limit 10 offset 0

-- Vector search (static index — bare field name, no embedding wrapper)
from index 'Products/ByRelevanceScore'
where vector.search(NameVector, "term", 0.75, 20)
ORDER_BY
SELECT
limit 10 offset 0

-- No term (show all ranked)
from index 'Products/ByRelevanceScore'
ORDER_BY
SELECT
limit 10 offset 0
```

## Known gotchas
- `IsOnPromotion as long desc` → 0 results on Corax — boolean must sort without type hint: `IsOnPromotion desc`
- `vector.search(embedding.text_i8(NameVector), ...)` → 500 error on static index — use bare field: `vector.search(NameVector, ...)`
- `RelevanceScore` returns as **string** from stored field → use `parseFloat()` before `Math.round()`
- `SELECT` clause goes **last** in RavenDB RQL (after `order by`)
- RavenDB CSRF blocks requests with `Origin` header from localhost — proxy strips it

## Branding
- RavenDB logo: `https://ravendb.net/wp-content/uploads/2023/08/raven-logo-blue.svg` (CSS `filter: brightness(0) invert(1)` for white on dark bg)
- Rook mascot: `https://ravendb.net/wp-content/uploads/pages/home/rook-suit.svg`
- Full-text search icon: `https://ravendb.net/wp-content/uploads/pages/home/full-text-search.svg`
- Primary purple: `#7c3aed` | hover: `#6d28d9` | light bg: `#ede9fe` | text: `#5b21b6`

## UI features
- Keyword / Vector toggle pill (above search bar)
- Live RQL display (updates on every keystroke, highlights keywords)
- Wildcard hint `*term*` (keyword mode only)
- Expand arrow `▶` per row → collapsible description sub-row
- Pagination: Prev/Next + numbered page buttons with ellipsis + "Showing X–Y of Z"
- Server-side paging via `Start` + `PageSize` in POST body
