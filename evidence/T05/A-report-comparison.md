# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T11:49:55.698Z
- **Request:** `GET localhost:54575/catalog/:redacted/list`
- **Request id:** `["a088f35e-63fd-42e5-9bca-5d8701710949","724BABA12F1AB540A05DBABEA5BBE7D4","17496.18"]`
- **Status:** 200 · **Duration:** 1 ms
- **Rule:** reported eq /ledger/check quantity (`0d3d8127-d6e6-42d6-b578-4dfc2c506dd7`)
- **Expected:** `{"relation":"eq","value":8}`
- **Actual:** `12`
- **Reason:** Values violated the relation
- **Counterpart:** `GET localhost:54575/ledger/check` · id `["a088f35e-63fd-42e5-9bca-5d8701710949","724BABA12F1AB540A05DBABEA5BBE7D4","17496.19"]` · status 200
- **Session:** `a088f35e-63fd-42e5-9bca-5d8701710949`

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
