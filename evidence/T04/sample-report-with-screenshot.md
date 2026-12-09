# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T09:41:25.931Z
- **Request:** `GET localhost:60485/catalog/:redacted/list`
- **Request id:** `["4daa2554-b790-4917-8c70-9b830be70004","31DBF3630F1E77E80AA91DEAB11127D6","4080.5"]`
- **Status:** 200 · **Duration:** 2 ms
- **Rule:** products is array (`type`)
- **Expected:** `"array"`
- **Actual:** `"string"`
- **Reason:** Unexpected field type
- **Session:** `4daa2554-b790-4917-8c70-9b830be70004`
- **Screenshot:** `qa-bug-4daa2554-catalog-redacted-list-094127.png` (saved from QA Workbench; attach the file next to this report)

## QA note

> Opened the list, clicked save. token=[REDACTED] also [REDACTED] and [REDACTED]

## Evidence (filtered, selected fields only)

### Request fields

```json
{
  "batch": 2,
  "reported": 12,
  "products": "wrong field type"
}
```
