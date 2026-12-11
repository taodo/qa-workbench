# Toolbar icon: light and dark, idle and recording, real Chrome toolbar at real size; Lite survives a restart

- PASS light: idle toolbar icon (no dot, no badge) at real size: toolbar strip + 1:1 icon crop saved; red pixels 0; mean brightness of the icon area 237
- PASS light: recording: one breathing dot in the icon, no badge text; the popup is closed: 24 frames: dot 21-21 px, strength 145-185
- PASS light: after Stop the dot is gone: red pixels 0,0,0,0
- PASS Lite chosen with the worker (ui.setMode) in launch 1: ui.getMode = lite
- PASS dark: idle toolbar icon (no dot, no badge) at real size: toolbar strip + 1:1 icon crop saved; red pixels 0; mean brightness of the icon area 60
- PASS dark: recording: one breathing dot in the icon, no badge text; the popup is closed: 24 frames: dot 21-21 px, strength 145-185
- PASS dark: after Stop the dot is gone: red pixels 0,0,0,0
- PASS dark: Chrome really rendered its toolbar dark (mean brightness of the icon area is lower than in the light run): light 237, dark 60
- PASS After the Chrome restart the choice is still Lite and the pinned icon opens the popup (not the panel): ui.getMode = lite after the restart; the icon opened the popup

## Facts

```json
{
  "light": {
    "idleLuma": 237,
    "dot": {
      "frames": 24,
      "minPixels": 21,
      "strength": [
        145,
        185
      ]
    }
  },
  "dark": {
    "idleLuma": 60,
    "dot": {
      "frames": 24,
      "minPixels": 21,
      "strength": [
        145,
        185
      ]
    }
  }
}
```
