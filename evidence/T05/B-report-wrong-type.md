# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T09:54:35.220Z
- **Request:** `GET 127.0.0.1:55965/reservations/32/manifest`
- **Request id:** `["f01f8401-acea-4812-9da3-eed7b901854f","6BB1257F2B103DF835D0116CBC06374D","15300.7"]`
- **Status:** 200 · **Duration:** 1 ms
- **Rule:** seats is array (`b0a1014d-ae80-4dbb-9289-fd0ae39b88e9`)
- **Expected:** `"array"`
- **Actual:** `"string"`
- **Reason:** Unexpected field type
- **Session:** `f01f8401-acea-4812-9da3-eed7b901854f`
- **Screenshot:** `qa-bug-f01f8401-reservations-32-manifest-095440.png` (saved from QA Workbench; attach the file next to this report)

## QA note

> Opened the list, clicked save. token=[REDACTED]

## Evidence (filtered, selected fields only)

### Request fields

```json
{
  "group": 2,
  "available": 12,
  "seats": "wrong field type"
}
```
