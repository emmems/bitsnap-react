# Shop search example

A small shop page with `ShopSearch` (or the script embed) and a mocked API, so
every state can be seen without a backend. The answers are the examples of the
API contract (`src/components/search/testing.ts`) with a few more products.

```bash
pnpm install --ignore-workspace   # standalone project, the library is linked
pnpm --filter bitsnap-react build # the example consumes bitsnap-react/dist
pnpm dev                          # http://localhost:5198
```

Type `kubek`, `zwrot`, `dostawa`, `regulamin` or `kontakt`: the mock answers by
the words. Under the page is a log of searches, clicks and router calls.

## URL parameters

| Parameter | Values |
| --- | --- |
| `view` | `react` (default), `embed`: the script tag from `dist/embed/bitsnap-search.js` |
| `mode` | `inline` (default), `trigger`, `overlay` (the page has its own button) |
| `theme` | `light` (default), `dark`, `auto` |
| `tokens` | `brand`: the look comes from the page's own CSS variables |
| `state` | A fixed answer: `results`, `few`, `similar`, `empty`, `delivery`, `delivery-many`, `returns`, `legal`, `contact` |
| | An error: `404`, `429`, `500`, `503`, `html` (a proxy's page with a 200), `offline` |
| | `live`: the real API at `https://bitsnap.pl`, nothing is mocked. See below |
| `project` | The public project ID, for `state=live` |
| `clicks` | `1`: with `state=live` clicks are sent. Without it they are only logged |
| `latency` | Milliseconds before an answer, default 120. `100000` keeps the skeleton |
| `own` | `1`: a shop with its own front end: own product and category links, only those kinds, own groups "Projektanci" and "Blog" |
| `results` | `0`: no results page, so no "see all results" and Enter only searches |
| `navigate` | `0`: no router, links are followed by the browser |
| `locale` | `pl-PL` (default), `en` |
| `place` | `right`: the box near the right edge of the page |
| `host` | `hostile`: a page with rules for every element |
| `q` | Types this query. `open=1` opens the overlay without one, `open=mounted` mounts `mode=overlay` already open |

## Against the real API

`/?state=live&project=<public project ID>`, also with `view=embed`. Open it on
`localhost` (the API allows it for every shop; a different host name must be in the
shop's domains). Clicks on results are not sent, so the seller's statistics
stay clean; `clicks=1` sends them. The searches themselves are real requests
and count towards the limit of your IP address.

Good places to start:

- `/?q=zwroty kubek&state=results`: an answer card over all the groups
- `/?q=kub&state=few&own=1&tokens=brand`: an own front end in the shop's look
- `/?q=kub&state=404&own=1`: the own groups work when the shop has no search
- `/?q=kubek&mode=trigger`: the overlay, full screen below 640 px
- `/?q=kubek&view=embed&host=hostile`: the script on a hostile page
