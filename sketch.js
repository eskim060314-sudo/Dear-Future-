/* ==========================================================================
   sketch.js — "Dear Future Me" Interactive Digital Artwork
   ==========================================================================
   Uses p5.js for rendering the sunlit enchanted forest, slow ocean
   transformation, gently moving butterflies, floating dust motes, mirrored
   webcam reflection, and transparent Rococo mirror frame asset, together
   with ml5.js FaceMesh for real-time eye-closure tracking.

   Stages:
     1. MIRROR         — Sunlit enchanted forest, live mirrored webcam & input
     2. CLOSING_EYES   — User closes both eyes for ~3 seconds as scenes shift
     3. TRANSFORMATION — Dreamlike ocean world awaits the user opening their eyes
     4. LETTER         — Textured ivory letter fades in gently + reset button

   Debug Shortcut:
     Press the [B] key during Stage 2 or Stage 3 to bypass eye detection.
   ========================================================================== */

// --------------------------------------------------------------------------
// 1. State Machine Constants & Tuning Parameters
// --------------------------------------------------------------------------

/**
 * Enumerates the four stages of the experience so state transitions stay clear.
 */
const STAGES = {
  MIRROR: "MIRROR",
  CLOSING_EYES: "CLOSING_EYES",
  TRANSFORMATION: "TRANSFORMATION",
  LETTER: "LETTER",
};

/**
 * How long (in milliseconds) both eyes must remain closed in Stage 2.
 */
const REQUIRED_CLOSED_MS = 3000;

/**
 * Eye Aspect Ratio (EAR) thresholds for MediaPipe FaceMesh landmarks.
 * Open eyes typically measure ~0.25–0.36; closed eyes drop below ~0.20.
 * Using two thresholds (hysteresis) prevents rapid flickering between states.
 */
const EAR_CLOSE_THRESHOLD = 0.205;
const EAR_OPEN_THRESHOLD = 0.235;

/**
 * Brief grace period (ms) if FaceMesh temporarily loses a face for a few frames
 * while the user tilts their head with eyes closed.
 */
const FACE_LOSS_GRACE_MS = 350;

/**
 * Brief settle delay (ms) upon entering Stage 3 before checking for open eyes,
 * ensuring the transformation message has a moment to appear first.
 */
const TRANSFORMATION_SETTLE_MS = 750;

/**
 * Normalized oval opening inside the trimmed assets/mirror-frame.png (757x1111):
 * Slightly padded (~0.008) so the glass tucks cleanly beneath the carved inner lip.
 */
const FRAME_OVAL_CALIBRATION = {
  centerXRatio: 0.5000,
  centerYRatio: 0.5347,
  radiusXRatio: 0.340,
  radiusYRatio: 0.324,
};

/**
 * MediaPipe FaceMesh landmark indices for each eye:
 *   outer, inner, upper1, upper2, lower1, lower2
 * Used to compute the Eye Aspect Ratio (vertical opening / horizontal width).
 */
const RIGHT_EYE_LANDMARKS = {
  outer: 33,
  inner: 133,
  upperA: 160,
  upperB: 158,
  lowerA: 144,
  lowerB: 153,
};

const LEFT_EYE_LANDMARKS = {
  outer: 263,
  inner: 362,
  upperA: 385,
  upperB: 387,
  lowerA: 380,
  lowerB: 373,
};

// --------------------------------------------------------------------------
// 2. Global Sketch Variables
// --------------------------------------------------------------------------

// Current active stage
let currentStage = STAGES.MIRROR;
let stageEnteredAtMs = 0;

// Photographic / fine-art image assets
let forestBgImg = null;
let oceanBgImg = null;
let mirrorFrameImg = null;

// Webcam & ml5 FaceMesh state
let video = null;
let faceMesh = null;
let faces = [];
let modelReady = false;
let webcamReady = false;
let webcamErrorMessage = "";

// Eye-tracking state variables
let smoothedLeftEAR = 0.3;
let smoothedRightEAR = 0.3;
let areBothEyesClosed = false;
let areBothEyesOpen = true;
let eyesClosedStartMs = null;
let lastFaceSeenMs = 0;
let closedProgress = 0; // 0.0 (start) -> 1.0 (3 seconds completed)
let openedTooEarlyNotice = false;

// Mirror frame & inner glass geometry (recalculated responsively on resize)
let frameCenterX = 0;
let frameCenterY = 0;
let frameW = 410;
let frameH = 550;
let mirrorX = 0;
let mirrorY = 0;
let mirrorW = 240;
let mirrorH = 330;

// Smooth cinematic transition values
let webcamFadeAlpha = 255; // 255 = full reflection, 0 = fully dissolved into ocean
let oceanMix = 0; // 0.0 = sunlit forest scene, 1.0 = deep-blue ocean scene

// Atmospheric scene elements
let dustParticles = [];
let butterflies = [];

// Conversational Stage 1 profile & letter generation state (cleared on reset)
let currentQuestionStep = 0;
let userProfile = {
  name: "",
  yearsAhead: "",
  currentSelf: "",
  hopes: "",
  question: "",
};
let pendingLetterResult = null;
let waitingForLetter = false;
let letterErrorMessage = "";
let transitioningToLetter = false;
let letterRevealTimeouts = [];

// Cached DOM elements
let dom = {};

// --------------------------------------------------------------------------
// 3. p5.js Lifecycle Functions
// --------------------------------------------------------------------------

/**
 * preload() runs before setup() in p5.js v1.x.
 * Loads the photographic scene assets and initializes the ml5.js FaceMesh model.
 */
function preload() {
  forestBgImg = loadImage(
    "assets/forest-bg.jpg",
    () => console.log("[Dear Future Me] Loaded forest background."),
    () => console.warn("[Dear Future Me] Missing assets/forest-bg.jpg.")
  );

  oceanBgImg = loadImage(
    "assets/ocean-bg.jpg",
    () => console.log("[Dear Future Me] Loaded ocean background."),
    () => console.warn("[Dear Future Me] Missing assets/ocean-bg.jpg.")
  );

  mirrorFrameImg = loadImage(
    "assets/mirror-frame.png",
    () => console.log("[Dear Future Me] Loaded Rococo mirror frame."),
    () => console.warn("[Dear Future Me] Missing assets/mirror-frame.png.")
  );

  if (typeof ml5 === "undefined" || typeof ml5.faceMesh !== "function") {
    console.warn("[Dear Future Me] ml5.faceMesh is unavailable.");
    return;
  }

  try {
    faceMesh = ml5.faceMesh(
      {
        maxFaces: 1,
        refineLandmarks: false,
        flipHorizontal: false,
      },
      () => {
        modelReady = true;
        console.log("[Dear Future Me] ml5 FaceMesh model loaded.");
      }
    );
  } catch (error) {
    console.error("[Dear Future Me] Error initializing ml5 FaceMesh:", error);
  }
}

/**
 * setup() initializes the canvas, atmospheric dust/butterflies, UI events, and webcam.
 */
function setup() {
  const canvas = createCanvas(windowWidth, windowHeight);
  canvas.parent("canvas-container");
  pixelDensity(min(window.devicePixelRatio || 1, 2));

  cacheDomElements();
  bindUiEvents();
  calculateMirrorGeometry();
  initializeAtmosphere();
  initializeWebcam();

  setStage(STAGES.MIRROR);
}

/**
 * draw() runs continuously (~60 frames per second) to animate transitions,
 * update eye-tracking logic, and render the forest/ocean scene and mirror.
 */
function draw() {
  // 1. Update cinematic cross-fade & reflection opacity smoothly
  updateVisualTransitions();

  // 2. Update eye-detection timers and stage progression
  updateEyeTracking();

  // 3. Draw sunlit enchanted forest transitioning seamlessly into the deep ocean
  drawWorldBackdrop();

  // 4. Draw subtle sunlit dust motes drifting behind the mirror
  updateAndDrawDust(false);

  // 5. Draw the clipped oval mirror glass (live reflection -> dreamlike ocean)
  drawMirrorInterior();

  // 6. Draw the transparent Rococo antique mirror frame with soft natural shadow
  drawRococoMirrorFrame();

  // 7. Draw gently moving forest butterflies & foreground dust motes
  updateAndDrawButterflies();
  updateAndDrawDust(true);
}

/**
 * Keeps the canvas and mirror centered when the browser window is resized.
 */
function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  calculateMirrorGeometry();
  initializeAtmosphere();
}

/**
 * Temporary keyboard shortcut to bypass eye detection for debugging/testing:
 * Press [B] while in Stage 2 or Stage 3.
 */
function keyPressed() {
  // Ignore keyboard shortcuts while the user is typing in any input or textarea.
  const activeTag = document.activeElement ? document.activeElement.tagName : "";
  if (activeTag === "INPUT" || activeTag === "TEXTAREA") {
    return;
  }

  if (key === "b" || key === "B") {
    if (currentStage === STAGES.CLOSING_EYES) {
      console.log("[Debug Bypass] Skipping Stage 2 eye-closure hold -> Stage 3.");
      closedProgress = 1;
      setStage(STAGES.TRANSFORMATION);
    } else if (currentStage === STAGES.TRANSFORMATION) {
      console.log("[Debug Bypass] Skipping Stage 3 eye-open detection -> Stage 4.");
      completeTransformationIntoLetter();
    }
  }
}

// --------------------------------------------------------------------------
// 4. Initialization Helpers (DOM, Geometry, Atmosphere, Webcam)
// --------------------------------------------------------------------------

/**
 * Stores references to HTML elements so we don't query the DOM every frame.
 */
function cacheDomElements() {
  dom = {
    siteHeader: document.querySelector(".site-header"),
    stageMirror: document.getElementById("stage-mirror"),
    stageClosing: document.getElementById("stage-closing"),
    stageTransformation: document.getElementById("stage-transformation"),
    stageLetter: document.getElementById("stage-letter"),
    questionSteps: Array.from(document.querySelectorAll(".question-step")),
    horizonChoices: Array.from(document.querySelectorAll(".horizon-choice")),
    inputName: document.getElementById("input-name"),
    inputSelf: document.getElementById("input-self"),
    inputHopes: document.getElementById("input-hopes"),
    questionInput: document.getElementById("question-input"),
    inputWhisper: document.getElementById("input-whisper"),
    sendButton: document.getElementById("send-button"),
    closingWhisper: document.getElementById("closing-whisper"),
    transformationWhisper: document.getElementById("transformation-whisper"),
    retryControls: document.getElementById("retry-controls"),
    retryErrorDetail: document.getElementById("retry-error-detail"),
    retryButton: document.getElementById("retry-button"),
    retryResetButton: document.getElementById("retry-reset-button"),
    letterQuestionEcho: document.getElementById("letter-question-echo"),
    letterBody: document.getElementById("letter-body"),
    letterFooter: document.querySelector(".letter-footer"),
    returnButton: document.getElementById("return-button"),
  };
}

/**
 * Attaches click and keyboard handlers to the 5-step conversation & stage buttons.
 */
function bindUiEvents() {
  // Continue buttons advance after keeping the user's answer
  document.querySelectorAll("[data-next-step]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextStep = Number(btn.getAttribute("data-next-step"));
      saveCurrentStepValue(false);
      goToQuestionStep(nextStep);
    });
  });

  // Skip buttons clear the optional field and advance gently
  document.querySelectorAll("[data-skip-step]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextStep = Number(btn.getAttribute("data-skip-step"));
      saveCurrentStepValue(true);
      goToQuestionStep(nextStep);
    });
  });

  // Selectable time-horizon buttons (5, 10, 20 years)
  dom.horizonChoices.forEach((choiceBtn) => {
    choiceBtn.addEventListener("click", () => {
      dom.horizonChoices.forEach((b) => b.classList.remove("is-selected"));
      choiceBtn.classList.add("is-selected");
      userProfile.yearsAhead = choiceBtn.getAttribute("data-years") || "";
      setTimeout(() => {
        if (currentStage === STAGES.MIRROR && currentQuestionStep === 1) {
          goToQuestionStep(2);
        }
      }, 280);
    });
  });

  // Allow Enter to advance through Steps 1, 3, and 4
  dom.inputName.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      saveCurrentStepValue(false);
      goToQuestionStep(1);
    }
  });

  dom.inputSelf.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      saveCurrentStepValue(false);
      goToQuestionStep(3);
    }
  });

  dom.inputHopes.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      saveCurrentStepValue(false);
      goToQuestionStep(4);
    }
  });

  dom.sendButton.addEventListener("click", handleQuestionSubmit);

  // Allow pressing Enter (without Shift) in the final textarea to submit
  dom.questionInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      handleQuestionSubmit();
    }
  });

  dom.questionInput.addEventListener("input", () => {
    if (dom.inputWhisper.textContent) {
      dom.inputWhisper.textContent = "";
    }
  });

  dom.retryButton.addEventListener("click", handleRetryLetter);
  dom.retryResetButton.addEventListener("click", resetExperience);
  dom.returnButton.addEventListener("click", resetExperience);
}

/**
 * Stores or clears the current question step's answer in memory only.
 */
function saveCurrentStepValue(isSkipped) {
  if (currentQuestionStep === 0) {
    userProfile.name = isSkipped ? "" : dom.inputName.value.trim();
    if (isSkipped) dom.inputName.value = "";
  } else if (currentQuestionStep === 1 && isSkipped) {
    userProfile.yearsAhead = "";
    dom.horizonChoices.forEach((b) => b.classList.remove("is-selected"));
  } else if (currentQuestionStep === 2) {
    userProfile.currentSelf = isSkipped ? "" : dom.inputSelf.value.trim();
    if (isSkipped) dom.inputSelf.value = "";
  } else if (currentQuestionStep === 3) {
    userProfile.hopes = isSkipped ? "" : dom.inputHopes.value.trim();
    if (isSkipped) dom.inputHopes.value = "";
  }
}

/**
 * Gently cross-fades to one of the 5 conversational questions in Stage 1.
 */
function goToQuestionStep(stepIndex) {
  currentQuestionStep = constrain(stepIndex, 0, dom.questionSteps.length - 1);

  dom.questionSteps.forEach((stepEl, idx) => {
    stepEl.classList.toggle("is-active", idx === currentQuestionStep);
  });
}

/**
 * Computes responsive dimensions for the Rococo frame and aligns the inner
 * webcam oval precisely with the transparent opening in mirror-frame.png.
 */
function calculateMirrorGeometry() {
  const frameAspect =
    mirrorFrameImg && mirrorFrameImg.width > 0 && mirrorFrameImg.height > 0
      ? mirrorFrameImg.width / mirrorFrameImg.height
      : 757 / 1111;

  if (width >= 900) {
    // Desktop asymmetrical two-column composition:
    // Left 55% hosts a life-sized antique mirror filling ~98–100vh
    // (outermost crest/scroll tips may kiss or extend slightly beyond edges)
    frameCenterX = width * 0.275;
    frameCenterY = height * 0.495;

    const maxColumnW = width * 0.58;
    frameH = height * 1.02;
    frameW = frameH * frameAspect;

    if (frameW > maxColumnW) {
      frameW = maxColumnW;
      frameH = frameW / frameAspect;
    }
  } else {
    // Mobile fallback: vertically stacked centered composition
    frameCenterX = width * 0.5;
    frameCenterY = height * 0.42;

    const maxMobileW = width * 0.88;
    frameH = height * 0.52;
    frameW = frameH * frameAspect;

    if (frameW > maxMobileW) {
      frameW = maxMobileW;
      frameH = frameW / frameAspect;
    }
  }

  // Match the inner oval glass exactly to the frame's transparent cutout
  mirrorX = frameCenterX + (FRAME_OVAL_CALIBRATION.centerXRatio - 0.5) * frameW;
  mirrorY = frameCenterY + (FRAME_OVAL_CALIBRATION.centerYRatio - 0.5) * frameH;
  mirrorW = frameW * (FRAME_OVAL_CALIBRATION.radiusXRatio * 2);
  mirrorH = frameH * (FRAME_OVAL_CALIBRATION.radiusYRatio * 2);
}

/**
 * Populates subtle floating dust particles and gently moving forest butterflies.
 */
function initializeAtmosphere() {
  dustParticles = [];
  butterflies = [];

  // Subtle floating dust / sunlit pollen motes (kept understated and organic)
  const dustCount = 42;
  for (let i = 0; i < dustCount; i++) {
    dustParticles.push(createDustMote(i < 16));
  }

  // A few gently drifting butterflies framing the enchanted forest clearing
  const butterflyConfigs =
    width >= 900
      ? [
          { startX: 0.08, startY: 0.28, scale: 0.92, hue: "cream", speed: 0.30 },
          { startX: 0.49, startY: 0.22, scale: 0.78, hue: "ochre", speed: 0.26 },
          { startX: 0.10, startY: 0.74, scale: 0.76, hue: "paleBlue", speed: 0.24 },
          { startX: 0.51, startY: 0.76, scale: 0.84, hue: "cream", speed: 0.28 },
        ]
      : [
          { startX: 0.14, startY: 0.28, scale: 0.82, hue: "cream", speed: 0.30 },
          { startX: 0.85, startY: 0.24, scale: 0.74, hue: "ochre", speed: 0.26 },
          { startX: 0.16, startY: 0.58, scale: 0.72, hue: "paleBlue", speed: 0.24 },
          { startX: 0.84, startY: 0.56, scale: 0.78, hue: "cream", speed: 0.28 },
        ];

  for (let i = 0; i < butterflyConfigs.length; i++) {
    const cfg = butterflyConfigs[i];
    butterflies.push({
      x: width * cfg.startX,
      y: height * cfg.startY,
      anchorX: width * cfg.startX,
      anchorY: height * cfg.startY,
      wanderPhase: random(TWO_PI),
      flapPhase: random(TWO_PI),
      flapSpeed: random(0.085, 0.125),
      scale: cfg.scale,
      hue: cfg.hue,
      speed: cfg.speed,
      heading: random(-0.4, 0.4),
    });
  }
}

/**
 * Creates a single organic floating dust mote.
 *
 * @param {boolean} isForeground - True if drifting gently in front of the mirror.
 * @returns {object} Dust particle state.
 */
function createDustMote(isForeground) {
  return {
    x: random(width),
    y: random(height),
    vx: random(-0.14, 0.16),
    vy: random(-0.22, -0.04),
    size: random(1.3, 3.1),
    maxAlpha: random(45, 115),
    phase: random(TWO_PI),
    isForeground,
  };
}

/**
 * Initializes the webcam feed and attaches ml5.js FaceMesh detection,
 * handling permission denials or missing cameras gracefully.
 */
function initializeWebcam() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    webcamErrorMessage =
      "Camera access is unavailable in this browser.\nYou may still explore using [B] to advance.";
    return;
  }

  // Check browser permission status if supported (does not trigger an extra prompt).
  if (navigator.permissions && navigator.permissions.query) {
    navigator.permissions
      .query({ name: "camera" })
      .then((status) => {
        if (status.state === "denied") {
          webcamErrorMessage =
            "The mirror rests in quiet mist without camera access.\nAllow permission or press [B] during reflection stages.";
        }
      })
      .catch(() => {
        // Ignore if browser does not support querying "camera" permission.
      });
  }

  try {
    video = createCapture(VIDEO, () => {
      webcamReady = true;
      webcamErrorMessage = "";
      console.log("[Dear Future Me] Webcam stream ready.");
      startFaceMeshTracking();
    });

    video.size(640, 480);
    video.hide();

    if (video && video.elt) {
      video.elt.addEventListener("error", () => {
        webcamReady = false;
        webcamErrorMessage =
          "Unable to wake the mirror's reflection.\nCheck camera permissions or press [B] during reflection stages.";
      });
    }

    setTimeout(() => {
      if (!webcamReady && !webcamErrorMessage) {
        webcamErrorMessage =
          "Awaiting camera permission to awaken the mirror...\n(Or press [B] during Stages 2 & 3 to continue.)";
      }
    }, 5500);
  } catch (error) {
    console.warn("[Dear Future Me] Failed to create webcam capture:", error);
    webcamErrorMessage =
      "The mirror could not access a webcam.\nYou may still experience the artwork using [B] to advance.";
  }
}

/**
 * Starts continuous FaceMesh detection once both the webcam and model are ready.
 */
function startFaceMeshTracking() {
  if (!webcamReady || !modelReady || !faceMesh) {
    if (webcamReady) {
      setTimeout(startFaceMeshTracking, 350);
    }
    return;
  }

  try {
    faceMesh.detectStart(video, gotFaces);
  } catch (error) {
    console.warn("[Dear Future Me] Could not start FaceMesh detection:", error);
  }
}

/**
 * Callback invoked by ml5.js FaceMesh whenever new face landmarks arrive.
 *
 * @param {Array} results - Array of detected faces with 468 keypoints each.
 */
function gotFaces(results) {
  faces = results || [];
  if (faces.length > 0) {
    lastFaceSeenMs = millis();
  }
}

// --------------------------------------------------------------------------
// 5. State Machine & User Flow Transitions (Preserved Intact)
// --------------------------------------------------------------------------

/**
 * Switches between stages cleanly, updating HTML overlays and state timers.
 *
 * @param {string} nextStage - One of the keys from STAGES.
 */
function setStage(nextStage) {
  currentStage = nextStage;
  stageEnteredAtMs = millis();

  dom.stageMirror.classList.toggle("is-active", nextStage === STAGES.MIRROR);
  dom.stageClosing.classList.toggle("is-active", nextStage === STAGES.CLOSING_EYES);
  dom.stageTransformation.classList.toggle(
    "is-active",
    nextStage === STAGES.TRANSFORMATION
  );
  dom.stageLetter.classList.toggle("is-active", nextStage === STAGES.LETTER);

  document.body.classList.toggle("stage-letter-active", nextStage === STAGES.LETTER);

  if (nextStage === STAGES.MIRROR) {
    transitioningToLetter = false;
  } else if (nextStage === STAGES.CLOSING_EYES) {
    eyesClosedStartMs = null;
    closedProgress = 0;
    openedTooEarlyNotice = false;
    updateClosingWhisper();
  } else if (nextStage === STAGES.TRANSFORMATION) {
    transitioningToLetter = false;
    dom.retryControls.hidden = true;
    dom.retryErrorDetail.textContent = "";
    dom.transformationWhisper.textContent = "Open your eyes when you are ready.";
  }
}

/**
 * Called when the user submits their final question in Stage 1.
 */
function handleQuestionSubmit() {
  const questionText = dom.questionInput.value.trim();

  if (!questionText) {
    dom.inputWhisper.textContent = "Whisper a question before sending it into the mist.";
    dom.questionInput.focus();
    return;
  }

  // Capture any final edits and start the Replicate LLM request immediately
  userProfile.name = dom.inputName.value.trim();
  userProfile.currentSelf = dom.inputSelf.value.trim();
  userProfile.hopes = dom.inputHopes.value.trim();
  userProfile.question = questionText;

  dom.inputWhisper.textContent = "";
  dom.questionInput.blur();

  requestLetterGeneration();
  setStage(STAGES.CLOSING_EYES);
}

/**
 * Starts (or retries) the asynchronous request to the Replicate backend proxy.
 * Never falls back to placeholder letters on failure.
 */
function requestLetterGeneration() {
  pendingLetterResult = null;
  letterErrorMessage = "";
  waitingForLetter = true;

  if (dom.retryControls) {
    dom.retryControls.hidden = true;
    dom.retryErrorDetail.textContent = "";
  }

  generateFutureLetter(userProfile)
    .then((result) => {
      pendingLetterResult = result;
      waitingForLetter = false;

      if (
        currentStage === STAGES.TRANSFORMATION &&
        (transitioningToLetter || (areBothEyesOpen && hasSettledInStage3()))
      ) {
        revealLetterStage();
      }
    })
    .catch((error) => {
      console.error("[Dear Future Me] Replicate letter generation failed:", error);
      waitingForLetter = false;
      letterErrorMessage =
        (error && error.message) || "Unable to receive a letter from the server.";

      if (
        currentStage === STAGES.TRANSFORMATION &&
        (transitioningToLetter || (areBothEyesOpen && hasSettledInStage3()))
      ) {
        showTransformationErrorState();
      }
    });
}

/**
 * Retries the LLM API request from Stage 3 after an error.
 */
function handleRetryLetter() {
  transitioningToLetter = true;
  dom.transformationWhisper.textContent = "A letter is finding its way back to you…";
  requestLetterGeneration();
}

/**
 * Returns true if enough time has passed in Stage 3 so open-eye detection feels intentional.
 */
function hasSettledInStage3() {
  return millis() - stageEnteredAtMs >= TRANSFORMATION_SETTLE_MS;
}

/**
 * Advances from Stage 3 to Stage 4 only when BOTH eye-closing and LLM generation succeed.
 */
function completeTransformationIntoLetter() {
  if (transitioningToLetter) return;
  transitioningToLetter = true;

  if (pendingLetterResult) {
    revealLetterStage();
  } else if (letterErrorMessage) {
    showTransformationErrorState();
  } else {
    dom.transformationWhisper.textContent = "A letter is finding its way back to you…";
  }
}

/**
 * Displays a graceful error state with a retry option if the Replicate API failed.
 */
function showTransformationErrorState() {
  dom.transformationWhisper.textContent =
    "The mirror could not reach your future self right now.";
  dom.retryErrorDetail.textContent = letterErrorMessage;
  dom.retryControls.hidden = false;
}

/**
 * Populates the textured ivory paper with the generated letter and animates paragraphs in gently.
 */
function revealLetterStage() {
  clearLetterRevealTimeouts();

  const letterText = pendingLetterResult.letter;

  dom.letterQuestionEcho.textContent = `“${userProfile.question}”`;
  dom.letterBody.innerHTML = "";
  dom.letterFooter.classList.remove("is-visible");

  const paragraphs = letterText
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  paragraphs.forEach((paragraphText, index) => {
    const pElement = document.createElement("p");
    pElement.className = "letter-paragraph";

    // Apply subtle handwritten script styling to the closing sign-off
    if (
      index === paragraphs.length - 1 &&
      paragraphText.toLowerCase().includes("with love")
    ) {
      pElement.classList.add("is-signature");
    }

    const lines = paragraphText.split("\n");
    lines.forEach((line, lineIndex) => {
      pElement.appendChild(document.createTextNode(line));
      if (lineIndex < lines.length - 1) {
        pElement.appendChild(document.createElement("br"));
      }
    });

    dom.letterBody.appendChild(pElement);

    const timeoutId = setTimeout(() => {
      pElement.classList.add("is-visible");
    }, 500 + index * 700);
    letterRevealTimeouts.push(timeoutId);
  });

  const footerTimeoutId = setTimeout(() => {
    dom.letterFooter.classList.add("is-visible");
  }, 650 + paragraphs.length * 700);
  letterRevealTimeouts.push(footerTimeoutId);

  setStage(STAGES.LETTER);
}

/**
 * Cancels scheduled paragraph fade-in timers when resetting the artwork.
 */
function clearLetterRevealTimeouts() {
  for (let i = 0; i < letterRevealTimeouts.length; i++) {
    clearTimeout(letterRevealTimeouts[i]);
  }
  letterRevealTimeouts = [];
}

/**
 * Resets the entire experience back to Stage 1 ("Return to the Present").
 */
function resetExperience() {
  clearLetterRevealTimeouts();

  userProfile = {
    name: "",
    yearsAhead: "",
    currentSelf: "",
    hopes: "",
    question: "",
  };
  pendingLetterResult = null;
  waitingForLetter = false;
  letterErrorMessage = "";
  transitioningToLetter = false;

  eyesClosedStartMs = null;
  closedProgress = 0;
  openedTooEarlyNotice = false;

  dom.inputName.value = "";
  dom.inputSelf.value = "";
  dom.inputHopes.value = "";
  dom.questionInput.value = "";
  dom.horizonChoices.forEach((b) => b.classList.remove("is-selected"));
  dom.inputWhisper.textContent = "";
  dom.closingWhisper.textContent = "";
  dom.retryControls.hidden = true;
  dom.retryErrorDetail.textContent = "";
  dom.letterBody.innerHTML = "";
  dom.letterFooter.classList.remove("is-visible");

  goToQuestionStep(0);
  setStage(STAGES.MIRROR);
}

// --------------------------------------------------------------------------
// 6. Eye-Closure Detection Logic (ml5.js FaceMesh + Eye Aspect Ratio)
// --------------------------------------------------------------------------

/**
 * Computes the Euclidean distance between two FaceMesh keypoints.
 */
function distanceBetweenPoints(pointA, pointB) {
  return dist(pointA.x, pointA.y, pointB.x, pointB.y);
}

/**
 * Computes the Eye Aspect Ratio (EAR) for a single eye.
 */
function computeEyeAspectRatio(keypoints, indices) {
  const outer = keypoints[indices.outer];
  const inner = keypoints[indices.inner];
  const upperA = keypoints[indices.upperA];
  const upperB = keypoints[indices.upperB];
  const lowerA = keypoints[indices.lowerA];
  const lowerB = keypoints[indices.lowerB];

  if (!outer || !inner || !upperA || !upperB || !lowerA || !lowerB) {
    return null;
  }

  const horizontalWidth = distanceBetweenPoints(outer, inner);
  if (horizontalWidth < 1) {
    return null;
  }

  const verticalA = distanceBetweenPoints(upperA, lowerA);
  const verticalB = distanceBetweenPoints(upperB, lowerB);

  return (verticalA + verticalB) / (2.0 * horizontalWidth);
}

/**
 * Evaluates FaceMesh results each frame and updates Stage 2 & Stage 3 progression.
 */
function updateEyeTracking() {
  const now = millis();
  const hasFace = faces.length > 0 && faces[0].keypoints && faces[0].keypoints.length >= 400;

  if (hasFace) {
    const keypoints = faces[0].keypoints;
    const rawLeftEAR = computeEyeAspectRatio(keypoints, LEFT_EYE_LANDMARKS);
    const rawRightEAR = computeEyeAspectRatio(keypoints, RIGHT_EYE_LANDMARKS);

    if (rawLeftEAR !== null && rawRightEAR !== null) {
      smoothedLeftEAR = lerp(smoothedLeftEAR, rawLeftEAR, 0.38);
      smoothedRightEAR = lerp(smoothedRightEAR, rawRightEAR, 0.38);

      if (
        smoothedLeftEAR < EAR_CLOSE_THRESHOLD &&
        smoothedRightEAR < EAR_CLOSE_THRESHOLD
      ) {
        areBothEyesClosed = true;
        areBothEyesOpen = false;
      } else if (
        smoothedLeftEAR > EAR_OPEN_THRESHOLD &&
        smoothedRightEAR > EAR_OPEN_THRESHOLD
      ) {
        areBothEyesClosed = false;
        areBothEyesOpen = true;
      }
    }
  }

  // Stage 2: User must keep BOTH eyes closed for ~3 seconds
  if (currentStage === STAGES.CLOSING_EYES) {
    const faceRecentlyVisible = hasFace || now - lastFaceSeenMs < FACE_LOSS_GRACE_MS;

    if (faceRecentlyVisible && areBothEyesClosed) {
      if (eyesClosedStartMs === null) {
        eyesClosedStartMs = now;
        openedTooEarlyNotice = false;
      }

      const elapsedClosedMs = now - eyesClosedStartMs;
      closedProgress = constrain(elapsedClosedMs / REQUIRED_CLOSED_MS, 0, 1);

      updateClosingWhisper();

      if (closedProgress >= 1) {
        setStage(STAGES.TRANSFORMATION);
      }
    } else {
      if (eyesClosedStartMs !== null && closedProgress < 1) {
        openedTooEarlyNotice = true;
      }
      eyesClosedStartMs = null;
      closedProgress = lerp(closedProgress, 0, 0.25);
      if (closedProgress < 0.01) {
        closedProgress = 0;
      }
      updateClosingWhisper();
    }
  }

  // Stage 3: Wait for the user to open both eyes before revealing the letter
  if (currentStage === STAGES.TRANSFORMATION) {
    if (hasSettledInStage3() && hasFace && areBothEyesOpen) {
      completeTransformationIntoLetter();
    }
  }
}

/**
 * Updates the subtle poetic whisper beneath the Stage 2 instruction.
 */
function updateClosingWhisper() {
  if (!dom.closingWhisper) return;

  if (!webcamReady && webcamErrorMessage) {
    dom.closingWhisper.textContent = "Press [B] when you are ready to continue.";
    return;
  }

  if (eyesClosedStartMs !== null) {
    const secondsRemaining = Math.max(
      1,
      Math.ceil((REQUIRED_CLOSED_MS * (1 - closedProgress)) / 1000)
    );
    dom.closingWhisper.textContent = `Hold the quiet... (${secondsRemaining})`;
  } else if (openedTooEarlyNotice) {
    dom.closingWhisper.textContent =
      "Your eyes opened too soon — close both eyes and rest for three seconds.";
  } else {
    dom.closingWhisper.textContent = "Keep both eyes gently closed for three seconds.";
  }
}

// --------------------------------------------------------------------------
// 7. Cinematic Visual Rendering (Forest -> Ocean, Mirror Glass, Rococo Frame)
// --------------------------------------------------------------------------

/**
 * Smoothly interpolates reflection fade and the forest-to-ocean cross-fade.
 */
function updateVisualTransitions() {
  let targetWebcamAlpha = 255;
  let targetOceanMix = 0;

  if (currentStage === STAGES.MIRROR) {
    targetWebcamAlpha = 255;
    targetOceanMix = 0;
  } else if (currentStage === STAGES.CLOSING_EYES) {
    // Gradually dissolve reflection and begin drifting from forest into ocean
    targetWebcamAlpha = lerp(255, 25, closedProgress);
    targetOceanMix = lerp(0.08, 0.78, closedProgress);
  } else {
    // Stage 3 & Stage 4: fully immersed in the dreamlike ocean world
    targetWebcamAlpha = 0;
    targetOceanMix = 1.0;
  }

  webcamFadeAlpha = lerp(webcamFadeAlpha, targetWebcamAlpha, 0.045);
  oceanMix = lerp(oceanMix, targetOceanMix, 0.032);
}

/**
 * Draws an image scaled proportionally to cover the entire viewport ("CSS cover")
 * with optional gentle drift and opacity.
 */
function drawCoverImage(img, alpha, driftX, driftY, scaleBoost) {
  if (!img || img.width <= 0 || alpha <= 0.5) return;

  const imgAspect = img.width / img.height;
  const viewAspect = width / height;

  let drawW = width;
  let drawH = height;

  if (imgAspect > viewAspect) {
    drawH = height * scaleBoost;
    drawW = drawH * imgAspect;
  } else {
    drawW = width * scaleBoost;
    drawH = drawW / imgAspect;
  }

  push();
  imageMode(CENTER);
  if (alpha < 254.5) {
    tint(255, alpha);
  } else {
    noTint();
  }
  image(img, width * 0.5 + driftX, height * 0.5 + driftY, drawW, drawH);
  pop();
  noTint();
}

/**
 * Renders the sunlit enchanted forest and slowly cross-fades it into the
 * dreamlike ocean scene with organic atmospheric lighting and depth.
 */
function drawWorldBackdrop() {
  background(22, 28, 20);

  // Subtle organic camera breath so the forest and sea feel alive
  const forestDriftX = sin(frameCount * 0.0025) * 6;
  const forestDriftY = cos(frameCount * 0.002) * 4;

  // 1. Sunlit enchanted forest layer (preserves natural sunlight and colors)
  if (oceanMix < 0.995) {
    drawCoverImage(
      forestBgImg,
      255 * (1 - oceanMix * 0.25),
      forestDriftX,
      forestDriftY,
      1.03
    );
  }

  // 2. Dreamlike ocean layer (cross-fades slowly and seamlessly)
  if (oceanMix > 0.005) {
    const seaDriftX = cos(frameCount * 0.0032) * 10;
    const seaDriftY = sin(frameCount * 0.004) * 5;
    drawCoverImage(oceanBgImg, 255 * oceanMix, seaDriftX, seaDriftY, 1.04);
  }

  // 3. Subtle uniform dark overlay (~18% opacity) for ivory text legibility
  //    without dulling the warm sunlight or introducing artificial gradients
  noStroke();
  const scrimR = lerp(12, 8, oceanMix);
  const scrimG = lerp(14, 14, oceanMix);
  const scrimB = lerp(10, 22, oceanMix);
  fill(scrimR, scrimG, scrimB, 255 * 0.18);
  rect(0, 0, width, height);
}

/**
 * Draws everything inside the oval mirror glass (clipped beneath the Rococo frame):
 * - Horizontally flipped live webcam reflection (Stage 1)
 * - Dreamlike ocean portal inside the glass (Stages 2–4)
 * - Subtle antique mirror vignette & delicate progress hairline in Stage 2
 */
function drawMirrorInterior() {
  const ctx = drawingContext;

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(mirrorX, mirrorY, mirrorW * 0.5, mirrorH * 0.5, 0, 0, TWO_PI);
  ctx.clip();

  // Base muted antique glass depth
  ctx.fillStyle = lerpColorHex("#1d231b", "#0d1b30", oceanMix);
  ctx.fillRect(
    mirrorX - mirrorW * 0.55,
    mirrorY - mirrorH * 0.55,
    mirrorW * 1.1,
    mirrorH * 1.1
  );

  // Live horizontally flipped webcam feed
  if (webcamReady && video && video.width > 0 && webcamFadeAlpha > 1) {
    drawMirroredWebcam();
  } else if (!webcamReady && webcamFadeAlpha > 20) {
    drawWebcamFallbackMist();
  }

  // Dreamlike ocean portal slowly emerging inside the mirror glass
  if (oceanMix > 0.01 && oceanBgImg && oceanBgImg.width > 0) {
    drawOceanInsideMirror();
  }

  // Soft vintage mirror edge shadow & gentle glass sheen
  drawMirrorGlassFinish();

  // Delicate muted-gold hairline arc tracing 3-second progress in Stage 2
  if (currentStage === STAGES.CLOSING_EYES && closedProgress > 0.01) {
    drawEyeClosureHairline();
  }

  ctx.restore();
}

/**
 * Renders the live webcam feed flipped horizontally like a physical mirror,
 * scaled proportionally ("cover") so the user's face is never distorted.
 */
function drawMirroredWebcam() {
  const videoAspect = video.width / video.height;
  const mirrorAspect = mirrorW / mirrorH;

  let drawW = mirrorW;
  let drawH = mirrorH;

  if (videoAspect > mirrorAspect) {
    drawH = mirrorH;
    drawW = drawH * videoAspect;
  } else {
    drawW = mirrorW;
    drawH = drawW / videoAspect;
  }

  push();
  translate(mirrorX, mirrorY);
  scale(-1, 1);
  imageMode(CENTER);
  // Subtle warm-silver antique glass tone (natural, not neon)
  tint(242, 238, 228, webcamFadeAlpha);
  image(video, 0, 0, drawW, drawH);
  pop();
  noTint();
}

/**
 * Displays a quiet misty note inside the mirror if webcam permission is unavailable.
 */
function drawWebcamFallbackMist() {
  push();
  noStroke();
  fill(228, 224, 212, 20 * (webcamFadeAlpha / 255));
  ellipse(mirrorX, mirrorY, mirrorW * 0.8, mirrorH * 0.8);

  if (webcamErrorMessage) {
    fill(244, 236, 220, 210 * (webcamFadeAlpha / 255));
    textAlign(CENTER, CENTER);
    textFont("Cormorant Garamond, Georgia, serif");
    textSize(constrain(mirrorW * 0.056, 13, 17));
    textLeading(22);
    text(webcamErrorMessage, mirrorX, mirrorY, mirrorW * 0.74, mirrorH * 0.55);
  }
  pop();
}

/**
 * Renders the dreamlike ocean water gently moving inside the mirror oval.
 */
function drawOceanInsideMirror() {
  const imgAspect = oceanBgImg.width / oceanBgImg.height;
  const drawH = mirrorH * 1.15;
  const drawW = max(mirrorW * 1.15, drawH * imgAspect);
  const waveShiftX = sin(frameCount * 0.008) * 14;
  const waveShiftY = cos(frameCount * 0.006) * 6;

  push();
  imageMode(CENTER);
  tint(235, 244, 255, 240 * oceanMix);
  image(oceanBgImg, mirrorX + waveShiftX, mirrorY + waveShiftY, drawW, drawH);
  pop();
  noTint();
}

/**
 * Adds natural antique mirror inner shadow and subtle glass reflection sheen.
 */
function drawMirrorGlassFinish() {
  const ctx = drawingContext;
  const vig = ctx.createRadialGradient(
    mirrorX,
    mirrorY,
    mirrorW * 0.25,
    mirrorX,
    mirrorY,
    mirrorH * 0.52
  );
  vig.addColorStop(0, "rgba(0, 0, 0, 0)");
  vig.addColorStop(0.76, "rgba(14, 18, 16, 0.18)");
  vig.addColorStop(1, "rgba(8, 10, 12, 0.52)");

  ctx.fillStyle = vig;
  ctx.fillRect(
    mirrorX - mirrorW * 0.52,
    mirrorY - mirrorH * 0.52,
    mirrorW * 1.04,
    mirrorH * 1.04
  );

  // Faint natural daylight reflection streak across old mirror glass
  ctx.save();
  ctx.translate(mirrorX - mirrorW * 0.15, mirrorY - mirrorH * 0.14);
  ctx.rotate(-0.48);
  const sheen = ctx.createLinearGradient(-34, 0, 34, 0);
  sheen.addColorStop(0, "rgba(255, 250, 238, 0)");
  sheen.addColorStop(0.5, "rgba(255, 250, 238, 0.065)");
  sheen.addColorStop(1, "rgba(255, 250, 238, 0)");
  ctx.fillStyle = sheen;
  ctx.fillRect(-36, -mirrorH, 72, mirrorH * 2);
  ctx.restore();
}

/**
 * Draws an understated antique ivory-gold hairline arc along the inner mirror
 * rim to show the 3-second eye-closure progress without dashboard bars.
 */
function drawEyeClosureHairline() {
  push();
  noFill();
  strokeWeight(2);
  stroke(238, 224, 188, 175);
  const endAngle = -HALF_PI + TWO_PI * closedProgress;
  arc(mirrorX, mirrorY, mirrorW - 14, mirrorH - 14, -HALF_PI, endAngle);
  pop();
}

/**
 * Renders the transparent Rococo antique gold mirror frame PNG over the glass,
 * with a soft natural shadow behind it for physical depth.
 */
function drawRococoMirrorFrame() {
  if (!mirrorFrameImg || mirrorFrameImg.width <= 0) {
    // Minimal fallback outline if the user has not yet placed mirror-frame.png
    push();
    noFill();
    stroke(196, 164, 104, 210);
    strokeWeight(10);
    ellipse(mirrorX, mirrorY, mirrorW + 10, mirrorH + 10);
    pop();
    return;
  }

  const ctx = drawingContext;
  push();
  ctx.save();
  ctx.shadowColor = "rgba(8, 12, 10, 0.55)";
  ctx.shadowBlur = 28;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 12;

  imageMode(CENTER);
  image(mirrorFrameImg, frameCenterX, frameCenterY, frameW, frameH);
  ctx.restore();
  pop();
}

/**
 * Updates and renders subtle floating dust motes (warm sunlit dust in the forest,
 * gentle sea-mist specks in the ocean scene).
 */
function updateAndDrawDust(foregroundPass) {
  for (let i = 0; i < dustParticles.length; i++) {
    const p = dustParticles[i];
    if (p.isForeground !== foregroundPass) continue;

    p.x += p.vx + sin(frameCount * 0.008 + p.phase) * 0.12;
    p.y += p.vy;

    if (p.y < -15 || p.x < -15 || p.x > width + 15) {
      p.x = random(width);
      p.y = height + random(5, 40);
    }

    const shimmer = 0.45 + 0.55 * sin(frameCount * 0.025 + p.phase);
    const alpha = p.maxAlpha * shimmer;

    // Warm sunlit pollen in forest -> pale sea-pearl in ocean
    const r = lerp(248, 224, oceanMix);
    const g = lerp(234, 236, oceanMix);
    const b = lerp(192, 248, oceanMix);

    noStroke();
    fill(r, g, b, alpha);
    circle(p.x, p.y, p.size);
  }
}

/**
 * Updates and draws a few gently wandering butterflies in the forest scene.
 * They softly fade away as the mirror crosses into the ocean world.
 */
function updateAndDrawButterflies() {
  const forestVisibility = constrain(1 - oceanMix * 1.25, 0, 1);
  if (forestVisibility <= 0.02) return;

  for (let i = 0; i < butterflies.length; i++) {
    const b = butterflies[i];

    b.wanderPhase += 0.0075 * b.speed * 3;
    b.flapPhase += b.flapSpeed;

    // Lazy figure-eight / meandering path near their clearing anchor
    const targetX = b.anchorX + sin(b.wanderPhase) * 68 + cos(b.wanderPhase * 0.45) * 32;
    const targetY = b.anchorY + cos(b.wanderPhase * 0.8) * 36 + sin(b.wanderPhase * 1.3) * 16;

    const dx = targetX - b.x;
    const dy = targetY - b.y;
    b.x += dx * 0.015;
    b.y += dy * 0.015;
    b.heading = lerp(b.heading, atan2(dy, dx) + HALF_PI, 0.05);

    const wingOpen = 0.28 + 0.72 * abs(sin(b.flapPhase));
    const alpha = 215 * forestVisibility;

    push();
    translate(b.x, b.y);
    rotate(b.heading * 0.35);
    scale(b.scale);

    // Muted natural wing colors (vintage cream, soft ochre, pale slate-blue)
    let wingColor;
    let edgeColor;
    if (b.hue === "ochre") {
      wingColor = color(228, 202, 154, alpha);
      edgeColor = color(136, 108, 68, alpha * 0.75);
    } else if (b.hue === "paleBlue") {
      wingColor = color(206, 218, 228, alpha);
      edgeColor = color(106, 122, 138, alpha * 0.7);
    } else {
      wingColor = color(242, 234, 214, alpha);
      edgeColor = color(152, 134, 104, alpha * 0.7);
    }

    // Left & right symmetric wings foreshortened by wingOpen
    for (let side = -1; side <= 1; side += 2) {
      push();
      scale(side * wingOpen, 1);

      fill(wingColor);
      stroke(edgeColor);
      strokeWeight(0.8);

      // Upper forewing
      beginShape();
      vertex(0, -1);
      bezierVertex(6, -12, 18, -11, 15, -1);
      bezierVertex(14, 3, 6, 4, 0, 2);
      endShape(CLOSE);

      // Lower hindwing
      beginShape();
      vertex(0, 2);
      bezierVertex(8, 2, 13, 8, 9, 12);
      bezierVertex(5, 14, 1, 9, 0, 5);
      endShape(CLOSE);

      pop();
    }

    // Delicate dark body
    noStroke();
    fill(68, 56, 42, alpha);
    ellipse(0, 2, 1.8, 10);
    pop();
  }
}

/**
 * Helper to blend two hex color strings cleanly using p5.js color interpolation.
 */
function lerpColorHex(hexA, hexB, amount) {
  const blended = lerpColor(color(hexA), color(hexB), constrain(amount, 0, 1));
  return blended.toString("#rrggbb");
}
