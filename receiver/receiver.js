/*
 * Cast'n Watch receiver: the Cast framework (CAF v3) side.
 *
 * Messages on NAMESPACE, JSON both ways:
 *
 *  app → TV
 *   {type:"settings", settings:{normalize, voice, boostDb, rate, subtitleScale}}
 *     hello:true beside them: the phone sent them by itself (it connects, it comes back), nobody chose them
 *   {type:"sleep", minutes:N} | {type:"sleep", atEnd:true} | {type:"sleep", off:true}
 *   {type:"audioTrack", id}   {type:"textTrack", id}  (id null: subtitles off)
 *   {type:"get"}              → a status, to that phone only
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
 *
 * A TV left alone: the sleep timer's message goes almost black a minute after
 * it came, and after 20 minutes of pause (the timer's end pauses too), or 20
 * minutes after the timer ended the video, the receiver closes itself
 * (context.stop): the phones' session ends, they keep where the video was for
 * « Reprendre », and the Chromecast goes back to its own screen.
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
  // A video left alone (core.restSince): since when, whether the sleep timer ended it, the app closing.
  var rest = { since: 0, sleepEnded: false, stopping: false };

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

  function applyRate() {
    try { if (player.getPlaybackRate() !== settings.rate) player.setPlaybackRate(settings.rate); } catch (e) { video.playbackRate = settings.rate; }
  }

  function applySettings(next, announce) {
    var before = settings;
    settings = next;
    if (!fxBroken && corsOk && core.needsAudioGraph(settings) && !fx.isAttached()) {
      try { fx.attach(); } catch (e) { fxBroken = true; reportError("sound", "webaudio", e && e.message); }
    }
    fx.apply(settings);
    applyRate();
    ui.setSubtitleScale(settings.subtitleScale);
    if (announce) ui.announceChanges(before, settings, soundState());
    ui.setBadges(settings, soundState(), sleepState());
  }

  /* ---------- sleep timer ---------- */

  function setSleep(message) {
    // A new choice: the last timer's end no longer darkens the screen.
    rest.sleepEnded = false;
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

  // [atEnd]: the choice was « Fin de la vidéo » and the video has ended; otherwise the timer ran out and pauses it.
  // The screen says which: an ended video is not « en pause », and cannot be resumed.
  function sleepDone(atEnd) {
    sleep = { mode: "off", endsAt: 0, fading: false };
    try { player.pause(); } catch (e) { video.pause(); }
    video.volume = 1;
    ui.showSleepDone(!!atEnd);
    ui.setBadges(settings, soundState(), sleepState());
    send({ type: "sleepDone" });
    status();
    // Its minute before the dark starts now, even for a video already paused.
    rest.sleepEnded = true;
    restCheck(true);
  }

  // Counts the badge's minutes down, fades the sound over the last 20 seconds, then pauses.
  setInterval(function () {
    if (sleep.mode !== "timer") return;
    var left = sleep.endsAt - Date.now();
    if (left <= 0) { sleepDone(false); return; }
    // The minutes as the badge rounds them, so it is redrawn just when its text changes.
    var state = sleepState();
    var min = Math.max(1, Math.round(state.remainingSec / 60));
    if (min !== sleep.shownMin) { sleep.shownMin = min; ui.setBadges(settings, soundState(), state); }
    if (left < 60000 && !sleep.warned) { sleep.warned = true; ui.sleepSoon(); }
    if (left < 20000) { sleep.fading = true; video.volume = Math.max(0.05, left / 20000); }
  }, 500);

  /* ---------- a TV left alone ---------- */

  function isPaused() {
    try { return player.getPlayerState() === messages.PlayerState.PAUSED; } catch (e) { return false; }
  }

  // [touched]: the phone did something (a seek, a setting): the clock starts again.
  function restCheck(touched) {
    if (rest.stopping) return;
    var now = Date.now();
    rest.since = core.restSince(rest.since, now, isPaused(), rest.sleepEnded, touched);
    var action = core.restAction(now, rest.since, rest.sleepEnded);
    ui.dim(action === "dim");
    if (action === "stop") {
      // Once: the framework tears the page down.
      rest.stopping = true;
      context.stop();
    }
  }

  /** It plays again, or another video comes: nothing is left alone any more. */
  function restOver() {
    rest.since = 0;
    rest.sleepEnded = false;
    ui.dim(false);
  }

  // The player's state, asked: a pause may come from the phone, the TV's remote or the timer's end.
  setInterval(function () { restCheck(false); }, 1000);

  /* ---------- loading ---------- */

  // Six seconds for the whole answer, body included: a host that stalls, or a
  // stream that never ends, must not keep the TV on the loading screen.
  function fetchText(url) {
    var abort = typeof AbortController === "function" ? new AbortController() : null;
    var timer = setTimeout(function () { if (abort) abort.abort(); }, 6000);
    return fetch(url, { credentials: "omit", signal: abort ? abort.signal : undefined })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.text();
      })
      .then(function (text) { clearTimeout(timer); return text; }, function (e) { clearTimeout(timer); throw e; });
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
    restOver();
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
      // The speed set above only reached the video before: the request carries it to the new one.
      req.playbackRate = settings.rate;
      return req;
    }).catch(function (e) {
      ui.showError(false);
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
    // A video that was playing was cut (« relancez »); one that never started cannot be read here (ui.js has the words).
    ui.showError(played);
  });

  player.addEventListener(E.PLAYER_LOAD_COMPLETE, function () {
    // A media element goes back to ×1 with each new video.
    applyRate();
    status();
  });

  function playerIdle() {
    try { return player.getPlayerState() === messages.PlayerState.IDLE; } catch (e) { return true; }
  }

  player.addEventListener(E.MEDIA_FINISHED, function (event) {
    var reason = event && event.endedReason;
    if (!reason || reason === "END_OF_STREAM") {
      if (sleep.mode === "end") { sleepDone(true); return; }
      // The video before, ending while the next one is still being prepared: its loading screen stays.
      if (!played) return;
    } else if (reason !== "STOPPED" && reason !== "SENDER_STOPPED") {
      return;          // an error has its message, an interruption its new video
    }
    // Ended or stopped (SENDER_STOPPED is how recent frameworks name the phone's
    // stop), and nothing follows: back to the idle screen. The next video of a
    // list is given two seconds to come first.
    // From then on, closing the idle app is the framework's own.
    var was = current;
    setTimeout(function () { if (current === was && playerIdle()) { restOver(); ui.showIdle(); } }, 2000);
  });

  // Tracks the HLS/DASH manifest named appear a moment after load completes.
  player.addEventListener(E.PLAYING, function () {
    played = true;
    restOver();
    ui.hideError();
    setTimeout(status, 300);
  });

  // A seek from the phone or the TV's remote, the video staying paused: someone is there.
  if (E.REQUEST_SEEK) player.addEventListener(E.REQUEST_SEEK, function () { restCheck(true); });
  // Play asked after the sleep timer: the screen lights up at once, however long the video takes to
  // start again. Should it never start, the dark comes back a minute later.
  if (E.REQUEST_PLAY) player.addEventListener(E.REQUEST_PLAY, function () { restCheck(true); });

  /* ---------- the TV's remote (Google TV) ---------- */

  // On a TV driven by a remote (Chromecast with Google TV, Google TV Streamer), the framework puts
  // its own player over the page: a <touch-controls> element from its controls_dpad_tv module,
  // which takes the focus and so every key of the remote. That player covered our bar, and its
  // commands, injected as from a sender of its own, did not reach the video. The stylesheet hides
  // it (receiver.css), and the keys are taken here first, on their way down to it: they drive the
  // player as the phone's commands do (PlayerManager), so the phones hear of every change.
  // Back, Home and the volume are left to the TV. Nothing is taken while no video is loaded.
  var SEEK_STEP = 10;          // seconds per press, as Google's own player
  var SEEK_CHAIN_MS = 1500;    // presses this close add up, though the video has not moved yet
  var remoteSeek = { to: 0, at: 0 };

  // The key's name, or its code on older TVs that leave the name out.
  var KEY_CODES = { 13: "Enter", 37: "ArrowLeft", 38: "ArrowUp", 39: "ArrowRight", 40: "ArrowDown",
    179: "MediaPlayPause", 415: "MediaPlay", 19: "MediaPause", 412: "MediaRewind", 417: "MediaFastForward" };
  var KEYS = {
    Enter: "toggle", MediaPlayPause: "toggle", " ": "toggle",
    MediaPlay: "play", MediaPause: "pause",
    ArrowLeft: "back", MediaRewind: "back",
    ArrowRight: "forward", MediaFastForward: "forward",
    ArrowUp: "show", ArrowDown: "show",
  };

  function mediaLoaded() {
    try { return player.getPlayerState() !== messages.PlayerState.IDLE; } catch (e) { return false; }
  }

  function seekBy(delta) {
    var now = Date.now();
    var from = now - remoteSeek.at < SEEK_CHAIN_MS ? remoteSeek.to : player.getCurrentTimeSec();
    var to = Math.max(0, from + delta);
    var d = player.getDurationSec();
    // A live stream has no end to keep within (the Cast player gives some 2^32 seconds).
    if (isFinite(d) && d > 0 && d < 4294967296) to = Math.min(to, Math.max(0, d - 1));
    remoteSeek = { to: to, at: now };
    player.seek(to);
  }

  function onRemoteKey(event) {
    var key = event.key && event.key !== "Unidentified" ? event.key : KEY_CODES[event.keyCode];
    var action = KEYS[key];
    if (!action || !mediaLoaded()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    try {
      if (action === "toggle") { if (isPaused()) player.play(); else player.pause(); }
      else if (action === "play") player.play();
      else if (action === "pause") player.pause();
      else if (action === "back") seekBy(-SEEK_STEP);
      else if (action === "forward") seekBy(SEEK_STEP);
      else ui.peek();
    } catch (e) {
      reportError("remote", key, e && e.message);
    }
    // Someone is there: the dark after the sleep timer lifts, and the 20 minutes of pause start again.
    // The bar comes by itself: the video's pause, play and seeking events bring it (ui.js).
    restCheck(true);
  }

  // Capture, on the window: before the element that has the focus (the framework's player) sees the key.
  window.addEventListener("keydown", onRemoteKey, true);
  // The framework's other handlers of the same keys see nothing of them either.
  ["keyup", "keypress"].forEach(function (type) {
    window.addEventListener(type, function (event) {
      var key = event.key && event.key !== "Unidentified" ? event.key : KEY_CODES[event.keyCode];
      if (KEYS[key] && mediaLoaded()) { event.preventDefault(); event.stopImmediatePropagation(); }
    }, true);
  });

  // The TV asks for the controls (a press it handled itself, or the Assistant): our bar answers.
  var SystemEvent = framework.system.EventType;
  if (SystemEvent && SystemEvent.SHOW_MEDIA_CONTROLS) {
    context.addEventListener(SystemEvent.SHOW_MEDIA_CONTROLS, function (event) {
      var State = framework.system.MediaControlsState;
      if (mediaLoaded() && (!State || event.mediaControlsState === State.SHOW)) ui.peek();
    });
  }

  // A touch screen (Nest Hub) keeps the framework's player: there it is the only way to pause by hand.
  context.addEventListener(SystemEvent.READY, function () {
    var caps = null;
    try { caps = context.getDeviceCapabilities(); } catch (e) { /* an old framework */ }
    document.documentElement.classList.toggle("touch", !!(caps && caps.touch_input_supported));
  });

  /* ---------- custom messages ---------- */

  context.addCustomMessageListener(NAMESPACE, function (event) {
    var m = event.data;
    if (typeof m === "string") { try { m = JSON.parse(m); } catch (e) { return; } }
    if (!m || typeof m !== "object") return;
    var touched = true;
    switch (m.type) {
      case "settings":
        var next = core.mergeSettings(settings, m.settings);
        // Each phone sends its settings by itself as it connects or comes back: only a change says
        // someone is there, and not the one a phone marks as its own (hello: two phones, other settings).
        touched = m.hello !== true && !core.sameSettings(settings, next);
        applySettings(next, true);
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
    // A change concerns every phone on the session; a question, the one that asked.
    // A change also says someone is there; a question doesn't (a phone asks by itself as it connects).
    if (m.type === "get") status(event.senderId);
    else {
      status();
      restCheck(touched);
      // Someone is there: during a pause, the whole bar comes back for a few seconds.
      if (touched) ui.wake();
    }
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

  // After a stall the framework keeps the video waiting until autoResumeDuration is buffered.
  ui.bindVideo(video, function () {
    try { return player.getPlayerState() === messages.PlayerState.BUFFERING; } catch (e) { return false; }
  });
  ui.showIdle();
  context.start({
    playbackConfig: playbackConfig,
    customNamespaces: (function () { var n = {}; n[NAMESPACE] = framework.system.MessageType.JSON; return n; })(),
    supportedCommands: messages.Command.ALL_BASIC_MEDIA | (messages.Command.PLAYBACK_RATE || 0),
  });
})();
