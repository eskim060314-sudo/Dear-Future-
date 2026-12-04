/* ==========================================================================
   letter.js — School Replicate Proxy Integration for "Dear Future Me"
   ==========================================================================
   Calls NYU ITP/IMA's Replicate proxy directly using `meta/meta-llama-3-8b-instruct`:
     https://itp-ima-replicate-proxy.web.app/api/create_n_get

   No personal REPLICATE_API_TOKEN is required.
   Only voluntary text answers are sent; webcam frames and FaceMesh data are
   never transmitted.
   ========================================================================== */

const SCHOOL_REPLICATE_PROXY_URL =
  "https://itp-ima-replicate-proxy.web.app/api/create_n_get";

const REPLICATE_MODEL = "meta/meta-llama-3-8b-instruct";

/**
 * System instructions guiding the LLM to write an intimate, believable letter.
 */
const FUTURE_SELF_SYSTEM_PROMPT = `You are an imagined future version of the user, writing a personal letter from their selected point in the future.

Write in the first person, as if you are writing to your younger self.

Use the personal information provided by the user naturally throughout the letter. Reflect their personality, current feelings, hopes, and specific question.

Make the letter intimate, thoughtful, and believable. It should feel like something a person might genuinely write to their younger self rather than advice from a chatbot.

Avoid generic motivational phrases, repetitive reassurance, and overly poetic language.

Do not invent specific memories, achievements, relationships, or future events as established facts. Do not claim to predict the user’s actual future.

Write approximately 120–180 words.

Begin with “Dear [user’s name],” or “Dear me,” if no name is provided.

End with “With love, Your future self.”`;

/**
 * Formats the user's voluntary reflections into a structured prompt.
 *
 * @param {object} profile
 * @returns {string}
 */
function buildUserPrompt(profile) {
  const greeting = profile.name
    ? `Begin with "Dear ${profile.name},"`
    : 'Begin with "Dear me,"';

  const lines = [
    "Write a personal letter to your younger self based on the reflections below.",
    "",
    `- Greeting: ${greeting}`,
    `- Years into the future: ${
      profile.yearsAhead || "Not specified (write from a quiet point in the future)"
    }`,
    `- How they describe themselves right now: ${profile.currentSelf || "Not shared"}`,
    `- What they hope will change in their life: ${profile.hopes || "Not shared"}`,
    `- Their question to you: "${profile.question}"`,
    "",
    'End with "With love, Your future self."',
  ];

  return lines.join("\n");
}

/**
 * Formats the closing sign-off cleanly onto two lines if returned on one line.
 *
 * @param {string} rawText
 * @returns {string}
 */
function formatLetterText(rawText) {
  return rawText
    .trim()
    .replace(/With love,\s*Your future self\.?/i, "With love,\nYour future self.");
}

/**
 * Generates a personalized letter from the user's imagined future self
 * through the school's Replicate proxy.
 *
 * @param {object} userProfile
 * @returns {Promise<{ letter: string, model: string }>}
 */
async function generateFutureLetter(userProfile) {
  const payload = {
    name: (userProfile?.name || "").trim(),
    yearsAhead: (userProfile?.yearsAhead || "").trim(),
    currentSelf: (userProfile?.currentSelf || "").trim(),
    hopes: (userProfile?.hopes || "").trim(),
    question: (userProfile?.question || "").trim(),
  };

  if (!payload.question) {
    throw new Error("A final question is required before sending to the future.");
  }

  let response;
  try {
    response = await fetch(SCHOOL_REPLICATE_PROXY_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: REPLICATE_MODEL,
        input: {
          system_prompt: FUTURE_SELF_SYSTEM_PROMPT,
          prompt: buildUserPrompt(payload),
          max_tokens: 360,
          temperature: 0.72,
          top_p: 0.9,
        },
      }),
    });
  } catch (networkError) {
    throw new Error(
      "Could not reach the Replicate proxy. Check your internet connection and try again."
    );
  }

  let data = null;
  try {
    data = await response.json();
  } catch (parseError) {
    throw new Error(`Proxy returned an unreadable response (HTTP ${response.status}).`);
  }

  if (!response.ok) {
    const errorDetail =
      (data && typeof data.error === "string" && data.error) ||
      `Proxy returned HTTP ${response.status}.`;
    throw new Error(errorDetail);
  }

  if (data.status && data.status !== "succeeded") {
    throw new Error(data.error || `Generation ended with status: ${data.status}`);
  }

  let letterText = "";
  if (Array.isArray(data.output)) {
    letterText = data.output.join("");
  } else if (typeof data.output === "string") {
    letterText = data.output;
  }

  const cleaned = formatLetterText(letterText);
  if (!cleaned) {
    throw new Error("The model returned an empty letter.");
  }

  return {
    letter: cleaned,
    model: REPLICATE_MODEL,
  };
}
