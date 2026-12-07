import { Bot, RefreshCw, User } from 'lucide-react';
import { SecondaryButton } from './SecondaryButton';
import './components.css';

function renderInlineFormatting(text, keyPrefix = 'in') {
  const tokens = String(text).split(/(https:\/\/[^\s)]+|\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((part, idx) => {
    if (!part) return null;
    if (part.startsWith('https://')) {
      return (
        <a
          key={`${keyPrefix}-${idx}`}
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
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={`${keyPrefix}-${idx}`}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={`${keyPrefix}-${idx}`}
          className="mono"
          style={{
            padding: '1px 5px',
            borderRadius: 4,
            background: 'rgba(148, 163, 184, 0.18)',
            fontSize: '0.86em',
          }}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={`${keyPrefix}-${idx}`}>{part}</span>;
  });
}

function renderRichMessage(text) {
  if (!text) return null;
  const blocks = String(text).split(/(```[\s\S]*?```)/g);
  return blocks.map((block, idx) => {
    if (block.startsWith('```') && block.endsWith('```') && block.length > 6) {
      const inner = block.slice(3, -3).replace(/^[a-zA-Z0-9_-]+\n/, '');
      return (
        <pre
          key={`code-${idx}`}
          className="mono"
          style={{
            margin: '8px 0',
            padding: '10px 12px',
            borderRadius: 10,
            background: 'rgba(15, 23, 42, 0.9)',
            color: '#e2e8f0',
            overflowX: 'auto',
            fontSize: '0.8rem',
            lineHeight: 1.45,
          }}
        >
          <code>{inner}</code>
        </pre>
      );
    }
    return <span key={`txt-${idx}`}>{renderInlineFormatting(block, `b${idx}`)}</span>;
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
        <span>{isUser ? 'You' : 'UMRN AI Agent'}</span>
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
