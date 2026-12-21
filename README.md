# simple overlay

A customizable hardware monitor overlay for Windows. You design overlays on a live canvas, and a transparent, click-through window draws them over your games.

## Run it

Download the installer from [Releases](https://github.com/kagian2/simple-overlay/releases), or run `simple overlay.exe` from this folder. It's a single portable file and needs the WebView2 runtime, which Windows 11 already includes.

## Features

- **Six widget styles:** pill, compact bar, Afterburner-style classic rows, ring gauges, live graphs, and minimal outlined numbers. Mix any number of them in one layout.
- **Presets** for each style. Every preset can be fully edited: sensors, colors, fonts, size, background, radius, spacing, outline, anchor and opacity.
- **Sensors:** FPS, frametime, 1% and 0.1% lows; GPU load, temperature, clocks, VRAM, power and fan; CPU load, clock and per-core load; RAM; disk and network throughput; battery and clock. With LibreHardwareMonitor running, you also get every sensor it reads: CPU temperature, fans, voltages and more.
- **Game profiles:** a different layout per game exe, switched automatically when that game has focus.
- **Hotkeys:** show or hide the overlay, cycle layouts, and start or stop recording. They work from inside games.
- **Recording:** writes every sample to CSV, plus a summary with average FPS, lows and peak temperatures.
- **Other:** tray icon, start with Windows, layout import/export, undo/redo, light and dark themes.

## Where sensor data comes from

| Data | Source | Notes |
|---|---|---|
| FPS, frametime, lows | [PresentMon](https://github.com/GameTechDev/PresentMon) | Download it from Settings with one click. Needs admin (Settings has "Restart as administrator") or membership in the *Performance Log Users* group. |
| NVIDIA GPU | NVML from the driver | Works out of the box. |
| CPU load and clock, disk | Windows performance counters | Works out of the box. |
| RAM, network, per-core | sysinfo | Works out of the box. |
| CPU temperature and power, fans, voltages, AMD/Intel GPU | [LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor) over WMI | LHM must be running. Windows has no driver-free way to read these. |

## Overlay mode

The overlay is a transparent, always-on-top window. It shows over borderless and windowed games and the desktop. It doesn't hook into games, so anti-cheat has nothing to flag. It can't draw over exclusive fullscreen, so set games to borderless.

## Develop

```
npm install
npm run tauri dev      # app with live sensors
npm run dev            # editor only, in a browser, with sample data
npm run tauri build    # installer in src-tauri/target/release/bundle/nsis
```

Design notes are in `generated/styles.md`.
