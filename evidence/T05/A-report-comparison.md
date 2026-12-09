# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T09:50:34.996Z
- **Request:** `GET localhost:64047/catalog/:redacted/list`
- **Request id:** `["01a6f179-c16a-4c70-96ec-3282ca741e3a","69229269E83C6ED8D9C7FA4EA938C6FE","25920.18"]`
- **Status:** 200 · **Duration:** 1 ms
- **Rule:** reported eq /ledger/check quantity (`68dd229b-cf70-48e8-9e58-658c985407c2`)
- **Expected:** `{"relation":"eq","value":8}`
- **Actual:** `12`
- **Reason:** Values violated the relation
- **Counterpart:** `GET localhost:64047/ledger/check` · id `["01a6f179-c16a-4c70-96ec-3282ca741e3a","69229269E83C6ED8D9C7FA4EA938C6FE","25920.19"]` · status 200
- **Session:** `01a6f179-c16a-4c70-96ec-3282ca741e3a`

## QA note

_No note added._

## Evidence (filtered, selected fields only)

### Request fields

```json
{
  "batch": 7,
  "reported": 12,
  "products": [
    11,
    12
  ]
}
```

### Counterpart fields (`/ledger/check`)

```json
{
  "origin": 7,
  "quantity": 8
}
```
