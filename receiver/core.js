/*
 * Cast'n Watch receiver: the parts that don't depend on the Cast framework,
 * so a plain browser page (test.html) and Node (tools/receiver_test.js) can
 * run them.
 *
 * - SoundFx: evens out the sound (loud explosions down, quiet dialogue up),
 *   makes voices clearer and adds volume, through Web Audio.
 * - hlsFormatOf: tells the Cast player whether an HLS stream is made of
 *   MPEG-TS, fMP4 or AAC segments; it can't guess fMP4 and fails without it.
 * - settings: the sender's settings, checked and clamped.
 * - formatTime, seekLabel: a position, a jump, as the TV writes them.
 * - rateLabel, boostLabel, subtitleLabel: a setting, in the words of the phone's sheet.
 * - restSince, restAction: a TV left alone darkens, then closes the app.
 */
(function (root) {
  "use strict";

  var DEFAULTS = Object.freeze({
    normalize: false,   // compressor: louder quiet parts, softer loud parts
    voice: false,       // voice frequencies lifted
    boostDb: 0,         // 0, 6 or 12 dB more volume, kept under a limiter
    rate: 1,            // playback speed, 0.5 to 2
    subtitleScale: 1,   // 0.75 to 2
  });

  function clamp(value, low, high, fallback) {
    var n = Number(value);
    if (!isFinite(n)) return fallback;
    return Math.min(high, Math.max(low, n));
  }

  /** The settings in [raw] that are valid, on top of [base]. Unknown keys are dropped. */
  function mergeSettings(base, raw) {
    var out = {};
    var key;
    for (key in DEFAULTS) out[key] = base && key in base ? base[key] : DEFAULTS[key];
    if (!raw || typeof raw !== "object") return out;
    if ("normalize" in raw) out.normalize = raw.normalize === true;
    if ("voice" in raw) out.voice = raw.voice === true;
    if ("boostDb" in raw) out.boostDb = clamp(raw.boostDb, 0, 12, out.boostDb);
    if ("rate" in raw) out.rate = clamp(raw.rate, 0.5, 2, out.rate);
    if ("subtitleScale" in raw) out.subtitleScale = clamp(raw.subtitleScale, 0.75, 2, out.subtitleScale);
    return out;
  }

  /** True when [a] and [b] are the same settings (mergeSettings), whatever else they hold. */
  function sameSettings(a, b) {
    for (var key in DEFAULTS) if (a[key] !== b[key]) return false;
    return true;
  }

  /** True when the settings need the Web Audio graph (anything but plain sound). */
  function needsAudioGraph(settings) {
    return !!(settings.normalize || settings.voice || settings.boostDb > 0);
  }

  function dbToGain(db) { return Math.pow(10, db / 20); }

  /*
   * The graph: source → voice EQ → compressor → make-up gain → boost → limiter → speakers.
   * Created once per media element (Web Audio can't undo it), only for media
   * the page may read (CORS): an element whose data it may not read plays silence.
   * "Off" leaves every stage neutral, so the sound is unchanged.
   */
  function SoundFx(media, AudioContextClass) {
    this.media = media;
    this.AudioContextClass = AudioContextClass || root.AudioContext || root.webkitAudioContext;
    this.ctx = null;
    this.nodes = null;
  }

  SoundFx.prototype.isAttached = function () { return !!this.nodes; };

  /** Routes the element's sound through the graph. Throws when Web Audio is missing. */
  SoundFx.prototype.attach = function () {
    if (this.nodes) return;
    var ctx = new this.AudioContextClass({ latencyHint: "playback" });
    var source = ctx.createMediaElementSource(this.media);

    // Voices sit around 1–4 kHz: lift them, and thin out the rumble that masks them.
    var voice = ctx.createBiquadFilter();
    voice.type = "peaking";
    voice.frequency.value = 2500;
    voice.Q.value = 0.9;
    var rumble = ctx.createBiquadFilter();
    rumble.type = "lowshelf";
    rumble.frequency.value = 180;

    var compressor = ctx.createDynamicsCompressor();
    var makeup = ctx.createGain();
    var boost = ctx.createGain();

    // Keeps the boosted sound from clipping.
    var limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -1.5;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.12;

    source.connect(rumble);
    rumble.connect(voice);
    voice.connect(compressor);
    compressor.connect(makeup);
    makeup.connect(boost);
    boost.connect(limiter);
    limiter.connect(ctx.destination);

    this.ctx = ctx;
    this.nodes = { voice: voice, rumble: rumble, compressor: compressor, makeup: makeup, boost: boost, limiter: limiter };
  };

  /** Applies [settings] to the graph, smoothly (no click). */
  SoundFx.prototype.apply = function (settings) {
    if (!this.nodes) return;
    var n = this.nodes;
    var now = this.ctx.currentTime;
    var ramp = function (param, value) {
      param.cancelScheduledValues(now);
      param.setTargetAtTime(value, now, 0.05);
    };
    ramp(n.voice.gain, settings.voice ? 6 : 0);
    ramp(n.rumble.gain, settings.voice ? -4 : 0);
    if (settings.normalize) {
      // 5:1 above -30 dB, slow enough not to pump. Chrome's compressor adds
      // its own make-up gain (about +12 dB here), which lifts the dialogue;
      // measured with tools/receiver-test: a -33 dB dialogue comes up about
      // 10 dB, a -6 dB explosion goes down about 4 dB (gap 27 dB → 13 dB).
      ramp(n.compressor.threshold, -30);
      ramp(n.compressor.knee, 18);
      ramp(n.compressor.ratio, 5);
      n.compressor.attack.value = 0.006;
      n.compressor.release.value = 0.35;
      ramp(n.makeup.gain, 1);
    } else {
      ramp(n.compressor.threshold, 0);
      ramp(n.compressor.knee, 0);
      ramp(n.compressor.ratio, 1);
      ramp(n.makeup.gain, 1);
    }
    ramp(n.boost.gain, dbToGain(settings.boostDb));
    if (this.ctx.state === "suspended") this.ctx.resume();
  };

  /** How much the compressor is holding the sound down right now, in dB (≤ 0). */
  SoundFx.prototype.reduction = function () {
    return this.nodes ? this.nodes.compressor.reduction : 0;
  };

  /* ---------- HLS ---------- */

  var HLS_TYPE = /mpegurl/i;
  var DASH_TYPE = /dash\+xml/i;

  function isHls(contentType, url) {
    return HLS_TYPE.test(contentType || "") || /\.m3u8(\?|#|$)/i.test(url || "");
  }

  function isDash(contentType, url) {
    return DASH_TYPE.test(contentType || "") || /\.mpd(\?|#|$)/i.test(url || "");
  }

  /** The URI lines of a playlist, resolved against [base]. */
  function playlistUris(text, base) {
    return text.split(/\r?\n/).map(function (line) { return line.trim(); })
      .filter(function (line) { return line && line.charAt(0) !== "#"; })
      .map(function (line) {
        try { return new URL(line, base).href; } catch (e) { return line; }
      });
  }

  /** The first variant a master playlist names, or null for a media playlist. */
  function firstVariant(text, base) {
    if (!/#EXT-X-STREAM-INF/i.test(text)) return null;
    var lines = text.split(/\r?\n/);
    for (var i = 0; i < lines.length; i++) {
      if (/^#EXT-X-STREAM-INF/i.test(lines[i].trim())) {
        for (var j = i + 1; j < lines.length; j++) {
          var line = lines[j].trim();
          if (line && line.charAt(0) !== "#") {
            try { return new URL(line, base).href; } catch (e) { return line; }
          }
        }
      }
    }
    return null;
  }

  /**
   * "fmp4", "ts", "aac" or null (can't tell) for a media playlist's [text].
   * #EXT-X-MAP means fMP4 (TS never needs an init segment); otherwise the
   * segments' extension tells.
   */
  function segmentFormatOf(text, base) {
    if (/#EXT-X-MAP/i.test(text)) return "fmp4";
    var uris = playlistUris(text, base);
    for (var i = 0; i < uris.length; i++) {
      var path;
      try { path = new URL(uris[i]).pathname.toLowerCase(); } catch (e) { path = uris[i].toLowerCase(); }
      if (/\.(m4s|mp4|m4v|m4a|cmfv|cmfa)$/.test(path)) return "fmp4";
      if (/\.ts$/.test(path)) return "ts";
      if (/\.aac$/.test(path)) return "aac";
    }
    return null;
  }

  /**
   * Reads the playlist at [url] (and its first variant) with [fetchText]
   * (url → Promise<string>) and returns its segment format, or null.
   */
  function hlsFormatOf(url, fetchText) {
    return fetchText(url).then(function (text) {
      var variant = firstVariant(text, url);
      if (!variant) return segmentFormatOf(text, url);
      return fetchText(variant).then(function (inner) { return segmentFormatOf(inner, variant); });
    }).catch(function () { return null; });
  }

  /* ---------- time ---------- */

  function formatTime(seconds) {
    if (!isFinite(seconds) || seconds < 0) return "";
    var s = Math.floor(seconds);
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var sec = s % 60;
    var pad = function (v) { return (v < 10 ? "0" : "") + v; };
    return h > 0 ? h + ":" + pad(m) + ":" + pad(sec) : m + ":" + pad(sec);
  }

  /**
   * What a jump of [delta] seconds, landing at [to], shows on the TV: by how much up to a
   * minute ("+10 s", "−30 s"), where to beyond ("12:34"): nobody works out "+347 s".
   * A no-break space before the unit.
   */
  function seekLabel(delta, to) {
    var by = Math.round(Math.abs(delta));
    if (by > 60) return formatTime(to);
    return (delta >= 0 ? "+" : "\u2212") + by + "\u00a0s";
  }

  /* ---------- the phone's words ---------- */

  // A setting is chosen on the phone and confirmed on the TV: the same words on both, or
  // one wonders whether it is the same setting. These are those of the sheet « Son et lecture ».

  /** A speed: "1,25×". */
  function rateLabel(rate) {
    return String(Math.round(rate * 100) / 100).replace(".", ",") + "\u00d7";
  }

  /** « Volume + »: "normal", "fort" (6 dB), "très fort" (12 dB). */
  function boostLabel(db) {
    return db >= 9 ? "très fort" : db > 0 ? "fort" : "normal";
  }

  /** A subtitle size, for a scale of 0.75 to 2. */
  function subtitleLabel(scale) {
    return scale < 0.9 ? "Petits" : scale < 1.1 ? "Normaux" : scale < 1.4 ? "Grands" : scale < 1.75 ? "Très grands" : "Énormes";
  }

  /* ---------- a TV left alone ---------- */

  // Asleep in front of it: the sleep timer's message goes almost black after a
  // minute, and a video left alone closes the app after 20 minutes (Google's
  // checklist, for a pause), so the Chromecast goes back to its own screen.
  var DIM_AFTER_MS = 60 * 1000;
  var STOP_AFTER_MS = 20 * 60 * 1000;

  /**
   * When the video was left alone, at [now]: 0 while it plays. The clock starts
   * when it is [paused] or the sleep timer [sleepEnded] it, and starts again when
   * the phone [touched] it (a seek, a setting).
   */
  function restSince(since, now, paused, sleepEnded, touched) {
    if (!paused && !sleepEnded) return 0;
    return touched || !since ? now : since;
  }

  /**
   * What the TV does about a video left alone since [since] (restSince): "stop"
   * (the app closes), "dim" (the screen almost black, only after the sleep
   * timer [sleepEnded] it) or "".
   */
  function restAction(now, since, sleepEnded) {
    if (!since) return "";
    var alone = now - since;
    if (alone >= STOP_AFTER_MS) return "stop";
    if (sleepEnded && alone >= DIM_AFTER_MS) return "dim";
    return "";
  }

  var api = {
    DEFAULTS: DEFAULTS,
    mergeSettings: mergeSettings,
    sameSettings: sameSettings,
    needsAudioGraph: needsAudioGraph,
    dbToGain: dbToGain,
    SoundFx: SoundFx,
    isHls: isHls,
    isDash: isDash,
    firstVariant: firstVariant,
    segmentFormatOf: segmentFormatOf,
    hlsFormatOf: hlsFormatOf,
    formatTime: formatTime,
    seekLabel: seekLabel,
    rateLabel: rateLabel,
    boostLabel: boostLabel,
    subtitleLabel: subtitleLabel,
    restSince: restSince,
    restAction: restAction,
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CnwCore = api;
})(typeof self !== "undefined" ? self : this);
