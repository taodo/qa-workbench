# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T09:54:17.420Z
- **Request:** `GET localhost:55964/catalog/:redacted/list`
- **Request id:** `["cd62c997-be69-4736-8434-d979b555c6f1","6BB1257F2B103DF835D0116CBC06374D","15336.9"]`
- **Status:** 200 · **Duration:** 2 ms
- **Rule:** products is array (`155563ec-7596-443e-af30-f443cf6375f6`)
- **Expected:** `"array"`
- **Actual:** `"string"`
- **Reason:** Unexpected field type
- **Session:** `cd62c997-be69-4736-8434-d979b555c6f1`
- **Screenshot:** `qa-bug-cd62c997-catalog-redacted-list-095422.png` (saved from QA Workbench; attach the file next to this report)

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
