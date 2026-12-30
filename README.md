# Gmail Auto Scroll Reader (Chrome Extension)

A lightweight Manifest V3 Chrome extension (`v1.3.0`) that runs directly inside your already logged-in Gmail tab. When you click **Start**, it opens emails one by one from most recent to older, waits for content/images to load, scrolls smoothly to the bottom, pauses briefly, and advances automatically — stopping as soon as it reaches emails older than today or hits your daily limit (whichever comes first).

It never uses Gmail's bulk **Mark as read** action.

## Features
- Manual trigger via the extension popup (`Start` / `Pause` / `Resume` / `Stop`)
- Compact floating status bar (`v1.3`) in the bottom-right corner of Gmail while running, with live countdown
- Persistent **daily counter** (resets automatically each calendar day)
- **Only read today's emails** enabled by default (stops automatically when emails older than today appear)
- Two navigation modes (with **Split Pane / Reading Pane** support):
  - **Go to Older / previous email (recent → older)** (default — uses a 3-tier fallback: Gmail's `Older` toolbar button → `j` keyboard shortcut → returns to the list and clicks the next older row below, including paging to the next 50 emails)
  - **Return to list & open next Unread (skips read)** (skips already-read emails in a mixed Inbox)
- Optional **Stop when reaching an already-read email** checkbox
- Smooth scroll down Gmail's internal scroll pane until scroll height stabilizes
- Waits for visible email `<img>` elements to finish loading (with configurable timeout)
- Optional click on **"Display images below"** (never clicks *"Always display images from..."*)
- Built-in delay safety clamp (`0–60s`) and automatic storage self-healing

## Default Settings
| Setting | Default |
| --- | --- |
| Navigation Mode | `Go to Older / previous email (recent → older)` |
| Daily limit | `100` |
| Load timeout (s) | `4` |
| Min delay after load (s) | `1` |
| Max delay after load (s) | `2` |
| Scroll speed | `Fast` |
| Click "Display images below" | `On` |
| Start from first unread email | `Off` |
| Only read today's emails | `On` |
| Stop when reaching an already-read email | `Off` |

## Setup (Install in Chrome)
1. Clone or download this repository to a folder on your computer (for example, `gmail-reader-extension`).
2. Open Chrome and go to `chrome://extensions`.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `gmail-reader-extension` folder containing `manifest.json`.
5. Refresh your Gmail tab (`https://mail.google.com/`).

### Updating after changes
1. Open `chrome://extensions` and click **Reload** (↻) on **Gmail Auto Scroll Reader**.
2. Refresh your Gmail tab (`Cmd+R` / `Ctrl+R`) so the latest script loads (confirm the status bar shows `v1.3`).

## Recommended Gmail Settings
1. **Settings → See all settings → General → Images** → select **Always display external images** (optional, since the extension can also click *Display images below*).
2. **Settings → See all settings → General → Keyboard shortcuts** → select **Keyboard shortcuts on** (acts as a fallback if Gmail changes toolbar button labels).

## Usage
1. Open Gmail and navigate to the view you want to process (for example, Inbox, a label, or search `is:unread`).
2. Click the **Gmail Auto Reader** icon in your Chrome toolbar.
3. Adjust any settings if needed — all settings save automatically.
   - Leave **Only read today's emails** checked to stop once today's emails finish (even if fewer than `100`).
   - Uncheck it if you want to read emails from previous days up to the daily limit.
   - Check **Stop when reaching an already-read email** if you want to stop as soon as previously read mail starts.
4. Click **Start**. You can **Pause**, **Resume**, or **Stop** anytime from the popup or the floating bottom-right control bar.

## Notes
- **Stop condition:** Whichever limit is hit first stops the run (end of today's emails, daily limit, already-read email if enabled, or end of the list).
- **Clipped emails (*"View entire message"*)** are intentionally not clicked because Gmail opens them in a new browser tab.
- **Privacy:** No data leaves your browser — settings and daily counts are stored only in `chrome.storage.local`.

