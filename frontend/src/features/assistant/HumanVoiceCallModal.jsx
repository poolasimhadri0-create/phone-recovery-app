import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Crosshair,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  Send,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getAssistantRepository } from '../../data/repositories';

function formatCallDuration(totalSeconds) {
  const mins = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const secs = String(totalSeconds % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export function HumanVoiceCallModal({
  open,
  deviceId,
  deviceName,
  onClose,
  onTranscriptTurn,
}) {
  const [voicePref, setVoicePref] = useState('te-IN');
  const [preferRealtime, setPreferRealtime] = useState(false);
  const [callState, setCallState] = useState('connecting'); // connecting | speaking | listening | thinking | paused | error
  const [activeMode, setActiveMode] = useState('indian_neural_call');
  const [muted, setMuted] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(true);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [liveUserText, setLiveUserText] = useState('');
  const [liveAiText, setLiveAiText] = useState('');
  const [voiceInfo, setVoiceInfo] = useState('');
  const [typedDraft, setTypedDraft] = useState('');

  const openRef = useRef(open);
  const mutedRef = useRef(muted);
  const speakerRef = useRef(speakerOn);
  const convIdRef = useRef(null);
  const historyRef = useRef([]);
  const audioRef = useRef(null);
  const browserRecRef = useRef(null);
  const peerRef = useRef(null);
  const localStreamRef = useRef(null);
  const handlingTurnRef = useRef(false);

  openRef.current = open;
  mutedRef.current = muted;
  speakerRef.current = speakerOn;

  const stopSpeechListeners = useCallback(() => {
    try {
      window.UmrnAndroidBridge?.stopVoiceListen?.();
    } catch {
      // Ignore
    }
    try {
      browserRecRef.current?.stop?.();
      browserRecRef.current?.abort?.();
    } catch {
      // Ignore
    }
    browserRecRef.current = null;
  }, []);

  const stopPlayback = useCallback(() => {
    try {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
        audioRef.current = null;
      }
    } catch {
      // Ignore
    }
    try {
      window.speechSynthesis?.cancel?.();
    } catch {
      // Ignore
    }
  }, []);

  const teardownCall = useCallback(() => {
    stopSpeechListeners();
    stopPlayback();
    try {
      peerRef.current?.close?.();
    } catch {
      // Ignore
    }
    peerRef.current = null;
    try {
      localStreamRef.current?.getTracks?.().forEach((t) => t.stop());
    } catch {
      // Ignore
    }
    localStreamRef.current = null;
  }, [stopPlayback, stopSpeechListeners]);

  const startListening = useCallback(() => {
    if (!openRef.current || mutedRef.current || handlingTurnRef.current) {
      if (mutedRef.current) setCallState('paused');
      return;
    }

    const langTag = voicePref === 'te-IN' ? 'te-IN' : 'en-IN';
    if (typeof window !== 'undefined' && typeof window.UmrnAndroidBridge?.startVoiceListen === 'function') {
      setCallState('listening');
      try {
        window.UmrnAndroidBridge.startVoiceListen(langTag);
        return;
      } catch {
        // Fall through to Web Speech API
      }
    }

    const SpeechRec =
      typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
    if (SpeechRec) {
      try {
        const rec = new SpeechRec();
        rec.lang = langTag;
        rec.interimResults = true;
        rec.continuous = false;
        rec.onstart = () => {
          if (openRef.current) setCallState('listening');
        };
        rec.onresult = (event) => {
          const last = event.results[event.results.length - 1];
          const txt = last?.[0]?.transcript?.trim() || '';
          if (txt) setLiveUserText(txt);
          if (last?.isFinal && txt) {
            handleUserSpeechTurn(txt);
          }
        };
        rec.onerror = () => {
          if (openRef.current && !handlingTurnRef.current) {
            setCallState(mutedRef.current ? 'paused' : 'listening');
          }
        };
        rec.onend = () => {
          browserRecRef.current = null;
        };
        browserRecRef.current = rec;
        rec.start();
        return;
      } catch {
        // Fallback to manual tap / quick chips
      }
    }

    setCallState('paused');
  }, [voicePref]); // eslint-disable-line react-hooks/exhaustive-deps

  const playAssistantSpeech = useCallback(
    (audioBase64, spokenText, onDone) => {
      if (!openRef.current || !speakerRef.current) {
        onDone?.();
        return;
      }
      stopPlayback();
      setCallState('speaking');

      if (audioBase64 && typeof Audio !== 'undefined') {
        try {
          const audio = new Audio(`data:audio/mpeg;base64,${audioBase64}`);
          audioRef.current = audio;
          audio.onended = () => {
            audioRef.current = null;
            onDone?.();
          };
          audio.onerror = () => {
            audioRef.current = null;
            onDone?.();
          };
          const p = audio.play();
          if (p && typeof p.catch === 'function') {
            p.catch(() => {
              audioRef.current = null;
              onDone?.();
            });
          }
          return;
        } catch {
          // Fallback to Web Speech Synthesis below
        }
      }

      if (typeof window !== 'undefined' && 'speechSynthesis' in window && spokenText) {
        try {
          const utter = new SpeechSynthesisUtterance(spokenText);
          utter.lang = voicePref === 'te-IN' ? 'te-IN' : 'en-IN';
          utter.rate = 1.0;
          utter.onend = () => onDone?.();
          utter.onerror = () => onDone?.();
          window.speechSynthesis.speak(utter);
          return;
        } catch {
          // Fall through
        }
      }

      onDone?.();
    },
    [stopPlayback, voicePref]
  );

  const handleUserSpeechTurn = useCallback(
    async (spokenText) => {
      const clean = (spokenText || '').trim();
      if (!clean || !openRef.current || handlingTurnRef.current) return;

      handlingTurnRef.current = true;
      stopSpeechListeners();
      setLiveUserText(clean);
      setCallState('thinking');

      try {
        const res = await getAssistantRepository().sendVoiceTurn({
          message: clean,
          deviceId,
          conversationId: convIdRef.current,
          voicePref,
          history: historyRef.current.slice(-8),
        });
        if (!openRef.current) return;

        if (res?.conversation_id) convIdRef.current = res.conversation_id;
        const replyText = res?.reply || 'I checked your device status.';
        setLiveAiText(replyText);
        if (res?.voice_used) setVoiceInfo(res.voice_used);

        historyRef.current = [
          ...historyRef.current,
          { role: 'user', content: clean },
          { role: 'assistant', content: replyText },
        ].slice(-12);

        onTranscriptTurn?.(clean, replyText, res?.maps_url || null);

        playAssistantSpeech(res?.audio_base64, res?.spoken_text || replyText, () => {
          handlingTurnRef.current = false;
          if (openRef.current && !mutedRef.current) {
            setTimeout(() => startListening(), 250);
          } else if (openRef.current) {
            setCallState('paused');
          }
        });
      } catch (err) {
        handlingTurnRef.current = false;
        setLiveAiText(err?.message || 'Unable to reach AI Recovery voice server right now.');
        setCallState('error');
      }
    },
    [deviceId, onTranscriptTurn, playAssistantSpeech, startListening, stopSpeechListeners, voicePref]
  );

  useEffect(() => {
    if (!open) return undefined;
    const prevSpeechCb = window.__umrnSpeechState;
    window.__umrnSpeechState = (payload) => {
      if (!openRef.current) return;
      const st = payload?.status;
      const txt = payload?.text || '';
      if (st === 'listening') {
        setCallState('listening');
      } else if (st === 'partial' && txt) {
        setLiveUserText(txt);
      } else if (st === 'processing') {
        setCallState('thinking');
      } else if (st === 'final' && txt) {
        handleUserSpeechTurn(txt);
      } else if (st === 'error') {
        if (txt === 'no_speech' && !mutedRef.current && !handlingTurnRef.current) {
          setCallState('paused');
        } else if (txt && txt !== 'no_speech') {
          setLiveAiText(txt);
          setCallState('paused');
        }
      }
    };
    return () => {
      if (prevSpeechCb) window.__umrnSpeechState = prevSpeechCb;
      else delete window.__umrnSpeechState;
    };
  }, [handleUserSpeechTurn, open]);

  useEffect(() => {
    if (!open) {
      teardownCall();
      setElapsedSec(0);
      return undefined;
    }

    let cancelled = false;
    setCallState('connecting');
    setLiveUserText('');
    setLiveAiText('');
    historyRef.current = [];
    convIdRef.current = null;
    handlingTurnRef.current = false;

    const timer = setInterval(() => {
      setElapsedSec((s) => s + 1);
    }, 1000);

    (async () => {
      try {
        const session = await getAssistantRepository().createVoiceSession({
          deviceId,
          voicePref,
          preferRealtime,
        });
        if (cancelled || !openRef.current) return;
        convIdRef.current = session.conversation_id;
        setVoiceInfo(session.voice || '');
        setLiveAiText(session.greeting_text || 'Hi! How can I help you today?');

        if (
          session.mode === 'openai_realtime' &&
          session.client_secret &&
          typeof RTCPeerConnection !== 'undefined' &&
          navigator?.mediaDevices?.getUserMedia
        ) {
          try {
            const pc = new RTCPeerConnection();
            peerRef.current = pc;
            const audioEl = document.createElement('audio');
            audioEl.autoplay = true;
            pc.ontrack = (e) => {
              audioEl.srcObject = e.streams[0];
              setCallState('speaking');
            };
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            localStreamRef.current = stream;
            stream.getTracks().forEach((t) => pc.addTrack(t, stream));
            const dc = pc.createDataChannel('oai-events');
            dc.onmessage = async (ev) => {
              try {
                const msg = JSON.parse(ev.data);
                if (msg.type === 'response.function_call_arguments.done' && msg.name) {
                  const args = msg.arguments ? JSON.parse(msg.arguments) : {};
                  const toolRes = await getAssistantRepository().executeVoiceTool({
                    toolName: msg.name,
                    deviceId,
                    lockMessage: args.lock_message || null,
                  });
                  dc.send(
                    JSON.stringify({
                      type: 'conversation.item.create',
                      item: {
                        type: 'function_call_output',
                        call_id: msg.call_id,
                        output: JSON.stringify(toolRes),
                      },
                    })
                  );
                  dc.send(JSON.stringify({ type: 'response.create' }));
                } else if (msg.type === 'response.audio_transcript.done' && msg.transcript) {
                  setLiveAiText(msg.transcript);
                } else if (msg.type === 'conversation.item.input_audio_transcription.completed' && msg.transcript) {
                  setLiveUserText(msg.transcript);
                }
              } catch {
                // Ignore non-JSON control events
              }
            };
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            const rtResp = await fetch(
              `https://api.openai.com/v1/realtime/calls?model=${encodeURIComponent(session.model || 'gpt-realtime-mini')}`,
              {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${session.client_secret}`,
                  'Content-Type': 'application/sdp',
                },
                body: offer.sdp,
              }
            );
            if (!rtResp.ok) throw new Error(`Realtime HTTP ${rtResp.status}`);
            const answerSdp = await rtResp.text();
            await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
            setActiveMode('openai_realtime');
            setCallState('listening');
            return;
          } catch {
            // Fall back cleanly to Indian/Telugu neural voice call when OpenAI Realtime quota/WebRTC is unavailable
            teardownCall();
          }
        }

        setActiveMode('indian_neural_call');
        playAssistantSpeech(session.greeting_audio_base64, session.greeting_text, () => {
          if (openRef.current && !mutedRef.current) {
            startListening();
          } else if (openRef.current) {
            setCallState('paused');
          }
        });
      } catch (err) {
        if (!cancelled) {
          setLiveAiText(err?.message || 'Unable to start voice call.');
          setCallState('error');
        }
      }
    })();

    return () => {
      cancelled = true;
      clearInterval(timer);
      teardownCall();
    };
  }, [deviceId, open, preferRealtime, voicePref]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;

  const statusLabel = {
    connecting: 'Connecting human AI partner...',
    speaking: 'AI Partner speaking...',
    listening: 'Listening to you...',
    thinking: 'Checking live device data...',
    paused: 'Tap Mic below to speak',
    error: 'Connection issue — tap retry or type below',
  }[callState] || 'On Call';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Human AI Voice Call"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'linear-gradient(165deg, #0b132b 0%, #16213e 55%, #0f172a 100%)',
        color: '#f8fafc',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: '20px 18px 24px',
        overflowY: 'auto',
      }}
    >
      {/* Top Bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: '0.75rem', letterSpacing: '0.08em', textTransform: 'uppercase', color: '#93c5fd', fontWeight: 700 }}>
            {activeMode === 'openai_realtime' ? 'Realtime Voice Call' : 'Indian & Telugu Human Voice'}
          </div>
          <div style={{ fontSize: '1.15rem', fontWeight: 700 }}>
            UMRN Human AI Agent
          </div>
          <div style={{ fontSize: '0.8rem', color: '#cbd5e1' }}>
            {deviceName ? `General AI + ${deviceName}` : 'General AI Agent'} • {formatCallDuration(elapsedSec)}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => {
              setPreferRealtime(false);
              setVoicePref('te-IN');
            }}
            style={{
              padding: '6px 10px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.22)',
              background: !preferRealtime && voicePref === 'te-IN' ? '#2563eb' : 'rgba(255,255,255,0.08)',
              color: '#fff',
              fontSize: '0.75rem',
              fontWeight: 600,
            }}
          >
            Telugu / Tenglish
          </button>
          <button
            type="button"
            onClick={() => {
              setPreferRealtime(false);
              setVoicePref('en-IN');
            }}
            style={{
              padding: '6px 10px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.22)',
              background: !preferRealtime && voicePref === 'en-IN' ? '#2563eb' : 'rgba(255,255,255,0.08)',
              color: '#fff',
              fontSize: '0.75rem',
              fontWeight: 600,
            }}
          >
            Indian English
          </button>
          <button
            type="button"
            onClick={() => setPreferRealtime((v) => !v)}
            style={{
              padding: '6px 10px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.22)',
              background: preferRealtime ? '#059669' : 'rgba(255,255,255,0.08)',
              color: '#fff',
              fontSize: '0.75rem',
              fontWeight: 600,
            }}
          >
            Realtime WebRTC
          </button>
        </div>
      </div>

      {/* Center Animated Voice Presence */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, margin: '18px 0' }}>
        <div
          style={{
            width: 112,
            height: 112,
            borderRadius: '50%',
            background:
              callState === 'speaking'
                ? 'radial-gradient(circle, #3b82f6 0%, #1d4ed8 100%)'
                : callState === 'listening'
                  ? 'radial-gradient(circle, #10b981 0%, #047857 100%)'
                  : 'radial-gradient(circle, #334155 0%, #1e293b 100%)',
            boxShadow:
              callState === 'speaking'
                ? '0 0 0 14px rgba(59,130,246,0.24)'
                : callState === 'listening'
                  ? '0 0 0 14px rgba(16,185,129,0.24)'
                  : '0 0 0 8px rgba(148,163,184,0.12)',
            display: 'grid',
            placeItems: 'center',
            transition: 'all 220ms ease',
          }}
        >
          <PhoneCall size={42} color="#fff" />
        </div>

        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: '1rem', fontWeight: 700 }}>{statusLabel}</div>
          {voiceInfo && (
            <div style={{ fontSize: '0.74rem', color: '#94a3b8', marginTop: 2 }}>
              Voice: {voiceInfo}
            </div>
          )}
        </div>

        {/* Live Transcript Bubble */}
        <div
          style={{
            width: '100%',
            maxWidth: 520,
            background: 'rgba(15, 23, 42, 0.72)',
            border: '1px solid rgba(255,255,255,0.12)',
            borderRadius: 16,
            padding: 14,
            display: 'grid',
            gap: 8,
          }}
        >
          {liveUserText && (
            <div style={{ fontSize: '0.84rem', color: '#93c5fd' }}>
              <strong>You:</strong> {liveUserText}
            </div>
          )}
          <div style={{ fontSize: '0.92rem', lineHeight: 1.45, color: '#f8fafc' }}>
            <strong>AI Partner:</strong> {liveAiText || 'Preparing voice connection...'}
          </div>
        </div>

        {/* Quick Voice Command Shortcuts */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
          <button
            type="button"
            onClick={() => handleUserSpeechTurn('Na phone ping chey')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 12px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.2)',
              background: 'rgba(255,255,255,0.08)',
              color: '#fff',
              fontSize: '0.78rem',
            }}
          >
            <Crosshair size={14} /> Ping Live GPS
          </button>
          <button
            type="button"
            onClick={() => handleUserSpeechTurn('Na phone lost mode on chey')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 12px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.2)',
              background: 'rgba(255,255,255,0.08)',
              color: '#fff',
              fontSize: '0.78rem',
            }}
          >
            <Lock size={14} /> Enable Lost Mode
          </button>
          <button
            type="button"
            onClick={() => handleUserSpeechTurn('Phone movement history cheppu')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 12px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.2)',
              background: 'rgba(255,255,255,0.08)',
              color: '#fff',
              fontSize: '0.78rem',
            }}
          >
            <MessageSquare size={14} /> Movement Story
          </button>
        </div>
      </div>

      {/* Bottom Controls + Noisy Room Text Fallback */}
      <div style={{ display: 'grid', gap: 14, width: '100%', maxWidth: 520, margin: '0 auto' }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!typedDraft.trim()) return;
            const txt = typedDraft.trim();
            setTypedDraft('');
            handleUserSpeechTurn(txt);
          }}
          style={{ display: 'flex', gap: 8 }}
        >
          <input
            type="text"
            value={typedDraft}
            onChange={(e) => setTypedDraft(e.target.value)}
            placeholder="Say something or type if in a noisy place..."
            style={{
              flex: 1,
              padding: '10px 14px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.2)',
              background: 'rgba(255,255,255,0.08)',
              color: '#fff',
              fontSize: '0.86rem',
            }}
          />
          <button
            type="submit"
            aria-label="Send spoken text"
            style={{
              width: 42,
              height: 42,
              borderRadius: '50%',
              border: 'none',
              background: '#2563eb',
              color: '#fff',
              display: 'grid',
              placeItems: 'center',
            }}
          >
            <Send size={16} />
          </button>
        </form>

        <div style={{ display: 'flex', justifyContent: 'center', gap: 20, alignItems: 'center' }}>
          <button
            type="button"
            onClick={() => {
              const nextMuted = !muted;
              setMuted(nextMuted);
              mutedRef.current = nextMuted;
              if (localStreamRef.current) {
                localStreamRef.current.getAudioTracks().forEach((t) => {
                  t.enabled = !nextMuted;
                });
              }
              if (nextMuted) {
                stopSpeechListeners();
                setCallState('paused');
              } else {
                startListening();
              }
            }}
            aria-label={muted ? 'Unmute Mic' : 'Mute Mic'}
            style={{
              width: 56,
              height: 56,
              borderRadius: '50%',
              border: '1px solid rgba(255,255,255,0.22)',
              background: muted ? '#b91c1c' : 'rgba(255,255,255,0.14)',
              color: '#fff',
              display: 'grid',
              placeItems: 'center',
            }}
          >
            {muted ? <MicOff size={22} /> : <Mic size={22} />}
          </button>

          <button
            type="button"
            onClick={() => {
              stopSpeechListeners();
              if (!mutedRef.current) startListening();
            }}
            aria-label="Speak Now"
            style={{
              padding: '12px 18px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.25)',
              background: callState === 'listening' ? '#059669' : 'rgba(255,255,255,0.12)',
              color: '#fff',
              fontWeight: 700,
              fontSize: '0.86rem',
            }}
          >
            {callState === 'listening' ? 'Listening...' : 'Tap to Speak'}
          </button>

          <button
            type="button"
            onClick={() => {
              const next = !speakerOn;
              setSpeakerOn(next);
              speakerRef.current = next;
              if (!next) stopPlayback();
            }}
            aria-label={speakerOn ? 'Mute AI Speaker' : 'Enable AI Speaker'}
            style={{
              width: 56,
              height: 56,
              borderRadius: '50%',
              border: '1px solid rgba(255,255,255,0.22)',
              background: !speakerOn ? '#475569' : 'rgba(255,255,255,0.14)',
              color: '#fff',
              display: 'grid',
              placeItems: 'center',
            }}
          >
            {speakerOn ? <Volume2 size={22} /> : <VolumeX size={22} />}
          </button>

          <button
            type="button"
            onClick={() => {
              teardownCall();
              onClose?.();
            }}
            aria-label="End Voice Call"
            style={{
              width: 62,
              height: 62,
              borderRadius: '50%',
              border: 'none',
              background: '#dc2626',
              color: '#fff',
              display: 'grid',
              placeItems: 'center',
              boxShadow: '0 8px 20px rgba(220,38,38,0.45)',
            }}
          >
            <PhoneOff size={24} />
          </button>
        </div>
      </div>
    </div>
  );
}
