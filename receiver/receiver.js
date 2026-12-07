/*
 * Cast'n Watch receiver: the Cast framework (CAF v3) side.
 *
 * Messages on NAMESPACE, JSON both ways:
 *
 *  app → TV
 *   {type:"settings", settings:{normalize, voice, boostDb, rate, subtitleScale}}
 *   {type:"sleep", minutes:N} | {type:"sleep", atEnd:true} | {type:"sleep", off:true}
 *   {type:"audioTrack", id}   {type:"textTrack", id}  (id null: subtitles off)
 *   {type:"get"}              → a status
 *  A LOAD may carry customData {cnw:{settings, corsFallbackUrl}}: the same
 *  video through the phone's relay, which lets the TV read the sound (CORS).
 *
 *  TV → app (to every connected phone)
 *   {type:"status", version, settings, sound:{available, active, reason}, sleep:{mode, remainingSec}, tracks:{audio, text, activeAudio, activeText}}
 *   {type:"sleepDone"}        the timer ran out or the video ended with "at end": don't play the next one
 *   {type:"error", stage, code, detail}
 *
 * sound.reason when not available: "cors" (the video's site doesn't let the
 * TV read its sound and no relay copy came) or "webaudio" (this TV can't).
 */
(function () {
  "use strict";

  var NAMESPACE = "urn:x-cast:com.castnwatch";
  var VERSION = 1;
  var core = window.CnwCore;
  var ui = window.CnwUi;
  var framework = cast.framework;
  var messages = framework.messages;

  var context = framework.CastReceiverContext.getInstance();
  var player = context.getPlayerManager();

  var video = document.getElementById("video");
  var ownElement = typeof player.setMediaElement === "function";
  if (ownElement) player.setMediaElement(video);

  var settings = core.mergeSettings(null, null);
  var fx = new core.SoundFx(video);
  var fxBroken = !ownElement || !(window.AudioContext || window.webkitAudioContext);
  var corsOk = false;          // the media now loaded may be read by Web Audio
  var played = false;          // the media now loaded has started
  var current = null;          // {request, hls, format, retried}
  var sleep = { mode: "off", endsAt: 0, fading: false };

  /* ---------- messages ---------- */

  function send(message, senderId) {
    try { context.sendCustomMessage(NAMESPACE, senderId, message); } catch (e) { /* no phone connected */ }
  }

  function soundState() {
    if (fxBroken) return { available: false, active: false, reason: "webaudio" };
    if (current && !corsOk) return { available: false, active: false, reason: "cors" };
    return { available: true, active: fx.isAttached() && core.needsAudioGraph(settings) };
  }

  function sleepState() {
    if (sleep.mode === "timer") {
      return { mode: "timer", remainingSec: Math.max(0, Math.round((sleep.endsAt - Date.now()) / 1000)) };
    }
    return { mode: sleep.mode };
  }

  function trackList(manager) {
    try {
      var tracks = manager.getTracks() || [];
      return tracks.map(function (t) {
        return { id: t.trackId, name: t.name || null, lang: t.language || null };
      });
    } catch (e) { return []; }
  }

  function tracksState() {
    var audio = [], text = [], activeAudio = null, activeText = null;
    try {
      var am = player.getAudioTracksManager();
      audio = trackList(am);
      var a = am.getActiveTrack && am.getActiveTrack();
      activeAudio = a ? a.trackId : null;
    } catch (e) { /* none before the load completes */ }
    try {
      var tm = player.getTextTracksManager();
      text = trackList(tm);
      var ids = tm.getActiveIds ? tm.getActiveIds() : [];
      activeText = ids && ids.length ? ids[0] : null;
    } catch (e) { /* idem */ }
    return { audio: audio, text: text, activeAudio: activeAudio, activeText: activeText };
  }

  function status(senderId) {
    send({
      type: "status", version: VERSION, settings: settings,
      sound: soundState(), sleep: sleepState(), tracks: tracksState(),
    }, senderId);
  }

  function reportError(stage, code, detail) {
    send({ type: "error", stage: stage, code: code == null ? null : String(code), detail: detail ? String(detail).slice(0, 300) : null });
  }

  /* ---------- sound ---------- */

  function applySettings(next, announce) {
    var before = settings;
    settings = next;
    if (!fxBroken && corsOk && core.needsAudioGraph(settings) && !fx.isAttached()) {
      try { fx.attach(); } catch (e) { fxBroken = true; reportError("sound", "webaudio", e && e.message); }
    }
    fx.apply(settings);
    try { if (player.getPlaybackRate() !== settings.rate) player.setPlaybackRate(settings.rate); } catch (e) { video.playbackRate = settings.rate; }
    ui.setSubtitleScale(settings.subtitleScale);
    if (announce) ui.announceChanges(before, settings, soundState());
    ui.setBadges(settings, soundState(), sleepState());
  }

  /* ---------- sleep timer ---------- */

  function setSleep(message) {
    sleep.fading = false;
    video.volume = 1;
    if (message.off) sleep = { mode: "off", endsAt: 0, fading: false };
    else if (message.atEnd) sleep = { mode: "end", endsAt: 0, fading: false };
    else {
      var minutes = Math.min(600, Math.max(1, Math.round(Number(message.minutes) || 0)));
      sleep = { mode: "timer", endsAt: Date.now() + minutes * 60000, fading: false };
    }
    ui.announceSleep(sleepState());
    ui.setBadges(settings, soundState(), sleepState());
  }

  function sleepDone() {
    sleep = { mode: "off", endsAt: 0, fading: false };
    try { player.pause(); } catch (e) { video.pause(); }
    video.volume = 1;
    ui.showSleepDone();
    ui.setBadges(settings, soundState(), sleepState());
    send({ type: "sleepDone" });
    status();
  }

  // Fades the sound over the last 20 seconds, then pauses.
  setInterval(function () {
    if (sleep.mode !== "timer") return;
    var left = sleep.endsAt - Date.now();
    if (left <= 0) { sleepDone(); return; }
    if (left < 60000 && !sleep.warned) { sleep.warned = true; ui.sleepSoon(); }
    if (left < 20000) { sleep.fading = true; video.volume = Math.max(0.05, left / 20000); }
  }, 500);

  /* ---------- loading ---------- */

  function fetchText(url) {
    return fetch(url, { credentials: "omit" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.text();
    });
  }

  /** True when the TV may read [url]'s data (CORS), which Web Audio needs. */
  function probeCors(url) {
    var abort = typeof AbortController === "function" ? new AbortController() : null;
    var timer = setTimeout(function () { if (abort) abort.abort(); }, 6000);
    return fetch(url, { mode: "cors", credentials: "omit", signal: abort ? abort.signal : undefined })
      .then(function (r) {
        if (abort) abort.abort();          // headers are enough
        return r.ok || r.status === 206;
      })
      .catch(function () { return false; })
      .then(function (ok) { clearTimeout(timer); return ok; });
  }

  function setHlsFormat(media, format) {
    var H = messages.HlsSegmentFormat;
    var V = messages.HlsVideoSegmentFormat;
    if (format === "fmp4") {
      media.hlsSegmentFormat = H.FMP4;
      if (V) media.hlsVideoSegmentFormat = V.FMP4;
    } else if (format === "ts") {
      media.hlsSegmentFormat = H.TS;
      if (V) media.hlsVideoSegmentFormat = V.MPEG2_TS;
    } else if (format === "aac") {
      media.hlsSegmentFormat = H.AAC;
    }
  }

  function prepare(request) {
    var media = request.media;
    var custom = (request.customData && request.customData.cnw) || {};
    if (custom.settings) settings = core.mergeSettings(settings, custom.settings);
    var url = media.contentUrl || media.contentId;
    var hls = core.isHls(media.contentType, url);
    var dash = core.isDash(media.contentType, url);
    played = false;
    current = { request: request, hls: hls, format: null, retried: !!custom.retried };
    ui.showLoading(media.metadata);

    // Streams play through Media Source: the page reads every segment itself, so
    // Web Audio may always read the sound.
    if (hls || dash) {
      corsOk = true;
      video.crossOrigin = "anonymous";
      if (!hls) return Promise.resolve(request);
      if (!/mpegurl/i.test(media.contentType || "")) media.contentType = "application/x-mpegurl";
      if (media.hlsSegmentFormat) return Promise.resolve(request);
      return core.hlsFormatOf(url, fetchText).then(function (format) {
        current.format = format;
        setHlsFormat(media, format);
        return request;
      });
    }

    // A plain file plays straight from its site: only a site that allows it
    // lets Web Audio read the sound; otherwise the phone's relay copy does.
    return probeCors(url).then(function (ok) {
      if (!ok && custom.corsFallbackUrl) {
        media.contentUrl = custom.corsFallbackUrl;
        ok = true;
      }
      if (!ok && fx.isAttached()) {
        // This element's sound already goes through Web Audio, which would
        // play this video silent. Only the relay copy can fix that.
        reportError("load", "needs-cors", url);
        throw new Error("needs-cors");
      }
      corsOk = ok;
      video.crossOrigin = ok ? "anonymous" : null;
      return request;
    });
  }

  player.setMessageInterceptor(messages.MessageType.LOAD, function (request) {
    return prepare(request).then(function (req) {
      applySettings(settings, false);
      status();
      return req;
    }).catch(function (e) {
      ui.showError("Cette vidéo ne peut pas être lue sur la TV.");
      var error = new messages.ErrorData(messages.ErrorType.LOAD_FAILED);
      error.reason = messages.ErrorReason ? messages.ErrorReason.INVALID_REQUEST : undefined;
      error.customData = { cnw: { code: e && e.message } };
      return error;
    });
  });

  /* ---------- player events ---------- */

  var E = framework.events.EventType;

  // An HLS stream whose segments were guessed wrong fails at once: try the other format, once.
  function retryOtherFormat() {
    if (!current || !current.hls || current.retried || played) return false;
    var media = current.request.media;
    var tried = current.format || (media.hlsSegmentFormat === messages.HlsSegmentFormat.FMP4 ? "fmp4" : "ts");
    var again = new messages.LoadRequestData();
    media.hlsSegmentFormat = undefined;
    media.hlsVideoSegmentFormat = undefined;
    setHlsFormat(media, tried === "fmp4" ? "ts" : "fmp4");
    again.media = media;
    again.autoplay = true;
    again.currentTime = current.request.currentTime;
    again.customData = { cnw: { settings: settings, retried: true } };
    current.retried = true;
    player.load(again);
    return true;
  }

  player.addEventListener(E.ERROR, function (event) {
    var code = event.detailedErrorCode;
    if (retryOtherFormat()) return;
    reportError(played ? "playback" : "load", code, event.reason || (event.error && event.error.message));
    ui.showError(played ? "La lecture s'est interrompue." : "Cette vidéo ne peut pas être lue sur la TV.");
  });

  player.addEventListener(E.PLAYER_LOAD_COMPLETE, function () {
    status();
  });

  player.addEventListener(E.MEDIA_FINISHED, function (event) {
    if (event && event.endedReason && event.endedReason !== "END_OF_STREAM") return;
    if (sleep.mode === "end") sleepDone();
  });

  // Tracks the HLS/DASH manifest named appear a moment after load completes.
  player.addEventListener(E.PLAYING, function () {
    played = true;
    ui.hideError();
    setTimeout(status, 300);
  });

  /* ---------- custom messages ---------- */

  context.addCustomMessageListener(NAMESPACE, function (event) {
    var m = event.data;
    if (typeof m === "string") { try { m = JSON.parse(m); } catch (e) { return; } }
    if (!m || typeof m !== "object") return;
    switch (m.type) {
      case "settings":
        applySettings(core.mergeSettings(settings, m.settings), true);
        break;
      case "sleep":
        setSleep(m);
        break;
      case "audioTrack":
        try { player.getAudioTracksManager().setActiveById(m.id); } catch (e) { reportError("tracks", "audio", e && e.message); }
        break;
      case "textTrack":
        try { player.getTextTracksManager().setActiveByIds(m.id == null ? [] : [m.id]); } catch (e) { reportError("tracks", "text", e && e.message); }
        break;
      case "get":
        break;
      default:
        return;
    }
    status(event.senderId);
  });

  /* ---------- start ---------- */

  var playbackConfig = new framework.PlaybackConfig();
  playbackConfig.autoResumeDuration = 5;          // seconds buffered before playing again after a stall
  playbackConfig.segmentRequestRetryLimit = 6;    // flaky Wi‑Fi: retry a segment before giving up

  if (!ownElement) {
    // Old framework: its own player element, without our sound processing.
    video.remove();
    document.getElementById("player-slot").appendChild(document.createElement("cast-media-player"));
  }

  ui.bindVideo(video, player);
  ui.showIdle();
  context.start({
    playbackConfig: playbackConfig,
    customNamespaces: (function () { var n = {}; n[NAMESPACE] = framework.system.MessageType.JSON; return n; })(),
    supportedCommands: messages.Command.ALL_BASIC_MEDIA | (messages.Command.PLAYBACK_RATE || 0),
  });
})();
