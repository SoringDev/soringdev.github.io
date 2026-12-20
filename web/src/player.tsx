import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { bytes, streamUrl, type Settings, type Stream } from "./api";
import type { UnifiedEpisode } from "./catalog";
import {
  ArrowBackIcon,
  EpisodesIcon,
  Forward10Icon,
  FullscreenExitIcon,
  FullscreenIcon,
  LayersIcon,
  PauseIcon,
  PlayIcon,
  Replay10Icon,
  RetryIcon,
  SkipNextIcon,
  SpeedIcon,
  SubtitlesIcon,
  VolumeOffIcon,
  VolumeUpIcon,
} from "./icons";

type PopoverId = "volume" | "next" | "episodes" | "subtitles" | "speed" | "quality" | null;

type Props = {
  settings: Settings;
  stream: Stream;
  streams?: Stream[];
  title: string;
  subtitle?: string;
  posterUrl?: string | null;
  episodes?: UnifiedEpisode[];
  currentEpisodeNumber?: number;
  seasonNumber?: number;
  onSelectStream?: (stream: Stream) => void;
  onSelectEpisode?: (episode: UnifiedEpisode) => void;
  onProgress?: (ratio: number) => void;
  onClose: () => void;
  onGoHome?: () => void;
};

const resumeKey = (stream: Stream) => `samflix:resume:${stream.file_name}`;
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5];

const formatTime = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
};

export function Player(props: Props) {
  let rootEl!: HTMLDivElement;
  let video!: HTMLVideoElement;
  let trackEl!: HTMLDivElement;
  let volTrackEl!: HTMLDivElement;
  let centerBtn!: HTMLButtonElement;
  let hideTimer: number | undefined;
  let retries = 0;
  let pendingResume: number | null = null;
  let isScrubbing = false;

  const [playing, setPlaying] = createSignal(false);
  const [buffering, setBuffering] = createSignal(true);
  const [current, setCurrent] = createSignal(0);
  const [duration, setDuration] = createSignal(0);
  const [buffered, setBuffered] = createSignal(0);
  const [volume, setVolume] = createSignal(1);
  const [muted, setMuted] = createSignal(false);
  const [speed, setSpeed] = createSignal(1);
  const [fullscreen, setFullscreen] = createSignal(false);
  const [controlsVisible, setControlsVisible] = createSignal(true);
  const [openPopover, setOpenPopover] = createSignal<PopoverId>(null);
  const [errorMsg, setErrorMsg] = createSignal("");
  const [audioChoice, setAudioChoice] = createSignal("Português (BR)");
  const [subChoice, setSubChoice] = createSignal("Desativadas");

  const nextEpisode = createMemo(() => {
    const eps = props.episodes || [];
    if (!eps.length || !props.currentEpisodeNumber) return null;
    const idx = eps.findIndex((e) => e.episodeNumber === props.currentEpisodeNumber);
    if (idx < 0 || idx + 1 >= eps.length) return null;
    return eps[idx + 1];
  });

  const progressRatio = createMemo(() => {
    const d = duration();
    if (!d || !Number.isFinite(d)) return 0;
    return Math.max(0, Math.min(1, current() / d));
  });

  const showChrome = createMemo(
    () => controlsVisible() || !playing() || buffering() || Boolean(errorMsg()) || openPopover() !== null,
  );

  const scheduleHide = () => {
    window.clearTimeout(hideTimer);
    setControlsVisible(true);
    if (playing() && !buffering() && openPopover() === null && !errorMsg()) {
      hideTimer = window.setTimeout(() => setControlsVisible(false), 3200);
    }
  };

  const savePosition = () => {
    if (!video || !Number.isFinite(video.currentTime)) return;
    const t = video.currentTime;
    try {
      localStorage.setItem(resumeKey(props.stream), String(t));
    } catch {
      // Ignore storage quota errors
    }
    if (props.onProgress && video.duration > 0) {
      props.onProgress(Math.max(0, Math.min(1, t / video.duration)));
    }
  };

  const updateBuffer = () => {
    if (!video || !video.buffered.length || !video.duration) {
      setBuffered(0);
      return;
    }
    let end = 0;
    const t = video.currentTime;
    for (let i = 0; i < video.buffered.length; i += 1) {
      if (video.buffered.start(i) <= t + 0.5 && video.buffered.end(i) >= end) {
        end = video.buffered.end(i);
      }
    }
    if (end === 0) end = video.buffered.end(video.buffered.length - 1);
    setBuffered(Math.max(0, Math.min(1, end / video.duration)));
  };

  const togglePlay = () => {
    if (!video) return;
    scheduleHide();
    if (video.paused || video.ended) {
      setErrorMsg("");
      video.play().catch(() => {
        setPlaying(false);
        setErrorMsg("Reprodução automática bloqueada. Pressione Play novamente.");
      });
    } else {
      video.pause();
    }
  };

  const seekBy = (delta: number) => {
    if (!video || !Number.isFinite(video.duration)) return;
    const next = Math.max(0, Math.min(video.duration, video.currentTime + delta));
    video.currentTime = next;
    setCurrent(next);
    scheduleHide();
  };

  const seekToClientX = (clientX: number) => {
    if (!trackEl || !video || !video.duration) return;
    const rect = trackEl.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const next = ratio * video.duration;
    video.currentTime = next;
    setCurrent(next);
    scheduleHide();
  };

  const setVolToClientY = (clientY: number) => {
    if (!volTrackEl || !video) return;
    const rect = volTrackEl.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
    video.volume = ratio;
    video.muted = ratio === 0;
    setVolume(ratio);
    setMuted(ratio === 0);
  };

  const toggleMute = () => {
    if (!video) return;
    const next = !muted();
    video.muted = next;
    setMuted(next);
    if (!next && volume() === 0) {
      video.volume = 0.8;
      setVolume(0.8);
    }
    scheduleHide();
  };

  const applySpeed = (rate: number) => {
    if (!video) return;
    video.playbackRate = rate;
    setSpeed(rate);
    setOpenPopover(null);
    scheduleHide();
  };

  const applyAudioTrack = (label: string) => {
    setAudioChoice(label);
    const nativeTracks = (video as HTMLVideoElement & { audioTracks?: { length: number; [i: number]: { enabled: boolean; language?: string; label?: string } } }).audioTracks;
    if (nativeTracks && nativeTracks.length > 0) {
      const want = label.toLowerCase().includes("port") ? "pt" : label.toLowerCase().includes("esp") ? "es" : "en";
      for (let i = 0; i < nativeTracks.length; i += 1) {
        const track = nativeTracks[i];
        track.enabled = (track.language || track.label || "").toLowerCase().startsWith(want);
      }
    }
  };

  const applySubtitle = (label: string) => {
    setSubChoice(label);
    const tracks = video?.textTracks;
    if (tracks && tracks.length > 0) {
      for (let i = 0; i < tracks.length; i += 1) {
        const tr = tracks[i];
        if (label === "Desativadas") tr.mode = "disabled";
        else {
          const want = label.toLowerCase().includes("port") ? "pt" : "en";
          tr.mode = (tr.language || tr.label || "").toLowerCase().startsWith(want) ? "showing" : "disabled";
        }
      }
    }
    setOpenPopover(null);
    scheduleHide();
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      rootEl?.requestFullscreen?.().catch(() => undefined);
    } else {
      document.exitFullscreen?.().catch(() => undefined);
    }
    scheduleHide();
  };

  const retryPlayback = (manual = false) => {
    if (!video) return;
    if (manual) retries = 0;
    retries += 1;
    pendingResume = video.currentTime > 0 ? video.currentTime : pendingResume;
    setErrorMsg("");
    setBuffering(true);
    video.src = streamUrl(props.settings, props.stream);
    video.load();
    video.play().catch(() => undefined);
  };

  const togglePopover = (id: PopoverId) => {
    setOpenPopover((prev) => (prev === id ? null : id));
    scheduleHide();
  };

  // Load/swap stream cleanly
  createEffect(() => {
    const stream = props.stream;
    const source = streamUrl(props.settings, stream);
    retries = 0;
    setErrorMsg("");
    setBuffering(true);
    setCurrent(0);
    setDuration(0);
    setBuffered(0);
    try {
      const saved = Number(localStorage.getItem(resumeKey(stream)) || "0");
      pendingResume = Number.isFinite(saved) && saved > 5 ? saved : null;
    } catch {
      pendingResume = null;
    }
    if (!video) return;
    video.src = source;
    video.playbackRate = speed();
    video.volume = volume();
    video.muted = muted();
    video.load();
    video.play().catch(() => {
      setBuffering(false);
      setPlaying(false);
    });
  });

  onMount(() => {
    centerBtn?.focus();
    const onFsChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);

    const onKeyDown = (e: KeyboardEvent) => {
      scheduleHide();
      if (e.key === "Escape") {
        if (openPopover() !== null) {
          e.preventDefault();
          e.stopPropagation();
          setOpenPopover(null);
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        props.onClose();
        return;
      }

      if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        toggleFullscreen();
        return;
      }
      if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        toggleMute();
        return;
      }
      if (e.key === "k" || e.key === "K") {
        e.preventDefault();
        togglePlay();
        return;
      }

      // If focused on scrubber, ArrowLeft/ArrowRight seek ±10s directly
      if (document.activeElement === trackEl && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        e.stopPropagation();
        seekBy(e.key === "ArrowRight" ? 10 : -10);
        return;
      }

      if (e.key === " " && document.activeElement?.tagName !== "BUTTON") {
        e.preventDefault();
        togglePlay();
      }
    };

    const onPointerUp = () => {
      isScrubbing = false;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (isScrubbing) seekToClientX(e.clientX);
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointermove", onPointerMove);

    onCleanup(() => {
      window.clearTimeout(hideTimer);
      document.removeEventListener("fullscreenchange", onFsChange);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointermove", onPointerMove);
      savePosition();
      if (document.fullscreenElement === rootEl) {
        document.exitFullscreen?.().catch(() => undefined);
      }
      if (video) {
        video.pause();
        video.removeAttribute("src");
        video.load();
      }
    });
  });

  const episodeBadge = () => props.subtitle || props.stream.title;
  const qualityBadge = () => props.stream.quality || "Original";

  return (
    <div
      ref={rootEl}
      class="cinema-player"
      classList={{ "cinema-player--idle": !showChrome() }}
      role="region"
      aria-label={`Player: ${props.title}`}
      onMouseMove={scheduleHide}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest(".player-popover, .player-bar, .player-top, .center-play, .player-error")) return;
        if (openPopover() !== null) {
          setOpenPopover(null);
          return;
        }
        togglePlay();
      }}
    >
      {/* Full-bleed Video Surface */}
      <video
        ref={video}
        class="cinema-player__video"
        preload="auto"
        playsinline
        poster={props.posterUrl || undefined}
        onLoadStart={() => setBuffering(true)}
        onWaiting={() => setBuffering(true)}
        onStalled={() => setBuffering(true)}
        onSeeking={() => setBuffering(true)}
        onSeeked={() => {
          setBuffering(false);
          updateBuffer();
        }}
        onCanPlay={() => setBuffering(false)}
        onPlaying={() => {
          setPlaying(true);
          setBuffering(false);
          setErrorMsg("");
          scheduleHide();
        }}
        onPause={() => {
          setPlaying(false);
          savePosition();
          scheduleHide();
        }}
        onEnded={() => {
          setPlaying(false);
          savePosition();
          const next = nextEpisode();
          if (next && props.onSelectEpisode) props.onSelectEpisode(next);
        }}
        onTimeUpdate={() => {
          setCurrent(video.currentTime);
          updateBuffer();
        }}
        onProgress={updateBuffer}
        onLoadedMetadata={() => {
          setDuration(video.duration || 0);
          if (pendingResume && video.duration && pendingResume < video.duration - 10) {
            video.currentTime = pendingResume;
            setCurrent(pendingResume);
          }
          pendingResume = null;
          updateBuffer();
        }}
        onError={() => {
          if (retries < 3) {
            retryPlayback(false);
          } else {
            setBuffering(false);
            setPlaying(false);
            setErrorMsg("Falha ao carregar o vídeo. Verifique a conexão com o servidor.");
          }
        }}
      />

      {/* Cinema Scrims */}
      <div class="cinema-player__scrim-top" classList={{ "is-hidden": !showChrome() }} aria-hidden="true" />
      <div class="cinema-player__scrim-bottom" classList={{ "is-hidden": !showChrome() }} aria-hidden="true" />

      {/* Top Bar */}
      <header class="player-top" classList={{ "is-hidden": !showChrome() }}>
        <div class="player-top__left">
          <button
            type="button"
            class="btn btn--secondary btn--sm nav-item focusable"
            onClick={() => props.onClose()}
          >
            <ArrowBackIcon size={18} />
            <span>VOLTAR</span>
          </button>

          <Show when={props.onGoHome}>
            <button
              type="button"
              class="brand-btn player-top__logo nav-item focusable"
              aria-label="Ir para início"
              onClick={() => props.onGoHome?.()}
            >
              <img src="/logo.svg" alt="SAMFLIX" class="brand-logo" />
            </button>
          </Show>
        </div>

        <div class="player-top__badges">
          <span class="player-badge">{episodeBadge()}</span>
          <span class="player-badge player-badge--mono">{qualityBadge()}</span>
        </div>
      </header>

      {/* Center Stage: Buffering / Error / Play-Pause */}
      <div class="cinema-player__center">
        <Show when={errorMsg()}>
          <div class="player-error" role="alert">
            <p>{errorMsg()}</p>
            <button
              type="button"
              class="btn btn--red nav-item focusable"
              onClick={() => retryPlayback(true)}
            >
              <RetryIcon size={18} />
              <span>Tentar novamente</span>
            </button>
          </div>
        </Show>

        <Show when={!errorMsg() && buffering()}>
          <div class="player-buffer-state" role="status" aria-live="polite">
            <span class="player-spinner" aria-hidden="true" />
            <span>Bufferizando...</span>
          </div>
        </Show>

        <Show when={!errorMsg() && !buffering()}>
          <button
            ref={centerBtn}
            type="button"
            class="center-play nav-item focusable"
            classList={{ "is-hidden": !showChrome() }}
            aria-label={playing() ? "Pausar reprodução" : "Continuar reprodução"}
            onClick={togglePlay}
          >
            <Show when={playing()} fallback={<PlayIcon size={40} />}>
              <PauseIcon size={40} />
            </Show>
          </button>
        </Show>
      </div>

      {/* Bottom Controls Dock */}
      <footer class="player-bar" classList={{ "is-hidden": !showChrome() }}>
        {/* Scrubber Row */}
        <div class="player-scrubber-row">
          <span class="player-time">{formatTime(current())}</span>
          <div
            ref={trackEl}
            role="slider"
            tabindex="0"
            class="player-track nav-item focusable"
            aria-label="Progresso da reprodução"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progressRatio() * 100)}
            onPointerDown={(e) => {
              isScrubbing = true;
              seekToClientX(e.clientX);
            }}
          >
            <div class="player-track__bg">
              <div
                class="player-track__buffer"
                style={{ transform: `scaleX(${buffered()})` }}
              />
              <div
                class="player-track__fill"
                style={{ transform: `scaleX(${progressRatio()})` }}
              />
            </div>
            <span
              class="player-track__thumb"
              style={{ transform: `translate(-50%, -50%)`, left: `${progressRatio() * 100}%` }}
              aria-hidden="true"
            />
          </div>
          <span class="player-time player-time--end">{formatTime(duration())}</span>
        </div>

        {/* Controls Row */}
        <div class="player-controls-row">
          {/* Left */}
          <div class="player-controls-group">
            <button
              type="button"
              class="player-ctrl player-ctrl--primary nav-item focusable"
              aria-label={playing() ? "Pausar" : "Reproduzir"}
              onClick={togglePlay}
            >
              <Show when={playing()} fallback={<PlayIcon size={22} />}>
                <PauseIcon size={22} />
              </Show>
            </button>

            <button
              type="button"
              class="player-ctrl nav-item focusable"
              aria-label="Voltar 10 segundos"
              onClick={() => seekBy(-10)}
            >
              <Replay10Icon size={24} />
            </button>

            <button
              type="button"
              class="player-ctrl nav-item focusable"
              aria-label="Avançar 10 segundos"
              onClick={() => seekBy(10)}
            >
              <Forward10Icon size={24} />
            </button>

            <div class="player-popover-wrap">
              <button
                type="button"
                class="player-ctrl nav-item focusable"
                aria-label="Volume"
                aria-expanded={openPopover() === "volume"}
                onClick={() => togglePopover("volume")}
              >
                <Show when={!muted() && volume() > 0} fallback={<VolumeOffIcon size={22} />}>
                  <VolumeUpIcon size={22} />
                </Show>
              </button>

              <Show when={openPopover() === "volume"}>
                <div class="player-popover player-popover--volume" role="dialog" aria-label="Volume">
                  <div
                    ref={volTrackEl}
                    class="volume-track"
                    onPointerDown={(e) => setVolToClientY(e.clientY)}
                  >
                    <div
                      class="volume-track__fill"
                      style={{ transform: `scaleY(${muted() ? 0 : volume()})` }}
                    />
                  </div>
                  <button
                    type="button"
                    class="player-ctrl player-ctrl--sm nav-item focusable"
                    aria-label={muted() ? "Ativar áudio" : "Silenciar"}
                    onClick={toggleMute}
                  >
                    <Show when={muted()} fallback={<VolumeUpIcon size={18} />}>
                      <VolumeOffIcon size={18} />
                    </Show>
                  </button>
                </div>
              </Show>
            </div>
          </div>

          {/* Center Title */}
          <div class="player-now-playing">
            <span class="player-now-playing__title">{props.title}</span>
            <span class="player-now-playing__sub">{episodeBadge()}</span>
          </div>

          {/* Right */}
          <div class="player-controls-group">
            <Show when={nextEpisode()}>
              {(next) => (
                <div class="player-popover-wrap">
                  <button
                    type="button"
                    class="player-ctrl nav-item focusable"
                    aria-label="Próximo episódio"
                    aria-expanded={openPopover() === "next"}
                    onClick={() => togglePopover("next")}
                  >
                    <SkipNextIcon size={24} />
                  </button>

                  <Show when={openPopover() === "next"}>
                    <div class="player-popover player-popover--wide" role="dialog" aria-label="Próximo episódio">
                      <span class="player-popover__title">Próximo episódio</span>
                      <button
                        type="button"
                        class="next-ep-card nav-item focusable"
                        onClick={() => {
                          setOpenPopover(null);
                          props.onSelectEpisode?.(next());
                        }}
                      >
                        <Show
                          when={next().thumbnailUrl || props.posterUrl}
                          fallback={<div class="next-ep-card__thumb next-ep-card__thumb--empty">{next().episodeNumber}</div>}
                        >
                          {(src) => <img class="next-ep-card__thumb" src={src()} alt={next().name} />}
                        </Show>
                        <div class="next-ep-card__meta">
                          <strong>{next().episodeNumber} - {next().name}</strong>
                          <span>{next().overview}</span>
                        </div>
                      </button>
                    </div>
                  </Show>
                </div>
              )}
            </Show>

            <Show when={(props.episodes || []).length > 0}>
              <div class="player-popover-wrap">
                <button
                  type="button"
                  class="player-ctrl nav-item focusable"
                  aria-label="Lista de episódios"
                  aria-expanded={openPopover() === "episodes"}
                  onClick={() => togglePopover("episodes")}
                >
                  <EpisodesIcon size={22} />
                </button>

                <Show when={openPopover() === "episodes"}>
                  <div class="player-popover player-popover--wide" role="dialog" aria-label="Lista de episódios">
                    <span class="player-popover__title">{props.title}</span>
                    <div class="player-popover__list">
                      <For each={props.episodes}>
                        {(ep) => (
                          <button
                            type="button"
                            class="popover-item nav-item focusable"
                            classList={{ "is-active": ep.episodeNumber === props.currentEpisodeNumber }}
                            onClick={() => {
                              setOpenPopover(null);
                              props.onSelectEpisode?.(ep);
                            }}
                          >
                            <span>{ep.episodeNumber} - {ep.name}</span>
                            <Show when={ep.runtimeMinutes}>
                              <span class="mono-badge">{ep.runtimeMinutes}m</span>
                            </Show>
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>
              </div>
            </Show>

            <Show when={(props.streams || []).length > 1}>
              <div class="player-popover-wrap">
                <button
                  type="button"
                  class="player-ctrl nav-item focusable"
                  aria-label="Selecionar fonte do arquivo"
                  aria-expanded={openPopover() === "quality"}
                  onClick={() => togglePopover("quality")}
                >
                  <LayersIcon size={21} />
                </button>

                <Show when={openPopover() === "quality"}>
                  <div class="player-popover player-popover--wide" role="dialog" aria-label="Fontes disponíveis">
                    <span class="player-popover__title">Qualidade / Fonte</span>
                    <div class="player-popover__list">
                      <For each={props.streams}>
                        {(s) => (
                          <button
                            type="button"
                            class="popover-item nav-item focusable"
                            classList={{ "is-active": s.file_name === props.stream.file_name }}
                            onClick={() => {
                              setOpenPopover(null);
                              props.onSelectStream?.(s);
                            }}
                          >
                            <span>{s.quality || "Original"}</span>
                            <span class="mono-badge">{bytes(s.size_bytes)}</span>
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>
              </div>
            </Show>

            <div class="player-popover-wrap">
              <button
                type="button"
                class="player-ctrl nav-item focusable"
                aria-label="Áudio e legendas"
                aria-expanded={openPopover() === "subtitles"}
                onClick={() => togglePopover("subtitles")}
              >
                <SubtitlesIcon size={22} />
              </button>

              <Show when={openPopover() === "subtitles"}>
                <div class="player-popover player-popover--two-col" role="dialog" aria-label="Áudio e legendas">
                  <div class="player-popover__col">
                    <span class="player-popover__title">Áudio</span>
                    <For each={["Português (BR)", "English [Original]", "Español"]}>
                      {(opt) => (
                        <button
                          type="button"
                          class="popover-item nav-item focusable"
                          classList={{ "is-active": audioChoice() === opt }}
                          onClick={() => applyAudioTrack(opt)}
                        >
                          <span>{opt}</span>
                        </button>
                      )}
                    </For>
                  </div>
                  <div class="player-popover__col">
                    <span class="player-popover__title">Legendas</span>
                    <For each={["Português (BR)", "English (CC)", "Desativadas"]}>
                      {(opt) => (
                        <button
                          type="button"
                          class="popover-item nav-item focusable"
                          classList={{ "is-active": subChoice() === opt }}
                          onClick={() => applySubtitle(opt)}
                        >
                          <span>{opt}</span>
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
            </div>

            <div class="player-popover-wrap">
              <button
                type="button"
                class="player-ctrl nav-item focusable"
                aria-label="Velocidade de reprodução"
                aria-expanded={openPopover() === "speed"}
                onClick={() => togglePopover("speed")}
              >
                <SpeedIcon size={22} />
              </button>

              <Show when={openPopover() === "speed"}>
                <div class="player-popover player-popover--wide" role="dialog" aria-label="Velocidade de reprodução">
                  <span class="player-popover__title">Velocidade</span>
                  <div class="speed-stepper">
                    <For each={SPEEDS}>
                      {(rate) => (
                        <button
                          type="button"
                          class="speed-btn nav-item focusable"
                          classList={{ "is-active": speed() === rate }}
                          onClick={() => applySpeed(rate)}
                        >
                          {rate}x
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
            </div>

            <button
              type="button"
              class="player-ctrl nav-item focusable"
              aria-label={fullscreen() ? "Sair da tela cheia" : "Tela cheia"}
              onClick={toggleFullscreen}
            >
              <Show when={fullscreen()} fallback={<FullscreenIcon size={22} />}>
                <FullscreenExitIcon size={22} />
              </Show>
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
