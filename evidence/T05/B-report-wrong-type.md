# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T09:50:52.623Z
- **Request:** `GET 127.0.0.1:64048/reservations/32/manifest`
- **Request id:** `["4a4b0278-8c5d-4e10-a25e-31f5759c37b4","69229269E83C6ED8D9C7FA4EA938C6FE","3740.7"]`
- **Status:** 200 · **Duration:** 1 ms
- **Rule:** seats is array (`a3c04319-679d-4c41-a533-1c83abe1a244`)
- **Expected:** `"array"`
- **Actual:** `"string"`
- **Reason:** Unexpected field type
- **Session:** `4a4b0278-8c5d-4e10-a25e-31f5759c37b4`
- **Screenshot:** `qa-bug-4a4b0278-reservations-32-manifest-095058.png` (saved from QA Workbench; attach the file next to this report)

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
