# Lite popup UI (Playwright, 320 px, real extension build, stubbed ui.* worker)

- PASS P1 Not recording: names the tab it will record, Start recording, "Use Full panel" switch; no Clear when there is no session: tab name, Start enabled, switch, no Clear
- PASS P2 Start OK: ui.start with the active tab, then the popup closes: ui.start {tabId: 7} then window.close()
- PASS P3 Start error: the popup stays open and shows the reason; nothing closes: reason shown, popup open, Start enabled again
- PASS P4 A page that cannot be recorded (not http/https): Start is disabled and says what to do: Start disabled + instruction
- PASS P5 Recording: names the recorded tab even when another tab is active; Stop opens the panel FIRST (same click), then ui.stop with the recorded sessionId, then closes: order: sidePanel.open → ui.stop → window.close; sessionId from ui.status
- PASS P6 Double click on Stop sends one ui.stop: one open, one stop
- PASS P7 Stop fails: the popup stays open with the reason: reason shown, no close
- PASS P8 Stopped session: Clear session asks with the panel wording, then clears through the same session.clear: confirm → Cancel keeps; Delete session clears (no session left)
- PASS P9 "Use Full panel" opens the panel from the click, switches the mode to full and closes: sidePanel.open → ui.setMode full → close
