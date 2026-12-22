# simple overlay

A customizable hardware monitor overlay for Windows. You design overlays on a live canvas, and a transparent, click-through window draws them over your games.

## Run it

Download the installer from [Releases](https://github.com/kagian2/simple-overlay/releases), or run `simple overlay.exe` from this folder. It's a single portable file and needs the WebView2 runtime, which Windows 11 already includes.

## Features

- **Widget styles:** pill, compact bar, Afterburner-style classic rows, ring gauges, live graphs, minimal outlined numbers, crosshair and custom text. Mix any number of them in one layout.
- **Crosshair:** cross, T, X, dot, circle, square, diamond, triangle, chevron, outer lines, your own image, or draw one pixel by pixel. Drawn in real screen pixels so thin lines stay sharp at any display scaling. Import and export CS2 and Valorant crosshair codes, save crosshairs and cycle them with a hotkey, give each game its own, and make it hide, shrink or change color while you hold a key such as right mouse.
- **Stats window:** every sensor in one resizable window, grouped by GPU, CPU, memory, disk and network, with live graphs, a large FPS and frametime section and per-core load bars. Drag it to another monitor; it reopens where you left it and can stay on top. Open it from the sidebar or tray, or on start.
- **Benchmark:** a 3D GPU stress test with four load levels, a CPU stress test that checks its own math for errors, both at once, and system and video memory tests. Scored one-minute runs or long stress runs, followed by a pass or fail report with peak temperatures, throttling and clock drops.
- **Text widget:** your own text with live values, like `Playing at {fps} FPS`.
- **Presets** for each style. Every preset can be fully edited: sensors, colors, fonts, size, background, radius, spacing, outline, anchor and opacity.
- **Sensors:** FPS, frametime, 1% and 0.1% lows; GPU load, temperature, clocks, VRAM, power and fan; CPU load, clock and per-core load; RAM; disk and network throughput; battery and clock. With LibreHardwareMonitor running, you also get every sensor it reads: CPU temperature, fans, voltages and more.
- **Game profiles:** pick a game from the running apps or type its exe, and give it its own layout. Turn on focus mode to show the overlay only while one of those games has focus.
- **Streaming:** set any widget to show on your screen only, on stream only, or both. Stream-only widgets appear in an OBS or Streamlabs browser source at `http://127.0.0.1:4477/`. You can also hide the overlay from all captures (OBS, Discord, Game Bar, screenshots) while still seeing it yourself.
- **Runs as administrator, sets up its sensors:** the first start asks for admin once and registers a scheduled task, so later starts (and Start with Windows) are elevated without a prompt. It then downloads and starts what the sensors need: the PawnIO driver and LibreHardwareMonitor for CPU temperatures, fans and voltages, and PresentMon for FPS. Turn it off in Settings.
- **Smoothing** for jumpy numbers, and an update check against GitHub releases.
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
