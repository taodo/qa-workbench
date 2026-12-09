# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T11:49:55.677Z
- **Request:** `GET localhost:54575/catalog/:redacted/list`
- **Request id:** `["a088f35e-63fd-42e5-9bca-5d8701710949","724BABA12F1AB540A05DBABEA5BBE7D4","17496.9"]`
- **Status:** 200 · **Duration:** 1 ms
- **Rule:** products is array (`42bc760c-fcac-4a11-a885-6f61c057fdb0`)
- **Expected:** `"array"`
- **Actual:** `"string"`
- **Reason:** Unexpected field type
- **Session:** `a088f35e-63fd-42e5-9bca-5d8701710949`
- **Screenshot:** `qa-bug-a088f35e-catalog-redacted-list-115001.png` (saved from QA Workbench; attach the file next to this report)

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
