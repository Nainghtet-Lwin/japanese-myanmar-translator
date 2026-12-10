
const $ = id => document.getElementById(id);

const SpeechRecognition =
  window.SpeechRecognition ||
  window.webkitSpeechRecognition;

let sourceLang = "my";
let targetLang = "ja";

let recognition = null;
let isLive = false;
let busy = false;
let speaking = false;
let restartTimer = null;
let lastTranslation = "";
let lastTarget = "ja";

let historyData = [];

try {
  historyData = JSON.parse(
    localStorage.getItem("translatorHistory") || "[]"
  );

  if (!Array.isArray(historyData)) {
    historyData = [];
  }
} catch {
  historyData = [];
}

// Language settings

const languages = {
  my: {
    name: "Myanmar",
    flag: "🇲🇲",
    locale: "my-MM"
  },

  ja: {
    name: "Japanese",
    flag: "🇯🇵",
    locale: "ja-JP"
  }
};

// Update status

function setStatus(message) {
  $("status").textContent = message;
}

// Update interface

function updateUI() {
  const source = languages[sourceLang];
  const target = languages[targetLang];

  $("sourceLabel").textContent =
    source.flag + " " + source.name;

  $("targetLabel").textContent =
    target.flag + " " + target.name;

  $("direction").textContent =
    source.name + " → " + target.name;

  $("myanmarBtn").classList.toggle(
    "active", sourceLang === "my"
  );

  $("japaneseBtn").classList.toggle(
    "active", sourceLang === "ja"
  );

  $("inputText").placeholder =
    sourceLang === "my"
      ? "ပြောလိုသော စာသားကို ရေးပါ..."
      : "日本語を入力してください";

  $("micBtn").classList.toggle(
    "listening", isLive
  );

  $("liveText").textContent =
    isLive ? "Live Mode ON" : "Start Listening";

  $("startBtn").disabled = isLive || busy;
  $("stopBtn").disabled = !isLive && !speaking;

  $("translateBtn").disabled = busy;
  $("myanmarBtn").disabled = busy;
  $("japaneseBtn").disabled = busy;
  $("swapBtn").disabled = busy;
}

// Change language

function changeLanguage(lang) {
  if (busy) return;

  stopLive();

  sourceLang = lang;
  targetLang = lang === "my" ? "ja" : "my";

  $("inputText").value = "";

  $("outputText").textContent =
    "ဘာသာပြန်စာသားကို ဤနေရာတွင် ပြပါမည်။";

  lastTranslation = "";

  updateUI();
  setStatus("⚪ Ready to translate");
}

// Translation API

async function translateText(text) {
  text = text.trim();

  if (!text || busy) return;

  busy = true;

  const from = sourceLang;
  const to = targetLang;

  clearTimeout(restartTimer);

  if (recognition) {
    try {
      recognition.abort();
    } catch {}
  }

  updateUI();
  setStatus("🟡 Translating...");

  try {

    // MyMemory accepts short text requests.
    if (new TextEncoder().encode(text).length > 500) {
      throw new Error(
        "စာသားရှည်နေပါသည်။ အပိုင်းခွဲ၍ ပြောပါ။"
      );
    }

    const params = new URLSearchParams({
      q: text,
      langpair: `${from}|${to}`
    });

    const response = await fetch(
      "https://api.mymemory.translated.net/get?" +
      params.toString(),
      {
        signal: AbortSignal.timeout(15000)
      }
    );

    if (!response.ok) {
      throw new Error("Translation server unavailable");
    }

    const data = await response.json();

    if (Number(data.responseStatus) !== 200) {
      throw new Error(
        data.responseDetails ||
        "Translation failed"
      );
    }

    const translated =
      data.responseData?.translatedText;

    if (!translated || !translated.trim()) {
      throw new Error("No translation received");
    }

    lastTranslation = translated;
    lastTarget = to;

    $("outputText").textContent = translated;

    saveHistory(
      text,
      translated,
      from,
      to
    );

    setStatus("🟢 Translation complete");

    // Automatic voice playback

    if ($("autoSpeak").checked) {
      await speakText(translated, to);
    }

  } catch (error) {

    console.error(error);

    lastTranslation = "";

    $("outputText").textContent =
      "ဘာသာပြန်၍ မရပါ။ ပြန်စမ်းကြည့်ပါ။";

    setStatus("🔴 " + error.message);

  } finally {

    busy = false;
    updateUI();

    // Resume listening after translation
    if (isLive) {
      scheduleListening();
    }
  }
}

// Voice playback

function speakText(text, lang) {

  return new Promise(resolve => {

    if (!text) {
      resolve();
      return;
    }

    if (!("speechSynthesis" in window)) {
      setStatus("⚠️ Voice playback unavailable");
      resolve();
      return;
    }

    const synthesis = window.speechSynthesis;

    const locale = languages[lang].locale;

    const voices = synthesis.getVoices();

    const voice =
      voices.find(v =>
        v.lang.replace("_", "-") === locale
      ) ||
      voices.find(v =>
        v.lang.toLowerCase().startsWith(lang)
      );

    // Avoid speaking Myanmar using a wrong voice.

    if (!voice && lang === "my") {
      setStatus(
        "⚠️ Myanmar voice unavailable. Read the text."
      );

      resolve();
      return;
    }

    speaking = true;

    clearTimeout(restartTimer);

    // Stop microphone to prevent audio feedback.

    if (recognition) {
      try {
        recognition.abort();
      } catch {}
    }

    synthesis.cancel();

    const utterance =
      new SpeechSynthesisUtterance(text);

    utterance.lang = locale;
    utterance.rate = 0.9;
    utterance.pitch = 1;
    utterance.volume = 1;

    if (voice) {
      utterance.voice = voice;
    }

    let finished = false;
    let timer;

    function finish(message) {

      if (finished) return;
      finished = true;

      clearTimeout(timer);

      speaking = false;

      setStatus(message);
      updateUI();

      resolve();

      if (isLive && !busy) {
        scheduleListening();
      }
    }

    utterance.onend = () => {
      finish("🟢 Voice playback complete");
    };

    utterance.onerror = () => {
      finish("⚠️ Voice playback unavailable");
    };

    timer = setTimeout(() => {
      synthesis.cancel();
      finish("⚠️ Voice playback timed out");
    }, 30000);

    setStatus("🔊 Speaking...");
    updateUI();

    synthesis.speak(utterance);
  });
}

// Schedule next listening session

function scheduleListening() {

  clearTimeout(restartTimer);

  if (!isLive || busy || speaking) return;

  restartTimer = setTimeout(() => {

    if (isLive && !busy && !speaking) {
      listen();
    }

  }, 700);
}

// Speech recognition

function listen() {

  if (!isLive || busy || speaking) return;

  if (recognition) return;

  if (!SpeechRecognition) {

    stopLive();

    setStatus(
      "⚠️ Speech recognition is not supported."
    );

    return;
  }

  const session = new SpeechRecognition();

  recognition = session;

  session.lang = languages[sourceLang].locale;

  // Android Chrome often uses single utterances.
  session.continuous = false;

  session.interimResults = true;
  session.maxAlternatives = 1;

  session.onstart = () => {

    if (!isLive) {
      session.abort();
      return;
    }

    setStatus(
      "🔴 Listening in " +
      languages[sourceLang].name + "..."
    );

    updateUI();
  };

  session.onresult = event => {

    if (!isLive || busy) return;

    let transcript = "";
    let finalText = "";

    for (
      let i = event.resultIndex;
      i < event.results.length;
      i++
    ) {

      const result = event.results[i];

      transcript += result[0].transcript;

      if (result.isFinal) {
        finalText += result[0].transcript;
      }
    }

    $("inputText").value = transcript;

    if (finalText.trim()) {

      $("inputText").value = finalText;

      translateText(finalText);
    }
  };

  session.onerror = event => {

    if (event.error === "aborted") {
      return;
    }

    if (event.error === "no-speech") {

      setStatus("🟡 Waiting for speech...");
      return;
    }

    isLive = false;
    updateUI();

    const messages = {

      "not-allowed":
        "Microphone permission denied",

      "service-not-allowed":
        "Speech service unavailable",

      "audio-capture":
        "Microphone not found",

      "network":
        "Speech recognition network error",

      "language-not-supported":
        "Selected speech language unavailable"
    };

    setStatus(
      "🔴 " +
      (messages[event.error] || event.error)
    );
  };

  session.onend = () => {

    if (recognition === session) {
      recognition = null;
    }

    if (isLive && !busy && !speaking) {
      scheduleListening();
    }
  };

  try {

    session.start();

  } catch (error) {

    recognition = null;
    isLive = false;

    updateUI();

    setStatus(
      "🔴 Cannot start microphone"
    );
  }
}

// Start live mode

function startLive() {

  if (isLive || busy) return;

  if (!SpeechRecognition) {

    setStatus(
      "⚠️ Please use a supported browser."
    );

    return;
  }

  isLive = true;

  updateUI();

  setStatus("🟢 Starting microphone...");

  listen();
}

// Stop live mode

function stopLive() {

  isLive = false;

  clearTimeout(restartTimer);

  if (recognition) {

    try {
      recognition.abort();
    } catch {}
  }

  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }

  updateUI();

  setStatus("⚪ Listening stopped");
}

// Save conversation history

function saveHistory(original, translated, from, to) {

  historyData.unshift({

    original: original,
    translated: translated,

    direction:
      languages[from].name +
      " → " +
      languages[to].name,

    time: new Date().toLocaleString()

  });

  // Keep only 50 conversations.

  historyData = historyData.slice(0, 50);

  try {

    localStorage.setItem(
      "translatorHistory",
      JSON.stringify(historyData)
    );

  } catch {}

  renderHistory();
}

// Display conversation history

function renderHistory() {

  const container = $("history");

  container.replaceChildren();

  if (!historyData.length) {

    container.textContent =
      "No conversations yet.";

    return;
  }

  historyData.forEach(item => {

    const box =
      document.createElement("div");

    box.className = "history-item";

    const title =
      document.createElement("strong");

    title.textContent = item.direction;

    const original =
      document.createElement("p");

    original.textContent = item.original;

    const translated =
      document.createElement("p");

    translated.textContent =
      "→ " + item.translated;

    const time =
      document.createElement("div");

    time.className = "history-time";
    time.textContent = item.time;

    box.append(
      title,
      original,
      translated,
      time
    );

    container.appendChild(box);
  });
}

// Button events

$("startBtn").addEventListener(
  "click", startLive
);

$("stopBtn").addEventListener(
  "click", stopLive
);

$("micBtn").addEventListener("click", () => {

  if (isLive) {
    stopLive();
  } else {
    startLive();
  }
});

$("myanmarBtn").addEventListener(
  "click", () => changeLanguage("my")
);

$("japaneseBtn").addEventListener(
  "click", () => changeLanguage("ja")
);

$("swapBtn").addEventListener(
  "click", () => changeLanguage(targetLang)
);

$("translateBtn").addEventListener(
  "click",
  () => translateText($("inputText").value)
);

$("speakBtn").addEventListener("click", () => {

  if (lastTranslation && !speaking && !busy) {
    speakText(lastTranslation, lastTarget);
  }
});

$("copyBtn").addEventListener("click", async () => {

  if (!lastTranslation) return;

  try {

    await navigator.clipboard.writeText(
      lastTranslation
    );

    setStatus("✅ Translation copied");

  } catch {

    setStatus("⚠️ Clipboard unavailable");
  }
});

$("clearBtn").addEventListener("click", () => {

  if (busy) return;

  $("inputText").value = "";

  $("outputText").textContent =
    "ဘာသာပြန်စာသားကို ဤနေရာတွင် ပြပါမည်။";

  lastTranslation = "";
});

$("clearHistory").addEventListener("click", () => {

  if (!confirm("Delete all conversation history?")) {
    return;
  }

  historyData = [];

  try {
    localStorage.removeItem("translatorHistory");
  } catch {}

  renderHistory();
});

// Load available voices

if ("speechSynthesis" in window) {
  window.speechSynthesis.getVoices();
}

// Initialize application

updateUI();
renderHistory();

setStatus("⚪ Ready to translate");
