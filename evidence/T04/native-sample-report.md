# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T09:39:16.563Z
- **Request:** `GET localhost:52645/catalog/:redacted/list`
- **Request id:** `["cd92fa4e-18b6-425e-ae02-69d1a0fe6b45","E8509E19F8896FB2DF30D37C6A099858","21208.5"]`
- **Status:** 200 · **Duration:** 1 ms
- **Rule:** products is array (`type`)
- **Expected:** `"array"`
- **Actual:** `"string"`
- **Reason:** Unexpected field type
- **Session:** `cd92fa4e-18b6-425e-ae02-69d1a0fe6b45`

## QA note

_No note added._

## Evidence (filtered, selected fields only)

### Request fields

```json
{
  "batch": 2,
  "reported": 12,
  "products": "wrong field type"
}
```
