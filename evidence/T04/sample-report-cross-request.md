# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T09:41:25.951Z
- **Request:** `GET localhost:60485/catalog/:redacted/list`
- **Request id:** `["4daa2554-b790-4917-8c70-9b830be70004","31DBF3630F1E77E80AA91DEAB11127D6","4080.14"]`
- **Status:** 200 · **Duration:** 1 ms
- **Rule:** reported eq /ledger/check quantity (`compare`)
- **Expected:** `{"relation":"eq","value":8}`
- **Actual:** `12`
- **Reason:** Values violated the relation
- **Counterpart:** `GET localhost:60485/ledger/check` · id `["4daa2554-b790-4917-8c70-9b830be70004","31DBF3630F1E77E80AA91DEAB11127D6","4080.15"]` · status 200
- **Session:** `4daa2554-b790-4917-8c70-9b830be70004`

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
