# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T09:50:52.645Z
- **Request:** `GET 127.0.0.1:64048/reservations/32/manifest`
- **Request id:** `["4a4b0278-8c5d-4e10-a25e-31f5759c37b4","69229269E83C6ED8D9C7FA4EA938C6FE","3740.16"]`
- **Status:** 200 · **Duration:** 1 ms
- **Rule:** available eq /allocations/summary allocation (`0d8ef65e-f312-4f9b-becb-461f009a96d7`)
- **Expected:** `{"relation":"eq","value":8}`
- **Actual:** `12`
- **Reason:** Values violated the relation
- **Counterpart:** `GET 127.0.0.1:64048/allocations/summary` · id `["4a4b0278-8c5d-4e10-a25e-31f5759c37b4","69229269E83C6ED8D9C7FA4EA938C6FE","3740.17"]` · status 200
- **Session:** `4a4b0278-8c5d-4e10-a25e-31f5759c37b4`

## QA note

_No note added._

## Evidence (filtered, selected fields only)

### Request fields

```json
{
  "group": 7,
  "available": 12,
  "seats": [
    11,
    12
  ]
}
```

### Counterpart fields (`/allocations/summary`)

```json
{
  "booking": 7,
  "allocation": 8
}
```
