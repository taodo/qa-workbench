# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T10:42:13.923Z
- **Request:** `GET localhost:54323/catalog/:redacted/list`
- **Request id:** `["afae3c8d-d2fd-4fa2-80b1-c2d9e4f3c14e","D4653C5005BDB0E4413883A425507272","5956.18"]`
- **Status:** 200 · **Duration:** 1 ms
- **Rule:** reported eq /ledger/check quantity (`88f31092-0e70-4194-bd84-64f01ff77cdc`)
- **Expected:** `{"relation":"eq","value":8}`
- **Actual:** `12`
- **Reason:** Values violated the relation
- **Counterpart:** `GET localhost:54323/ledger/check` · id `["afae3c8d-d2fd-4fa2-80b1-c2d9e4f3c14e","D4653C5005BDB0E4413883A425507272","5956.19"]` · status 200
- **Session:** `afae3c8d-d2fd-4fa2-80b1-c2d9e4f3c14e`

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
