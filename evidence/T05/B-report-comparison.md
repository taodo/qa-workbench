# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T11:50:15.197Z
- **Request:** `GET 127.0.0.1:54576/reservations/32/manifest`
- **Request id:** `["ac5852a8-c240-4455-a492-7298c27d7d2a","724BABA12F1AB540A05DBABEA5BBE7D4","22848.16"]`
- **Status:** 200 · **Duration:** 1 ms
- **Rule:** available eq /allocations/summary allocation (`30e0140b-44f6-4b3d-8663-49fd0bc10c9e`)
- **Expected:** `{"relation":"eq","value":8}`
- **Actual:** `12`
- **Reason:** Values violated the relation
- **Counterpart:** `GET 127.0.0.1:54576/allocations/summary` · id `["ac5852a8-c240-4455-a492-7298c27d7d2a","724BABA12F1AB540A05DBABEA5BBE7D4","22848.17"]` · status 200
- **Session:** `ac5852a8-c240-4455-a492-7298c27d7d2a`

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
