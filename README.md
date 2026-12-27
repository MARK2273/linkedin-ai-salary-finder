# LinkedIn AI Salary Finder (Chrome Extension)

Automatically estimates and displays expected salary ranges directly inside LinkedIn job pages by combining your **Google AI (Gemini) API key** with **Google Web Search grounding**.

## Features
- **Works on both LinkedIn layouts**: classic LinkedIn Jobs split view (`/jobs/search`, `/jobs/collections`, `/jobs/view`) and the newer LinkedIn AI Job Search layout.
- **Direct in-page population**:
  - **Job Details pane (right side)**: displays an expected salary card right below the Apply / Save buttons with formatted local currency range (e.g., `₹6.5L – ₹11.5L / yr` in India or `$120k – $155k / yr` in the US), median, inferred experience level, confidence badge, compensation breakdown, and clickable web citations.
  - **Job List cards (left side)**: displays compact inline `Est. ...` salary badges on job cards (auto-queued politely or click on demand).
- **Live Web Search via Gemini**: Uses Gemini's `google_search` grounding tool to search company + role + location salary reports on the web.
- **Smart Auto Model Discovery**: Validates your API key against Google AI `/v1beta/models` and automatically selects the best available Flash model (with manual override supported).
- **7-day Local Cache & Deduplication**: Saves API quota and renders revisited jobs instantly.

## Installation (Chrome / Edge)
1. Open `chrome://extensions` in Chrome.
2. Turn **Developer mode** ON (top-right toggle).
3. Click **Load unpacked** and select this project folder (the cloned or extracted repository directory).
4. Click the extension icon in your toolbar (or click **Connect Google AI Key** on any LinkedIn job page), paste your Google AI Studio API key (`https://aistudio.google.com/apikey`), and click **Save & Connect Key**.
5. Open [LinkedIn Jobs](https://www.linkedin.com/jobs/) — salary estimates will populate automatically on the page.

## Running Tests
```bash
npm test
```
