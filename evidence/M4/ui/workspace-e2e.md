# M4 API Workspace end to end (real worker, fixtures D and E, panel at 360 px)

- PASS AC04a production manifest: Authorize step is shown, Send is absent, no traffic: "Authorize http://localhost:55925 for sending"; Send hidden until authorized; only the original page request reached the server
- NOTE host grant: a temporary copy of the manifest (C:\Users\admin\AppData\Local\Temp\qaw-e2e-miTfYU) adds host_permissions for localhost and 127.0.0.1 only, because headless Chrome cannot show the native permission prompt; the worker still calls chrome.permissions.contains. Production manifest was used for the previous check.
- PASS Flow D AC11 M4-T: recording context, other tab, Return to recorded tab: recorded line, other-tab note and return action work against the real tabs
- PASS Flow D AC12 tab isolation: the other tab's request is not captured: server saw the other-tab request, store has none
- PASS Flow D AC01 capture to "Open in API Workspace"; non-Fetch rows say why: Document row: reason shown; Fetch row opened the workspace
- PASS Flow D AC02 inspector: parts show captured / redacted / unavailable and hide secrets: query/headers/response redacted, secrets absent from panel text and IndexedDB
- PASS Flow D AC02b inspector: unavailable and truncated parts from the real worker: disconnect body "Unavailable: loading-failed"; large body "Unavailable: Body exceeded the 64 KiB inspection limit. · truncated"
- PASS Flow D AC04/AC05 authorized GET; editing a query parameter changes the response; AC06 comparison: 1 server request with limit=2; response has 2 items; observations: added:items.1 | changed:total | not-comparable:apiToken
- PASS Flow D AC03 original evidence byte-identical after edit and Send: IndexedDB dump identical (269 bytes)
- PASS Flow D AC07 HTTP 401/404/500 are "Response received", network failure is a network error: 401/404/500 shown as responses; disconnect shown as a network error
- PASS Flow D AC08 POST needs confirmation: cancel sends nothing, confirm sends once: confirm text names the host; cancel: 0 requests; confirm: 1 request, HTTP 201
- PASS Flow D AC09 save with name (placeholders kept, typed values not saved): saved "Fixture API inventory list"
- PASS Flow D AC10 exports: cURL uses a variable, Postman v2.1 is valid JSON, both token-free: cURL 214 chars with $QAW_REDACTED_* ; Postman 1 item, v2.1; download m4e-D-collection.json
- PASS Flow E AC11 M4-T: recording context, other tab, Return to recorded tab: recorded line, other-tab note and return action work against the real tabs
- PASS Flow E AC12 tab isolation: the other tab's request is not captured: server saw the other-tab request, store has none
- PASS Flow E new Start discarded the previous detail: previous event detail is null
- PASS Flow E AC01 capture to "Open in API Workspace"; non-Fetch rows say why: Document row: reason shown; Fetch row opened the workspace
- PASS Flow E AC02 inspector: parts show captured / redacted / unavailable and hide secrets: query/headers/response redacted, secrets absent from panel text and IndexedDB
- PASS Flow E AC02b inspector: unavailable and truncated parts from the real worker: disconnect body "Unavailable: loading-failed"; large body "Unavailable: Body exceeded the 64 KiB inspection limit. · truncated"
- PASS Flow E AC04/AC05 authorized GET; editing a query parameter changes the response; AC06 comparison: 1 server request with limit=2; response has 2 items; observations: added:workItems.1 | changed:total | not-comparable:apiToken
- PASS Flow E AC03 original evidence byte-identical after edit and Send: IndexedDB dump identical (269 bytes)
- PASS Flow E AC07 HTTP 401/404/500 are "Response received", network failure is a network error: 401/404/500 shown as responses; disconnect shown as a network error
- PASS Flow E AC08 POST needs confirmation: cancel sends nothing, confirm sends once: confirm text names the host; cancel: 0 requests; confirm: 1 request, HTTP 201
- PASS Flow E AC09 save with name (placeholders kept, typed values not saved): saved "Fixture API work items list"
- PASS Flow E AC10 exports: cURL uses a variable, Postman v2.1 is valid JSON, both token-free: cURL 220 chars with $QAW_REDACTED_* ; Postman 1 item, v2.1; download m4e-E-collection.json
- NOTE reload method: browser close and relaunch with the same profile (runtime.reload did not bring the worker back)
- PASS AC09 saved requests survive an extension reload (chrome.runtime.reload): reload kept 2 saved requests; reopened with placeholders blank; delete (confirmed) removed one
- PASS No fixture secret in IndexedDB or any download after the whole run: zero matches for all five fixture secrets

Chrome Chrome/159.0.8154.6; dist hash (manifest+panel+worker) 7496662c6b1f2704
