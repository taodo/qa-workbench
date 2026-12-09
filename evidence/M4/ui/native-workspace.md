# M4 native Workspace authorization (real Chrome permission prompt)

Chrome product: Chrome/159.0.8154.6
Production manifest: no host_permissions; origin must be granted through Chrome's own prompt.

- PASS 1 open the native panel, Start, capture the list request: recording; list request captured
- PASS 2 Open in API Workspace, Authorize shown (production manifest): Authorize button visible, Send hidden; screenshot native-w1-authorize.png
- PASS 3 click Authorize with real input: Chrome shows its permission prompt: prompt buttons found: Cancel, Allow, Deny
- PASS 4 answer the real prompt (Allow), panel flips to authorized, Send works: origin authorized via the real prompt; one Send reached the fixture; screenshot native-w4-sent.png
