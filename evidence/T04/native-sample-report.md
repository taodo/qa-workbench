# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T12:00:36.743Z
- **Request:** `GET localhost:54551/catalog/:redacted/list`
- **Request id:** `["ca8f62be-ad16-4a29-9648-9ebf870cf298","45F5A4901B88623A83B29E2BDD93E04B","13108.5"]`
- **Status:** 200 · **Duration:** 1 ms
- **Rule:** products is array (`type`)
- **Expected:** `"array"`
- **Actual:** `"string"`
- **Reason:** Unexpected field type
- **Session:** `ca8f62be-ad16-4a29-9648-9ebf870cf298`

## QA note

_No note added._

## Evidence (filtered, selected fields only)

### Request fields

```json
{
  "batch": 2,
  "reported": 12,
  "products": "wrong field type"
}
```
