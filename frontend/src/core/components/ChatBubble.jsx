import { Bot, RefreshCw, User } from 'lucide-react';
import { SecondaryButton } from './SecondaryButton';
import './components.css';

function renderRichMessage(text) {
  if (!text) return null;
  const parts = String(text).split(/(https:\/\/[^\s)]+)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('https://')) {
      return (
        <a
          key={idx}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            color: 'var(--color-primary)',
            fontWeight: 700,
            textDecoration: 'underline',
            wordBreak: 'break-all',
          }}
        >
          {part}
        </a>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export function ChatBubble({ message, onRetry }) {
  const isUser = message.role === 'user';
  const isError = message.status === 'error';
  const isTyping = message.status === 'typing';

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: isUser ? 'flex-end' : 'flex-start',
        gap: 4,
      }}
    >
      <div
        className="umrn-row"
        style={{
          gap: 6,
          fontSize: '0.75rem',
          color: 'var(--text-muted)',
          flexDirection: isUser ? 'row-reverse' : 'row',
        }}
      >
        {isUser ? <User size={13} aria-hidden="true" /> : <Bot size={13} aria-hidden="true" />}
        <span>{isUser ? 'You' : 'UMRN AI Recovery Assistant'}</span>
      </div>

      <div
        className={`umrn-chat-bubble ${
          isUser ? 'umrn-chat-bubble--user' : 'umrn-chat-bubble--assistant'
        } ${isError ? 'umrn-chat-bubble--error' : ''}`}
      >
        {isTyping ? (
          <div className="umrn-typing-dots" aria-label="AI Assistant is typing">
            <span />
            <span />
            <span />
          </div>
        ) : (
          renderRichMessage(message.content)
        )}

        {isError && onRetry && (
          <div style={{ marginTop: 10 }}>
            <SecondaryButton size="sm" icon={RefreshCw} onClick={() => onRetry(message)}>
              Retry
            </SecondaryButton>
          </div>
        )}
      </div>
    </div>
  );
}
