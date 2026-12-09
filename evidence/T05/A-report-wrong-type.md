# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T10:42:13.901Z
- **Request:** `GET localhost:54323/catalog/:redacted/list`
- **Request id:** `["afae3c8d-d2fd-4fa2-80b1-c2d9e4f3c14e","D4653C5005BDB0E4413883A425507272","5956.9"]`
- **Status:** 200 · **Duration:** 1 ms
- **Rule:** products is array (`f32f76d7-801d-4b17-9dd8-b216e4f7f3af`)
- **Expected:** `"array"`
- **Actual:** `"string"`
- **Reason:** Unexpected field type
- **Session:** `afae3c8d-d2fd-4fa2-80b1-c2d9e4f3c14e`
- **Screenshot:** `qa-bug-afae3c8d-catalog-redacted-list-104219.png` (saved from QA Workbench; attach the file next to this report)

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
