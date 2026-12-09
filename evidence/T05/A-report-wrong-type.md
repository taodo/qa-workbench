# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T09:50:34.973Z
- **Request:** `GET localhost:64047/catalog/:redacted/list`
- **Request id:** `["01a6f179-c16a-4c70-96ec-3282ca741e3a","69229269E83C6ED8D9C7FA4EA938C6FE","25920.9"]`
- **Status:** 200 · **Duration:** 1 ms
- **Rule:** products is array (`06400b5d-5fa2-4da4-8872-80a34df494d0`)
- **Expected:** `"array"`
- **Actual:** `"string"`
- **Reason:** Unexpected field type
- **Session:** `01a6f179-c16a-4c70-96ec-3282ca741e3a`
- **Screenshot:** `qa-bug-01a6f179-catalog-redacted-list-095040.png` (saved from QA Workbench; attach the file next to this report)

## QA note

> Opened the list, clicked save. token=[REDACTED]

## Evidence (filtered, selected fields only)

### Request fields

```json
{
  "batch": 2,
  "reported": 12,
  "products": "wrong field type"
}
```
