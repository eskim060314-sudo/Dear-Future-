# Dear Future Me

An interactive web-based art project built with **p5.js**, **ml5.js FaceMesh**, **HTML**, **CSS**, **JavaScript**, and **Replicate (`meta/meta-llama-3-8b-instruct`)**.

Standing before an oversized antique Rococo mirror in a sunlit enchanted forest, you share a few quiet reflections with the mirror, close your eyes for three seconds as the forest dissolves into a dreamlike deep-blue sea, and receive a personalized letter from your imagined future self on textured ivory paper.

---

## Project Files

- **`index.html`** — Page structure, `Cormorant Garamond` and `La Belle Aurore` fonts, `p5.js` (`1.9.4`) & `ml5.js` (`1.2.1`) CDNs, 5-step conversational flow, and stage panels.
- **`style.css`** — Asymmetrical two-column desktop layout (55% mirror / 45% editorial text), mobile responsive fallback, and textured ivory letter presentation.
- **`sketch.js`** — Visual scene rendering (`assets/forest-bg.jpg`, `assets/ocean-bg.jpg`, `assets/mirror-frame.png`, butterflies, dust), `ml5.faceMesh` eye-closure tracking, 5-question state flow, waiting/retry states, and full privacy reset.
- **`letter.js`** — Calls the school Replicate proxy (`https://itp-ima-replicate-proxy.web.app/api/create_n_get`) with `meta/meta-llama-3-8b-instruct`. No personal `REPLICATE_API_TOKEN` is required.
- **`assets/`** — High-resolution forest, ocean, transparent Rococo frame, and textured ivory paper assets.

---

## Running Locally

No API keys, `.env` file, or package installations are needed. Serve the project with any static local server (so the browser grants webcam access):

```bash
cd "/Users/jessicakim/Desktop/future me"
python3 -m http.server 8000
```

Then open **[http://localhost:8000](http://localhost:8000)** in Chrome and allow camera access when prompted.

---

## LLM Model & Prompt Architecture

- **Proxy Endpoint:** `https://itp-ima-replicate-proxy.web.app/api/create_n_get`
- **Model:** `meta/meta-llama-3-8b-instruct`
- **Request Format:**
  ```json
  {
    "model": "meta/meta-llama-3-8b-instruct",
    "input": {
      "system_prompt": "...",
      "prompt": "...",
      "max_tokens": 360,
      "temperature": 0.72,
      "top_p": 0.9
    }
  }
  ```
- **How User Answers Are Passed:** `letter.js` builds a structured prompt from the five voluntary fields (`name`, `yearsAhead`, `currentSelf`, `hopes`, `question`). Generation begins immediately when you submit Question 5 while you close your eyes for 3 seconds. If the model is still responding after you open your eyes, Stage 3 displays `"A letter is finding its way back to you…"`. If the proxy fails, Stage 3 offers a **Try Again** button.

---

## Privacy & Debug Shortcut

- **Privacy:** Webcam video frames and `ml5.faceMesh` landmarks stay strictly inside your browser and are never sent to the proxy. All personal answers are cleared from memory when you click **Return to the Present**.
- **Debug Shortcut:** Press **`B`** during **Stage 2** or **Stage 3** (when not typing in a text field) to bypass eye detection.
