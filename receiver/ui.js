/*
 * Cast'n Watch receiver: everything the TV shows around the video.
 *
 * Seen from a sofa, a few metres away, driven from the phone (or the TV's
 * remote on Google TV): big type, few words, nothing to click. Screens:
 *  - idle: ready to cast, with the time;
 *  - loading: the video's picture and title;
 *  - over the video: a play/pause/seek sign in the middle, and on pause, seek
 *    or start a bar with the title, settings in use, progress, time left and
 *    when it ends;
 *  - message: an error or the end of the sleep timer, which goes almost
 *    black a minute later (dim);
 *  - toasts: a setting changed from the phone.
 *
 * It builds its own markup (mount), so the receiver page and the test bench
 * (tools/receiver-test/) show exactly the same thing. No Cast framework here.
 */
(function () {
  "use strict";

  var core = window.CnwCore;
  var $ = function (id) { return document.getElementById(id); };

  var ICONS = {
    play: '<path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.6-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/>',
    pause: '<rect x="6" y="5" width="4.2" height="14" rx="1.2"/><rect x="13.8" y="5" width="4.2" height="14" rx="1.2"/>',
    forward: '<path d="M4 6.5v11a1 1 0 0 0 1.55.83L12 14v3.5a1 1 0 0 0 1.55.83l8-5.5a1 1 0 0 0 0-1.66l-8-5.5A1 1 0 0 0 12 6.5V10L5.55 5.67A1 1 0 0 0 4 6.5z"/>',
    back: '<path d="M20 6.5v11a1 1 0 0 1-1.55.83L12 14v3.5a1 1 0 0 1-1.55.83l-8-5.5a1 1 0 0 1 0-1.66l8-5.5A1 1 0 0 1 12 6.5V10l6.45-4.33A1 1 0 0 1 20 6.5z"/>',
    wave: '<path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 7v10M21 12h0" stroke-width="2.2" stroke-linecap="round" fill="none" stroke="currentColor"/>',
    voice: '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M6 11a6 6 0 0 0 12 0M12 17v4" stroke-width="2" stroke-linecap="round" fill="none" stroke="currentColor"/>',
    volume: '<path d="M4 9.5v5a1 1 0 0 0 1 1h3l4.4 3.7a1 1 0 0 0 1.6-.77V5.57a1 1 0 0 0-1.6-.77L8 8.5H5a1 1 0 0 0-1 1z"/><path d="M17 8.5a5 5 0 0 1 0 7M19.5 6a8.5 8.5 0 0 1 0 12" stroke-width="2" stroke-linecap="round" fill="none" stroke="currentColor"/>',
    speed: '<path d="M4.5 17a8.5 8.5 0 1 1 15 0" stroke-width="2.2" stroke-linecap="round" fill="none" stroke="currentColor"/><path d="M12 13.5l4.5-4.5" stroke-width="2.4" stroke-linecap="round" stroke="currentColor"/><circle cx="12" cy="13.5" r="1.8"/>',
    moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/>',
    subtitles: '<rect x="3" y="5" width="18" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M7 12.5h4M13 12.5h4M7 15.5h7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    warning: '<path d="M10.3 4.2L2.6 17.6A2 2 0 0 0 4.3 20.6h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z"/><path d="M12 9v5" stroke="#0b1220" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="17" r="1.3" fill="#0b1220"/>',
    phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10.5 18.5h3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  };

  function icon(name) {
    return '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' + (ICONS[name] || "") + "</svg>";
  }

  // The site's icon, found from this script's own address: the receiver page and the
  // test bench sit in different folders.
  var LOGO = (function () {
    var src = document.currentScript && document.currentScript.src;
    try { return src ? new URL("../favicon.svg", src).href : "../favicon.svg"; } catch (e) { return "../favicon.svg"; }
  })();

  var MARKUP =
    '<div id="backdrop" hidden><div id="poster"></div><div class="scrim"></div></div>' +

    '<section id="idle" class="screen">' +
      '<div class="aurora"><i></i><i></i><i></i></div>' +
      '<header class="topbar"><div class="brand"><img src="' + LOGO + '" alt=""><span>Cast\'n Watch</span></div><div class="clock"></div></header>' +
      '<div class="idle-center">' +
        '<img class="logo-xl" src="' + LOGO + '" alt="">' +
        '<h1>Prêt à diffuser</h1>' +
        '<p class="hint">' + icon("phone") + '<span>Choisissez une vidéo dans Cast\'n Watch, puis touchez « Diffuser ».</span></p>' +
      '</div>' +
    '</section>' +

    '<section id="loading" class="screen" hidden>' +
      '<div class="load-card">' +
        '<div id="loading-thumb" class="thumb"></div>' +
        '<div class="load-text">' +
          '<span class="eyebrow">Chargement</span>' +
          '<h2 id="loading-title"></h2>' +
          '<div class="indeterminate"><i></i></div>' +
        '</div>' +
      '</div>' +
    '</section>' +

    '<section id="message" class="screen" hidden>' +
      '<div id="message-icon" class="message-icon"></div>' +
      '<h2 id="message-title"></h2>' +
      '<p id="message-text"></p>' +
    '</section>' +

    '<div id="center" class="center-sign"></div>' +
    '<div id="seek-sign" class="seek-sign"><span id="seek-icon"></span><span id="seek-text"></span></div>' +
    '<div id="buffering"><div class="ring"></div></div>' +

    '<div id="osd">' +
      '<div class="osd-top"><div class="brand"><img src="' + LOGO + '" alt=""><span>Cast\'n Watch</span></div><div class="clock"></div></div>' +
      '<div class="osd-bottom">' +
        '<div class="osd-head">' +
          '<div id="osd-thumb" class="thumb small"></div>' +
          '<div class="osd-titles"><span id="osd-state" class="eyebrow"></span><h2 id="osd-title"></h2></div>' +
        '</div>' +
        '<div id="badges"></div>' +
        '<div id="bar">' +
          '<div class="track"><div id="buffered"></div><div id="fill"></div><div id="knob"></div></div>' +
          '<div class="times"><span id="elapsed"></span><span id="ends"></span><span id="remaining"></span></div>' +
        '</div>' +
        '<div id="live" hidden><span class="dot"></span>En direct</div>' +
      '</div>' +
    '</div>' +

    '<div id="toast"><span id="toast-icon"></span><span id="toast-text"></span></div>' +

    // Over everything, the video included: the sleep timer's message, almost black.
    '<div id="night"></div>';

  var screens = ["idle", "loading", "message"];
  var osdTimer = 0, toastTimer = 0, centerTimer = 0, seekTimer = 0, bufferTimer = 0;
  var video = null;
  var lastTime = 0;          // where the video was before a seek
  var rate = 1;

  function mount() {
    if ($("osd")) return;
    var root = document.createElement("div");
    root.id = "cnw-ui";
    root.innerHTML = MARKUP;
    document.body.appendChild(root);
    tickClock();
    setInterval(tickClock, 10000);
  }

  function clockText(date) {
    var h = date.getHours(), m = date.getMinutes();
    return (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m;
  }

  function tickClock() {
    var text = clockText(new Date());
    var clocks = document.querySelectorAll("#cnw-ui .clock");
    for (var i = 0; i < clocks.length; i++) clocks[i].textContent = text;
  }

  function show(name) {
    screens.forEach(function (s) { $(s).hidden = s !== name; });
    // A new screen comes in full light.
    $("night").classList.remove("on");
    // The video's picture stays behind the loading and message screens only.
    $("backdrop").hidden = !name || name === "idle" || !$("poster").style.backgroundImage;
    if (name) {
      $("osd").classList.remove("on");
      clearTimeout(bufferTimer);
      $("buffering").classList.remove("on");
      $("center").classList.remove("on");
    }
  }

  function setText(id, text) { $(id).textContent = text || ""; }

  function setPicture(id, url) {
    $(id).style.backgroundImage = url ? 'url("' + url + '")' : "";
    $(id).classList.toggle("empty", !url);
  }

  function showOsd(ms) {
    $("osd").classList.add("on");
    clearTimeout(osdTimer);
    if (ms) osdTimer = setTimeout(function () {
      if (video && !video.paused) $("osd").classList.remove("on");
    }, ms);
  }

  function centerSign(name, linger) {
    var c = $("center");
    c.innerHTML = icon(name);
    c.classList.remove("pulse");
    void c.offsetWidth;          // restart the animation
    c.classList.add("on", linger ? "stay" : "pulse");
    c.classList.toggle("stay", !!linger);
    clearTimeout(centerTimer);
    if (!linger) centerTimer = setTimeout(function () { c.classList.remove("on"); }, 700);
  }

  function seekSign(delta, to) {
    var forward = delta >= 0;
    var abs = Math.abs(delta);
    $("seek-icon").innerHTML = icon(forward ? "forward" : "back");
    // A small jump says by how much; a long one says where to.
    setText("seek-text", abs < 600 ? (forward ? "+" : "−") + Math.round(abs) + " s" : core.formatTime(to));
    var s = $("seek-sign");
    s.classList.toggle("left", !forward);
    s.classList.add("on");
    clearTimeout(seekTimer);
    seekTimer = setTimeout(function () { s.classList.remove("on"); }, 1200);
  }

  function updateProgress() {
    if (!video) return;
    var d = video.duration, t = video.currentTime;
    // The Cast player gives a live DASH stream 2^32 seconds, not Infinity.
    var live = d === Infinity || d >= 4294967296;
    var finite = isFinite(d) && d > 0 && !live;
    $("bar").hidden = !finite;
    $("live").hidden = !live;
    if (!finite) return;
    var pct = Math.min(100, (t / d) * 100);
    $("fill").style.width = pct + "%";
    $("knob").style.left = pct + "%";
    var buffered = 0;
    try {
      for (var i = 0; i < video.buffered.length; i++) {
        if (video.buffered.start(i) <= t + 1) buffered = Math.max(buffered, video.buffered.end(i));
      }
    } catch (e) { /* nothing buffered yet */ }
    $("buffered").style.width = Math.min(100, (buffered / d) * 100) + "%";
    setText("elapsed", core.formatTime(t));
    var left = Math.max(0, d - t);
    setText("remaining", "−" + core.formatTime(left));
    var ends = new Date(Date.now() + (left / (rate || 1)) * 1000);
    setText("ends", "Fin à " + clockText(ends));
  }

  function toast(text, iconName) {
    $("toast-icon").innerHTML = icon(iconName || "check");
    setText("toast-text", text);
    $("toast").classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { $("toast").classList.remove("on"); }, 3800);
  }

  function rateLabel(r) { return "×" + String(Math.round(r * 100) / 100).replace(".", ","); }

  function message(iconName, title, text) {
    $("message-icon").innerHTML = icon(iconName);
    $("message-icon").className = "message-icon " + iconName;
    setText("message-title", title);
    setText("message-text", text);
    show("message");
  }

  function badge(iconName, text) {
    var span = document.createElement("span");
    span.className = "badge";
    span.innerHTML = icon(iconName);
    var label = document.createElement("b");
    label.textContent = text;
    span.appendChild(label);
    return span;
  }

  var api = {
    mount: mount,

    showIdle: function () {
      mount();
      setPicture("poster", null);
      $("osd").classList.remove("on");
      show("idle");
    },

    showLoading: function (metadata) {
      mount();
      var title = (metadata && metadata.title) || "";
      var image = metadata && metadata.images && metadata.images[0] && metadata.images[0].url;
      // Only web addresses: anything else could reach the page's own data.
      var safe = image && /^https?:\/\//i.test(image) ? image.replace(/["\\\n\r]/g, "") : "";
      setPicture("poster", safe);
      setPicture("loading-thumb", safe);
      setPicture("osd-thumb", safe);
      setText("loading-title", title || "Votre vidéo");
      setText("osd-title", title);
      show("loading");
    },

    showError: function (text) {
      message("warning", text, "Essayez une autre qualité ou une autre vidéo depuis votre téléphone.");
    },

    hideError: function () { if (!$("message").hidden) show(null); },

    showSleepDone: function () {
      message("moon", "Minuterie terminée", "La vidéo est en pause. Reprenez-la depuis votre téléphone.");
    },

    setSubtitleScale: function (scale) {
      document.documentElement.style.setProperty("--cue-size", (4.4 * scale).toFixed(2) + "vh");
    },

    announceChanges: function (before, after, sound) {
      var soundAsked = after.normalize || after.voice || after.boostDb > 0;
      var soundChanged = before.normalize !== after.normalize || before.voice !== after.voice || before.boostDb !== after.boostDb;
      if (soundChanged && soundAsked && !sound.available) {
        toast("Réglages du son indisponibles pour cette vidéo", "warning");
        return;
      }
      if (before.normalize !== after.normalize) toast(after.normalize ? "Son normalisé" : "Son d'origine", "wave");
      else if (before.voice !== after.voice) toast(after.voice ? "Voix plus claires" : "Voix d'origine", "voice");
      else if (before.boostDb !== after.boostDb) toast(after.boostDb > 0 ? "Volume +" + Math.round(after.boostDb) + " dB" : "Volume normal", "volume");
      else if (before.rate !== after.rate) toast("Vitesse " + rateLabel(after.rate), "speed");
      else if (before.subtitleScale !== after.subtitleScale) toast("Taille des sous-titres : " + Math.round(after.subtitleScale * 100) + " %", "subtitles");
      rate = after.rate;
    },

    announceSleep: function (sleep) {
      if (sleep.mode === "off") toast("Minuterie arrêtée", "moon");
      else if (sleep.mode === "end") toast("Arrêt à la fin de la vidéo", "moon");
      else toast("Arrêt dans " + Math.max(1, Math.round(sleep.remainingSec / 60)) + " min", "moon");
    },

    /** The last minute of the sleep timer: said once, so it doesn't come as a surprise. */
    sleepSoon: function () { toast("La vidéo se met en pause dans 1 min", "moon"); },

    /** The screen almost black ([on]), or back to full light: the sleep timer's message a minute on. */
    dim: function (on) {
      mount();
      $("night").classList.toggle("on", !!on);
    },

    setBadges: function (settings, sound, sleep) {
      rate = settings.rate;
      var box = $("badges");
      box.textContent = "";
      if (sound.active && settings.normalize) box.appendChild(badge("wave", "Son normalisé"));
      if (sound.active && settings.voice) box.appendChild(badge("voice", "Voix claires"));
      if (sound.active && settings.boostDb > 0) box.appendChild(badge("volume", "+" + Math.round(settings.boostDb) + " dB"));
      if (settings.rate !== 1) box.appendChild(badge("speed", rateLabel(settings.rate)));
      if (sleep.mode === "timer") box.appendChild(badge("moon", Math.max(1, Math.round(sleep.remainingSec / 60)) + " min"));
      if (sleep.mode === "end") box.appendChild(badge("moon", "Fin de la vidéo"));
      updateProgress();
    },

    /** [holding], if given, says whether the player itself keeps the video waiting to buffer more. */
    bindVideo: function (element, holding) {
      mount();
      video = element;
      var started = false;
      var holdTimer = 0;
      video.addEventListener("loadstart", function () { started = false; });
      video.addEventListener("playing", function () {
        show(null);
        clearTimeout(bufferTimer);
        $("buffering").classList.remove("on");
        setText("osd-state", "Lecture");
        updateProgress();
        if (!started) { started = true; showOsd(5000); }
        else { centerSign("play", false); showOsd(2500); }
      });
      video.addEventListener("pause", function () {
        if (video.ended || !$("message").hidden) return;
        setText("osd-state", "En pause");
        updateProgress();
        showOsd(0);
        centerSign("pause", true);
      });
      video.addEventListener("play", function () { $("center").classList.remove("stay"); });
      video.addEventListener("waiting", function () {
        // A short stall needs no spinner.
        clearTimeout(bufferTimer);
        clearTimeout(holdTimer);
        bufferTimer = setTimeout(function () { $("buffering").classList.add("on"); }, 700);
      });
      // Data came back while paused: no "playing" follows to take the spinner away.
      // While the player itself still keeps the video waiting for more, the spinner
      // stays; that may end without any event (a pause in between), so it is asked again.
      function dataBack() {
        clearTimeout(holdTimer);
        if (holding && holding()) { holdTimer = setTimeout(dataBack, 1000); return; }
        clearTimeout(bufferTimer);
        $("buffering").classList.remove("on");
      }
      video.addEventListener("canplay", dataBack);
      video.addEventListener("seeking", function () {
        var to = video.currentTime;
        if (started) seekSign(to - lastTime, to);
        updateProgress();
        showOsd(3500);
      });
      video.addEventListener("seeked", function () {
        clearTimeout(bufferTimer);
        $("buffering").classList.remove("on");
        lastTime = video.currentTime;
      });
      video.addEventListener("timeupdate", function () {
        if (!video.seeking) lastTime = video.currentTime;
        if ($("osd").classList.contains("on")) updateProgress();
      });
      video.addEventListener("progress", function () { if ($("osd").classList.contains("on")) updateProgress(); });
      video.addEventListener("durationchange", updateProgress);
      video.addEventListener("ratechange", function () { rate = video.playbackRate || 1; });
      video.addEventListener("emptied", function () { clearTimeout(bufferTimer); $("buffering").classList.remove("on"); });
      video.addEventListener("ended", function () { $("osd").classList.remove("on"); $("center").classList.remove("on"); });
    },

    toast: toast,
  };

  window.CnwUi = api;
})();
