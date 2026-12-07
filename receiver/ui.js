/*
 * Cast'n Watch receiver: what the TV shows around the video (idle screen,
 * loading with the title and picture, the bar on pause or seek, short
 * notices, errors). No Cast framework here: test.html drives it with a plain video.
 */
(function () {
  "use strict";

  var core = window.CnwCore;
  var $ = function (id) { return document.getElementById(id); };
  var screens = ["idle", "loading", "error", "sleep-done"];
  var osdTimer = 0, toastTimer = 0;
  var video = null;
  var title = "";

  function show(name) {
    screens.forEach(function (s) { $(s).hidden = s !== name; });
    // The video's picture stays behind the loading, error and pause screens only.
    $("poster-layer").hidden = !name || name === "idle";
    // A full screen replaces the bar shown over the video.
    if (name) { $("osd").classList.remove("on"); $("spinner").classList.remove("on"); }
  }

  function hideScreens() { show(null); }

  function setText(id, text) { $(id).textContent = text || ""; }

  function showOsd(ms) {
    $("osd").classList.add("on");
    clearTimeout(osdTimer);
    if (ms) osdTimer = setTimeout(function () {
      if (video && !video.paused) $("osd").classList.remove("on");
    }, ms);
  }

  function updateProgress() {
    if (!video) return;
    var d = video.duration, t = video.currentTime;
    var finite = isFinite(d) && d > 0;
    $("bar").hidden = !finite;
    $("live").hidden = finite || !(d === Infinity);
    if (finite) {
      $("fill").style.width = Math.min(100, (t / d) * 100) + "%";
      setText("elapsed", core.formatTime(t));
      setText("total", core.formatTime(d));
    }
  }

  function toast(text) {
    setText("toast", text);
    $("toast").classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { $("toast").classList.remove("on"); }, 3500);
  }

  function boostLabel(db) { return db > 0 ? "Volume +" + Math.round(db) + " dB" : "Volume normal"; }

  function rateLabel(rate) { return "Vitesse ×" + String(Math.round(rate * 100) / 100).replace(".", ","); }

  var api = {
    showIdle: function () {
      title = "";
      $("poster").style.backgroundImage = "";
      $("osd").classList.remove("on");
      show("idle");
    },

    showLoading: function (metadata) {
      title = (metadata && metadata.title) || "";
      var image = metadata && metadata.images && metadata.images[0] && metadata.images[0].url;
      // Only web addresses: anything else could reach the page's own data.
      var safe = image && /^https?:\/\//i.test(image) ? image.replace(/["\\\n\r]/g, "") : "";
      $("poster").style.backgroundImage = safe ? 'url("' + safe + '")' : "";
      setText("loading-title", title || "Chargement de la vidéo");
      setText("osd-title", title);
      show("loading");
    },

    showError: function (text) {
      setText("error-text", text);
      show("error");
    },

    hideError: function () { if (!$("error").hidden) hideScreens(); },

    showSleepDone: function () { show("sleep-done"); },

    setSubtitleScale: function (scale) {
      document.documentElement.style.setProperty("--cue-size", (4.4 * scale).toFixed(2) + "vh");
    },

    announceChanges: function (before, after, sound) {
      var notes = [];
      if (before.normalize !== after.normalize) notes.push(after.normalize ? "Son normalisé" : "Son d'origine");
      if (before.voice !== after.voice) notes.push(after.voice ? "Voix plus claires" : "Voix d'origine");
      if (before.boostDb !== after.boostDb) notes.push(boostLabel(after.boostDb));
      if (before.rate !== after.rate) notes.push(rateLabel(after.rate));
      if (before.subtitleScale !== after.subtitleScale) notes.push("Taille des sous-titres changée");
      var soundAsked = after.normalize || after.voice || after.boostDb > 0;
      if (soundAsked && !sound.available) notes = ["Réglages du son indisponibles pour cette vidéo"];
      if (notes.length) toast(notes.join(" · "));
    },

    announceSleep: function (sleep) {
      if (sleep.mode === "off") toast("Minuterie arrêtée");
      else if (sleep.mode === "end") toast("Arrêt à la fin de la vidéo");
      else toast("Arrêt dans " + Math.round(sleep.remainingSec / 60) + " min");
    },

    setBadges: function (settings, sound, sleep) {
      var badges = [];
      if (sound.active && settings.normalize) badges.push("Son normalisé");
      if (sound.active && settings.voice) badges.push("Voix claires");
      if (sound.active && settings.boostDb > 0) badges.push("+" + Math.round(settings.boostDb) + " dB");
      if (settings.rate !== 1) badges.push(rateLabel(settings.rate));
      if (sleep.mode === "timer") badges.push("Minuterie " + Math.max(1, Math.round(sleep.remainingSec / 60)) + " min");
      if (sleep.mode === "end") badges.push("Arrêt en fin de vidéo");
      var box = $("badges");
      box.textContent = "";
      badges.forEach(function (b) {
        var span = document.createElement("span");
        span.textContent = b;
        box.appendChild(span);
      });
    },

    bindVideo: function (element) {
      video = element;
      video.addEventListener("playing", function () {
        hideScreens();
        $("spinner").classList.remove("on");
        updateProgress();
        showOsd(4000);
      });
      video.addEventListener("pause", function () { if (!video.ended) { updateProgress(); showOsd(0); } });
      video.addEventListener("waiting", function () { $("spinner").classList.add("on"); });
      video.addEventListener("seeking", function () { $("spinner").classList.add("on"); updateProgress(); showOsd(4000); });
      video.addEventListener("seeked", function () { $("spinner").classList.remove("on"); });
      video.addEventListener("timeupdate", updateProgress);
      video.addEventListener("durationchange", updateProgress);
      video.addEventListener("emptied", function () { $("spinner").classList.remove("on"); });
      video.addEventListener("ended", function () { $("osd").classList.remove("on"); });
    },

    toast: toast,
  };

  window.CnwUi = api;
})();
