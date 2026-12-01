import { SendHorizontal } from 'lucide-react';
import { PrimaryButton } from './PrimaryButton';
import './components.css';

export function ChatInput({ value, onChange, onSend, disabled = false, loading = false, placeholder }) {
  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (value.trim() && !disabled && !loading) {
        onSend();
      }
    }
  };

  return (
    <form
      className="umrn-chat-input-bar"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim() && !disabled && !loading) onSend();
      }}
    >
      <label htmlFor="umrn-ai-chat-input" className="sr-only">
        Ask UMRN AI Recovery Assistant
      </label>
      <textarea
        id="umrn-ai-chat-input"
        rows={1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
        disabled={disabled || loading}
        placeholder={placeholder || 'Ask about your lost device, recovery steps, or security...'}
        className="umrn-chat-textarea"
      />
      <PrimaryButton
        type="submit"
        size="sm"
        icon={SendHorizontal}
        loading={loading}
        disabled={disabled || !value.trim()}
        ariaLabel="Send message"
      >
        Send
      </PrimaryButton>
    </form>
  );
}
