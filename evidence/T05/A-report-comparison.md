# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T11:59:37.765Z
- **Request:** `GET localhost:62290/catalog/:redacted/list`
- **Request id:** `["e1671cb1-40dc-4b43-bc81-4753cd6966fb","32B1A6BC68ADDF112DB9205E0ABB08F7","18084.18"]`
- **Status:** 200 · **Duration:** 1 ms
- **Rule:** reported eq /ledger/check quantity (`cc6fa54c-ef3b-4728-b91e-3a0eee87a5e9`)
- **Expected:** `{"relation":"eq","value":8}`
- **Actual:** `12`
- **Reason:** Values violated the relation
- **Counterpart:** `GET localhost:62290/ledger/check` · id `["e1671cb1-40dc-4b43-bc81-4753cd6966fb","32B1A6BC68ADDF112DB9205E0ABB08F7","18084.19"]` · status 200
- **Session:** `e1671cb1-40dc-4b43-bc81-4753cd6966fb`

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
