# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T09:54:17.440Z
- **Request:** `GET localhost:55964/catalog/:redacted/list`
- **Request id:** `["cd62c997-be69-4736-8434-d979b555c6f1","6BB1257F2B103DF835D0116CBC06374D","15336.18"]`
- **Status:** 200 · **Duration:** 1 ms
- **Rule:** reported eq /ledger/check quantity (`203d4230-f73b-4b73-ba15-6fd2275d2a48`)
- **Expected:** `{"relation":"eq","value":8}`
- **Actual:** `12`
- **Reason:** Values violated the relation
- **Counterpart:** `GET localhost:55964/ledger/check` · id `["cd62c997-be69-4736-8434-d979b555c6f1","6BB1257F2B103DF835D0116CBC06374D","15336.19"]` · status 200
- **Session:** `cd62c997-be69-4736-8434-d979b555c6f1`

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
