# Gmail Auto Scroll Reader (Chrome Extension)

A lightweight Manifest V3 Chrome extension that runs inside your already logged-in Gmail tab. When you click **Start**, it opens emails one by one, waits for content/images to load, smoothly scrolls to the bottom, pauses briefly, and advances to the next email — up to your daily limit (default: `100`).

It never uses Gmail's bulk **Mark as read** action.

## Features
- Manual trigger via the extension popup (`Start` / `Pause` / `Resume` / `Stop`)
- Compact floating status bar in the bottom-right corner of Gmail while running
- Persistent **daily counter** (resets automatically each calendar day)
- Two navigation modes (with **Split Pane / Reading Pane** support):
  - **Go to Older / previous email (recent → older)** (default — uses a 3-tier fallback: Gmail's `Older` toolbar button → `j` keyboard shortcut → returns to the list and clicks the next older row below, including paging to the next 50 emails)
  - **Return to list & open next Unread (skips read)** (skips already-read emails in a mixed Inbox)
- Optional **Stop when reaching an already-read email** checkbox (stops automatically once you reach previously read mail)
- Smooth scroll down Gmail's internal scroll pane until scroll height stabilizes
- Waits for visible email `<img>` elements to finish loading (with configurable timeout)
- Optional click on **"Display images below"** (never clicks "Always display images from...")
- Configurable randomized delay between emails and scroll speed

## Install in Chrome
1. Open Chrome and navigate to `chrome://extensions`.
2. Turn on **Developer mode** (top-right toggle).
3. Click **Load unpacked**.
4. Select this folder:
   `/Users/ganesh/Documents/gmail-reader-extension`
5. Refresh your Gmail tab (`https://mail.google.com/`).

## Recommended Gmail Settings
1. **Settings → See all settings → General → Images** → select **Always display external images** (optional, since the extension can also click *Display images below*).
2. **Settings → See all settings → General → Keyboard shortcuts** → select **Keyboard shortcuts on** (serves as a fallback if Gmail changes toolbar button labels).

## Usage
1. Open Gmail and go to the view you want to read (for example, search `is:unread` to process unread emails only, or open your Inbox/label).
2. Click the **Gmail Auto Reader** icon in your Chrome toolbar.
3. Adjust your daily limit (default `100`), delay range, navigation mode, and scroll speed if needed.
4. Click **Start**. You can pause or stop anytime from the popup or the floating bottom-right control bar on Gmail.

## Notes
- **Clipped emails (*"View entire message"*)** are intentionally not clicked because Gmail opens them in a new browser tab.
- **No data leaves your browser** — settings and daily counts are stored only in `chrome.storage.local`.
