/*
 * Cast'n Watch receiver: everything the TV shows around the video.
 *
 * Seen from a sofa, a few metres away, driven from the phone (or the TV's
 * remote on Google TV): big type, few words, nothing to click. Screens:
 *  - idle: ready to cast, with the time; its block changes place now and then;
 *  - loading: the video's picture (the logo if it has none, or none the TV may
 *    load) and title;
 *  - over the video: a play/pause/seek sign in the middle, and on pause, seek
 *    or start a bar with the title, settings in use, progress, time left and
 *    when it ends; a pause that lasts keeps only a small mark, bottom left (top
 *    left over a subtitle); a wait that lasts, only its ring;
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
    // The « ! » (.bang) takes the colour of what is behind the triangle: the stylesheet gives it.
    warning: '<path d="M10.3 4.2L2.6 17.6A2 2 0 0 0 4.3 20.6h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z"/><g class="bang"><path d="M12 9v5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="17" r="1.3" fill="currentColor"/></g>',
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
    '<div id="backdrop" hidden><div id="poster"><img id="poster-img" alt=""></div><div class="scrim"></div></div>' +

    '<section id="idle" class="screen">' +
      '<div class="aurora"><i></i><i></i><i></i></div>' +
      '<header class="topbar"><div class="brand"><img src="' + LOGO + '" alt=""><span>Cast\'n Watch</span></div><div class="clock"></div></header>' +
      '<div id="idle-center" class="idle-center">' +
        '<img class="logo-xl" src="' + LOGO + '" alt="">' +
        '<h1>Prêt à diffuser</h1>' +
        '<p class="hint">' + icon("phone") + '<span>Choisissez une vidéo dans Cast\'n Watch, puis touchez «\u00a0Diffuser\u00a0».</span></p>' +
      '</div>' +
    '</section>' +

    '<section id="loading" class="screen" hidden>' +
      '<div class="load-card">' +
        '<div id="loading-thumb" class="thumb"><img id="loading-thumb-img" alt=""></div>' +
        '<div class="load-text">' +
          '<span class="eyebrow">Chargement</span>' +
          '<h2 id="loading-title"></h2>' +
          '<div class="indeterminate"><i></i></div>' +
          '<p id="loading-slow">Cela prend plus de temps que prévu…</p>' +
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
          '<div id="osd-thumb" class="thumb small"><img id="osd-thumb-img" alt=""></div>' +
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

    // What is left of the bar when a pause lasts.
    '<div id="paused">' + icon("pause") + '<b>En pause</b><span id="paused-title"></span></div>' +

    '<div id="toast"><span id="toast-icon"></span><span id="toast-text"></span></div>' +

    // Over everything, the video included: the sleep timer's message, almost black.
    '<div id="night"></div>';

  // The bar's small heading.
  var STATE = { playing: "En lecture", paused: "En pause", waiting: "Chargement" };
  var PAUSE_BAR_MS = 8000;   // the whole bar after a pause, or a command during it; then only the mark (a long wait: only the ring)
  var WAIT_BAR_MS = 5000;    // a wait this long says what is loading (Google's receiver checklist)
  var SLOW_LOAD_MS = 10000;  // a loading this long says that it knows
  var PICTURE_WAIT_MS = 3000;       // a picture this slow leaves its frame to the logo meanwhile
  var IDLE_MOVE_MS = 45000;         // the idle screen's block changes place this often (the checklist: every 30 to 60 s)
  var IDLE_REST_MS = 3 * 60000;     // idle this long, its title goes softer
  // Centre, a little to the left, a little to the right: far enough for the logo to leave its own place.
  var IDLE_PLACES = ["", "translateX(-10vw)", "translateX(10vw)"];
  // Where the video's picture goes: behind the loading screen, on its card, in the bar.
  var PICTURES = ["poster", "loading-thumb", "osd-thumb"];

  var screens = ["idle", "loading", "message"];
  var osdTimer = 0, toastTimer = 0, centerTimer = 0, seekTimer = 0, bufferTimer = 0, pauseTimer = 0, waitTimer = 0, slowTimer = 0;
  var pictureTimer = 0, idleTimer = 0, idleFade = 0;
  var video = null;
  var lastTime = 0;          // where the video was before a seek
  var rate = 1;
  var pauseUp = false;       // the video is paused, and the bar or the mark says so
  var waitSince = 0;         // when the video started to wait for data
  var waitBar = false;       // the bar is up because that wait is long
  var picture = null;        // the address of the video's picture, asked for or shown; "": it has none
  var idleStep = 0;          // which of IDLE_PLACES the idle screen's block is at
  var idleSince = 0;         // when the idle screen came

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
    // « Fin à » moves with the clock while the video doesn't (a pause): the two must agree.
    if ($("osd").classList.contains("on")) updateProgress();
  }

  function show(name) {
    screens.forEach(function (s) { $(s).hidden = s !== name; });
    // A new screen comes in full light.
    $("night").classList.remove("on");
    // Navy and its dark veil behind the loading and message screens, always: without them
    // a message would sit on the frozen frame, unreadable on a bright one. A video that
    // has no picture only leaves #poster empty.
    $("backdrop").hidden = !name || name === "idle";
    hidePaused();
    if (name !== "loading") clearTimeout(slowTimer);
    if (name !== "idle") idleStop();
    if (name) {
      $("osd").classList.remove("on");
      hideBuffering();
      $("center").classList.remove("on");
      // The pill of a jump made just before (a seek that fails brings the error) would sit on the
      // new screen's words: it leaves at once, without its fade (.cut).
      clearTimeout(seekTimer);
      $("seek-sign").classList.add("cut");
      $("seek-sign").classList.remove("on");
    }
  }

  function screenUp() {
    return screens.some(function (s) { return !$(s).hidden; });
  }

  function setText(id, text) { $(id).textContent = text || ""; }

  // The video's picture, in its three places. Each holds an <img> that shows only once it
  // has loaded, in a fade: a site may refuse its pictures to the TV (it wants its own page's
  // Referer, which the TV cannot send), and an empty frame looks like a broken screen.
  // Refused, or too slow, the video is shown as one without a picture (.empty): the logo on
  // the loading card, no thumbnail in the bar. A picture that comes late still fades in.
  function setPicture(url) {
    if (url === picture) return;          // the same video once more (its other format): what is shown stays
    picture = url;
    clearTimeout(pictureTimer);
    PICTURES.forEach(function (id) {
      var frame = $(id), img = $(id + "-img");
      frame.classList.remove("loaded");
      frame.classList.toggle("empty", !url);
      img.onload = function () {
        if (picture !== url) return;
        frame.classList.remove("empty");
        frame.classList.add("loaded");
      };
      img.onerror = function () { if (picture === url) frame.classList.add("empty"); };
      if (url) img.src = url; else img.removeAttribute("src");
    });
    if (!url) return;
    pictureTimer = setTimeout(function () {
      PICTURES.forEach(function (id) { if (!$(id).classList.contains("loaded")) $(id).classList.add("empty"); });
    }, PICTURE_WAIT_MS);
  }

  // Nothing bright stays at the same place on the idle screen, which may last (a phone
  // connected, still looking for its video): the block fades out and comes back elsewhere,
  // and after a few minutes its big white title goes softer. Opacity only: cheap.
  function idleMove() {
    $("idle-center").classList.add("out");
    clearTimeout(idleFade);
    idleFade = setTimeout(function () {
      idleStep = (idleStep + 1) % IDLE_PLACES.length;
      $("idle-center").style.transform = IDLE_PLACES[idleStep];
      $("idle-center").classList.remove("out");
      if (Date.now() - idleSince >= IDLE_REST_MS) $("idle").classList.add("rest");
    }, 900);
  }

  function idleStart() {
    idleStop();
    idleStep = 0;
    idleSince = Date.now();
    $("idle-center").style.transform = "";
    $("idle-center").classList.remove("out");
    $("idle").classList.remove("rest");
    idleTimer = setInterval(idleMove, IDLE_MOVE_MS);
  }

  function idleStop() {
    clearInterval(idleTimer);
    clearTimeout(idleFade);
  }

  /** The bar, for [ms]; 0: until something takes it away (a pause has its own rule). */
  function showOsd(ms) {
    $("osd").classList.add("on");
    clearTimeout(osdTimer);
    if (ms) osdTimer = setTimeout(function () { $("osd").classList.remove("on"); }, ms);
  }

  // A pause: the whole bar and the sign for a few seconds, then they fade and only a small
  // mark stays, so the picture can be looked at, its subtitles read, and nothing bright
  // stays for long on the TV. Called again at each command during the pause.
  function showPaused() {
    pauseUp = true;
    $("paused").classList.remove("on");
    updateProgress();
    showOsd(0);
    centerSign("pause", true);
    clearTimeout(pauseTimer);
    pauseTimer = setTimeout(function () {
      $("osd").classList.remove("on");
      $("center").classList.remove("on");
      // Bottom left it would sit on a subtitle's first words: then top left, where nothing else is left.
      // The picture doesn't move during a pause; a seek or a track chosen calls this again.
      $("paused").classList.toggle("top", cueShown());
      $("paused").classList.add("on");
    }, PAUSE_BAR_MS);
  }

  /** A subtitle is on the picture: a text track that shows has a cue at this time. */
  function cueShown() {
    var tracks = video && video.textTracks;
    if (!tracks) return false;
    for (var i = 0; i < tracks.length; i++) {
      var cues = tracks[i].mode === "showing" && tracks[i].activeCues;
      if (cues && cues.length) return true;
    }
    return false;
  }

  function hidePaused() {
    pauseUp = false;
    clearTimeout(pauseTimer);
    $("paused").classList.remove("on");
  }

  /** The wait for data is over, or no longer shown. */
  function hideBuffering() {
    clearTimeout(bufferTimer);
    clearTimeout(waitTimer);
    waitSince = 0;
    $("buffering").classList.remove("on");
    if (!waitBar) return;
    waitBar = false;
    // « playing » or « pause » normally follows and says what the bar becomes; if neither does, it goes by itself.
    if (!pauseUp && $("osd").classList.contains("on")) { setText("osd-state", STATE.playing); showOsd(2500); }
  }

  // The wait has lasted: the bar says which video the TV is waiting for, for as long as after a
  // pause; then only the ring stays. A wait may never end (the phone of a relay locked or gone):
  // nothing bright must stay over the frozen frame for hours.
  function waitLong() {
    if (!video || video.paused || !$("buffering").classList.contains("on")) return;
    waitBar = true;
    setText("osd-state", STATE.waiting);
    updateProgress();
    showOsd(PAUSE_BAR_MS);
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
    $("seek-icon").innerHTML = icon(forward ? "forward" : "back");
    // A small jump says by how much; a longer one says where to.
    setText("seek-text", core.seekLabel(delta, to));
    var s = $("seek-sign");
    s.classList.remove("cut");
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
    // « It did not work » must not look like « done »: from the sofa the colour is seen before the words.
    $("toast-icon").className = iconName === "warning" ? "warning" : "";
    setText("toast-text", text);
    $("toast").classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { $("toast").classList.remove("on"); }, 3800);
  }

  /** What is left of the sleep timer, as the phone's sheet writes it: "15 min" (a no-break space). */
  function minutes(seconds) { return Math.max(1, Math.round(seconds / 60)) + "\u00a0min"; }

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
      setPicture("");
      $("osd").classList.remove("on");
      show("idle");
      idleStart();
    },

    showLoading: function (metadata) {
      mount();
      var title = (metadata && metadata.title) || "";
      var image = metadata && metadata.images && metadata.images[0] && metadata.images[0].url;
      // Only web addresses: anything else could reach the page's own data.
      var safe = image && /^https?:\/\//i.test(image) ? image.replace(/["\\\n\r]/g, "") : "";
      setPicture(safe);
      setText("loading-title", title || "Votre vidéo");
      setText("osd-title", title);
      setText("paused-title", title);
      // A loading that lasts says that it knows, so the screen doesn't look frozen.
      $("loading-slow").classList.remove("on");
      clearTimeout(slowTimer);
      slowTimer = setTimeout(function () { $("loading-slow").classList.add("on"); }, SLOW_LOAD_MS);
      show("loading");
    },

    /**
     * [interrupted]: the video was playing, so the first thing to try is to send it again;
     * otherwise it never started. A title has no final period; the sentence under it has.
     */
    showError: function (interrupted) {
      if (interrupted) {
        message("warning", "La lecture s'est interrompue",
          "Relancez la vidéo depuis votre téléphone. Si cela recommence, vérifiez le Wi-Fi ou choisissez une autre qualité.");
      } else {
        message("warning", "Cette vidéo ne peut pas être lue sur la TV", "Essayez une autre qualité ou une autre vidéo depuis votre téléphone.");
      }
    },

    hideError: function () { if (!$("message").hidden) show(null); },

    /** The sleep timer is over. [atEnd]: it was set to the end of the video, which has ended: nothing is paused, nothing to resume. */
    showSleepDone: function (atEnd) {
      if (atEnd) message("moon", "Lecture arrêtée à la fin de la vidéo", "La suite ne sera pas lue. Relancez depuis votre téléphone.");
      else message("moon", "Minuteur de veille terminé", "La vidéo est en pause. Reprenez-la depuis votre téléphone.");
    },

    setSubtitleScale: function (scale) {
      document.documentElement.style.setProperty("--cue-size", (4.4 * scale).toFixed(2) + "vh");
    },

    // What the phone's sheet « Son et lecture » changed, in that sheet's own words (core.js).
    announceChanges: function (before, after, sound) {
      var soundAsked = after.normalize || after.voice || after.boostDb > 0;
      var soundChanged = before.normalize !== after.normalize || before.voice !== after.voice || before.boostDb !== after.boostDb;
      if (soundChanged && soundAsked && !sound.available) {
        toast("Réglages du son indisponibles pour cette vidéo", "warning");
        return;
      }
      if (before.normalize !== after.normalize) toast(after.normalize ? "Son normalisé" : "Son d'origine", "wave");
      else if (before.voice !== after.voice) toast(after.voice ? "Voix plus claires" : "Voix d'origine", "voice");
      else if (before.boostDb !== after.boostDb) toast("Volume " + core.boostLabel(after.boostDb), "volume");
      else if (before.rate !== after.rate) toast(after.rate === 1 ? "Vitesse normale" : "Vitesse " + core.rateLabel(after.rate), "speed");
      else if (before.subtitleScale !== after.subtitleScale) toast("Taille des sous-titres\u00a0: " + core.subtitleLabel(after.subtitleScale), "subtitles");
      rate = after.rate;
    },

    // « Minuteur de veille », the phone's name for it; it pauses the video, so it says « pause », never « arrêt ».
    announceSleep: function (sleep) {
      if (sleep.mode === "off") toast("Minuteur de veille désactivé", "moon");
      else if (sleep.mode === "end") toast("Minuteur de veille\u00a0: pause à la fin de la vidéo", "moon");
      else toast("Minuteur de veille\u00a0: pause dans " + minutes(sleep.remainingSec), "moon");
    },

    /** The last minute of the sleep timer: said once, so it doesn't come as a surprise. */
    sleepSoon: function () { toast("La vidéo se met en pause dans 1\u00a0min", "moon"); },

    /** The screen almost black ([on]), or back to full light: the sleep timer's message a minute on. */
    dim: function (on) {
      mount();
      $("night").classList.toggle("on", !!on);
    },

    /** The phone did something: during a pause, the whole bar comes back for its few seconds. */
    wake: function () { if (pauseUp) showPaused(); },

    /** The remote's up or down, or the TV asking for the controls: the bar, as after a command. */
    peek: function () {
      if (!video || screenUp()) return;
      if (pauseUp) { showPaused(); return; }
      updateProgress();
      showOsd(3500);
    },

    setBadges: function (settings, sound, sleep) {
      rate = settings.rate;
      var box = $("badges");
      box.textContent = "";
      if (sound.active && settings.normalize) box.appendChild(badge("wave", "Son normalisé"));
      if (sound.active && settings.voice) box.appendChild(badge("voice", "Voix plus claires"));
      if (sound.active && settings.boostDb > 0) box.appendChild(badge("volume", "Volume " + core.boostLabel(settings.boostDb)));
      if (settings.rate !== 1) box.appendChild(badge("speed", core.rateLabel(settings.rate)));
      if (sleep.mode === "timer") box.appendChild(badge("moon", minutes(sleep.remainingSec)));
      if (sleep.mode === "end") box.appendChild(badge("moon", "Fin de la vidéo"));
      updateProgress();
    },

    /** [holding], if given, says whether the player itself keeps the video waiting to buffer more. */
    bindVideo: function (element, holding) {
      mount();
      video = element;
      var started = false;
      var afterPause = false;      // the next "playing" answers a pause
      var holdTimer = 0;
      video.addEventListener("loadstart", function () { started = false; });
      video.addEventListener("playing", function () {
        show(null);
        hideBuffering();
        setText("osd-state", STATE.playing);
        updateProgress();
        if (!started) { started = true; showOsd(5000); }
        else {
          // This event also follows a seek and a stall, where nobody pressed play: the sign
          // answers a pause only.
          if (afterPause) centerSign("play", false);
          showOsd(2500);
        }
        afterPause = false;
      });
      video.addEventListener("pause", function () {
        if (video.ended) return;
        afterPause = true;
        // Also under a message (the sleep timer's pause): a seek then brings the bar up, which must not say « En lecture ».
        setText("osd-state", STATE.paused);
        if (!$("message").hidden) return;
        showPaused();
      });
      video.addEventListener("play", function () { hidePaused(); $("center").classList.remove("stay"); });
      video.addEventListener("waiting", function () {
        // Before the video starts, the loading screen says it; a message has nothing to wait for.
        if (screenUp()) return;
        clearTimeout(bufferTimer);
        clearTimeout(waitTimer);
        clearTimeout(holdTimer);
        // One wait may send this event more than once: its 5 seconds count from the first.
        if (!waitSince) waitSince = Date.now();
        // A short stall needs no spinner.
        bufferTimer = setTimeout(function () { $("buffering").classList.add("on"); }, 700);
        waitTimer = setTimeout(waitLong, Math.max(700, WAIT_BAR_MS - (Date.now() - waitSince)));
      });
      // Data came back while paused: no "playing" follows to take the spinner away.
      // While the player itself still keeps the video waiting for more, the spinner
      // stays; that may end without any event (a pause in between), so it is asked again.
      function dataBack() {
        clearTimeout(holdTimer);
        if (holding && holding()) { holdTimer = setTimeout(dataBack, 1000); return; }
        hideBuffering();
      }
      video.addEventListener("canplay", dataBack);
      video.addEventListener("seeking", function () {
        var to = video.currentTime;
        if (started) seekSign(to - lastTime, to);
        updateProgress();
        // During a pause, a seek is a command like another: the whole bar, then the mark again.
        if (pauseUp) showPaused(); else showOsd(3500);
      });
      video.addEventListener("seeked", function () {
        hideBuffering();
        lastTime = video.currentTime;
      });
      video.addEventListener("timeupdate", function () {
        if (!video.seeking) lastTime = video.currentTime;
        if ($("osd").classList.contains("on")) updateProgress();
      });
      video.addEventListener("progress", function () { if ($("osd").classList.contains("on")) updateProgress(); });
      video.addEventListener("durationchange", updateProgress);
      video.addEventListener("ratechange", function () { rate = video.playbackRate || 1; });
      video.addEventListener("emptied", function () { hideBuffering(); hidePaused(); });
      video.addEventListener("ended", function () { hidePaused(); $("osd").classList.remove("on"); $("center").classList.remove("on"); });
    },

    toast: toast,
  };

  window.CnwUi = api;
})();
