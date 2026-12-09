# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T11:59:37.744Z
- **Request:** `GET localhost:62290/catalog/:redacted/list`
- **Request id:** `["e1671cb1-40dc-4b43-bc81-4753cd6966fb","32B1A6BC68ADDF112DB9205E0ABB08F7","18084.9"]`
- **Status:** 200 · **Duration:** 1 ms
- **Rule:** products is array (`0cc2ea2b-d721-4748-9efc-8fa42218f2e1`)
- **Expected:** `"array"`
- **Actual:** `"string"`
- **Reason:** Unexpected field type
- **Session:** `e1671cb1-40dc-4b43-bc81-4753cd6966fb`
- **Screenshot:** `qa-bug-e1671cb1-catalog-redacted-list-115943.png` (saved from QA Workbench; attach the file next to this report)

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
