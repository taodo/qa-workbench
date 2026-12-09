# QA bug report

- **Verdict:** INCONCLUSIVE
- **Time:** 2026-12-09T09:41:25.941Z
- **Request:** `GET localhost:60485/catalog/:redacted/list`
- **Request id:** `["4daa2554-b790-4917-8c70-9b830be70004","31DBF3630F1E77E80AA91DEAB11127D6","4080.9"]`
- **Status:** 200 · **Duration:** 2 ms
- **Rule:** reported eq /ledger/check quantity (`compare`)
- **Expected:** `"eq"`
- **Actual:** `0`
- **Reason:** No matching counterpart
- **Session:** `4daa2554-b790-4917-8c70-9b830be70004`

## QA note

_No note added._

## Evidence (filtered, selected fields only)

### Request fields

```json
{
  "batch": 4,
  "reported": 12,
  "products": [
    11,
    12
  ]
}
```
