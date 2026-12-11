# Lite popup UI (Playwright, 320 px, real extension build, stubbed ui.* worker)

  - Start recording: text 5.1:1, border 4.8:1
  - Start recording: hover rgb(11, 95, 255) -> rgb(8, 72, 196), box unchanged
  - Start recording: ring solid 3px
- PASS P1 Not recording: names the tab it will record, Start recording, "Use Full panel" switch; no Clear when there is no session: tab name, Start enabled, switch, no Clear
- PASS P2 Start OK: ui.start with the active tab, then the popup closes: ui.start {tabId: 7} then window.close()
- PASS P3 Start error: the popup stays open and shows the reason; nothing closes: reason shown, popup open, Start enabled again
  - Start recording (no http page): disabled, cursor not-allowed, text 6.0:1
- PASS P4 A page that cannot be recorded (not http/https): Start is disabled and says what to do: Start disabled + instruction
  - Stop recording: text 6.6:1, border 6.2:1
  - Stop recording: hover rgb(180, 35, 24) -> rgb(143, 28, 18), box unchanged
- PASS P5 Recording: names the recorded tab even when another tab is active; Stop opens the panel FIRST (same click), then ui.stop with the recorded sessionId, then closes: order: sidePanel.open → ui.stop → window.close; sessionId from ui.status
- PASS P6 Double click on Stop sends one ui.stop: one open, one stop
- PASS P7 Stop fails: the popup stays open with the reason: reason shown, no close
  - Clear session: text 8.7:1, border 4.8:1
  - Clear session: hover rgb(228, 237, 255) -> rgb(207, 223, 253), box unchanged
- PASS P8 Stopped session: Clear session asks with the panel wording, then clears through the same session.clear: confirm → Cancel keeps; Delete session clears (no session left)
- PASS P9 "Use Full panel" opens the panel from the click, switches the mode to full and closes: sidePanel.open → ui.setMode full → close
- PASS P10 Dark theme: Start, Stop and "Use Full panel" stay readable (text >= 4.5:1, border >= 3:1) and hover keeps the box: Start recording (dark): text 6.1:1, border 5.6:1; Start recording (dark): hover rgb(76, 141, 255) -> rgb(120, 168, 255), box unchanged; Stop recording (dark): text 7.7:1, border 7.1:1; Stop recording (dark): hover rgb(255, 123, 114) -> rgb(255, 161, 152), box unchanged
