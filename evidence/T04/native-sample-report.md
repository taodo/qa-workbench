# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T11:50:56.003Z
- **Request:** `GET localhost:59594/catalog/:redacted/list`
- **Request id:** `["3cba188b-78b8-4bf2-a1d9-f364a6dfecf5","9CB30CF4EA50B2914E3A5FE81F69AF5F","6316.5"]`
- **Status:** 200 · **Duration:** 1 ms
- **Rule:** products is array (`type`)
- **Expected:** `"array"`
- **Actual:** `"string"`
- **Reason:** Unexpected field type
- **Session:** `3cba188b-78b8-4bf2-a1d9-f364a6dfecf5`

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
