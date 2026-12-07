import { useEffect, useRef, useState } from 'react';
import { Bot, PhoneCall, Sparkles, Trash2 } from 'lucide-react';
import {
  ChatBubble,
  ChatInput,
  ConfirmationDialog,
  PrimaryButton,
  SecondaryButton,
  StatusBadge,
} from '../../core/components';
import { AppShell } from '../../core/navigation/AppShell';
import { getAssistantRepository, getDeviceRepository } from '../../data/repositories';
import { HumanVoiceCallModal } from './HumanVoiceCallModal';

const CHAT_STORAGE_KEY = 'umrn_ai_assistant_history';

const SUGGESTED_PROMPTS = [
  'Hi',
  'Write a professional leave email',
  'Explain Python loops simply',
  'Where is my lost phone?',
  'Na phone ekkada undhi?',
];

export function AiAssistantScreen() {
  const [messages, setMessages] = useState(() => {
    try {
      const saved = localStorage.getItem(CHAT_STORAGE_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [devices, setDevices] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [callOpen, setCallOpen] = useState(false);

  const endRef = useRef(null);

  useEffect(() => {
    getDeviceRepository()
      .listDevices()
      .then((list) => {
        setDevices(list);
        if (list[0]) setSelectedDeviceId(list[0].deviceId);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    try {
      const persistable = messages.filter((m) => m.status !== 'typing');
      localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(persistable));
    } catch {
      // Ignore storage failures
    }
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const sendPrompt = async (promptText) => {
    const trimmed = promptText.trim();
    if (!trimmed || sending) return;

    const userMsg = {
      id: `usr-${Date.now()}`,
      role: 'user',
      content: trimmed,
      status: 'sent',
    };
    const typingId = `typing-${Date.now()}`;
    const typingMsg = {
      id: typingId,
      role: 'assistant',
      content: '',
      status: 'typing',
    };

    const historySnapshot = messages
      .filter((m) => m.status === 'sent')
      .slice(-10)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg, typingMsg]);
    setInput('');
    setSending(true);

    try {
      const res = await getAssistantRepository().sendMessage({
        message: trimmed,
        deviceId: selectedDeviceId || null,
        history: historySnapshot,
      });

      setMessages((prev) =>
        prev.map((m) =>
          m.id === typingId
            ? {
                id: `ast-${Date.now()}`,
                role: 'assistant',
                content: res?.reply || res?.message || 'Response received from UMRN Assistant.',
                status: 'sent',
              }
            : m
        )
      );
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === typingId
            ? {
                id: `err-${Date.now()}`,
                role: 'assistant',
                content: err?.message || 'Failed to reach UMRN AI Recovery Assistant backend.',
                status: 'error',
                failedPrompt: trimmed,
              }
            : m
        )
      );
    } finally {
      setSending(false);
    }
  };

  const handleRetry = (failedMsg) => {
    if (!failedMsg?.failedPrompt) return;
    setMessages((prev) => prev.filter((m) => m.id !== failedMsg.id));
    sendPrompt(failedMsg.failedPrompt);
  };

  const handleClear = () => {
    setMessages([]);
    try {
      localStorage.removeItem(CHAT_STORAGE_KEY);
    } catch {
      // Ignore
    }
    setConfirmClear(false);
  };

  return (
    <AppShell
      title="UMRN AI Agent"
      subtitle="ChatGPT-style AI & phone copilot (voice + text)"
      rightAction={
        <div className="umrn-row" style={{ gap: 6 }}>
          <PrimaryButton size="sm" icon={PhoneCall} onClick={() => setCallOpen(true)}>
            Call AI
          </PrimaryButton>
          {messages.length > 0 && (
            <SecondaryButton size="sm" icon={Trash2} onClick={() => setConfirmClear(true)}>
              Clear
            </SecondaryButton>
          )}
        </div>
      }
    >
      <div
        className="umrn-stack-md animate-fade-up"
        style={{ minHeight: 'calc(100dvh - var(--header-height) - var(--bottom-nav-height) - 48px)' }}
      >
        {/* Context bar */}
        <div className="umrn-card umrn-row-between umrn-wrap" style={{ padding: 12 }}>
          <div className="umrn-row" style={{ gap: 8 }}>
            <Bot size={18} style={{ color: 'var(--color-primary)' }} />
            <span style={{ fontSize: '0.84rem', fontWeight: 600 }}>AI Mode &amp; Phone Link:</span>
          </div>
          {devices.length > 0 ? (
            <select
              aria-label="Select device for AI context"
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              className="umrn-field__control"
              style={{ minHeight: 36, fontSize: '0.84rem' }}
            >
              {devices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  General AI + {d.deviceName}
                </option>
              ))}
              <option value="">General AI Only</option>
            </select>
          ) : (
            <StatusBadge label="General AI Mode" tone="info" showDot={false} />
          )}
        </div>

        {/* Message List */}
        <div
          className="umrn-stack-md"
          style={{ flex: 1, overflowY: 'auto', paddingBottom: 8 }}
          aria-live="polite"
        >
          {messages.length === 0 && (
            <div className="umrn-card umrn-stack-md" style={{ textAlign: 'center', padding: 24 }}>
              <div
                style={{
                  width: 52,
                  height: 52,
                  borderRadius: 'var(--radius-full)',
                  margin: '0 auto',
                  background: 'var(--color-primary-soft)',
                  color: 'var(--color-primary)',
                  display: 'grid',
                  placeItems: 'center',
                }}
              >
                <Sparkles size={24} />
              </div>
              <div>
                <h2 style={{ margin: '0 0 6px', fontSize: '1.1rem', fontWeight: 700 }}>
                  Hi! How can I help you today?
                </h2>
                <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                  Ask anything like ChatGPT (emails, coding, study, math, translations) or manage your phone — chat naturally in English/Tenglish or tap <strong>Call AI</strong>!
                </p>
              </div>
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <PrimaryButton size="sm" icon={PhoneCall} onClick={() => setCallOpen(true)}>
                  Call AI Partner (Telugu / English)
                </PrimaryButton>
              </div>
            </div>
          )}

          {messages.map((msg) => (
            <ChatBubble key={msg.id} message={msg} onRetry={handleRetry} />
          ))}
          <div ref={endRef} />
        </div>

        {/* Suggested Prompts */}
        <div className="umrn-row umrn-wrap" style={{ gap: 8 }} aria-label="Suggested recovery questions">
          {SUGGESTED_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={sending}
              onClick={() => sendPrompt(prompt)}
              style={{
                padding: '7px 12px',
                borderRadius: 'var(--radius-full)',
                border: '1px solid var(--border-strong)',
                background: 'var(--bg-surface)',
                fontSize: '0.78rem',
                fontWeight: 500,
                color: 'var(--text-secondary)',
              }}
            >
              {prompt}
            </button>
          ))}
        </div>

        {/* Chat Input */}
        <ChatInput
          value={input}
          onChange={setInput}
          onSend={() => sendPrompt(input)}
          loading={sending}
        />
      </div>

      <ConfirmationDialog
        open={confirmClear}
        title="Clear Conversation?"
        message="This will remove the saved AI Recovery Assistant message history from this browser."
        confirmLabel="Clear History"
        destructive
        onConfirm={handleClear}
        onCancel={() => setConfirmClear(false)}
      />

      <HumanVoiceCallModal
        open={callOpen}
        deviceId={selectedDeviceId || null}
        deviceName={devices.find((d) => d.deviceId === selectedDeviceId)?.deviceName || null}
        onClose={() => setCallOpen(false)}
        onTranscriptTurn={(userText, aiText, mapsUrl) => {
          const replyWithMap =
            mapsUrl && !aiText.includes('http') ? `${aiText}\nMap: ${mapsUrl}` : aiText;
          const ts = Date.now();
          setMessages((prev) => [
            ...prev,
            { id: `usr-call-${ts}`, role: 'user', content: userText, status: 'sent' },
            { id: `ast-call-${ts + 1}`, role: 'assistant', content: replyWithMap, status: 'sent' },
          ]);
        }}
      />
    </AppShell>
  );
}
