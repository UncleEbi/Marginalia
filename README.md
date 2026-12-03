# Marginalia — Reading Made Easy

Marginalia is a browser-based, offline-ready Progressive Web App (PWA) for read-along document reading, synchronized word highlighting, background audio playback, and AI-assisted study summaries.

**Live App:** [https://marginalia-rme.vercel.app/](https://marginalia-rme.vercel.app/)

---

## Key Features

* **Multi-Format Document Reader:** Import **PDF**, **EPUB**, **Word (DOCX)**, and plain **text** files with client-side extraction and an **IndexedDB** local bookshelf.
* **Synchronized Read-Along & Audio Controls:**
  * Highlight modes: **Word Karaoke**, **Sentence Only**, or **Off**, plus **Karaoke Sync Adjustment** (`Slower` / `Faster`).
  * Transport controls: **Play/Pause**, **-15s / +15s** skip, speed adjustment, and **Auto-page** progression.
  * **Sleep Timer** with timed intervals and **End of current chapter** stop support.
  * **Jump to Section** navigation by **Chapters** or **Page Number**, plus **In-Document Search** and **Saved Bookmarks**.
* **Comfortable Reading Themes & Typography:** Switch between **Warm Parchment**, **Clean Light**, **Sepia Paper**, **Nord Dark**, and **Pitch Black OLED**, with customizable font faces and font sizes.
* **Selection Toolbar:** Highlight text in the reader to **Speak**, **Define**, or **Copy** passages on the fly.
* **AI Document Summaries:** Generate **Section Summaries** or **Key Takeaways** and listen to the output immediately.
* **Flexible Voice & Key Options:** Use free **Browser Native** voices, configure **OpenAI Audio** or **ElevenLabs**, or bring your own API keys (**BYOK**) stored locally on your device.

---

## Tech Stack

* **Frontend & PWA:** HTML, CSS, Vanilla JavaScript, Service Worker (`public/sw.js`), Web App Manifest (`public/manifest.webmanifest`), IndexedDB.
* **Document Processing:** Client-side PDF and document extraction modules (`public/pdf-extract.js` and reader modules).
* **Backend & Serverless APIs:** Vercel Serverless Functions (`/api/*`).
* **Auth, Database & Billing:** Supabase (Auth & Postgres) and Paystack.

---

## Project Structure

```text
├── api/                  # Vercel serverless endpoints (TTS, summaries, webhooks, etc.)
├── lib/                  # Shared server/client helper utilities
├── public/               # Static PWA assets, styles, reader & PDF extraction scripts
│   ├── icons/            # PWA & lock-screen icons
│   ├── index.html        # App shell and modals
│   ├── style.css         # Themes, typography, and responsive reader styles
│   ├── app.js            # Reader state, TTS playback, karaoke sync, and UI logic
│   ├── pdf-extract.js    # Client-side PDF text & structure extraction
│   ├── manifest.webmanifest
│   └── sw.js             # Offline caching service worker
├── supabase/migrations/  # Postgres schema, RLS policies, and RPC functions
├── tests/                # Automated test suite
├── package.json
└── vercel.json
